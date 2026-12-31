//! Reads a Pardot (Account Engagement) account: its API (version 5), the files it exported,
//! and whether an address found in it still answers. It uses the sign-in sf keeps for the
//! org, made with an app that has the `pardot_api` scope. Nothing here changes anything.

use crate::commands::{get_sf, join_err, AppState, R};
use crate::devtools::check_id;
use crate::direct::{self, Reply, Request};
use crate::net;
use crate::sf::{self, SfError};
use serde_json::{json, Value};
use std::time::Duration;
use tauri::State;

const LIVE: &str = "https://pi.pardot.com";
/// Sandboxes and developer orgs.
const DEMO: &str = "https://pi.demo.pardot.com";
/// Pardot's code for a token it doesn't take, whatever the status.
const BAD_TOKEN: i64 = 184;
const MOST_FILE: u64 = 60_000_000;
const HOPS: usize = 5;

fn invalid(text: impl Into<String>) -> SfError {
    SfError::Invalid(text.into())
}

/// Only version 5, and only what a query is made of.
fn check_path(path: &str) -> R<String> {
    let ok = path.starts_with("/api/v5/")
        && path.len() <= 8000
        && !path.contains("..")
        && !path.contains("//")
        && path
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"/-_.,=&?%:+".contains(&b));
    ok.then(|| path.to_owned())
        .ok_or_else(|| invalid("That isn't a request to Pardot's API."))
}

fn get(base: &str, token: &str, unit: &str, path: &str) -> R<Reply> {
    let r = Request {
        method: "GET".into(),
        path: path.to_owned(),
        headers: vec![
            ("Pardot-Business-Unit-Id".into(), unit.to_owned()),
            ("Accept".into(), "application/json".into()),
            // Without it Pardot doesn't say how many calls were made today.
            ("X-Return-Api-Usage".into(), "1".into()),
        ],
        body: None,
    };
    direct::send(base, token, &r, "Pardot")
}

fn refused(r: &Reply) -> bool {
    r.status == 401 || (r.status >= 400 && r.json()["code"].as_i64() == Some(BAD_TOKEN))
}

/// One GET. The answer comes back whatever its status: the window reads what it says.
#[tauri::command]
pub async fn pardot_get(
    state: State<'_, AppState>,
    target: String,
    unit: String,
    demo: bool,
    path: String,
) -> R<Value> {
    let t = sf::check_target(&target)?;
    let unit = check_id(&unit, "0Uv", "Pardot business unit")?;
    let path = check_path(&path)?;
    let base = if demo { DEMO } else { LIVE };
    let s = get_sf(&state).await?;
    let mut token = direct::token(&s, &t, false).await?;
    let mut renewed = false;
    loop {
        let (now, unit, path) = (token.clone(), unit.clone(), path.clone());
        let reply = tauri::async_runtime::spawn_blocking(move || get(base, &now, &unit, &path))
            .await
            .map_err(join_err)??;
        if refused(&reply) && !renewed {
            renewed = true;
            token = direct::token(&s, &t, true).await?;
            continue;
        }
        let header = |name: &str| {
            reply
                .headers
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case(name))
                .map(|(_, v)| v.clone())
        };
        return Ok(json!({
            "status": reply.status,
            "body": if reply.cut { Value::Null } else { reply.json() },
            "cut": reply.cut,
            "usage": header("x-api-usage"),
        }));
    }
}

/// The text of an exported or saved file dropped on the window.
#[tauri::command(async)]
pub fn pardot_file(path: String) -> R<Value> {
    let p = std::path::Path::new(&path);
    let kind = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !p.is_absolute() || !["csv", "json"].contains(&kind.as_str()) {
        return Err(invalid("Drop CSV files, or a reading saved here (JSON)."));
    }
    if std::fs::metadata(p)?.len() > MOST_FILE {
        return Err(invalid("That file is too big to read here."));
    }
    let text = String::from_utf8_lossy(&std::fs::read(p)?).into_owned();
    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
    Ok(json!({ "name": name, "text": text }))
}

/// A public site's address, never something on this computer or its network.
fn check_public(url: &str) -> R<String> {
    let no = || invalid("Only a public web address can be tried.");
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
        .ok_or_else(no)?;
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    let end = host.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let ok = url.len() <= 4000
        && !url.chars().any(|c| c.is_control() || c.is_whitespace())
        && host.contains('.')
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".-".contains(c))
        && end.chars().any(|c| c.is_ascii_alphabetic())
        && !["localhost", "local", "internal", "lan", "home", "corp"].contains(&end.as_str());
    ok.then(|| url.split('#').next().unwrap_or(url).to_owned())
        .ok_or_else(no)
}

/// Where a redirect goes, from the address that gave it.
pub(crate) fn next_url(from: &str, to: &str) -> String {
    if to.starts_with("http://") || to.starts_with("https://") {
        return to.to_owned();
    }
    let start = from.find("://").map_or(0, |i| i + 3);
    let host_end = from[start..].find('/').map_or(from.len(), |i| start + i);
    if to.starts_with("//") {
        format!("{}{to}", &from[..start - 2])
    } else if to.starts_with('/') {
        format!("{}{to}", &from[..host_end])
    } else {
        let folder = from.rfind('/').filter(|i| *i >= host_end);
        format!("{}/{to}", &from[..folder.unwrap_or(host_end)])
    }
}

/// Asks for an address's first lines, without a token, and follows its redirects.
/// Gives its last status, or 0 and why when nothing answered.
fn try_link(url: &str) -> R<Value> {
    let agent = net::raw_agent(Duration::from_secs(20));
    let mut at = check_public(url)?;
    for _ in 0..=HOPS {
        let mut answer = None;
        // Some sites don't answer HEAD.
        for method in ["HEAD", "GET"] {
            let r = ureq::http::Request::builder()
                .method(method)
                .uri(&at)
                .body(())
                .map_err(|_| invalid("That address has characters it can't have."))?;
            answer = match agent.run(r) {
                Ok(a) => Some(a),
                Err(e) => return Ok(json!({ "status": 0, "why": e.to_string() })),
            };
            if answer.as_ref().is_some_and(|a| a.status().as_u16() < 400) {
                break;
            }
        }
        let Some(a) = answer else { break };
        let to = a.headers().get("location").and_then(|v| v.to_str().ok());
        match to {
            Some(to) if a.status().is_redirection() => at = check_public(&next_url(&at, to))?,
            _ => return Ok(json!({ "status": a.status().as_u16(), "why": null })),
        }
    }
    Ok(json!({ "status": 0, "why": "It redirects too many times." }))
}

#[tauri::command]
pub async fn pardot_link(url: String) -> R<Value> {
    tauri::async_runtime::spawn_blocking(move || try_link(&url))
        .await
        .map_err(join_err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn asks_only_version_5() {
        assert!(check_path("/api/v5/objects/forms?fields=id,name&orderBy=id%20DESC").is_ok());
        assert!(check_path("/api/v5/imports?fields=id").is_ok());
        for bad in [
            "/api/v4/forms",
            "https://evil.example/api/v5/",
            "/api/v5/../v4",
            "/api/v5//x",
            "/api/v5/objects/forms?a=b#c",
            "/api/v5/objects/forms\r\nHost: x",
            "/api/v5/objects@evil.example",
        ] {
            assert!(check_path(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn sends_the_unit_and_the_token_and_follows_nothing() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        let served = std::thread::spawn(move || {
            let mut seen = String::new();
            for answer in [
                // As in “Pagination” and “Response headers” of the documentation.
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nx-api-usage: 312/25000\r\nContent-Length: 34\r\nConnection: close\r\n\r\n{\"nextPageToken\":null,\"values\":[]}",
                "HTTP/1.1 302 Found\r\nLocation: https://evil.example/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                "HTTP/1.1 400 Bad Request\r\nContent-Length: 34\r\nConnection: close\r\n\r\n{\"code\":184,\"message\":\"malformed\"}",
            ] {
                let (mut c, _) = l.accept().unwrap();
                let mut buf = [0u8; 4096];
                let n = c.read(&mut buf).unwrap();
                seen.push_str(&String::from_utf8_lossy(&buf[..n]));
                c.write_all(answer.as_bytes()).unwrap();
            }
            seen.to_ascii_lowercase()
        });
        let ask = || get(&base, "tok", "0UvB00000000001", "/api/v5/objects/forms").unwrap();
        let one = ask();
        assert_eq!(one.status, 200);
        assert!(one.json()["values"].as_array().unwrap().is_empty());
        assert!(!refused(&one));
        assert_eq!(ask().status, 302);
        assert!(refused(&ask()));
        let seen = served.join().unwrap();
        assert!(seen.contains("get /api/v5/objects/forms http/1.1"));
        assert!(seen.contains("pardot-business-unit-id: 0uvb00000000001"));
        assert!(seen.contains("authorization: bearer tok"));
        assert!(seen.contains("x-return-api-usage: 1"));
    }

    #[test]
    fn tries_only_public_addresses() {
        assert!(check_public("https://www.acme.example/a?b=c").is_ok());
        for bad in [
            "http://localhost/x",
            "http://127.0.0.1/",
            "http://[::1]/",
            "http://printer.local/",
            "http://router/",
            "https://a@b.example/",
            "https://acme.example:8080/",
            "file:///etc/hosts",
        ] {
            assert!(check_public(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn follows_redirects_by_their_address() {
        let from = "https://a.example/x/y?z=1";
        assert_eq!(next_url(from, "/b"), "https://a.example/b");
        assert_eq!(next_url(from, "c"), "https://a.example/x/c");
        assert_eq!(next_url(from, "//b.example/"), "https://b.example/");
        assert_eq!(next_url(from, "http://c.example"), "http://c.example");
        assert_eq!(next_url("https://a.example", "/b"), "https://a.example/b");
    }

    #[test]
    fn reads_only_the_files_it_knows() {
        assert!(pardot_file("/etc/hosts".into()).is_err());
        assert!(pardot_file("lists.csv".into()).is_err());
    }
}
