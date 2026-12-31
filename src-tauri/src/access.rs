//! Handing over a connection's sign-in: its access token, its SFDX auth URL, or a
//! JSON file `sf org login sfdx-url` reads. The secret goes from sf to the clipboard
//! or the file here in the core, and the window only learns that it worked.

use crate::commands::{args, get_sf, org_class, save_private_download, AppState, QUICK, R};
use crate::sf::{self, Ran, RawRun, Sf, SfError};
use crate::transfer;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, State};
use zeroize::Zeroizing;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Secret {
    Token,
    AuthUrl,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Share {
    Token,
    AuthUrl,
    File,
}

/// Copies or saves one way to sign in as this connection. A production org asks first.
#[tauri::command]
pub async fn org_share_access(
    app: AppHandle,
    state: State<'_, AppState>,
    target: String,
    what: Share,
    confirmed: Option<String>,
) -> R<Ran> {
    let target = sf::check_target(&target)?;
    let (secret, mut ran) = guarded(&state, &target, what, confirmed.as_deref()).await?;
    if what == Share::File {
        let text = login_file(&secret)?;
        let name = format!("{target}-login");
        let file = save_private_download(&app, &state, name, "json".into(), text).await?;
        ran.result = json!({ "file": file });
    } else {
        crate::clipboard::copy_secret(secret.to_string()).await?;
    }
    Ok(ran)
}

async fn guarded(
    state: &AppState,
    target: &str,
    what: Share,
    confirmed: Option<&str>,
) -> R<(Zeroizing<String>, Ran)> {
    let s = get_sf(state).await?;
    let org = org_class(state, &s, target).await?;
    if !org.allows(target, confirmed) {
        let confirm = org.key(target);
        return Err(SfError::Production { org, confirm });
    }
    let secret = match what {
        Share::Token => Secret::Token,
        Share::AuthUrl | Share::File => Secret::AuthUrl,
    };
    read_secret(&s, target, secret).await
}

/// What `sf org login sfdx-url --sfdx-url-file` takes: JSON with `sfdxAuthUrl` at the top.
fn login_file(auth_url: &str) -> R<Vec<u8>> {
    serde_json::to_vec_pretty(&json!({ "sfdxAuthUrl": auth_url }))
        .map_err(|e| SfError::Invalid(e.to_string()))
}

/// Reads a secret with `sf org auth show-…`. Versions of sf from before that command
/// have it in `sf org display --verbose`, where current ones put "[REDACTED]".
pub async fn read_secret(s: &Sf, target: &str, secret: Secret) -> R<(Zeroizing<String>, Ran)> {
    let (show, key) = match secret {
        Secret::Token => ("show-access-token", "accessToken"),
        Secret::AuthUrl => ("show-sfdx-auth-url", "sfdxAuthUrl"),
    };
    let mut a = args(&["org", "auth", show, "--target-org", target, "--json"]);
    let mut run = s.run_raw(&a, QUICK).await?;
    // An sf without the command says so in plain text, not JSON.
    if !run.ok && run.json.is_none() {
        a = args(&[
            "org",
            "display",
            "--target-org",
            target,
            "--verbose",
            "--json",
        ]);
        run = s.run_raw(&a, QUICK).await?;
    }
    if !run.ok {
        return Err(run.error());
    }
    // A connection that drops for a moment gives the same warning, so it gets a second try.
    if secret == Secret::Token && is_stale(&run) {
        tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
        run = s.run_raw(&a, QUICK).await?;
        if !run.ok {
            return Err(run.error());
        }
    }
    if secret == Secret::Token && is_stale(&run) {
        return Err(SfError::Invalid(
            "Salesforce didn't renew this connection's session. Try again in a moment. If it stays like this, sign in to this org again."
                .into(),
        ));
    }
    let text = run
        .json
        .as_ref()
        .and_then(|v| v.get("result")?.get(key)?.as_str());
    let found = match secret {
        Secret::Token => text.and_then(check_token).ok_or(
            "The Salesforce CLI didn't return an access token for this connection.",
        ),
        Secret::AuthUrl => text.and_then(transfer::check_sign_in).ok_or(
            "This connection has no SFDX auth URL. Only browser sign-ins have one, not JWT keys or access tokens.",
        ),
    }
    .map_err(|m| SfError::Invalid(m.into()))?;
    let ran = Ran {
        command: sf::display_command("sf", &a),
        ms: run.ms,
        result: Value::Null,
    };
    Ok((found, ran))
}

/// sf only warns when it couldn't refresh the session, and returns the old token.
fn is_stale(run: &RawRun) -> bool {
    run.json
        .as_ref()
        .and_then(|v| v.get("warnings")?.as_array())
        .is_some_and(|w| {
            w.iter()
                .filter_map(Value::as_str)
                .any(|w| w.to_ascii_lowercase().contains("unable to refresh"))
        })
}

/// One long word, so sf's "[REDACTED] Use …" text never passes for a token.
fn check_token(t: &str) -> Option<Zeroizing<String>> {
    (t.len() >= 20 && t.chars().all(|c| c.is_ascii_graphic())).then(|| Zeroizing::new(t.to_owned()))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::settings::Settings;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;

    const TOKEN: &str = "00D000000000001!AQ.pretend.token";
    const URL: &str = "force://PlatformCLI::5Aep861pretend@acme--uat.sandbox.my.salesforce.com";

    /// A stand-in for sf: `cases` are the branches of a shell `case` on its arguments.
    struct Pretend {
        dir: PathBuf,
        state: AppState,
    }

    impl Pretend {
        fn new(cases: &str) -> Self {
            let dir = crate::commands::private_temp_dir("access-test").unwrap();
            let sf = dir.join("sf");
            let text = format!(
                "#!/bin/sh\ncase \"$*\" in\n*--version*) echo '@salesforce/cli/2.162.7 darwin-arm64 node-v24.0.0';;\n{cases}\n*) echo \" ›   Warning: $* is not a sf command.\" >&2; exit 127;;\nesac\n"
            );
            std::fs::write(&sf, text).unwrap();
            std::fs::set_permissions(&sf, std::fs::Permissions::from_mode(0o755)).unwrap();
            let settings = Settings {
                sf_path: Some(sf.to_string_lossy().into_owned()),
                ..Settings::default()
            };
            let state = AppState::new(dir.join("app"), settings);
            Pretend { dir, state }
        }

        async fn read(&self, secret: Secret) -> R<(Zeroizing<String>, Ran)> {
            let s = get_sf(&self.state).await?;
            read_secret(&s, "acme-uat", secret).await
        }
    }

    impl Drop for Pretend {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn case(pattern: &str, answer: Value) -> String {
        format!("*'{pattern}'*) echo '{answer}';;\n")
    }

    #[tokio::test]
    async fn reads_secrets_and_keeps_them_out_of_the_answer() {
        let p = Pretend::new(
            &(case(
                "show-access-token",
                json!({"status": 0, "result": {"accessToken": TOKEN}, "warnings": ["sensitive"]}),
            ) + &case(
                "show-sfdx-auth-url",
                json!({"status": 0, "result": {"sfdxAuthUrl": URL}}),
            )),
        );
        for (secret, want) in [(Secret::Token, TOKEN), (Secret::AuthUrl, URL)] {
            let (got, ran) = p.read(secret).await.unwrap();
            assert_eq!(got.as_str(), want);
            assert!(!serde_json::to_string(&ran).unwrap().contains(want));
        }
    }

    #[tokio::test]
    async fn falls_back_to_org_display_on_an_older_sf() {
        let p = Pretend::new(&case(
            "org display",
            json!({"status": 0, "result": {"accessToken": TOKEN, "sfdxAuthUrl": URL}}),
        ));
        assert_eq!(p.read(Secret::Token).await.unwrap().0.as_str(), TOKEN);
        assert_eq!(p.read(Secret::AuthUrl).await.unwrap().0.as_str(), URL);
    }

    #[tokio::test]
    async fn never_hands_over_a_stale_or_redacted_value() {
        let stale = Pretend::new(&case(
            "show-access-token",
            json!({"status": 0, "result": {"accessToken": TOKEN},
                "warnings": ["Unable to refresh auth for org. Access token may be stale."]}),
        ));
        assert!(stale.read(Secret::Token).await.is_err());

        let hidden = "[REDACTED] Use sf org auth show-access-token to view";
        let redacted = Pretend::new(&case(
            "org display",
            json!({"status": 0, "result": {"accessToken": hidden, "sfdxAuthUrl": hidden}}),
        ));
        assert!(redacted.read(Secret::Token).await.is_err());
        assert!(redacted.read(Secret::AuthUrl).await.is_err());
    }

    #[tokio::test]
    async fn a_production_org_asks_first() {
        let p = Pretend::new(
            &(case(
                "data query",
                json!({"status": 0, "result": {"records": [{
                    "Id": "00D5j00000A1cmEEAR", "Name": "Acme Inc", "IsSandbox": false,
                    "OrganizationType": "Enterprise Edition", "TrialExpirationDate": null}]}}),
            ) + &case(
                "show-sfdx-auth-url",
                json!({"status": 0, "result": {"sfdxAuthUrl": URL}}),
            )),
        );
        let Err(SfError::Production { confirm, .. }) =
            guarded(&p.state, "acme-prod", Share::File, None).await
        else {
            panic!("it didn't ask");
        };
        let (url, _) = guarded(&p.state, "acme-prod", Share::File, Some(&confirm))
            .await
            .unwrap();
        let file: Value = serde_json::from_slice(&login_file(&url).unwrap()).unwrap();
        assert_eq!(file, json!({ "sfdxAuthUrl": URL }));
    }
}
