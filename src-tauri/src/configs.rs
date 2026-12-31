//! What the Custom Metadata page can't do over REST: read custom metadata
//! records as files, deploy changed ones, and read a CSV or Excel file of rows.
//! Values only travel inside files: never on a command line or in a log.

use crate::commands::{args, get_sf, join_err, AppState, R};
use crate::dataio;
use crate::deploy::{manifest_xml, mdapi_root, Item, WorkDir};
use crate::release::guard;
use crate::sf::{self, Ran, SfError};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::State;

const KIND: &str = "CustomMetadata";
const FOLDER: &str = "customMetadata";
const WAIT: Duration = Duration::from_secs(10 * 60);
/// The records of one save.
const MOST: usize = 5_000;
/// The rows of one file: the page shows them all.
const MOST_ROWS: usize = 20_000;

fn bad(m: impl Into<String>) -> SfError {
    SfError::Invalid(m.into())
}

/// `Type.Record`, each with a package's prefix or without. It becomes a file's
/// name, so nothing else can be in it.
fn check_name(name: &str) -> R<String> {
    let part = |p: &str| {
        !p.is_empty()
            && p.len() <= 80
            && p.starts_with(|c: char| c.is_ascii_alphabetic())
            && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
    };
    match name.split_once('.') {
        Some((a, b)) if part(a) && part(b) => Ok(name.to_owned()),
        _ => Err(bad(format!(
            "\"{name}\" isn't the name of a custom metadata record."
        ))),
    }
}

fn check_names<'a>(names: impl IntoIterator<Item = &'a str>) -> R<Vec<String>> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for n in names {
        let n = check_name(n)?;
        // Two names that differ only in capitals are one record, and one file.
        if !seen.insert(n.to_ascii_lowercase()) {
            return Err(bad(format!("{n} is in there twice.")));
        }
        out.push(n);
    }
    if out.len() > MOST {
        return Err(bad(format!("Save up to {MOST} records at a time.")));
    }
    Ok(out)
}

fn items(names: Vec<String>) -> Vec<Item> {
    if names.is_empty() {
        return Vec::new();
    }
    vec![Item {
        kind: KIND.into(),
        members: names,
    }]
}

fn files_in(md: &Path) -> R<Vec<Value>> {
    let Some(dir) = mdapi_root(md)
        .map(|d| d.join(FOLDER))
        .filter(|d| d.is_dir())
    else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for e in std::fs::read_dir(&dir)? {
        let p = e?.path();
        if p.extension().is_some_and(|x| x == "md") {
            let name = p.file_stem().unwrap_or_default().to_string_lossy();
            out.push(json!({ "name": name, "xml": std::fs::read_to_string(&p)? }));
        }
    }
    out.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    Ok(out)
}

async fn version(s: &sf::Sf, t: &str) -> String {
    let api = crate::orginfo::data_api(s, t).await;
    api.rsplit('v').next().unwrap_or_default().to_owned()
}

/// The files of these records as they are in the org: `[{name, xml}]`. One that
/// isn't there is left out.
#[tauri::command]
pub async fn config_files(
    state: State<'_, AppState>,
    target: String,
    names: Vec<String>,
) -> R<Ran> {
    let t = sf::check_target(&target)?;
    let names = check_names(names.iter().map(String::as_str))?;
    if names.is_empty() {
        return Err(bad("Pick at least one record."));
    }
    let s = get_sf(&state).await?;
    let work = WorkDir::new("configs")?;
    let v = version(&s, &t).await;
    crate::backup_meta::project(work.path(), &v)?;
    let manifest = work.write("package.xml", &manifest_xml(&items(names), Some(&v)))?;
    let md = work.path().join("md");
    let command = |manifest: &str, md: &str| {
        args(&[
            "project",
            "retrieve",
            "start",
            "--manifest",
            manifest,
            "--target-metadata-dir",
            md,
            "--unzip",
            "--target-org",
            &t,
            "--wait",
            "9",
            "--json",
        ])
    };
    let a = command(&manifest.to_string_lossy(), &md.to_string_lossy());
    let raw = s.run_raw_in(&a, work.path(), WAIT).await?;
    let result = raw.json.as_ref().and_then(|j| j.get("result"));
    // A retrieve that failed must not read as records that aren't there.
    let status = result.and_then(|r| r["status"].as_str());
    if !matches!(status, Some("Succeeded" | "SucceededPartial")) {
        return Err(raw.error());
    }
    Ok(Ran {
        command: sf::display_command("sf", &command("package.xml", "md")),
        ms: raw.ms,
        result: Value::Array(files_in(&md)?),
    })
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Record {
    pub name: String,
    pub xml: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeployInput {
    pub target: String,
    pub records: Vec<Record>,
    pub deletes: Vec<String>,
    #[serde(default)]
    pub confirmed: Option<String>,
}

/// Writes what to send, in the layout the Metadata API takes. Whatever a
/// record's text says, it can only be a custom metadata record: its folder and
/// the manifest decide that.
fn stage(dir: &Path, i: &DeployInput, version: &str) -> R<()> {
    let names = check_names(
        i.records
            .iter()
            .map(|r| r.name.as_str())
            .chain(i.deletes.iter().map(String::as_str)),
    )?;
    if names.is_empty() {
        return Err(bad("There's nothing to save."));
    }
    let (keep, gone) = names.split_at(i.records.len());
    std::fs::create_dir_all(dir.join(FOLDER))?;
    for r in &i.records {
        if !r.xml.contains("<CustomMetadata ") {
            return Err(bad(format!("{} isn't a custom metadata record.", r.name)));
        }
        std::fs::write(dir.join(FOLDER).join(format!("{}.md", r.name)), &r.xml)?;
    }
    std::fs::write(
        dir.join("package.xml"),
        manifest_xml(&items(keep.to_vec()), Some(version)),
    )?;
    if !gone.is_empty() {
        std::fs::write(
            dir.join("destructiveChanges.xml"),
            manifest_xml(&items(gone.to_vec()), None),
        )?;
    }
    Ok(())
}

/// Starts a deploy of these records and returns its ID; `deploy_status` follows
/// it. All of them are saved, or none.
#[tauri::command]
pub async fn config_deploy(state: State<'_, AppState>, input: DeployInput) -> R<Ran> {
    let t = sf::check_target(&input.target)?;
    let s = get_sf(&state).await?;
    guard(&state, &s, &t, input.confirmed.as_deref()).await?;
    let work = WorkDir::new("configs")?;
    let v = version(&s, &t).await;
    crate::backup_meta::project(work.path(), &v)?;
    let md = work.path().join("md");
    stage(&md, &input, &v)?;
    let command = |md: &str| {
        args(&[
            "project",
            "deploy",
            "start",
            "--metadata-dir",
            md,
            "--target-org",
            &t,
            "--async",
            "--json",
        ])
    };
    let raw = s
        .run_raw_in(&command(&md.to_string_lossy()), work.path(), WAIT)
        .await?;
    if !raw.ok {
        return Err(raw.error());
    }
    let id = raw
        .json
        .as_ref()
        .and_then(|j| j.pointer("/result/id")?.as_str())
        .ok_or_else(|| {
            bad("Salesforce didn't say whether the save started. Look at the org's Deployment Status.")
        })?;
    Ok(Ran {
        command: sf::display_command("sf", &command("md")),
        ms: raw.ms,
        result: json!({ "id": id }),
    })
}

/// The rows of a CSV file or a workbook's first sheet, its header first.
#[tauri::command]
pub async fn config_table(path: String) -> R<Vec<Vec<String>>> {
    let path = PathBuf::from(path);
    if !path.is_absolute() {
        return Err(bad("OreiOne couldn't open that file."));
    }
    let rows = tauri::async_runtime::spawn_blocking(move || dataio::file_rows(&path))
        .await
        .map_err(join_err)??;
    if rows.len() > MOST_ROWS {
        return Err(bad(format!(
            "That file has over {MOST_ROWS} rows. Split it into smaller files."
        )));
    }
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;

    const XML: &str = "<CustomMetadata xmlns=\"x\"><label>A &amp; B</label></CustomMetadata>";

    fn input(records: &[&str], deletes: &[&str]) -> DeployInput {
        DeployInput {
            target: "acme".into(),
            records: records
                .iter()
                .map(|n| Record {
                    name: (*n).into(),
                    xml: XML.into(),
                })
                .collect(),
            deletes: deletes.iter().map(|d| (*d).into()).collect(),
            confirmed: None,
        }
    }

    #[test]
    fn a_name_is_only_ever_a_record() {
        for ok in ["Tier.Gold", "ns__Tier.ns__Gold_2"] {
            assert_eq!(check_name(ok).unwrap(), ok);
        }
        for no in [
            "", "Tier", "Tier.", "../x.y", "Tier.a/b", "Tier.a.b", "Tier.*", "-x.y",
        ] {
            assert!(check_name(no).is_err(), "{no}");
        }
        assert!(check_names(["Tier.Gold", "Tier.GOLD"]).is_err());
    }

    #[test]
    fn stages_what_changes_and_what_goes() {
        let w = WorkDir::new("configs-test").unwrap();
        let md = w.path().join("md");
        stage(&md, &input(&["Tier.Gold"], &["Tier.Old"]), "68.0").unwrap();
        let read = |f: &str| std::fs::read_to_string(md.join(f)).unwrap();
        assert_eq!(read("customMetadata/Tier.Gold.md"), XML);
        assert!(read("package.xml").contains("<members>Tier.Gold</members>"));
        assert!(!read("package.xml").contains("Tier.Old"));
        assert!(read("destructiveChanges.xml").contains("<members>Tier.Old</members>"));
        // What was written is what a retrieve would be read from.
        let back = files_in(w.path()).unwrap();
        assert_eq!(back, vec![json!({ "name": "Tier.Gold", "xml": XML })]);
    }

    #[test]
    fn deletes_need_a_manifest_too() {
        let w = WorkDir::new("configs-test").unwrap();
        stage(w.path(), &input(&[], &["Tier.Old"]), "68.0").unwrap();
        let p = std::fs::read_to_string(w.path().join("package.xml")).unwrap();
        assert!(p.contains("<version>68.0</version>") && !p.contains("<types>"));
        assert!(stage(w.path(), &input(&[], &[]), "68.0").is_err());
        assert!(stage(w.path(), &input(&["Tier.Old"], &["Tier.Old"]), "68.0").is_err());
    }
}
