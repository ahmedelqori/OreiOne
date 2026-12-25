//! Finds one event in the logs of MuleSoft apps on CloudHub 2.0 and Runtime
//! Fabric. It only reads. It signs in with a Connected App the person made in
//! Anypoint Platform; its secret is kept in the Mac's Keychain and is never sent
//! back to the window. The addresses are the ones MuleSoft's own anypoint-cli uses.

use crate::backup::encode;
use crate::commands::{join_err, R};
use crate::direct::{send, Reply, Request};
use crate::sf::SfError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::task::JoinSet;
use zeroize::Zeroizing;

/// Logs read at a time.
const READING: usize = 4;
const MOST_APPS: usize = 20;
/// Lines shown for one app.
const MOST_LINES: usize = 40;
const NAME: &str = "Anypoint Platform";

fn invalid(text: impl Into<String>) -> SfError {
    SfError::Invalid(text.into())
}

#[derive(Clone, Serialize, Deserialize)]
pub struct SignIn {
    region: String,
    id: String,
    secret: String,
}

fn base(region: &str) -> R<&'static str> {
    Ok(match region {
        "us" => "https://anypoint.mulesoft.com",
        "eu" => "https://eu1.anypoint.mulesoft.com",
        "gov" => "https://gov.anypoint.mulesoft.com",
        _ => return Err(invalid("Pick where your Anypoint organization is.")),
    })
}

#[cfg(target_os = "macos")]
mod keychain {
    use super::{invalid, SignIn, R};
    use security_framework::passwords as p;
    const SERVICE: &str = "com.mdivo.sf.anypoint";
    const ACCOUNT: &str = "connected-app";
    pub fn read() -> Option<SignIn> {
        serde_json::from_slice(&p::get_generic_password(SERVICE, ACCOUNT).ok()?).ok()
    }
    pub fn write(s: &SignIn) -> R<()> {
        let text = serde_json::to_vec(s).map_err(crate::commands::join_err)?;
        p::set_generic_password(SERVICE, ACCOUNT, &text)
            .map_err(|e| invalid(format!("The Keychain didn't save it: {e}")))
    }
    pub fn remove() {
        let _ = p::delete_generic_password(SERVICE, ACCOUNT);
    }
}
#[cfg(not(target_os = "macos"))]
mod keychain {
    use super::{invalid, SignIn, R};
    pub fn read() -> Option<SignIn> {
        None
    }
    pub fn write(_: &SignIn) -> R<()> {
        Err(invalid("Signing in to Anypoint needs a Mac."))
    }
    pub fn remove() {}
}

async fn ask(base: &'static str, token: &str, request: Request) -> R<Reply> {
    let token = Zeroizing::new(token.to_owned());
    tauri::async_runtime::spawn_blocking(move || send(base, &token, &request, NAME))
        .await
        .map_err(join_err)?
}

async fn get(base: &'static str, token: &str, path: String) -> R<Reply> {
    let r = Request {
        method: "GET".into(),
        path,
        ..Default::default()
    };
    let got = ask(base, token, r).await?;
    if got.status < 300 {
        return Ok(got);
    }
    let said = got.json();
    let why = said["message"].as_str().unwrap_or("");
    Err(SfError::Command {
        message: match got.status {
            401 | 403 => {
                format!("Anypoint Platform refused: this Connected App may not read that. {why}")
            }
            n => format!("Anypoint Platform answered with HTTP status {n}. {why}"),
        }
        .trim()
        .to_owned(),
        name: None,
    })
}

async fn token(s: &SignIn) -> R<(&'static str, Zeroizing<String>)> {
    let base = base(&s.region)?;
    let body =
        json!({ "client_id": s.id, "client_secret": s.secret, "grant_type": "client_credentials" });
    let r = Request {
        method: "POST".into(),
        path: "/accounts/api/v2/oauth2/token".into(),
        headers: vec![("Content-Type".into(), "application/json".into())],
        body: Some(body.to_string().into_bytes()),
    };
    let got = ask(base, "", r).await?;
    match got.json()["access_token"].as_str() {
        Some(t) if got.status < 300 => Ok((base, Zeroizing::new(t.to_owned()))),
        _ => Err(invalid(
            "Anypoint Platform didn't accept that ID and secret. Check them, and where your organization is.",
        )),
    }
}

async fn signed_in() -> R<(&'static str, Zeroizing<String>)> {
    let s = keychain::read().ok_or_else(|| invalid("Sign in to Anypoint Platform first."))?;
    token(&s).await
}

#[tauri::command(async)]
pub fn mule_signed_in() -> bool {
    keychain::read().is_some()
}

/// Tries the Connected App, and keeps it when it works.
#[tauri::command]
pub async fn mule_sign_in(region: String, id: String, secret: String) -> R<()> {
    let s = SignIn {
        region,
        id: id.trim().into(),
        secret: secret.trim().into(),
    };
    if s.id.is_empty() || s.secret.is_empty() {
        return Err(invalid("Type the Connected App's ID and secret."));
    }
    token(&s).await?;
    keychain::write(&s)
}

#[tauri::command(async)]
pub fn mule_sign_out() {
    keychain::remove();
}

fn check(id: &str) -> R<&str> {
    let ok = !id.is_empty()
        && id.len() <= 80
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    ok.then_some(id)
        .ok_or_else(|| invalid("That isn't an Anypoint ID."))
}

/// The environments this Connected App can see, each with its organization.
#[tauri::command]
pub async fn mule_environments() -> R<Vec<Value>> {
    let (base, token) = signed_in().await?;
    let me = get(base, &token, "/accounts/api/me".into()).await?.json();
    // A Connected App acting on its own has a client, a person has a user.
    let org = [
        "/client/org_id",
        "/user/organization/id",
        "/user/organizationId",
    ]
    .iter()
    .find_map(|p| me.pointer(p)?.as_str())
    .ok_or_else(|| {
        invalid("Anypoint Platform didn't say which organization this Connected App is in.")
    })?
    .to_owned();
    let path = format!("/accounts/api/organizations/{}/environments", check(&org)?);
    let got = get(base, &token, path).await?.json();
    Ok(got["data"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|e| json!({ "org": org, "id": e["id"], "name": e["name"] }))
        .collect())
}

fn apps_path(org: &str, env: &str) -> R<String> {
    Ok(format!(
        "/amc/application-manager/api/v2/organizations/{}/environments/{}/deployments",
        check(org)?,
        check(env)?
    ))
}

#[tauri::command]
pub async fn mule_apps(org: String, env: String) -> R<Vec<Value>> {
    let path = apps_path(&org, &env)?;
    let (base, token) = signed_in().await?;
    let got = get(base, &token, path).await?.json();
    Ok(got["items"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|a| json!({ "id": a["id"], "name": a["name"] }))
        .collect())
}

/// The lines about one event, and the ones a line of it goes on for.
fn lines_with(log: &str, needle: &str) -> Vec<String> {
    let dated =
        |l: &str| l.as_bytes().first().is_some_and(u8::is_ascii_digit) || l.starts_with('[');
    let mut out: Vec<String> = Vec::new();
    let mut entry = String::new();
    // An entry can go on over several lines: a payload, or an error's details.
    for l in log.lines().chain(["0"]) {
        if dated(l) {
            if entry.contains(needle) {
                out.push(entry.chars().take(2000).collect());
            }
            entry.clear();
        } else if !entry.is_empty() {
            entry.push('\n');
        }
        if entry.len() < 20_000 {
            entry.push_str(l);
        }
    }
    let extra = out.len().saturating_sub(MOST_LINES);
    out.split_off(extra)
}

/// Looks for `text` in the current logs of these apps. An app whose log can't be read says why.
#[tauri::command]
pub async fn mule_find(
    org: String,
    env: String,
    apps: Vec<(String, String)>,
    text: String,
) -> R<Vec<Value>> {
    let text = text.trim().to_owned();
    if text.len() < 4 || text.len() > 200 {
        return Err(invalid("Type 4 to 200 characters to look for."));
    }
    if apps.is_empty() || apps.len() > MOST_APPS {
        return Err(invalid(format!("Pick 1 to {MOST_APPS} apps.")));
    }
    let root = apps_path(&org, &env)?;
    let (base, token) = signed_in().await?;
    let mut left = apps.into_iter().enumerate();
    let mut running = JoinSet::new();
    let mut out = Vec::new();
    loop {
        while running.len() < READING {
            let Some((i, (id, name))) = left.next() else {
                break;
            };
            let app = format!("{root}/{}", check(&id)?);
            let (token, text) = (token.clone(), text.clone());
            running.spawn(async move {
                let read = async {
                    let info = get(base, &token, app.clone()).await?.json();
                    let spec = ["desiredVersion", "lastSuccessfulVersion"]
                        .iter()
                        .find_map(|k| info[k].as_str())
                        .ok_or_else(|| invalid("It has no running version."))?;
                    let path = format!("{app}/specs/{}/logs/file", encode(spec));
                    let log = get(base, &token, path).await?;
                    Ok::<_, SfError>((
                        lines_with(&String::from_utf8_lossy(&log.body), &text),
                        log.cut,
                    ))
                };
                let v = match read.await {
                    Ok((lines, cut)) => {
                        json!({ "app": name, "lines": lines, "cut": cut, "error": null })
                    }
                    Err(e) => {
                        json!({ "app": name, "lines": [], "cut": false, "error": e.to_string() })
                    }
                };
                (i, v)
            });
        }
        let Some(done) = running.join_next().await else {
            break;
        };
        out.push(done.map_err(join_err)?);
    }
    out.sort_by_key(|(i, _)| *i);
    Ok(out.into_iter().map(|(_, v)| v).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_an_events_entries_whole() {
        let log = "2026-12-25T10:00:00 INFO event: abc-1 start\n2026-12-25T10:00:01 ERROR event: abc-1\nPayload:\n  {\"id\": 1}\n2026-12-25T10:00:02 INFO event: zzz\n";
        let got = lines_with(log, "abc-1");
        assert_eq!(got.len(), 2);
        assert!(got[1].ends_with("{\"id\": 1}"));
        assert_eq!(
            lines_with("2026 x\n  deep abc-1", "abc-1"),
            ["2026 x\n  deep abc-1"]
        );
        assert!(lines_with(log, "nothing").is_empty());
        let long = "2026 a\n".repeat(100);
        assert_eq!(lines_with(&long, "a").len(), MOST_LINES);
    }

    #[test]
    fn asks_only_anypoint() {
        assert!(base("https://evil.example").is_err());
        assert!(apps_path("a/../b", "c").is_err());
    }
}
