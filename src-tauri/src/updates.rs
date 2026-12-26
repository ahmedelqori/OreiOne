//! New versions of OreiOne itself. It asks the address in `tauri.conf.json`
//! (`plugins.updater.endpoints`; none means updates are off), and installs only
//! what the owner's update key signed, for the version it says it is.
//! `scripts/release.mjs` makes what goes to that address.

use crate::commands::{join_err, R};
use crate::sf::SfError;
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

/// The version found by the last check, for the install that follows.
#[derive(Default)]
pub struct Found(Mutex<Option<Update>>);

fn failed(what: &str, e: &Error) -> SfError {
    let advice = match e {
        Error::Minisign(_) | Error::SignatureUtf8(_) | Error::Base64(_) => {
            "It isn't signed by OreiOne's owner, so nothing was changed. Tell the person who gave you the app."
        }
        Error::Io(_) => {
            "Your Mac didn't let OreiOne replace itself. Check that it's in your Applications folder."
        }
        _ => "Check your internet connection and try again.",
    };
    SfError::Network {
        message: format!("{what} {advice}"),
        detail: e.to_string(),
    }
}

/// `{on, version, notes}`: `version` is null when this is the newest one.
#[tauri::command]
pub async fn app_update_check(app: AppHandle, found: State<'_, Found>) -> R<Value> {
    let updater = match app
        .updater_builder()
        .timeout(Duration::from_secs(30))
        .build()
    {
        Err(Error::EmptyEndpoints) => {
            return Ok(json!({ "on": false, "version": null, "notes": null }))
        }
        r => r.map_err(|e| failed("Couldn't check for a new OreiOne.", &e))?,
    };
    let update = updater
        .check()
        .await
        .map_err(|e| failed("Couldn't check for a new OreiOne.", &e))?;
    let says = json!({
        "on": true,
        "version": update.as_ref().map(|u| &u.version),
        "notes": update.as_ref().and_then(|u| u.body.as_ref()),
    });
    *found.0.lock().map_err(join_err)? = update;
    Ok(says)
}

/// Downloads, checks and puts in place the version last found. It opens at the next
/// start. `app-update` events say how much of it is there, in percent.
#[tauri::command]
pub async fn app_update_install(app: AppHandle, found: State<'_, Found>) -> R<()> {
    let mut update = found
        .0
        .lock()
        .map_err(join_err)?
        .clone()
        .ok_or_else(|| SfError::Invalid("Check for a new version first.".into()))?;
    // The check's short limit would end a slow download.
    update.timeout = Some(Duration::from_secs(20 * 60));
    let (mut got, mut said) = (0u64, 0);
    update
        .download_and_install(
            |n, all| {
                got += n as u64;
                let pct = all.map_or(0, |a| (got * 100 / a.max(1)).min(100));
                if pct != said {
                    said = pct;
                    let _ = app.emit("app-update", pct);
                }
            },
            || {},
        )
        .await
        .map_err(|e| failed("OreiOne wasn't updated.", &e))
}

#[tauri::command]
pub fn app_update_restart(app: AppHandle) {
    // Not `restart`, which would skip the cleaning up at exit.
    app.request_restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Against a release `scripts/release.mjs` made, served on this computer:
    /// OREIONE_UPDATE_URL its latest.json, OREIONE_UPDATE_APP a copy of an older app.
    #[tokio::test]
    #[ignore]
    async fn replaces_an_app_with_a_signed_newer_one() {
        let env = |k| std::env::var(k).unwrap();
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let mut ctx = tauri::test::mock_context(tauri::test::noop_assets());
        ctx.config_mut().plugins.0.insert(
            "updater".into(),
            json!({ "pubkey": conf["plugins"]["updater"]["pubkey"], "requireSignedVersion": true, "endpoints": [], "dangerousInsecureTransportProtocol": true }),
        );
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(ctx)
            .unwrap();
        assert!(matches!(
            app.updater_builder().build(),
            Err(Error::EmptyEndpoints)
        ));
        let old = std::path::PathBuf::from(env("OREIONE_UPDATE_APP"));
        let updater = app
            .updater_builder()
            .endpoints(vec![env("OREIONE_UPDATE_URL").parse().unwrap()])
            .unwrap()
            .executable_path(old.join("Contents/MacOS/mdivo-sf"))
            .version_comparator(|_, _| true)
            .build()
            .unwrap();
        let u = updater.check().await.unwrap().unwrap();
        let mut forged = u.clone();
        forged.version = "99.0.0".into();
        assert!(forged.download_and_install(|_, _| {}, || {}).await.is_err());
        assert!(old.join("Contents/OLD").exists());
        u.download_and_install(|_, _| {}, || {}).await.unwrap();
        assert!(!old.join("Contents/OLD").exists());
        assert!(old.join("Contents/MacOS/mdivo-sf").exists());
    }
}
