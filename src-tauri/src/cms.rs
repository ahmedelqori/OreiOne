//! Pictures for the Marketing Content page. `api_send` carries text only, so the
//! bytes of a picture are read and sent here: from an org's content, from the web
//! as anyone would get it, and into another org as a draft.

use crate::commands::{get_sf, join_err, org_class, AppState, R};
use crate::direct::{call, Request};
use crate::net;
use crate::pardot::next_url;
use crate::sf::{self, Sf, SfError};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::Read;
use std::time::Duration;
use tauri::State;

/// The most a picture in Salesforce CMS can have.
const MOST: usize = 25 * 1024 * 1024;
/// The most the page shows: more isn't a picture for an email.
const MOST_SHOWN: usize = 8 * 1024 * 1024;
/// How long a picture may take to load.
const PICTURE: Duration = Duration::from_secs(20);
const CMS: &str = "/services/data/v68.0/connect/cms";

fn invalid(text: impl Into<String>) -> SfError {
    SfError::Invalid(text.into())
}

/// A content key or an API name: letters, digits and underscores.
fn check_key(key: &str) -> R<&str> {
    let ok = (1..=100).contains(&key.len())
        && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    ok.then_some(key)
        .ok_or_else(|| invalid("That isn't a content key."))
}

/// What kind of picture this is, from its first bytes: a name or a header can be wrong.
fn kind_of(b: &[u8]) -> Option<&'static str> {
    let start = String::from_utf8_lossy(&b[..b.len().min(1000)]).to_lowercase();
    if b.starts_with(b"\x89PNG") {
        Some("image/png")
    } else if b.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if b.starts_with(b"GIF8") {
        Some("image/gif")
    } else if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else if start.trim_start().starts_with('<') && start.contains("<svg") {
        Some("image/svg+xml")
    } else {
        None
    }
}

fn shown(bytes: &[u8]) -> R<String> {
    if bytes.len() > MOST_SHOWN {
        return Err(invalid("This picture is over 8 MB, too big to show here."));
    }
    let kind = kind_of(bytes).ok_or_else(|| invalid("This address doesn't give a picture."))?;
    Ok(format!("data:{kind};base64,{}", STANDARD.encode(bytes)))
}

/// A published picture. Each channel only has what's published there, so they're tried in turn.
async fn published(s: &Sf, target: &str, key: &str, channels: &[String]) -> R<Vec<u8>> {
    let key = check_key(key)?;
    for channel in channels.iter().take(20) {
        let r = Request {
            method: "GET".into(),
            path: format!(
                "{CMS}/delivery/channels/{}/media/{key}/content",
                check_key(channel)?
            ),
            ..Default::default()
        };
        let reply = call(s, target, r).await?;
        if reply.status == 200 && !reply.cut && kind_of(&reply.body).is_some() {
            return Ok(reply.body);
        }
    }
    Err(invalid(
        "Salesforce only gives out published pictures, and this one isn't in any of the org's channels. Publish it there first.",
    ))
}

/// A picture from the org's own content, for the preview.
#[tauri::command]
pub async fn content_picture(
    state: State<'_, AppState>,
    target: String,
    key: String,
    channels: Vec<String>,
) -> R<String> {
    let t = sf::check_target(&target)?;
    let s = get_sf(&state).await?;
    shown(&published(&s, &t, &key, &channels).await?)
}

/// An address on the web, not on this computer or its network.
pub(crate) fn check_web(address: &str) -> R<&str> {
    let host = address
        .strip_prefix("https://")
        .and_then(|r| r.split(['/', '?', '#']).next())
        .unwrap_or("");
    let last = host.rsplit('.').next().unwrap_or("");
    let ok = address.len() <= 4000
        && address.bytes().all(|b| b.is_ascii_graphic())
        && host.contains('.')
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".-".contains(c))
        && last.chars().all(|c| c.is_ascii_alphabetic())
        && !["local", "localhost", "internal", "lan", "home"].contains(&last);
    ok.then_some(address)
        .ok_or_else(|| invalid("Only files at an https:// address on the web are loaded."))
}

/// A picture or another file as anyone gets it: without a sign-in, so one that needs it fails here too.
/// Each redirect has to stay on the web too. One byte over `most` shows that there's more.
pub(crate) fn fetch(address: &str, most: usize, within: Duration) -> R<Vec<u8>> {
    let mut at = check_web(address)?.to_owned();
    let failed = |e: ureq::Error| {
        net::Site {
            name: "The file's site",
            host: "its address",
        }
        .failed("The file didn't load.", &e)
    };
    let agent = net::raw_agent(within);
    for _ in 0..6 {
        let mut answer = agent.get(&at).call().map_err(failed)?;
        if answer.status().is_redirection() {
            let to = answer.headers().get("location");
            let to = to
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| invalid("The file's address leads nowhere."))?;
            at = check_web(&next_url(&at, to))?.to_owned();
            continue;
        }
        if !answer.status().is_success() {
            return Err(invalid(match answer.status().as_u16() {
                code @ (404 | 410) => format!("Nothing is at this address any more ({code})."),
                code @ (401 | 403) => format!("The file's site doesn't let anybody in ({code})."),
                code => format!("The file's site answered {code}."),
            }));
        }
        let mut bytes = Vec::new();
        answer
            .body_mut()
            .as_reader()
            .take(most as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| failed(ureq::Error::Io(e)))?;
        return Ok(bytes);
    }
    Err(invalid("The file's address redirects too many times."))
}

#[tauri::command]
pub async fn web_picture(address: String) -> R<String> {
    tauri::async_runtime::spawn_blocking(move || shown(&fetch(&address, MOST_SHOWN, PICTURE)?))
        .await
        .map_err(join_err)?
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Upload {
    /// Where the picture is on the web. None: it's published content of the other org.
    #[serde(default)]
    address: Option<String>,
    /// The picture, and the channels of its org to look in.
    key: String,
    channels: Vec<String>,
    /// Where it goes: the variant it replaces, or else the workspace it's new in.
    variant: Option<String>,
    space: String,
    title: String,
    alt_text: String,
    api_name: String,
    file_name: String,
    confirmed: Option<String>,
}

/// A file's name for a part's header, where quotes and line breaks would end it.
pub(crate) fn plain_name(name: &str) -> String {
    let plain = |c: char| c.is_ascii_alphanumeric() || "._-".contains(c);
    name.chars()
        .map(|c| if plain(c) { c } else { '_' })
        .collect()
}

/// The two parts Salesforce wants: what the picture is, then its bytes.
fn form(u: &Upload, bytes: &[u8], boundary: &str) -> R<Vec<u8>> {
    let kind = kind_of(bytes).ok_or_else(|| invalid("That isn't a picture."))?;
    let mut about = json!({
        "title": u.title,
        "contentBody": { "altText": u.alt_text, "sfdc_cms:media": { "source": { "type": "file" } } },
    });
    if u.variant.is_none() {
        about["contentSpaceOrFolderId"] = json!(sf_id(&u.space, "0Zu")?);
        about["contentType"] = json!("sfdc_cms__image");
        // One from the web gets the key Salesforce gives it.
        if u.address.is_none() {
            about["contentKey"] = json!(check_key(&u.key)?);
        }
        about["apiName"] = json!(check_key(&u.api_name)?);
    }
    let name = plain_name(&u.file_name);
    let mut out = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"ManagedContentInputParam\"\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{about}\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"contentData\"; filename=\"{name}\"\r\nContent-Type: {kind}\r\n\r\n"
    )
    .into_bytes();
    out.extend_from_slice(bytes);
    out.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    Ok(out)
}

pub(crate) fn sf_id<'a>(id: &'a str, prefix: &str) -> R<&'a str> {
    let ok = matches!(id.len(), 15 | 18)
        && id.starts_with(prefix)
        && id.chars().all(|c| c.is_ascii_alphanumeric());
    ok.then_some(id)
        .ok_or_else(|| invalid("That isn't a Salesforce ID."))
}

/// Copies a published picture, or one from the web, into an org, as a draft. Production asks first.
#[tauri::command]
pub async fn content_upload(
    state: State<'_, AppState>,
    from: String,
    to: String,
    input: Upload,
) -> R<Value> {
    let (from, to) = (sf::check_target(&from)?, sf::check_target(&to)?);
    let (method, path) = match &input.variant {
        Some(v) => (
            "PUT",
            format!("{CMS}/contents/variants/{}", sf_id(v, "9Ps")?),
        ),
        None => ("POST", format!("{CMS}/contents")),
    };
    let s = get_sf(&state).await?;
    let org = org_class(&state, &s, &to).await?;
    if !org.allows(&to, input.confirmed.as_deref()) {
        let confirm = org.key(&to);
        return Err(SfError::Production { org, confirm });
    }
    let bytes = match input.address.clone() {
        Some(a) => tauri::async_runtime::spawn_blocking(move || fetch(&a, MOST, PICTURE))
            .await
            .map_err(join_err)??,
        None => published(&s, &from, &input.key, &input.channels).await?,
    };
    if bytes.len() > MOST {
        return Err(invalid("Salesforce takes pictures up to 25 MB."));
    }
    let boundary = boundary()?;
    let body = form(&input, &bytes, &boundary)?;
    send_form(&s, &to, method, path, &boundary, body).await
}

/// What stands between the parts of a form: nothing in them can be the same.
pub(crate) fn boundary() -> R<String> {
    let mut random = [0u8; 16];
    getrandom::fill(&mut random).map_err(|_| invalid("This computer gave no random number."))?;
    Ok(random.iter().map(|b| format!("{b:02x}")).collect())
}

/// Sends the parts, and gives Salesforce's answer or what it says is wrong.
pub(crate) async fn send_form(
    s: &Sf,
    target: &str,
    method: &str,
    path: String,
    boundary: &str,
    body: Vec<u8>,
) -> R<Value> {
    let kind = format!("multipart/form-data; boundary={boundary}");
    let request = Request {
        method: method.into(),
        path,
        headers: vec![("Content-Type".into(), kind)],
        body: Some(body),
    };
    let reply = call(s, target, request).await?;
    let answer = reply.json();
    if reply.status >= 300 {
        let first = answer.get(0).unwrap_or(&answer);
        // With its code, so that the window can tell what the org refuses from what's wrong with a file.
        return Err(SfError::Command {
            message: first["message"].as_str().map_or_else(
                || format!("Salesforce answered {} without saying why.", reply.status),
                str::to_owned,
            ),
            name: first["errorCode"].as_str().map(str::to_owned),
        });
    }
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n rest";

    fn upload(variant: Option<&str>) -> Upload {
        Upload {
            address: None,
            key: "MCACMELOGOACMELOGOACMELOGOAA".into(),
            channels: vec![],
            variant: variant.map(str::to_owned),
            space: "0Zu5j0000000001CAA".into(),
            title: "Acme \"spring\" logo".into(),
            alt_text: "Logo".into(),
            api_name: "Acme_logo".into(),
            file_name: "a\"\r\nb é.png".into(),
            confirmed: None,
        }
    }

    #[test]
    fn a_picture_is_known_by_its_bytes() {
        assert_eq!(kind_of(PNG), Some("image/png"));
        assert_eq!(kind_of(b"<svg xmlns='x'/>"), Some("image/svg+xml"));
        assert_eq!(kind_of(b"<html>Sign in</html>"), None);
        assert_eq!(kind_of(b""), None);
        assert!(shown(PNG).unwrap().starts_with("data:image/png;base64,"));
    }

    #[test]
    fn only_the_web_is_asked_for_pictures() {
        assert!(check_web("https://cdn.acme.example/a.png?x=1&y=2").is_ok());
        for bad in [
            "http://cdn.acme.example/a.png",
            "https://localhost/a.png",
            "https://127.0.0.1/a.png",
            "https://printer.local/a.png",
            "https://me@acme.example/a.png",
            "https://acme.example:8080/a.png",
            "https://acme.example/a b.png",
            "file:///etc/passwd",
        ] {
            assert!(check_web(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_new_picture_says_where_it_goes_and_a_replaced_one_does_not() {
        let new = form(&upload(None), PNG, "xx").unwrap();
        let text = String::from_utf8_lossy(&new).into_owned();
        assert!(text.contains("\"contentSpaceOrFolderId\":\"0Zu5j0000000001CAA\""));
        assert!(text.contains("\"apiName\":\"Acme_logo\""));
        assert!(text.contains("\"title\":\"Acme \\\"spring\\\" logo\""));
        assert!(text.contains("filename=\"a___b__.png\"\r\nContent-Type: image/png\r\n\r\n"));
        assert!(new.ends_with(b" rest\r\n--xx--\r\n"));
        let again = form(&upload(Some("9Ps5j0000000001CAA")), PNG, "xx").unwrap();
        assert!(!String::from_utf8_lossy(&again).contains("contentSpaceOrFolderId"));
        assert!(form(&upload(None), b"<html>", "xx").is_err());
        assert!(text.contains("contentKey"));
        let web = Upload {
            address: Some("https://go.acme.example/logo.png".into()),
            key: String::new(),
            ..upload(None)
        };
        let web = form(&web, PNG, "xx").unwrap();
        assert!(!String::from_utf8_lossy(&web).contains("contentKey"));
    }

    #[test]
    fn keys_and_ids_cannot_leave_their_place_in_the_address() {
        assert!(check_key("../../sobjects").is_err());
        assert!(check_key("").is_err());
        assert!(sf_id("9Ps5j0000000001CAA", "0Zu").is_err());
        assert!(sf_id("0Zu5j000000/001", "0Zu").is_err());
    }
}
