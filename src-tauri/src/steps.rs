//! What a release's steps do that no other page does: loading a whole file, and
//! publishing an Experience Cloud site. Apex steps run with `apex_run`. The window
//! keeps the steps and their order (`src/lib/deploy-steps.ts`).

use crate::commands::{args, get_sf, AppState, TempFile, R};
use crate::dataio::{started_job, upsert_file, UPLOAD};
use crate::release::guard;
use crate::sf::{self, Ran, SfError};
use serde_json::json;
use std::path::PathBuf;
use std::time::Duration;
use tauri::State;

fn check_site(name: &str) -> R<String> {
    let n = name.trim();
    let ok = !n.is_empty()
        && n.chars().count() <= 255
        && !n.starts_with('-')
        && !n.chars().any(|c| c.is_control() || c == '"' || c == '%');
    if ok {
        Ok(n.to_owned())
    } else {
        Err(SfError::Invalid("That isn't a site's name.".into()))
    }
}

/// Starts an upsert of a CSV or Excel file, matching records by `key`, without
/// waiting for it (`data_job` follows it). Only an upsert, so that doing it twice
/// doesn't add records twice.
#[tauri::command]
pub async fn step_load(
    state: State<'_, AppState>,
    target: String,
    path: String,
    object: String,
    key: String,
    confirmed: Option<String>,
) -> R<Ran> {
    let t = sf::check_target(&target)?;
    let object = sf::check_api_name(&object)?;
    let path = PathBuf::from(path);
    if !path.is_absolute() {
        return Err(SfError::Invalid("Choose the file again.".into()));
    }
    let by = key.clone();
    let (csv, rows) = tauri::async_runtime::spawn_blocking(move || upsert_file(&path, &by))
        .await
        .map_err(crate::commands::join_err)??;
    let s = get_sf(&state).await?;
    guard(&state, &s, &t, confirmed.as_deref()).await?;
    let file = TempFile::write("records", "csv", &csv)?;
    let a = |f: &str| {
        args(&[
            "data",
            "upsert",
            "bulk",
            "--file",
            f,
            "--sobject",
            &object,
            "--external-id",
            &key,
            "--wait",
            "0",
            "--line-ending",
            "LF",
            "--column-delimiter",
            "COMMA",
            "--target-org",
            &t,
            "--json",
        ])
    };
    let r = s.run_data(&a(&file.arg()), UPLOAD).await?;
    let job = started_job(&r.result).ok_or_else(|| {
        SfError::Invalid("sf started the load but didn't say which job it is.".into())
    })?;
    Ok(Ran {
        command: sf::display_command("sf", &a("records.csv")),
        ms: r.ms,
        result: json!({ "jobId": job, "records": rows }),
    })
}

/// Publishes an Experience Cloud site. Salesforce goes on with it by itself, and
/// emails the person when it's live.
#[tauri::command]
pub async fn step_publish(
    state: State<'_, AppState>,
    target: String,
    site: String,
    confirmed: Option<String>,
) -> R<Ran> {
    let t = sf::check_target(&target)?;
    let site = check_site(&site)?;
    let s = get_sf(&state).await?;
    guard(&state, &s, &t, confirmed.as_deref()).await?;
    let a = args(&[
        "community",
        "publish",
        "--name",
        &site,
        "--target-org",
        &t,
        "--json",
    ]);
    s.run(&a, Duration::from_secs(5 * 60)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_only_files_whose_columns_are_fields() {
        let write = |text: &str| TempFile::write("steps-test", "csv", text).unwrap();
        let read = |text: &str, key: &str| upsert_file(&PathBuf::from(write(text).arg()), key);
        let (csv, rows) = read("Code__c;Name\nA;\"x, y\"\nB;z\n", "Code__c").unwrap();
        assert_eq!((csv.as_str(), rows), ("Code__c,Name\nA,\"x, y\"\nB,z\n", 2));
        assert!(read("Code__c,Full name\nA,x\n", "Code__c").is_err());
        assert!(read("Name\nx\n", "Code__c").is_err());
        assert!(read("Code__c\n", "Code__c").is_err());
    }

    #[test]
    fn a_site_name_cannot_be_an_option() {
        assert_eq!(check_site(" Partner Portal ").unwrap(), "Partner Portal");
        for bad in ["", "--json", "a\nb", "a\"b", "%PATH%"] {
            assert!(check_site(bad).is_err());
        }
    }
}
