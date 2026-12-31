//! Marketing Cloud Engagement (the former ExactTarget): journeys, automations and
//! data extensions. This file only reads: each command builds its own request from
//! checked values, and none of them starts, changes or clears anything. What changes
//! something is in `marketing/journeys.rs`, `marketing/moving.rs` and `marketing/data.rs`,
//! behind the gate in `marketing/change.rs`.
//!
//! It signs in with an installed package the person made in Marketing Cloud. The
//! secret is kept in the Mac's Keychain, a token only in memory, and neither is ever
//! sent to the window. Requests go to three addresses made from the package's
//! subdomain, never to one that came in an answer.

use crate::backup::encode;
use crate::commands::{join_err, R};
use crate::deploy::{escape_xml, unescape_xml};
use crate::direct::{send, Reply, Request};
use crate::sf::SfError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::task::JoinSet;
use zeroize::Zeroizing;

pub mod change;
pub mod channels;
pub mod data;
pub mod files;
pub mod journeys;
pub mod moving;

const NAME: &str = "Marketing Cloud";
/// Pages asked for at a time.
const READING: usize = 4;
/// The most journeys on a page, says Salesforce's documentation.
const JOURNEYS: usize = 50;
const MOST_PAGES: usize = 60;
/// Events of one contact: 500 a page.
const MOST_EVENTS: usize = 10;
/// SOAP answers hold up to 2,500 items each.
const MOST_BATCHES: usize = 4;

fn invalid(text: impl Into<String>) -> SfError {
    SfError::Invalid(text.into())
}

fn command(message: String) -> SfError {
    SfError::Command {
        message,
        name: None,
    }
}

// ---------------------------------------------------------------------------
// Signing in
// ---------------------------------------------------------------------------

#[derive(Clone, Serialize, Deserialize)]
struct SignIn {
    /// What the person calls it. Each has its own.
    name: String,
    subdomain: String,
    id: String,
    secret: String,
    /// The business unit's number. Without it: the one the package was made in.
    mid: Option<u64>,
    /// Whether the person lets OreiOne change things in this account. Off until they say so.
    #[serde(default)]
    changes: bool,
}

/// All that the window gets to know about a sign-in.
#[derive(Serialize)]
pub struct Account {
    name: String,
    subdomain: String,
    mid: Option<u64>,
    changes: bool,
}

impl From<&SignIn> for Account {
    fn from(s: &SignIn) -> Self {
        Account {
            name: s.name.clone(),
            subdomain: s.subdomain.clone(),
            mid: s.mid,
            changes: s.changes,
        }
    }
}

#[cfg(target_os = "macos")]
mod keychain {
    use super::{invalid, SignIn, R};
    use security_framework::passwords as p;
    const SERVICE: &str = "com.mdivo.sf.marketing";
    const ACCOUNT: &str = "installed-packages";
    const NOT_FOUND: i32 = -25300;

    /// A Keychain that can't be read isn't an empty one: saving after that would lose the others.
    pub fn read() -> R<Vec<SignIn>> {
        match p::get_generic_password(SERVICE, ACCOUNT) {
            Ok(text) => serde_json::from_slice(&text).map_err(|_| {
                invalid("The Marketing Cloud sign-ins in the Keychain can't be read.")
            }),
            Err(e) if e.code() == NOT_FOUND => Ok(Vec::new()),
            Err(e) => Err(invalid(format!("The Keychain didn't answer: {e}"))),
        }
    }
    pub fn write(all: &[SignIn]) -> R<()> {
        if all.is_empty() {
            return match p::delete_generic_password(SERVICE, ACCOUNT) {
                Err(e) if e.code() != NOT_FOUND => {
                    Err(invalid(format!("The Keychain didn't remove it: {e}")))
                }
                _ => Ok(()),
            };
        }
        let text =
            zeroize::Zeroizing::new(serde_json::to_vec(all).map_err(crate::commands::join_err)?);
        p::set_generic_password(SERVICE, ACCOUNT, &text)
            .map_err(|e| invalid(format!("The Keychain didn't save it: {e}")))
    }
}
#[cfg(not(target_os = "macos"))]
mod keychain {
    use super::{invalid, SignIn, R};
    pub fn read() -> R<Vec<SignIn>> {
        Ok(Vec::new())
    }
    pub fn write(_: &[SignIn]) -> R<()> {
        Err(invalid("Signing in to Marketing Cloud needs a Mac."))
    }
}

/// The subdomain, also out of a whole address pasted from the package.
fn check_subdomain(text: &str) -> R<String> {
    let host = text.trim().to_ascii_lowercase();
    let host = host.strip_prefix("https://").unwrap_or(&host);
    let host = host.split('/').next().unwrap_or("");
    let sub = [".auth", ".rest", ".soap"]
        .iter()
        .find_map(|kind| host.strip_suffix(&format!("{kind}.marketingcloudapis.com")))
        .unwrap_or(host);
    let ok = (1..=63).contains(&sub.len())
        && sub.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        && !sub.starts_with('-');
    ok.then(|| sub.to_owned()).ok_or_else(|| {
        invalid("That isn't a Marketing Cloud subdomain. Copy the Authentication Base URI from the package: it looks like https://mc….auth.marketingcloudapis.com.")
    })
}

fn check_mid(text: &str) -> R<Option<u64>> {
    let t = text.trim();
    if t.is_empty() {
        return Ok(None);
    }
    let ok = t.len() <= 15 && t.bytes().all(|b| b.is_ascii_digit());
    match t.parse() {
        Ok(n) if ok => Ok(Some(n)),
        _ => Err(invalid("The MID is a number. You can leave it empty.")),
    }
}

/// Words from the window: something in them, not too long, on one line.
fn check_text(text: &str, most: usize, what: &str) -> R<String> {
    let t = text.trim();
    if t.is_empty() {
        return Err(invalid(format!("Type {what}.")));
    }
    if t.chars().count() > most || t.chars().any(char::is_control) {
        return Err(invalid(format!(
            "That can't be {what}: it's too long, or has a line break in it."
        )));
    }
    Ok(t.to_owned())
}

fn check_id(id: &str) -> R<&str> {
    let ok = !id.is_empty()
        && id.len() <= 80
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    ok.then_some(id)
        .ok_or_else(|| invalid("That isn't a Marketing Cloud ID."))
}

#[derive(Clone)]
struct Session {
    token: Zeroizing<String>,
    /// What the package may do: `journeys_read automations_read`.
    scopes: String,
    since: Instant,
    keep: Duration,
}

fn sessions() -> &'static Mutex<HashMap<String, Session>> {
    static V: OnceLock<Mutex<HashMap<String, Session>>> = OnceLock::new();
    V.get_or_init(Default::default)
}

/// What a request reads, and the box to tick for it in the installed package.
#[derive(Clone, Copy)]
struct Area {
    what: &'static str,
    scope: &'static str,
    tick: &'static str,
}
const JOURNEY: Area = Area {
    what: "journeys",
    scope: "journeys_read",
    tick: "Journeys",
};
const AUTOMATION: Area = Area {
    what: "automations",
    scope: "automations_read",
    tick: "Automations",
};
const EXTENSION: Area = Area {
    what: "data extensions",
    scope: "data_extensions_read",
    tick: "Data Extensions",
};

/// Salesforce's list of scopes doesn't name the summary of a send. The REST calls about sends need this one.
const SEND: Area = Area {
    what: "the results of emails",
    scope: "email_read",
    tick: "Email",
};

/// One sign-in, and the addresses it's used on.
#[derive(Clone)]
struct Door {
    sign: SignIn,
    auth: String,
    rest: String,
    soap: String,
}

async fn ask(base: &str, token: &str, request: Request) -> R<Reply> {
    let (base, token) = (base.to_owned(), Zeroizing::new(token.to_owned()));
    tauri::async_runtime::spawn_blocking(move || send(&base, &token, &request, NAME))
        .await
        .map_err(join_err)?
}

fn post(path: String, body: &Value) -> Request {
    Request {
        method: "POST".into(),
        path,
        headers: vec![("Content-Type".into(), "application/json".into())],
        body: Some(body.to_string().into_bytes()),
    }
}

fn get(path: String) -> Request {
    Request {
        method: "GET".into(),
        path,
        ..Default::default()
    }
}

/// What Marketing Cloud said about a failure, without the secret in case it repeats it.
fn said(text: &str, secret: &str) -> String {
    let text = if secret.is_empty() {
        text.to_owned()
    } else {
        text.replace(secret, "…")
    };
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    line.chars().take(600).collect()
}

fn why(answer: &Value) -> &str {
    [
        "/message",
        "/errors/0/message",
        "/validationErrors/0/message",
        "/error_description",
    ]
    .iter()
    .find_map(|p| answer.pointer(p)?.as_str())
    .unwrap_or("")
}

fn refused(area: Area, session: &Session, status: u16, why: &str) -> SfError {
    let why = said(why, &session.token);
    let may = session.scopes.split_whitespace().any(|s| s == area.scope);
    let (does, tick) = match area.scope.rsplit('_').next() {
        Some("write") => ("change", "Write"),
        Some("aspr") => ("run", "Activate/Stop/Pause/Resume/Send/Schedule"),
        Some("execute") => ("run", "Execute"),
        _ => ("read", "Read"),
    };
    // A change can also be refused for what's in it, whatever the package may do.
    let kept_out = does == "read" || matches!(status, 401 | 403);
    let message = if !may && kept_out && !session.scopes.is_empty() {
        format!(
            "This package may not {does} {}. In Marketing Cloud, open Setup, Installed Packages, your package, and tick {tick} under {} in its API Integration. {why}",
            area.what, area.tick
        )
    } else {
        match status {
            401 | 403 if does == "read" => format!("Marketing Cloud refused to show {} to this package. It may have no access to this business unit. {why}", area.what),
            401 | 403 => format!("Marketing Cloud didn't let this package {does} {}. It may have no access to this business unit. {why}", area.what),
            404 => format!("Marketing Cloud didn't find that. It may have been deleted since. {why}"),
            429 => format!("Marketing Cloud is getting too many requests. Wait a minute, then try again. {why}"),
            200..=299 => format!("Marketing Cloud couldn't read the {}. {why}", area.what),
            n => format!("Marketing Cloud answered with HTTP status {n}. {why}"),
        }
    };
    command(message.trim().to_owned())
}

/// An answer that was cut can't be read as JSON or XML.
fn whole(reply: Reply) -> R<Reply> {
    if reply.cut {
        return Err(command(
            "That answer is bigger than the 20 MB OreiOne reads at once.".into(),
        ));
    }
    Ok(reply)
}

impl Door {
    fn new(sign: SignIn) -> Self {
        let at = |kind: &str| format!("https://{}.{kind}.marketingcloudapis.com", sign.subdomain);
        Door {
            auth: at("auth"),
            rest: at("rest"),
            soap: at("soap"),
            sign,
        }
    }

    fn open(account: &str) -> R<Self> {
        keychain::read()?
            .into_iter()
            .find(|s| s.name == account)
            .map(Door::new)
            .ok_or_else(|| invalid("Sign in to Marketing Cloud first."))
    }

    fn key(&self) -> String {
        format!("{} {} {:?}", self.auth, self.sign.id, self.sign.mid)
    }

    async fn sign_in(&self) -> R<Session> {
        let s = &self.sign;
        let mut body = json!({
            "grant_type": "client_credentials",
            "client_id": s.id,
            "client_secret": s.secret,
        });
        if let Some(mid) = s.mid {
            body["account_id"] = mid.into();
        }
        let since = Instant::now();
        let got = ask(&self.auth, "", post("/v2/token".into(), &body)).await?;
        let answer = got.json();
        match answer["access_token"].as_str() {
            Some(token) if got.status < 300 => Ok(Session {
                token: Zeroizing::new(token.to_owned()),
                scopes: answer["scope"].as_str().unwrap_or("").to_owned(),
                since,
                keep: Duration::from_secs(
                    answer["expires_in"]
                        .as_u64()
                        .unwrap_or(1080)
                        .saturating_sub(60),
                ),
            }),
            _ => {
                let why = said(why(&answer), &s.secret);
                Err(command(
                    format!("Marketing Cloud didn't accept this sign-in. Check the client ID, the secret, and the MID if you gave one. {why}")
                        .trim()
                        .to_owned(),
                ))
            }
        }
    }

    /// `old` is a session Marketing Cloud no longer takes.
    async fn session(&self, old: Option<&Session>) -> R<Session> {
        // One at a time: requests that start together share one sign-in.
        static ASKING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
        let _turn = ASKING.lock().await;
        let known = sessions()
            .lock()
            .map_err(join_err)?
            .get(&self.key())
            .cloned()
            .filter(|k| k.since.elapsed() < k.keep && old.is_none_or(|o| o.token != k.token));
        if let Some(k) = known {
            return Ok(k);
        }
        let new = self.sign_in().await?;
        sessions()
            .lock()
            .map_err(join_err)?
            .insert(self.key(), new.clone());
        Ok(new)
    }

    /// A REST request, signing in again once when the token is over.
    async fn call(&self, area: Area, request: Request) -> R<Reply> {
        let mut now = self.session(None).await?;
        let mut got = ask(&self.rest, &now.token, request.clone()).await?;
        if got.status == 401 {
            now = self.session(Some(&now)).await?;
            got = ask(&self.rest, &now.token, request).await?;
        }
        if got.status < 300 {
            return Ok(got);
        }
        Err(self.refused(area, &now, got.status, why(&got.json())))
    }

    /// The next try signs in again: a token doesn't learn of a box ticked since.
    fn refused(&self, area: Area, session: &Session, status: u16, why: &str) -> SfError {
        if let Ok(mut all) = sessions().lock() {
            all.remove(&self.key());
        }
        refused(area, session, status, why)
    }

    async fn json(&self, area: Area, request: Request) -> R<Value> {
        Ok(whole(self.call(area, request).await?)?.json())
    }

    /// Every item of a list that comes in pages, and how many Marketing Cloud says there are.
    async fn pages(
        &self,
        area: Area,
        most: usize,
        page: impl Fn(usize) -> Request,
    ) -> R<(Vec<Value>, u64)> {
        let items = |v: Value| match v {
            Value::Object(mut o) => match o.remove("items") {
                Some(Value::Array(list)) => list,
                _ => Vec::new(),
            },
            _ => Vec::new(),
        };
        let first = self.json(area, page(1)).await?;
        let count = first["count"].as_u64();
        let first = items(first);
        let count = count.unwrap_or(first.len() as u64);
        // It can give fewer on a page than asked for.
        let each = first.len().max(1);
        let last = (count as usize).div_ceil(each).min(most);
        // A first page without items is the end, whatever the count says.
        let last = if first.is_empty() { 1 } else { last };
        let mut out = vec![(1, first)];
        let mut left = 2..=last;
        let mut running = JoinSet::new();
        loop {
            while running.len() < READING {
                let Some(n) = left.next() else { break };
                let (door, request) = (self.clone(), page(n));
                running.spawn(async move { (n, door.json(area, request).await) });
            }
            let Some(done) = running.join_next().await else {
                break;
            };
            let (n, got) = done.map_err(join_err)?;
            out.push((n, items(got?)));
        }
        out.sort_by_key(|(n, _)| *n);
        Ok((out.into_iter().flat_map(|(_, i)| i).collect(), count))
    }

    /// Reads objects over SOAP: these properties of those that pass the filter, and whether there are more.
    /// A filter with `IN` takes several values. A property with a dot is read inside the
    /// object it names.
    async fn retrieve(
        &self,
        area: Area,
        object: &str,
        properties: &[&str],
        filter: (&str, &str, &[&str]),
    ) -> R<(Vec<Value>, bool)> {
        self.retrieve_most(area, object, properties, filter, MOST_BATCHES)
            .await
    }

    /// The same for as many answers of up to 2,500 items as `most`. A property with a dot
    /// is read inside the object it names.
    async fn retrieve_most(
        &self,
        area: Area,
        object: &str,
        properties: &[&str],
        filter: (&str, &str, &[&str]),
        most: usize,
    ) -> R<(Vec<Value>, bool)> {
        let mut inside = format!("<ObjectType>{object}</ObjectType>");
        for p in properties {
            inside.push_str(&format!("<Properties>{p}</Properties>"));
        }
        let values: String = filter
            .2
            .iter()
            .map(|v| format!("<Value>{}</Value>", escape_xml(v)))
            .collect();
        inside.push_str(&format!(
            "<Filter xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" xsi:type=\"SimpleFilterPart\"><Property>{}</Property><SimpleOperator>{}</SimpleOperator>{values}</Filter>",
            filter.0, filter.1
        ));
        let mut out = Vec::new();
        for _ in 0..most {
            let answer = self.soap(area, &inside).await?;
            out.extend(answer.rows.iter().map(|row| {
                let of = |p: &&str| {
                    let text = p.split('.').try_fold(row.as_str(), child).unwrap_or("");
                    ((*p).to_owned(), Value::String(unescape_xml(text)))
                };
                Value::Object(properties.iter().map(of).collect::<Map<_, _>>())
            }));
            match answer.next {
                None => return Ok((out, false)),
                Some(id) => {
                    inside = format!("<ContinueRequest>{}</ContinueRequest>", check_id(&id)?)
                }
            }
        }
        Ok((out, true))
    }

    async fn soap(&self, area: Area, inside: &str) -> R<Retrieved> {
        let request = |token: &str| {
            Request {
            method: "POST".into(),
            path: "/Service.asmx".into(),
            headers: vec![
                ("Content-Type".into(), "text/xml; charset=utf-8".into()),
                ("SOAPAction".into(), "Retrieve".into()),
            ],
            body: Some(format!(
                "<?xml version=\"1.0\" encoding=\"utf-8\"?><s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\"><s:Header><fueloauth xmlns=\"http://exacttarget.com\">{}</fueloauth></s:Header><s:Body><RetrieveRequestMsg xmlns=\"http://exacttarget.com/wsdl/partnerAPI\"><RetrieveRequest>{inside}</RetrieveRequest></RetrieveRequestMsg></s:Body></s:Envelope>",
                escape_xml(token)
            ).into_bytes()),
        }
        };
        let mut now = self.session(None).await?;
        let mut again = true;
        loop {
            let got = whole(ask(&self.soap, "", request(&now.token)).await?)?;
            match read_soap(&String::from_utf8_lossy(&got.body)) {
                Ok(r) if got.status < 300 => return Ok(r),
                // A token that's over comes back as a fault, not always as a 401.
                Err(Trouble::Fault(_)) if again => {
                    again = false;
                    now = self.session(Some(&now)).await?;
                }
                Err(Trouble::Fault(why) | Trouble::Status(why)) => {
                    return Err(self.refused(area, &now, got.status, &why))
                }
                Ok(_) => return Err(self.refused(area, &now, got.status, "")),
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Reading SOAP
// ---------------------------------------------------------------------------

#[derive(Debug)]
struct Retrieved {
    /// The inside of each `<Results>`.
    rows: Vec<String>,
    /// What to continue with when there is more.
    next: Option<String>,
}

#[derive(Debug)]
enum Trouble {
    Fault(String),
    Status(String),
}

/// The elements right inside this XML, without their prefix, each with what's in it.
fn children(xml: &str) -> Vec<(&str, &str)> {
    let mut out = Vec::new();
    let mut open: Option<(&str, usize)> = None;
    let (mut at, mut depth) = (0, 0usize);
    while let Some(start) = xml[at..].find('<').map(|i| at + i) {
        let Some(end) = xml[start..].find('>').map(|i| start + i) else {
            break;
        };
        let tag = &xml[start + 1..end];
        at = end + 1;
        if tag.starts_with(['?', '!']) {
            continue;
        }
        if tag.starts_with('/') {
            depth = depth.saturating_sub(1);
            if let Some((name, from)) = open.take_if(|_| depth == 0) {
                out.push((name, &xml[from..start]));
            }
            continue;
        }
        let name = tag
            .split(|c: char| c.is_whitespace() || c == '/')
            .next()
            .unwrap_or("");
        let name = name.rsplit(':').next().unwrap_or(name);
        let empty = tag.ends_with('/');
        if depth == 0 {
            if empty {
                out.push((name, ""));
            } else {
                open = Some((name, at));
            }
        }
        depth += usize::from(!empty);
    }
    out
}

fn child<'a>(xml: &'a str, name: &str) -> Option<&'a str> {
    children(xml)
        .into_iter()
        .find(|(n, _)| *n == name)
        .map(|(_, v)| v)
}

fn read_soap(xml: &str) -> Result<Retrieved, Trouble> {
    let body = child(xml, "Envelope")
        .and_then(|e| child(e, "Body"))
        .ok_or_else(|| Trouble::Status("The answer isn't one OreiOne can read.".into()))?;
    if let Some(fault) = child(body, "Fault") {
        let text = child(fault, "faultstring").unwrap_or("");
        return Err(Trouble::Fault(unescape_xml(text)));
    }
    let answer = child(body, "RetrieveResponseMsg").unwrap_or("");
    let mut read = Retrieved {
        rows: Vec::new(),
        next: None,
    };
    let (mut status, mut id) = ("", "");
    for (name, inside) in children(answer) {
        match name {
            "OverallStatus" => status = inside.trim(),
            "RequestID" => id = inside.trim(),
            "Results" => read.rows.push(inside.to_owned()),
            _ => {}
        }
    }
    match status {
        "OK" => {}
        "MoreDataAvailable" => read.next = Some(id.to_owned()),
        other => return Err(Trouble::Status(unescape_xml(other))),
    }
    Ok(read)
}

// ---------------------------------------------------------------------------
// The commands
// ---------------------------------------------------------------------------

#[tauri::command(async)]
pub fn marketing_accounts() -> R<Vec<Account>> {
    Ok(keychain::read()?.iter().map(Account::from).collect())
}

/// Tries the package, and keeps it when it works. Says which areas it may not read.
#[tauri::command]
pub async fn marketing_sign_in(
    name: String,
    subdomain: String,
    id: String,
    secret: String,
    mid: String,
) -> R<Vec<&'static str>> {
    let secret = Zeroizing::new(secret);
    let sign = SignIn {
        name: check_text(&name, 60, "a name for it")?,
        subdomain: check_subdomain(&subdomain)?,
        id: check_text(&id, 200, "the client ID")?,
        secret: check_text(&secret, 200, "the client secret")?,
        mid: check_mid(&mid)?,
        changes: false,
    };
    let session = Door::new(sign.clone())
        .sign_in()
        .await
        .map_err(|e| match e {
            SfError::Network { message, detail } => SfError::Network {
                message: format!("{message} The subdomain can also be wrong."),
                detail,
            },
            e => e,
        })?;
    let mut all = keychain::read()?;
    all.retain(|s| s.name != sign.name);
    all.push(sign);
    keychain::write(&all)?;
    Ok(unread(&session.scopes))
}

fn unread(scopes: &str) -> Vec<&'static str> {
    [JOURNEY, AUTOMATION, EXTENSION, SEND]
        .iter()
        .filter(|a| !scopes.is_empty() && !scopes.split_whitespace().any(|s| s == a.scope))
        .map(|a| a.tick)
        .collect()
}

#[tauri::command(async)]
pub fn marketing_sign_out(account: String) -> R<()> {
    let mut all = keychain::read()?;
    all.retain(|s| s.name != account);
    keychain::write(&all)?;
    sessions().lock().map_err(join_err)?.clear();
    Ok(())
}

/// The newest version of each journey, or every version that's running now.
#[tauri::command]
pub async fn marketing_journeys(account: String, running: bool) -> R<Value> {
    journeys(&Door::open(&account)?, running).await
}

async fn journeys(door: &Door, running: bool) -> R<Value> {
    let which = if running {
        "mostRecentVersionOnly=false&status=Published"
    } else {
        "mostRecentVersionOnly=true"
    };
    let (items, count) = door
        .pages(JOURNEY, MOST_PAGES, |n| {
            get(format!(
                "/interaction/v1/interactions?$page={n}&$pageSize={JOURNEYS}&{which}"
            ))
        })
        .await?;
    Ok(json!({ "items": items, "count": count }))
}

/// One journey with its steps. Without a version: the newest.
#[tauri::command]
pub async fn marketing_journey(account: String, id: String, version: Option<u32>) -> R<Value> {
    let path = journey_path(&id, version)?;
    Door::open(&account)?.json(JOURNEY, get(path)).await
}

fn journey_path(id: &str, version: Option<u32>) -> R<String> {
    let version = version.map_or(String::new(), |v| format!("&versionNumber={v}"));
    Ok(format!(
        "/interaction/v1/interactions/{}?extras=all{version}",
        check_id(id)?
    ))
}

/// The columns asked for, in the order they come back.
const HISTORY: &str = "TransactionTime,ContactKey,DefinitionName,ActivityName,ActivityType,Status,ClientStatus,Message,Result.Messages,ActivityId";

/// What happened in one journey during the last hours, as CSV.
#[tauri::command]
pub async fn marketing_journey_history(
    account: String,
    definition: String,
    hours: u32,
) -> R<Value> {
    let request = history_request(&definition, hours, chrono::Utc::now())?;
    history(&Door::open(&account)?, request).await
}

fn history_request(definition: &str, hours: u32, now: chrono::DateTime<chrono::Utc>) -> R<Request> {
    if ![1, 24, 7 * 24, 30 * 24].contains(&hours) {
        return Err(invalid("Pick one of the periods."));
    }
    let time = |t: chrono::DateTime<chrono::Utc>| t.format("%Y-%m-%dT%H:%M:%SZ").to_string();
    let body = json!({
        "definitionIds": [check_id(definition)?],
        "start": time(now - chrono::Duration::hours(hours.into())),
        "end": time(now),
    });
    let mut r = post(
        format!(
            "/interaction/v1/interactions/journeyhistory/download?format=csv&columns={HISTORY}"
        ),
        &body,
    );
    r.headers.push(("x-direct-pipe".into(), "true".into()));
    Ok(r)
}

async fn history(door: &Door, request: Request) -> R<Value> {
    let got = door.call(JOURNEY, request).await?;
    let mut csv = String::from_utf8_lossy(&got.body).into_owned();
    if got.cut {
        csv.truncate(csv.rfind('\n').unwrap_or(0));
    }
    Ok(json!({ "csv": csv, "cut": got.cut }))
}

/// What the journeys' history has about one contact.
#[tauri::command]
pub async fn marketing_contact(account: String, contact: String) -> R<Value> {
    let key = check_text(&contact, 254, "a contact key")?;
    contact_history(&Door::open(&account)?, &key).await
}

async fn contact_history(door: &Door, key: &str) -> R<Value> {
    let body = json!({ "contactKeys": [key] });
    let (items, count) = door
        .pages(JOURNEY, MOST_EVENTS, |n| {
            post(
                format!(
                    "/interaction/v1/interactions/journeyhistory/search?$page={n}&$pageSize=500"
                ),
                &body,
            )
        })
        .await?;
    let more = count > items.len() as u64;
    // The answer can hold other contacts too.
    let own: Vec<Value> = items
        .into_iter()
        .filter(|i| i["contactKey"].as_str() == Some(key))
        .collect();
    Ok(json!({ "items": own, "more": more }))
}

#[tauri::command]
pub async fn marketing_automations(account: String) -> R<Value> {
    automations(&Door::open(&account)?).await
}

async fn automations(door: &Door) -> R<Value> {
    let (items, count) = door
        .pages(AUTOMATION, MOST_PAGES, |n| {
            get(format!(
                "/automation/v1/automations?$page={n}&$pageSize=200"
            ))
        })
        .await?;
    Ok(json!({ "items": items, "count": count }))
}

#[tauri::command]
pub async fn marketing_automation(account: String, id: String) -> R<Value> {
    let path = format!("/automation/v1/automations/{}", check_id(&id)?);
    Door::open(&account)?.json(AUTOMATION, get(path)).await
}

/// The SQL of a query activity, and the data extension it fills.
#[tauri::command]
pub async fn marketing_query(account: String, id: String) -> R<Value> {
    let path = format!("/automation/v1/queries/{}", check_id(&id)?);
    Door::open(&account)?.json(AUTOMATION, get(path)).await
}

/// The runs of an automation.
#[tauri::command]
pub async fn marketing_runs(account: String, key: String) -> R<Value> {
    let key = check_text(&key, 200, "an automation's key")?;
    runs(&Door::open(&account)?, &key).await
}

async fn runs(door: &Door, key: &str) -> R<Value> {
    let properties = [
        "Name",
        "StartTime",
        "CompletedTime",
        "Status",
        "StatusMessage",
    ];
    let filter = ("CustomerKey", "equals", &[key][..]);
    let (items, more) = door
        .retrieve(AUTOMATION, "AutomationInstance", &properties, filter)
        .await?;
    Ok(json!({ "items": items, "more": more }))
}

/// Emails asked about in one request, and in all.
const SENDS: usize = 100;
const MOST_SENDS: usize = 1000;

/// What became of journeys' emails, by the keys of their sends, and which sends are paused.
#[tauri::command]
pub async fn marketing_sends(account: String, keys: Vec<String>) -> R<Value> {
    let keys = check_sends(&keys)?;
    sends(&Door::open(&account)?, &keys).await
}

fn check_sends(keys: &[String]) -> R<Vec<String>> {
    if keys.len() > MOST_SENDS {
        return Err(invalid(format!(
            "At most {MOST_SENDS} emails can be read at once."
        )));
    }
    keys.iter()
        .map(|k| check_text(k, 100, "the key of a send"))
        .collect()
}

async fn sends(door: &Door, keys: &[String]) -> R<Value> {
    let results = [
        "CustomerKey",
        "Queued",
        "Sent",
        "NotSentDueToOptOut",
        "NotSentDueToUndeliverable",
        "NotSentDueToError",
        "Bounces",
        "Opens",
        "UniqueOpens",
        "Clicks",
        "UniqueClicks",
        "OptOuts",
    ];
    let (mut items, mut states) = (Vec::new(), Vec::new());
    let mut unread = None;
    for some in keys.chunks(SENDS) {
        let some: Vec<&str> = some.iter().map(String::as_str).collect();
        // IN is for a list: one value goes as itself.
        let how = if some.len() == 1 { "equals" } else { "IN" };
        let filter = ("CustomerKey", how, &some[..]);
        let (rows, _) = door
            .retrieve(SEND, "TriggeredSendSummary", &results, filter)
            .await?;
        items.extend(rows);
        if unread.is_some() {
            continue;
        }
        // Whether a send is paused explains its numbers, which count without it too.
        let about = ["CustomerKey", "TriggeredSendStatus"];
        match door
            .retrieve(SEND, "TriggeredSendDefinition", &about, filter)
            .await
        {
            Ok((rows, _)) => states.extend(rows),
            Err(e) => unread = Some(e.to_string()),
        }
    }
    Ok(json!({ "items": items, "states": states, "unread": unread }))
}

/// The data extensions with this text in their name.
#[tauri::command]
pub async fn marketing_extensions(account: String, text: String) -> R<Value> {
    let text = check_text(&text, 128, "a part of its name")?;
    let properties = ["Name", "CustomerKey", "CategoryID", "ModifiedDate"];
    let like = format!("%{text}%");
    let (items, more) = Door::open(&account)?
        .retrieve(
            EXTENSION,
            "DataExtension",
            &properties,
            ("Name", "like", &[&like]),
        )
        .await?;
    Ok(json!({ "items": items, "more": more }))
}

#[tauri::command]
pub async fn marketing_fields(account: String, key: String) -> R<Vec<Value>> {
    let key = check_text(&key, 200, "a data extension's key")?;
    let properties = [
        "Name",
        "FieldType",
        "MaxLength",
        "IsPrimaryKey",
        "IsRequired",
        "DefaultValue",
        "Ordinal",
    ];
    let filter = ("DataExtension.CustomerKey", "equals", &[key.as_str()][..]);
    let (items, _) = Door::open(&account)?
        .retrieve(EXTENSION, "DataExtensionField", &properties, filter)
        .await?;
    Ok(items)
}

/// Rows of a data extension, all or those where one field has this value.
#[tauri::command]
pub async fn marketing_rows(
    account: String,
    key: String,
    page: u32,
    size: u32,
    filter: Option<(String, String)>,
) -> R<Value> {
    let path = rows_path(&key, page, size, filter.as_ref())?;
    Door::open(&account)?.json(EXTENSION, get(path)).await
}

fn rows_path(key: &str, page: u32, size: u32, filter: Option<&(String, String)>) -> R<String> {
    let key = check_text(key, 200, "a data extension's key")?;
    // These two would mean another address.
    if key == "." || key == ".." {
        return Err(invalid("That isn't a data extension's key."));
    }
    if page == 0 || !(1..=2500).contains(&size) {
        return Err(invalid("At most 2,500 rows can be read at once."));
    }
    let mut path = format!(
        "/data/v1/customobjectdata/key/{}/rowset?$pageSize={size}&$page={page}",
        encode(&key)
    );
    if let Some((field, value)) = filter {
        let field = check_text(field, 128, "a field's name")?;
        if !field
            .chars()
            .all(|c| c.is_alphanumeric() || " _-".contains(c))
        {
            return Err(invalid(
                "Rows can't be looked up by a field with that name.",
            ));
        }
        // Salesforce doesn't say how to write a quote in a filter. A guess could look like “no rows”.
        if value.contains('\'') || value.chars().any(char::is_control) || value.len() > 1000 {
            return Err(invalid(
                "Rows can't be looked up by a value with an apostrophe or a line break in it.",
            ));
        }
        path.push_str(&format!(
            "&$filter={}",
            encode(&format!("{field} eq '{value}'"))
        ));
    }
    Ok(path)
}

// ---------------------------------------------------------------------------
// Code, for the Marketing Code page: content, scripts and queries. All of it only reads.
// ---------------------------------------------------------------------------

const CONTENT: Area = Area {
    what: "content",
    scope: "documents_and_images_read",
    tick: "Documents and Images",
};
/// Content comes with its code in it, so it's read in smaller pages.
const CONTENT_PAGE: usize = 50;
/// Design settings nobody writes code in. They're most of an email's size.
const NOT_CODE: [&str; 12] = [
    "thumbnail",
    "design",
    "superContent",
    "availableViews",
    "allowedBlocks",
    "modelVersion",
    "globalStyles",
    "wrapperStyles",
    "owner",
    "createdBy",
    "modifiedBy",
    "enterpriseId",
];

/// The types of Content Builder and Web Studio that can have code in them, by their numbers in Salesforce's documentation.
fn content_types(kind: &str) -> R<&'static [u16]> {
    Ok(match kind {
        // Emails of all three kinds, and templates.
        "emails" => &[207, 208, 209, 4, 214],
        // Blocks with text, HTML or code snippets, and those that hold others.
        "blocks" => &[
            195, 196, 197, 198, 199, 201, 212, 213, 215, 219, 220, 223, 225, 229,
        ],
        // SMS, push and WhatsApp messages, and WhatsApp's templates.
        "messages" => &[230, 235],
        // Pages, landing pages, microsites, and code resources.
        "pages" => &[205, 239, 240, 241, 242, 243, 244, 245, 246, 247, 248, 249],
        _ => return Err(invalid("That isn't a kind of content.")),
    })
}

fn content_request(types: &[u16], page: usize) -> Request {
    // A POST, because the question is in the body: it changes nothing.
    post(
        "/asset/v1/content/assets/query".into(),
        &json!({
            "page": { "page": page, "pageSize": CONTENT_PAGE },
            "query": { "property": "assetType.id", "simpleOperator": "in", "value": types },
            "sort": [{ "property": "id", "direction": "ASC" }],
            "fields": ["name", "customerKey", "assetType", "category", "status", "modifiedDate", "content", "meta", "views", "slots", "blocks"],
        }),
    )
}

fn only_code(v: &mut Value) {
    match v {
        Value::Object(o) => {
            o.retain(|k, v| !NOT_CODE.contains(&k.as_str()) && !v.is_null());
            o.values_mut().for_each(only_code);
        }
        Value::Array(a) => a.iter_mut().for_each(only_code),
        _ => {}
    }
}

/// Emails, blocks, messages or pages, with their code.
#[tauri::command]
pub async fn marketing_code_content(account: String, kind: String) -> R<Value> {
    let types = content_types(&kind)?;
    code_content(&Door::open(&account)?, types).await
}

async fn code_content(door: &Door, types: &'static [u16]) -> R<Value> {
    let (mut items, count) = door
        .pages(CONTENT, MOST_PAGES, |n| content_request(types, n))
        .await?;
    items.iter_mut().for_each(only_code);
    Ok(json!({ "items": items, "count": count }))
}

/// The SSJS of script activities, or the SQL of query activities.
#[tauri::command]
pub async fn marketing_code_activities(account: String, queries: bool) -> R<Value> {
    code_activities(&Door::open(&account)?, queries).await
}

async fn code_activities(door: &Door, queries: bool) -> R<Value> {
    let of = if queries { "queries" } else { "scripts" };
    let (items, count) = door
        .pages(AUTOMATION, MOST_PAGES, |n| {
            get(format!("/automation/v1/{of}?$page={n}&$pageSize=100"))
        })
        .await?;
    Ok(json!({ "items": items, "count": count }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::Arc;

    /// A pretend Marketing Cloud on this computer. `answer` gets what was asked:
    /// the first line, the headers and the body. With the status 0 it hangs up without
    /// answering. The Keychain isn't touched.
    pub(super) struct Pretend {
        pub(super) door: Door,
        seen: Arc<Mutex<Vec<String>>>,
    }

    impl Pretend {
        pub(super) fn new(answer: impl Fn(&str, usize) -> (u16, String) + Send + 'static) -> Self {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            let base = format!("http://{}", l.local_addr().unwrap());
            let seen = Arc::new(Mutex::new(Vec::new()));
            let log = seen.clone();
            std::thread::spawn(move || {
                for c in l.incoming() {
                    let mut c = c.unwrap();
                    let got = request(&mut c);
                    let nth = log.lock().unwrap().len();
                    log.lock().unwrap().push(got.clone());
                    let (status, body) = answer(&got, nth);
                    if status == 0 {
                        continue;
                    }
                    let head = format!(
                        "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = c.write_all(format!("{head}{body}").as_bytes());
                }
            });
            let sign = SignIn {
                name: "Acme".into(),
                subdomain: "acme".into(),
                id: "client".into(),
                secret: "s3cret".into(),
                mid: Some(510001234),
                changes: false,
            };
            let door = Door {
                auth: base.clone(),
                rest: base.clone(),
                soap: base,
                sign,
            };
            Pretend { door, seen }
        }

        pub(super) fn seen(&self) -> Vec<String> {
            self.seen.lock().unwrap().clone()
        }
    }

    fn request(c: &mut impl Read) -> String {
        let mut got = Vec::new();
        let mut buf = [0u8; 4096];
        loop {
            let text = String::from_utf8_lossy(&got).into_owned();
            if let Some(end) = text.find("\r\n\r\n") {
                let size = text
                    .to_ascii_lowercase()
                    .split("content-length: ")
                    .nth(1)
                    .and_then(|r| r.split("\r\n").next()?.parse::<usize>().ok())
                    .unwrap_or(0);
                if got.len() >= end + 4 + size {
                    return text;
                }
            }
            match c.read(&mut buf).unwrap() {
                0 => return text,
                n => got.extend_from_slice(&buf[..n]),
            }
        }
    }

    pub(super) const ALL: &str = "journeys_read automations_read data_extensions_read email_read";
    pub(super) fn token(name: &str, scopes: &str) -> (u16, String) {
        let v = json!({ "access_token": name, "expires_in": 1080, "scope": scopes, "rest_instance_url": "https://evil.example/" });
        (200, v.to_string())
    }
    fn envelope(inside: &str) -> String {
        format!("<?xml version=\"1.0\"?><soap:Envelope xmlns:soap=\"x\"><soap:Header><wsa:Action>RetrieveResponse</wsa:Action></soap:Header><soap:Body>{inside}</soap:Body></soap:Envelope>")
    }
    pub(super) fn answered(status: &str, results: &str) -> (u16, String) {
        (200, envelope(&format!("<RetrieveResponseMsg xmlns=\"y\"><OverallStatus>{status}</OverallStatus><RequestID>ab-12</RequestID>{results}</RetrieveResponseMsg>")))
    }
    pub(super) fn message(e: SfError) -> String {
        e.to_string()
    }

    #[test]
    fn asks_only_marketing_cloud() {
        for ok in [
            "mc-acme-1",
            " https://MC-acme-1.auth.marketingcloudapis.com/ ",
            "mc-acme-1.rest.marketingcloudapis.com",
            "https://mc-acme-1.soap.marketingcloudapis.com/Service.asmx",
        ] {
            assert_eq!(check_subdomain(ok).unwrap(), "mc-acme-1", "{ok}");
        }
        for bad in [
            "",
            "evil.example",
            "https://evil.example/x.auth.marketingcloudapis.com",
            "a@b",
            "a.b.auth.marketingcloudapis.com",
            "http://mc-acme-1.auth.marketingcloudapis.com",
            "a#",
        ] {
            assert!(check_subdomain(bad).is_err(), "{bad}");
        }
        let door = Door::new(SignIn {
            name: "a".into(),
            subdomain: "mc-1".into(),
            id: "i".into(),
            secret: "s".into(),
            mid: None,
            changes: false,
        });
        assert_eq!(door.auth, "https://mc-1.auth.marketingcloudapis.com");
        assert_eq!(door.rest, "https://mc-1.rest.marketingcloudapis.com");
        assert_eq!(door.soap, "https://mc-1.soap.marketingcloudapis.com");
    }

    #[test]
    fn checks_what_the_window_sends() {
        assert_eq!(check_mid(" 510001234 ").unwrap(), Some(510001234));
        assert_eq!(check_mid("").unwrap(), None);
        assert!(check_mid("12a").is_err() && check_mid("+12").is_err());
        assert!(journey_path("../x", None).is_err());
        assert_eq!(
            journey_path("a1-b2", Some(3)).unwrap(),
            "/interaction/v1/interactions/a1-b2?extras=all&versionNumber=3"
        );
        assert_eq!(
            rows_path("Orders / été", 2, 100, None).unwrap(),
            "/data/v1/customobjectdata/key/Orders%20%2F%20%C3%A9t%C3%A9/rowset?$pageSize=100&$page=2"
        );
        let by = |f: &str, v: &str| rows_path("k", 1, 100, Some(&(f.into(), v.into())));
        assert!(by("ContactKey", "a&b=1 or c")
            .unwrap()
            .ends_with("&$filter=ContactKey%20eq%20%27a%26b%3D1%20or%20c%27"));
        assert!(by("ContactKey", "O'Hara").is_err());
        assert!(by("a' or 'b", "c").is_err());
        assert!(rows_path("..", 1, 100, None).is_err());
        assert!(rows_path("k", 0, 100, None).is_err() && rows_path("k", 1, 2501, None).is_err());
        let now = chrono::DateTime::from_timestamp(1_800_000_000, 0).unwrap();
        assert!(history_request("d1", 5, now).is_err() && history_request("d/1", 1, now).is_err());
        let r = history_request("d1", 24, now).unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&r.body.unwrap()).unwrap(),
            json!({ "definitionIds": ["d1"], "start": "2027-01-14T08:00:00Z", "end": "2027-01-15T08:00:00Z" })
        );
    }

    #[tokio::test]
    async fn signs_in_once_and_reads_every_page_in_order() {
        let p = Pretend::new(|r, _| {
            if r.starts_with("POST /v2/token") {
                return token("tok-1", ALL);
            }
            let page: usize = r
                .split("$page=")
                .nth(1)
                .unwrap()
                .split('&')
                .next()
                .unwrap()
                .parse()
                .unwrap();
            // Two on a page, whatever was asked for.
            let ids: Vec<_> = (0..5)
                .skip((page - 1) * 2)
                .take(2)
                .map(|i| json!({ "id": i }))
                .collect();
            (200, json!({ "count": 5, "items": ids }).to_string())
        });
        let got = journeys(&p.door, false).await.unwrap();
        assert_eq!(got["count"], 5);
        assert_eq!(
            got["items"],
            json!([{ "id": 0 }, { "id": 1 }, { "id": 2 }, { "id": 3 }, { "id": 4 }])
        );
        let seen = p.seen();
        assert_eq!(seen.len(), 4, "one sign-in and three pages");
        assert!(seen[0].ends_with(r#"{"grant_type":"client_credentials","client_id":"client","client_secret":"s3cret","account_id":510001234}"#));
        assert!(seen[1].starts_with(
            "GET /interaction/v1/interactions?$page=1&$pageSize=50&mostRecentVersionOnly=true "
        ));
        assert!(seen[1]
            .to_lowercase()
            .contains("authorization: bearer tok-1"));
        // The token is kept.
        automations(&p.door).await.unwrap();
        assert_eq!(
            p.seen().iter().filter(|r| r.contains("/v2/token")).count(),
            1
        );
    }

    #[tokio::test]
    async fn an_empty_list_is_one_request() {
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                token("t", ALL)
            } else {
                (200, r#"{"count":0}"#.into())
            }
        });
        assert_eq!(
            automations(&p.door).await.unwrap(),
            json!({ "items": [], "count": 0 })
        );
        assert_eq!(p.seen().len(), 2);
    }

    #[tokio::test]
    async fn a_token_that_is_over_is_renewed_once() {
        let p = Pretend::new(|r, nth| {
            if r.contains("/v2/token") {
                return token(if nth == 0 { "old" } else { "new" }, ALL);
            }
            if r.contains("Bearer old") {
                return (401, r#"{"message":"Not Authorized"}"#.into());
            }
            (200, r#"{"name":"Welcome"}"#.into())
        });
        let got = p.door.json(JOURNEY, get("/x".into())).await.unwrap();
        assert_eq!(got["name"], "Welcome");
        assert_eq!(p.seen().len(), 4);
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                token("never", ALL)
            } else {
                (401, r#"{"message":"Not Authorized: never"}"#.into())
            }
        });
        let why = message(p.door.json(JOURNEY, get("/x".into())).await.unwrap_err());
        assert!(why.contains("refused to show journeys"), "{why}");
        assert!(!why.contains("never"), "{why}");
        assert_eq!(p.seen().len(), 4);
    }

    #[tokio::test]
    async fn says_which_box_to_tick() {
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                token("t0ken", "journeys_read email_read")
            } else {
                (
                    403,
                    r#"{"message":"Insufficient Privileges","errorcode":20002}"#.into(),
                )
            }
        });
        let why = message(automations(&p.door).await.unwrap_err());
        assert!(why.contains("may not read automations"), "{why}");
        assert!(why.contains("tick Read under Automations"), "{why}");
        assert!(why.contains("Insufficient Privileges"), "{why}");
        let why = message(journeys(&p.door, true).await.unwrap_err());
        assert!(why.contains("no access to this business unit"), "{why}");
        let why = message(
            sends(
                &Pretend::new(|r, _| {
                    if r.contains("/v2/token") {
                        token("t", "journeys_read")
                    } else {
                        answered("Error: API Permission Failed", "")
                    }
                })
                .door,
                &["k".into()],
            )
            .await
            .unwrap_err(),
        );
        assert!(why.contains("tick Read under Email"), "{why}");
        assert_eq!(
            unread("journeys_read email_read"),
            ["Automations", "Data Extensions"]
        );
        assert!(unread("").is_empty());
    }

    #[tokio::test]
    async fn a_refused_sign_in_never_repeats_the_secret() {
        let p = Pretend::new(|_, _| {
            (
                401,
                r#"{"error":"invalid_client","error_description":"Invalid client ID or s3cret."}"#
                    .into(),
            )
        });
        let why = message(journeys(&p.door, false).await.unwrap_err());
        assert!(why.contains("Invalid client ID"), "{why}");
        assert!(!why.contains("s3cret"), "{why}");
    }

    #[tokio::test]
    async fn keeps_only_the_contact_that_was_asked() {
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                return token("t", ALL);
            }
            (200, json!({ "count": 3, "items": [{ "contactKey": "A-1" }, { "contactKey": "A-10" }, { "contactKey": "a-1" }] }).to_string())
        });
        let got = contact_history(&p.door, "A-1").await.unwrap();
        assert_eq!(
            got,
            json!({ "items": [{ "contactKey": "A-1" }], "more": false })
        );
        let asked = p.seen().pop().unwrap();
        assert!(asked.starts_with(
            "POST /interaction/v1/interactions/journeyhistory/search?$page=1&$pageSize=500 "
        ));
        assert!(asked.ends_with(r#"{"contactKeys":["A-1"]}"#));
    }

    #[tokio::test]
    async fn downloads_a_journeys_history() {
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                token("t", ALL)
            } else {
                (
                    200,
                    "TransactionTime,ContactKey\n2026-12-28T01:00:00Z,A-1\n".into(),
                )
            }
        });
        let r = history_request("d1", 1, chrono::Utc::now()).unwrap();
        let got = history(&p.door, r).await.unwrap();
        assert_eq!(got["cut"], false);
        assert!(got["csv"].as_str().unwrap().ends_with("A-1\n"));
        assert!(p.seen()[1].to_lowercase().contains("x-direct-pipe: true"));
    }

    #[tokio::test]
    async fn reads_soap_over_several_answers() {
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                return token("t&k", ALL);
            }
            let run = |n: u8| {
                format!("<Results xsi:type=\"AutomationInstance\"><PartnerKey xsi:nil=\"true\" /><Other><Name>inner</Name></Other><Name>Load &amp; go</Name><Status>{n}</Status><StatusMessage /></Results>")
            };
            if r.contains("<ContinueRequest>ab-12</ContinueRequest>") {
                answered("OK", &run(2))
            } else {
                answered("MoreDataAvailable", &run(1))
            }
        });
        let got = runs(&p.door, "a<b>&\"c\"").await.unwrap();
        assert_eq!(got["more"], false);
        assert_eq!(
            got["items"][0],
            json!({ "Name": "Load & go", "StartTime": "", "CompletedTime": "", "Status": "1", "StatusMessage": "" })
        );
        assert_eq!(got["items"][1]["Status"], "2");
        let first = &p.seen()[1];
        assert!(first.starts_with("POST /Service.asmx "));
        assert!(first.to_lowercase().contains("soapaction: retrieve"));
        assert!(!first.to_lowercase().contains("authorization:"));
        assert!(first.contains("<fueloauth xmlns=\"http://exacttarget.com\">t&amp;k</fueloauth>"));
        assert!(first.contains("<Value>a&lt;b&gt;&amp;&quot;c&quot;</Value>"));
    }

    #[tokio::test]
    async fn reads_the_results_of_emails_together() {
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                return token("t", ALL);
            }
            if r.contains("<ObjectType>TriggeredSendDefinition</ObjectType>") {
                return answered("Error: no", "");
            }
            answered("OK", "<Results xsi:type=\"TriggeredSendSummary\"><CustomerKey>18072</CustomerKey><Sent>0</Sent><Queued>78554</Queued></Results>")
        });
        let keys = check_sends(&["18072".into(), "a&b".into()]).unwrap();
        let got = sends(&p.door, &keys).await.unwrap();
        assert_eq!(got["items"][0]["Queued"], "78554");
        assert_eq!(got["items"][0]["Bounces"], "", "not said isn't zero");
        assert!(got["unread"].as_str().unwrap().contains("Error: no"));
        let asked = &p.seen()[1];
        assert!(asked.contains(
            "<SimpleOperator>IN</SimpleOperator><Value>18072</Value><Value>a&amp;b</Value>"
        ));
        sends(&p.door, &keys[..1]).await.unwrap();
        assert!(p
            .seen()
            .iter()
            .any(|r| r
                .contains("<SimpleOperator>equals</SimpleOperator><Value>18072</Value></Filter>")));
        assert!(check_sends(&["a\nb".into()]).is_err());
        assert!(check_sends(&vec!["k".into(); MOST_SENDS + 1]).is_err());
        assert_eq!(sends(&p.door, &[]).await.unwrap()["items"], json!([]));
    }

    #[tokio::test]
    async fn soap_that_never_ends_is_stopped_and_said() {
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                token("t", ALL)
            } else {
                answered("MoreDataAvailable", "<Results><Name>x</Name></Results>")
            }
        });
        let got = runs(&p.door, "k").await.unwrap();
        assert_eq!(got["more"], true);
        assert_eq!(got["items"].as_array().unwrap().len(), MOST_BATCHES);
    }

    #[tokio::test]
    async fn soap_errors_are_said() {
        let fault = |text: &str| {
            (500, envelope(&format!("<soap:Fault><faultcode>x</faultcode><faultstring>{text}</faultstring></soap:Fault>")))
        };
        // A token that's over is a fault here.
        let p = Pretend::new(move |r, nth| {
            if r.contains("/v2/token") {
                return token(if nth == 0 { "old" } else { "new" }, ALL);
            }
            if r.contains(">old<") {
                fault("Token Expired")
            } else {
                answered("Error: The Filter &lt;x&gt; is wrong", "")
            }
        });
        let why = message(runs(&p.door, "k").await.unwrap_err());
        assert!(why.contains("Error: The Filter <x> is wrong"), "{why}");
        assert_eq!(p.seen().len(), 4);
        assert!(matches!(read_soap("<html>no"), Err(Trouble::Status(_))));
    }

    #[test]
    fn reads_only_the_elements_right_inside() {
        let xml = "<a:One x=\"1\"><Name>in</Name></a:One><!-- no --><Two/><Name>out</Name>";
        assert_eq!(
            children(xml),
            [("One", "<Name>in</Name>"), ("Two", ""), ("Name", "out")]
        );
        assert!(children("</x><y").is_empty());
    }

    #[tokio::test]
    async fn reads_content_without_its_design() {
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                return token("t", ALL);
            }
            let first = r.contains(r#""page":1"#);
            let item = json!({ "id": if first { 1 } else { 2 }, "name": "Welcome", "thumbnail": { "x": 1 }, "views": { "html": { "content": "Hi", "modelVersion": 2, "slots": { "a": { "design": "<p>", "content": "%%=Now()=%%" } } } } });
            (200, json!({ "count": 2, "items": [item] }).to_string())
        });
        let got = code_content(&p.door, content_types("emails").unwrap())
            .await
            .unwrap();
        assert_eq!(
            got["items"][0],
            json!({ "id": 1, "name": "Welcome", "views": { "html": { "content": "Hi", "slots": { "a": { "content": "%%=Now()=%%" } } } } })
        );
        assert_eq!(got["items"][1]["id"], 2);
        assert!(p.seen()[1].starts_with("POST /asset/v1/content/assets/query "));
        assert!(p.seen()[1].contains(r#""value":[207,208,209,4,214]"#));
        assert!(content_types("../x").is_err());
        // Without the box ticked it says which one.
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                token("t", ALL)
            } else {
                (403, r#"{"message":"Insufficient privileges"}"#.into())
            }
        });
        let why = message(
            code_content(&p.door, content_types("pages").unwrap())
                .await
                .unwrap_err(),
        );
        assert!(
            why.contains("tick Read under Documents and Images"),
            "{why}"
        );
        let _ = code_activities(&p.door, true).await;
        assert!(p
            .seen()
            .last()
            .unwrap()
            .starts_with("GET /automation/v1/queries?$page=1&$pageSize=100 "));
    }
}
