//! Requests that go straight to an org over HTTPS, without an `sf` process for
//! each. sf gives the org's address and its access token once; both stay here, in
//! memory, and are sent nowhere but to that org.
//!
//! Every request still passes the production lock (`Sf::may_reach`), also when
//! the token is already known.

use crate::access::{read_secret, Secret};
use crate::commands::{args, get_sf, join_err, org_class, AppState, QUICK, R};
use crate::net;
use crate::sf::{self, Sf, SfError};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Read;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::State;
use ureq::Agent;
use zeroize::Zeroizing;

/// How long a token is used before sf is asked again. A session that ends sooner answers 401.
const KEEP: Duration = Duration::from_secs(10 * 60);
const LIMIT: Duration = Duration::from_secs(120);
/// The most of an answer that's read.
const MOST: usize = 20 * 1024 * 1024;

fn invalid(text: impl Into<String>) -> SfError {
    SfError::Invalid(text.into())
}

#[derive(Clone)]
struct Session {
    /// `https://example.my.salesforce.com`
    base: String,
    token: Zeroizing<String>,
    since: Instant,
}

fn sessions() -> &'static Mutex<HashMap<String, Session>> {
    static V: OnceLock<Mutex<HashMap<String, Session>>> = OnceLock::new();
    V.get_or_init(Default::default)
}

/// After a sign-in, a sign-out or a new alias, a name can mean another org.
pub fn forget() {
    crate::quick::forget();
    if let Ok(mut all) = sessions().lock() {
        all.clear();
    }
}

/// A signed-in org for a test, at an address on this computer.
#[cfg(test)]
pub fn pretend(target: &str, base: &str) {
    let one = Session {
        base: base.into(),
        token: Zeroizing::new("token".into()),
        since: Instant::now(),
    };
    sessions().lock().unwrap().insert(target.into(), one);
}

fn agent() -> &'static Agent {
    static V: OnceLock<Agent> = OnceLock::new();
    V.get_or_init(|| net::raw_agent(LIMIT))
}

/// `https://host`, from the address sf keeps for a connection.
fn base_of(url: &str) -> Option<String> {
    let host = url.strip_prefix("https://")?.split('/').next()?;
    let ok = host.contains('.')
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".-".contains(c));
    ok.then(|| format!("https://{host}"))
}

async fn session(s: &Sf, target: &str, renew: bool) -> R<Session> {
    // One at a time for each org: requests that start together share one sign-in,
    // and when it fails, what went wrong.
    type Turn = Arc<tokio::sync::Mutex<Option<(Instant, String, Option<String>)>>>;
    static TURNS: OnceLock<Mutex<HashMap<String, Turn>>> = OnceLock::new();
    let started = Instant::now();
    let turn = TURNS
        .get_or_init(Default::default)
        .lock()
        .map_err(join_err)?
        .entry(target.to_owned())
        .or_default()
        .clone();
    let mut failed = turn.lock().await;
    let known = sessions()
        .lock()
        .map_err(join_err)?
        .get(target)
        .cloned()
        .filter(|k| k.since.elapsed() < KEEP && (!renew || k.since > started));
    if let Some(k) = known {
        return Ok(k);
    }
    if let Some((at, message, name)) = failed.as_ref() {
        if *at > started {
            return Err(SfError::Command {
                message: message.clone(),
                name: name.clone(),
            });
        }
    }
    let new = sign_in(s, target).await;
    *failed = match &new {
        Err(SfError::Command { message, name }) => {
            Some((Instant::now(), message.clone(), name.clone()))
        }
        _ => None,
    };
    let new = new?;
    sessions()
        .lock()
        .map_err(join_err)?
        .insert(target.to_owned(), new.clone());
    Ok(new)
}

async fn sign_in(s: &Sf, target: &str) -> R<Session> {
    let show = args(&["org", "display", "--target-org", target, "--json"]);
    let (token, shown) = tokio::join!(
        read_secret(s, target, Secret::Token),
        s.run_raw(&show, QUICK)
    );
    let (token, shown) = (token?.0, shown?);
    if !shown.ok {
        return Err(shown.error());
    }
    let base = shown
        .json
        .as_ref()
        .and_then(|v| v.pointer("/result/instanceUrl")?.as_str())
        .and_then(base_of)
        .ok_or_else(|| invalid("The Salesforce CLI didn't say where this org is."))?;
    Ok(Session {
        base,
        token,
        since: Instant::now(),
    })
}

#[derive(Debug, Clone, Default)]
pub struct Request {
    pub method: String,
    /// From the org's address on: `/services/data`.
    pub path: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<Vec<u8>>,
}

pub struct Reply {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
    /// Whether there was more than `MOST`.
    pub cut: bool,
    pub ms: u64,
}

impl Reply {
    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.body)
            .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&self.body).into_owned()))
    }
}

/// Sends one request to `base` with this token. Blocks.
pub fn send(base: &str, token: &str, r: &Request, name: &'static str) -> R<Reply> {
    let started = Instant::now();
    let failed = |e: ureq::Error| {
        net::Site {
            name,
            host: "this address",
        }
        .failed("The request didn't get an answer.", &e)
    };
    let mut b = ureq::http::Request::builder()
        .method(r.method.as_str())
        .uri(format!("{base}{}", r.path));
    if !token.is_empty() {
        b = b.header("Authorization", format!("Bearer {token}"));
    }
    for (k, v) in &r.headers {
        b = b.header(k, v);
    }
    let bad =
        |_| invalid("That address or one of the headers has characters a request can't have.");
    let sends = matches!(r.method.as_str(), "POST" | "PUT" | "PATCH") || r.body.is_some();
    let answer = if sends {
        let body = r.body.clone().unwrap_or_default();
        // A big file takes its time on a slow line: up to a second more for each 100 KB.
        let limit = LIMIT + Duration::from_secs(body.len() as u64 / 100_000);
        let request = agent()
            .configure_request(b.body(body).map_err(bad)?)
            .timeout_global(Some(limit))
            .build();
        agent().run(request)
    } else {
        agent().run(b.body(()).map_err(bad)?)
    };
    let mut answer = answer.map_err(failed)?;
    let mut body = Vec::new();
    answer
        .body_mut()
        .as_reader()
        .take(MOST as u64 + 1)
        .read_to_end(&mut body)
        .map_err(|e| failed(ureq::Error::Io(e)))?;
    let cut = body.len() > MOST;
    body.truncate(MOST);
    Ok(Reply {
        status: answer.status().as_u16(),
        headers: answer
            .headers()
            .iter()
            .map(|(k, v)| {
                (
                    k.as_str().to_owned(),
                    String::from_utf8_lossy(v.as_bytes()).into_owned(),
                )
            })
            .collect(),
        body,
        cut,
        ms: started.elapsed().as_millis() as u64,
    })
}

/// Sends a request to an org, signing in again once when its session is over.
pub async fn call(s: &Sf, target: &str, request: Request) -> R<Reply> {
    s.may_reach(target).await?;
    let mut now = session(s, target, false).await?;
    for again in [true, false] {
        let (one, r) = (now.clone(), request.clone());
        let reply = tauri::async_runtime::spawn_blocking(move || {
            send(&one.base, &one.token, &r, "The org")
        })
        .await
        .map_err(join_err)??;
        if reply.status != 401 || !again {
            return Ok(reply);
        }
        now = session(s, target, true).await?;
    }
    unreachable!()
}

/// Asks the org's Metadata API, which only speaks SOAP: `ask` is the call's XML,
/// already escaped. Returns the answer's text, or what Salesforce says is wrong.
/// The token goes in the message, so the message is made here and goes nowhere else.
pub async fn metadata(s: &Sf, target: &str, version: &str, ask: &str) -> R<Reply> {
    s.may_reach(target).await?;
    let mut now = session(s, target, false).await?;
    for again in [true, false] {
        let body = Zeroizing::new(format!(
            "<?xml version=\"1.0\" encoding=\"utf-8\"?><s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\"><s:Header><SessionHeader xmlns=\"http://soap.sforce.com/2006/04/metadata\"><sessionId>{}</sessionId></SessionHeader></s:Header><s:Body>{ask}</s:Body></s:Envelope>",
            crate::deploy::escape_xml(&now.token)
        ));
        let r = Request {
            method: "POST".into(),
            path: format!("/services/Soap/m/{version}"),
            headers: vec![
                ("Content-Type".into(), "text/xml; charset=UTF-8".into()),
                ("SOAPAction".into(), "\"\"".into()),
            ],
            body: Some(body.as_bytes().to_vec()),
        };
        let base = now.base.clone();
        let reply = tauri::async_runtime::spawn_blocking(move || send(&base, "", &r, "The org"))
            .await
            .map_err(join_err)??;
        if reply.status < 300 {
            return Ok(reply);
        }
        let text = String::from_utf8_lossy(&reply.body).into_owned();
        let said = |tag: &str| {
            let found = crate::deploy::tag_texts(&text, tag);
            found.first().map(|t| crate::deploy::unescape_xml(t))
        };
        let name = said("faultcode").map(|c| c.rsplit(':').next().unwrap_or("").to_owned());
        if !again || name.as_deref() != Some("INVALID_SESSION_ID") {
            return Err(SfError::Command {
                message: said("faultstring")
                    .unwrap_or_else(|| format!("Salesforce answered {}.", reply.status)),
                name,
            });
        }
        now = session(s, target, true).await?;
    }
    unreachable!()
}

/// The org's token, for a Salesforce service that takes it at an address of its own (Pardot).
/// It passes the production lock. `renew` asks for a new one.
pub async fn token(s: &Sf, target: &str, renew: bool) -> R<Zeroizing<String>> {
    s.may_reach(target).await?;
    Ok(session(s, target, renew).await?.token)
}

/// Swaps the org's token for one of Data Cloud's, which has an address of its own.
pub async fn data_cloud(s: &Sf, target: &str) -> R<(String, Zeroizing<String>)> {
    s.may_reach(target).await?;
    let now = session(s, target, false).await?;
    let form = format!(
        "grant_type=urn%3Asalesforce%3Agrant-type%3Aexternal%3Acdp&subject_token_type=urn%3Aietf%3Aparams%3Aoauth%3Atoken-type%3Aaccess_token&subject_token={}",
        crate::backup::encode(&now.token)
    );
    let r = Request {
        method: "POST".into(),
        path: "/services/a360/token".into(),
        headers: vec![(
            "Content-Type".into(),
            "application/x-www-form-urlencoded".into(),
        )],
        body: Some(form.into_bytes()),
    };
    let reply = tauri::async_runtime::spawn_blocking(move || send(&now.base, "", &r, "The org"))
        .await
        .map_err(join_err)??;
    let got = reply.json();
    let token = got["access_token"].as_str().map(str::to_owned);
    let base = got["instance_url"].as_str().and_then(|u| {
        base_of(&if u.starts_with("https://") {
            u.to_owned()
        } else {
            format!("https://{u}")
        })
    });
    match (token, base) {
        (Some(t), Some(b)) if reply.status < 300 => Ok((b, Zeroizing::new(t))),
        _ => {
            let why = got["error_description"].as_str().unwrap_or("").to_owned();
            Err(SfError::Command {
                message: format!(
                    "Data Cloud didn't accept this connection for sending data.{}{why} Sending needs a connection made with a Connected App that has the scopes “api” and “cdp_ingest_api”. The Salesforce CLI's own sign-in doesn't have the second.",
                    if why.is_empty() { "" } else { " It says: " }
                ),
                name: Some("NO_INGEST_SCOPE".into()),
            })
        }
    }
}

// ---------------------------------------------------------------------------
// The API page
// ---------------------------------------------------------------------------

const METHODS: [&str; 6] = ["GET", "POST", "PATCH", "PUT", "DELETE", "HEAD"];

/// A path in the org, with what an address can't have written as %XX.
pub fn check_path(path: &str) -> R<String> {
    let p = path.trim();
    if !p.starts_with('/') || p.starts_with("//") || p.contains('\\') || p.len() > 16_000 {
        return Err(invalid(
            "Start the address with /services/…: requests only go to this org.",
        ));
    }
    if p.chars().any(char::is_control) {
        return Err(invalid("The address has a line break in it."));
    }
    let mut out = String::new();
    for b in p.bytes() {
        if b.is_ascii_graphic() && !b"\"<>^`{|}#".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    Ok(out)
}

fn check_header(name: &str, value: &str) -> R<()> {
    let word = !name.is_empty()
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_".contains(c));
    if !word || value.chars().any(char::is_control) || value.len() > 8000 {
        return Err(invalid(format!(
            "“{name}” isn't a header that can be sent."
        )));
    }
    let taken = [
        "authorization",
        "host",
        "cookie",
        "content-length",
        "transfer-encoding",
        "connection",
    ];
    if taken.contains(&name.to_ascii_lowercase().as_str()) {
        return Err(invalid(format!(
            "OreiOne sets {name} itself. Remove that header."
        )));
    }
    Ok(())
}

/// Whether a request can change the org. A GET mostly can't, but anonymous Apex
/// is one, a class behind Apex REST does what it likes, and the method can be
/// overridden.
pub(crate) fn can_change(method: &str, path: &str, headers: &[(String, String)]) -> bool {
    // `%65xecuteAnonymous` is the same address.
    let p = percent_decoded(path).to_ascii_lowercase();
    !matches!(method, "GET" | "HEAD")
        || p.contains("executeanonymous")
        || p.contains("/apexrest")
        || p.contains("_httpmethod")
        || headers
            .iter()
            .any(|(k, _)| k.to_ascii_lowercase().contains("method-override"))
}

fn percent_decoded(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let hex = s
            .get(i + 1..i + 3)
            .filter(|_| b[i] == b'%')
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(hex.unwrap_or(b[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Input {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Option<String>,
    #[serde(default)]
    confirmed: Option<String>,
}

/// Sends what the API page has, to the org's own address only.
#[tauri::command]
pub async fn api_send(state: State<'_, AppState>, target: String, input: Input) -> R<Value> {
    let t = sf::check_target(&target)?;
    if !METHODS.contains(&input.method.as_str()) {
        return Err(invalid("That method isn't one Salesforce takes."));
    }
    let path = check_path(&input.path)?;
    for (k, v) in &input.headers {
        check_header(k, v)?;
    }
    let s = get_sf(&state).await?;
    if can_change(&input.method, &path, &input.headers) {
        let org = org_class(&state, &s, &t).await?;
        if !org.allows(&t, input.confirmed.as_deref()) {
            let confirm = org.key(&t);
            return Err(SfError::Production { org, confirm });
        }
    }
    let r = call(
        &s,
        &t,
        Request {
            method: input.method,
            path,
            headers: input.headers,
            body: input.body.map(String::into_bytes),
        },
    )
    .await?;
    let size = r.body.len();
    let text = String::from_utf8(r.body).ok().filter(|t| !t.contains('\0'));
    Ok(json!({
        "status": r.status,
        // A cookie can carry a session.
        "headers": r.headers.iter().filter(|(k, _)| k != "set-cookie").collect::<Vec<_>>(),
        "body": text,
        "size": size,
        "cut": r.cut,
        "ms": r.ms,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;

    #[test]
    fn only_the_org_gets_requests() {
        for p in [
            "https://evil.example/x",
            "//evil.example",
            "services/data",
            "/a\nb",
            "/a\\b",
        ] {
            assert!(check_path(p).is_err(), "{p}");
        }
        assert_eq!(
            check_path("/services/data/v68.0/query?q=SELECT Id FROM Account&x=é").unwrap(),
            "/services/data/v68.0/query?q=SELECT%20Id%20FROM%20Account&x=%C3%A9"
        );
        assert_eq!(
            base_of("https://a.my.salesforce.com/").unwrap(),
            "https://a.my.salesforce.com"
        );
        assert!(base_of("http://a.my.salesforce.com").is_none());
        assert!(base_of("https://a.com@evil.example").is_none());
        assert!(check_header("Authorization", "x").is_err());
        assert!(check_header("Sforce-Query-Options", "batchSize=200").is_ok());
        assert!(check_header("X-A", "a\r\nHost: b").is_err());
    }

    #[test]
    fn knows_what_can_change_an_org() {
        let none: [(String, String); 0] = [];
        assert!(!can_change("GET", "/services/data/v68.0/limits", &none));
        assert!(can_change(
            "DELETE",
            "/services/data/v68.0/sobjects/Account/1",
            &none
        ));
        assert!(can_change(
            "GET",
            "/services/data/v68.0/tooling/%65xecuteAnonymous/?anonymousBody=x",
            &none
        ));
        assert!(can_change("GET", "/services/apexrest/x", &none));
        assert!(can_change(
            "GET",
            "/x",
            &[("X-HTTP-Method-Override".into(), "PATCH".into())]
        ));
    }

    /// A pretend org on this computer, which answers what it's told to.
    #[test]
    fn sends_and_reads_an_answer_without_following_it_elsewhere() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        let served = std::thread::spawn(move || {
            let mut seen = Vec::new();
            for answer in [
                "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: 13\r\nConnection: close\r\n\r\n{\"a\":\"wrong\"}",
                "HTTP/1.1 302 Found\r\nLocation: https://evil.example/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            ] {
                let (mut c, _) = l.accept().unwrap();
                let mut buf = [0u8; 4096];
                let mut got = String::new();
                while !got.contains("\r\n\r\n") {
                    let n = c.read(&mut buf).unwrap();
                    if n == 0 { break; }
                    got.push_str(&String::from_utf8_lossy(&buf[..n]));
                }
                seen.push(got);
                c.write_all(answer.as_bytes()).unwrap();
            }
            seen
        });
        let r = Request {
            method: "PATCH".into(),
            path: "/x?y=1".into(),
            headers: vec![("X-A".into(), "b".into())],
            body: Some(b"{}".to_vec()),
        };
        let one = send(&base, "tok", &r, "The org").unwrap();
        assert_eq!((one.status, one.cut), (400, false));
        assert!(String::from_utf8_lossy(&one.body).starts_with("{\"a\":\"wrong\""));
        let two = send(
            &base,
            "tok",
            &Request {
                method: "GET".into(),
                path: "/".into(),
                ..Default::default()
            },
            "The org",
        )
        .unwrap();
        assert_eq!(two.status, 302);
        let seen = served.join().unwrap();
        let first = seen[0].to_lowercase();
        assert!(
            first.starts_with("patch /x?y=1")
                && first.contains("authorization: bearer tok")
                && first.contains("x-a: b")
        );
    }
}
