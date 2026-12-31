//! Documents for Salesforce Files. `api_send` carries text only, so their bytes
//! are read and sent here: from the web, as anyone gets them (a document that
//! leaves Pardot), or from the file the person picked on this Mac (a new version
//! of one that's there already). Public links are made by the window, not here.

use crate::cms::{boundary, fetch, plain_name, send_form, sf_id};
use crate::commands::{get_sf, join_err, org_class, AppState, R};
use crate::sf::{self, SfError};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, State};

const MB: usize = 1024 * 1024;
/// The most a file in Pardot has. Salesforce takes 2 GB this way.
const MOST_WEB: usize = 50 * MB;
/// shortcut: a file is whole in memory while it's sent, so a bigger one is for Salesforce's own page.
const MOST_PICKED: usize = 100 * MB;
/// How long a document may take to load.
const LOADING: Duration = Duration::from_secs(5 * 60);

/// The file the person picked last. Only that one is ever read, whatever the window asks for.
static PICKED: Mutex<Option<PathBuf>> = Mutex::new(None);

fn invalid(text: impl Into<String>) -> SfError {
    SfError::Invalid(text.into())
}

#[derive(Debug, Serialize)]
pub struct Picked {
    path: String,
    name: String,
    size: u64,
}

/// The system's file picker, for any file. None when cancelled.
#[tauri::command]
pub async fn org_file_pick(app: AppHandle, window: tauri::WebviewWindow) -> R<Option<Picked>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let picking = rfd::AsyncFileDialog::new()
            .set_title("Choose the new version")
            .set_parent(&window)
            .pick_file();
        std::thread::spawn(move || {
            let picked = tauri::async_runtime::block_on(picking);
            let _ = tx.send(picked.map(|h| h.path().to_path_buf()));
        });
    })
    .map_err(join_err)?;
    rx.await.map_err(join_err)?.map(|p| keep(&p)).transpose()
}

fn keep(path: &Path) -> R<Picked> {
    let about = std::fs::metadata(path)?;
    if !about.is_file() {
        return Err(invalid("That isn't a file."));
    }
    if about.len() > MOST_PICKED as u64 {
        return Err(invalid(
            "That file is over 100 MB, more than OreiOne sends. Add it as a new version in Salesforce itself: the link stays.",
        ));
    }
    *PICKED.lock().map_err(join_err)? = Some(path.to_owned());
    let name = path.file_name().unwrap_or_default();
    Ok(Picked {
        path: path.to_string_lossy().into_owned(),
        name: name.to_string_lossy().into_owned(),
        size: about.len(),
    })
}

fn read_picked(path: &str) -> R<Vec<u8>> {
    let picked = PICKED.lock().map_err(join_err)?.clone();
    let path = picked
        .filter(|p| p.to_string_lossy() == path)
        .ok_or_else(|| invalid("Choose the file again."))?;
    // It may have changed since.
    keep(&path)?;
    Ok(std::fs::read(path)?)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Upload {
    /// Where the file is on the web. None: it's the one that was picked.
    address: Option<String>,
    path: Option<String>,
    /// The file this is a new version of. None: it's a new one.
    document: Option<String>,
    /// The library a new one goes into. None: the person's own files.
    library: Option<String>,
    title: String,
    /// With its ending, which gives the file its type.
    file_name: String,
    description: String,
    /// The org's own fields, by API name, and the record type.
    fields: Map<String, Value>,
    confirmed: Option<String>,
}

/// Why this isn't the file its name promises, from its first bytes. Signed out or
/// deleted, a site often answers with a page, and says that all is well.
fn wrong(bytes: &[u8], name: &str, web: bool) -> Option<&'static str> {
    let ending = name.rsplit('.').next().unwrap_or("").to_lowercase();
    let start = &bytes[..bytes.len().min(1024)];
    let text = String::from_utf8_lossy(start).to_lowercase();
    let text = text.trim_start_matches('\u{feff}').trim_start();
    let page = text.starts_with('<')
        && ["<!doctype html", "<html", "<head", "<body", "<script"]
            .iter()
            .any(|tag| text.contains(tag));
    // A page from the web can't be told from a sign-in page, whatever its name.
    let may = !web && matches!(ending.as_str(), "html" | "htm" | "xhtml" | "xml");
    if bytes.is_empty() {
        Some("The file is empty.")
    } else if page && !may && ending != "svg" {
        Some(if web {
            "This address gives a web page, not the file. The file may be deleted there, or only for people who sign in."
        } else {
            "This is a web page, whatever its name says."
        })
    } else if ending == "pdf" && !start.windows(5).any(|w| w == b"%PDF-") {
        Some("Its name says PDF, but it isn't one.")
    } else if matches!(ending.as_str(), "docx" | "xlsx" | "pptx" | "zip")
        // One with a password is packed the old way.
        && !(start.starts_with(b"PK") || start.starts_with(b"\xd0\xcf\x11\xe0"))
    {
        Some("What's in it doesn't go with the end of its name.")
    } else {
        None
    }
}

/// The two parts Salesforce wants: what the file is, then its bytes.
fn form(u: &Upload, bytes: &[u8], boundary: &str) -> R<Vec<u8>> {
    let mut about = Map::new();
    for (name, value) in &u.fields {
        let own = name.ends_with("__c")
            && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
            && !(value.is_object() || value.is_array());
        let kind = name == "RecordTypeId" && sf_id(value.as_str().unwrap_or(""), "012").is_ok();
        if !own && !kind {
            return Err(invalid("Only the org's own fields can go with a file."));
        }
        about.insert(name.clone(), value.clone());
    }
    about.insert("Title".into(), json!(u.title));
    about.insert("PathOnClient".into(), json!(u.file_name));
    if !u.description.is_empty() {
        about.insert("Description".into(), json!(u.description));
    }
    match (&u.document, &u.library) {
        (Some(id), None) => about.insert("ContentDocumentId".into(), json!(sf_id(id, "069")?)),
        (None, Some(id)) => about.insert("FirstPublishLocationId".into(), json!(sf_id(id, "058")?)),
        (None, None) => None,
        _ => return Err(invalid("A new version stays where its file is.")),
    };
    let mut out = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"entity_content\"\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{}\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"VersionData\"; filename=\"{}\"\r\nContent-Type: application/octet-stream\r\n\r\n",
        Value::Object(about),
        plain_name(&u.file_name)
    )
    .into_bytes();
    out.extend_from_slice(bytes);
    out.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    Ok(out)
}

/// Makes a file in the org, or a new version of one. Gives the version's ID. Production asks first.
#[tauri::command]
pub async fn org_file_upload(
    state: State<'_, AppState>,
    target: String,
    input: Upload,
) -> R<String> {
    let t = sf::check_target(&target)?;
    let s = get_sf(&state).await?;
    let org = org_class(&state, &s, &t).await?;
    if !org.allows(&t, input.confirmed.as_deref()) {
        let confirm = org.key(&t);
        return Err(SfError::Production { org, confirm });
    }
    let boundary = boundary()?;
    let line = boundary.clone();
    let body = tauri::async_runtime::spawn_blocking(move || {
        let (bytes, web) = match (&input.address, &input.path) {
            (Some(a), None) => (fetch(a, MOST_WEB, LOADING)?, true),
            (None, Some(p)) => (read_picked(p)?, false),
            _ => return Err(invalid("Choose one file.")),
        };
        if web && bytes.len() > MOST_WEB {
            return Err(invalid("The file is over 50 MB, more than Pardot gives."));
        }
        match wrong(&bytes, &input.file_name, web) {
            Some(why) => Err(invalid(why)),
            None => form(&input, &bytes, &line),
        }
    })
    .await
    .map_err(join_err)??;
    let path = "/services/data/v68.0/sobjects/ContentVersion".to_owned();
    let made = send_form(&s, &t, "POST", path, &boundary, body).await?;
    let id = made["id"].as_str().unwrap_or("");
    Ok(sf_id(id, "068")?.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    const PDF: &[u8] = b"%PDF-1.7 sample";

    fn upload() -> Upload {
        Upload {
            address: Some("https://go.acme.example/l/1/2024/brochure.pdf".into()),
            path: None,
            document: None,
            library: Some("0585j0000000001AAA".into()),
            title: "Brochure \"spring\" été".into(),
            file_name: "Brochure été.pdf".into(),
            description: String::new(),
            fields: Map::new(),
            confirmed: None,
        }
    }
    fn text(u: &Upload) -> String {
        String::from_utf8_lossy(&form(u, PDF, "xx").unwrap()).into_owned()
    }

    #[test]
    fn a_page_is_never_taken_for_the_document() {
        let page = b"\n<!DOCTYPE html><html><title>Sign in</title></html>";
        for name in ["brochure.pdf", "film.mp4", "list.xls", "page.html", "x"] {
            assert!(wrong(page, name, true).unwrap().contains("web page"));
        }
        assert!(wrong(b"<?xml version='1.0'?><html>", "a.docx", true).is_some());
        assert!(wrong(page, "brochure.pdf", false).is_some());
        assert_eq!(wrong(page, "page.html", false), None);
        assert_eq!(wrong(b"<svg><script/></svg>", "logo.svg", true), None);
    }

    #[test]
    fn first_bytes_have_to_go_with_the_name() {
        assert_eq!(wrong(PDF, "Brochure.PDF", true), None);
        assert_eq!(wrong(b"\0\0junk\n%PDF-1.4", "a.pdf", true), None);
        assert_eq!(wrong(b"PK\x03\x04", "a.docx", true), None);
        assert_eq!(wrong(b"\xd0\xcf\x11\xe0", "locked.xlsx", true), None);
        assert_eq!(wrong(b"anything", "notes.txt", true), None);
        assert!(wrong(b"PK\x03\x04", "a.pdf", true).is_some());
        assert!(wrong(PDF, "a.docx", true).is_some());
        assert!(wrong(b"", "notes.txt", true).unwrap().contains("empty"));
    }

    #[test]
    fn a_new_file_says_where_it_goes_and_a_new_version_whose_it_is() {
        let new = text(&upload());
        assert!(new.contains("\"FirstPublishLocationId\":\"0585j0000000001AAA\""));
        assert!(new.contains("\"Title\":\"Brochure \\\"spring\\\" été\""));
        assert!(new.contains("\"PathOnClient\":\"Brochure été.pdf\""));
        assert!(new.contains("filename=\"Brochure__t_.pdf\"\r\n"));
        assert!(new.ends_with("\r\n\r\n%PDF-1.7 sample\r\n--xx--\r\n"));
        assert!(!new.contains("Description"));
        let mut version = Upload {
            document: Some("0695j0000000001AAA".into()),
            library: None,
            ..upload()
        };
        assert!(text(&version).contains("\"ContentDocumentId\":\"0695j0000000001AAA\""));
        assert!(!text(&version).contains("FirstPublishLocationId"));
        version.library = Some("0585j0000000001AAA".into());
        assert!(form(&version, PDF, "xx").is_err());
        let own = Upload {
            library: None,
            ..upload()
        };
        assert!(!text(&own).contains("FirstPublishLocationId"));
    }

    #[test]
    fn only_the_orgs_own_fields_and_real_ids_pass() {
        let with = |name: &str, value: Value| {
            let mut u = upload();
            u.fields.insert(name.into(), value);
            form(&u, PDF, "xx")
        };
        assert!(with("Brand__c", json!("Acme")).is_ok());
        assert!(with("RecordTypeId", json!("0125j0000000001AAA")).is_ok());
        assert!(with("RecordTypeId", json!("0055j0000000001AAA")).is_err());
        assert!(with("OwnerId", json!("0055j0000000001AAA")).is_err());
        assert!(with("Brand__c\"", json!("Acme")).is_err());
        assert!(with("Brand__c", json!({ "a": 1 })).is_err());
        for bad in ["0695j0000000001AAA", "0585j000000/001", ""] {
            let u = Upload {
                library: Some(bad.into()),
                ..upload()
            };
            assert!(form(&u, PDF, "xx").is_err(), "{bad}");
        }
    }

    #[test]
    fn only_the_file_that_was_picked_is_read() {
        let dir = std::env::temp_dir().join(format!("oreione-files-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (one, other) = (dir.join("one.pdf"), dir.join("other.pdf"));
        std::fs::write(&one, PDF).unwrap();
        std::fs::write(&other, PDF).unwrap();
        let name = |p: &Path| p.to_string_lossy().into_owned();
        assert!(read_picked(&name(&one)).is_err());
        assert_eq!(keep(&one).unwrap().size, PDF.len() as u64);
        assert_eq!(read_picked(&name(&one)).unwrap(), PDF);
        assert!(read_picked(&name(&other)).is_err());
        assert!(keep(&dir).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(read_picked(&name(&one)).is_err());
    }
}
