//! System notifications about work that ended and tasks that are due. The words
//! are written here, so the window can't put others in a system notification.

use crate::commands::{AppState, R};
use crate::sf::{self, SfError};
use serde::Deserialize;
use std::path::Path;
use tauri::{AppHandle, Manager, State};

#[derive(Debug, Deserialize)]
#[serde(
    tag = "what",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Notice {
    Deploy {
        org: String,
        check: bool,
        ok: bool,
    },
    Tests {
        org: String,
        failed: u32,
        total: u32,
    },
    /// Apex jobs that failed, by class.
    Jobs {
        org: String,
        classes: Vec<String>,
    },
    /// Data streams that failed, or went quiet.
    Streams {
        org: String,
        failed: Vec<String>,
        quiet: Vec<String>,
    },
    /// Tasks that are due, by number. Their words come from the saved board.
    Tasks {
        ids: Vec<u32>,
    },
    /// Only to see that notifications work.
    Test,
}

/// What a notification sounds like. The files are in src-tauri/sounds.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Sound {
    Done,
    Failed,
    Attention,
}

impl Sound {
    fn of(n: &Notice) -> Sound {
        match n {
            Notice::Deploy { ok: true, .. } | Notice::Tests { failed: 0, .. } | Notice::Test => {
                Sound::Done
            }
            Notice::Streams { failed, .. } if failed.is_empty() => Sound::Attention,
            Notice::Tasks { .. } => Sound::Attention,
            _ => Sound::Failed,
        }
    }

    /// macOS 26 can play its own sound instead of one that comes with an app, so this
    /// doesn't leave it to the notification.
    /// shortcut: it plays during a Focus too, hand it to the notification when macOS takes an app's sounds again.
    pub fn play(self, app: &AppHandle) {
        let file = match self {
            Sound::Done => "done",
            Sound::Failed => "failed",
            Sound::Attention => "attention",
        };
        let Ok(dir) = app.path().resource_dir() else {
            return;
        };
        let path = dir.join("sounds").join(format!("{file}.wav"));
        // Waits for it, so no finished process is left behind.
        std::thread::spawn(move || {
            let _ = std::process::Command::new("/usr/bin/afplay")
                .args(["-v", "0.6"])
                .arg(path)
                .status();
        });
    }
}

/// To hear one in Settings.
#[tauri::command]
pub fn sound_play(app: AppHandle, sound: Sound) {
    sound.play(&app);
}

fn org_name(name: &str) -> R<String> {
    let name = sf::check_target(name)?;
    if name.contains([':', '/']) {
        return Err(SfError::Invalid(
            "Use the org's username for that one.".into(),
        ));
    }
    Ok(name)
}

/// The first few lines, and how many more there are.
fn few(lines: &[String]) -> String {
    let mut out = lines.iter().take(4).cloned().collect::<Vec<_>>();
    if lines.len() > 4 {
        out.push(format!("and {} more", lines.len() - 4));
    }
    out.join("\n")
}

/// The title and the text.
fn words(dir: &Path, n: &Notice) -> R<(String, String)> {
    let nothing = || SfError::Invalid("Nothing to tell.".into());
    Ok(match n {
        Notice::Deploy { org, check, ok } => {
            let title = match (check, ok) {
                (false, true) => "The deploy is done",
                (false, false) => "The deploy failed",
                (true, true) => "The check passed",
                (true, false) => "The check failed",
            };
            (title.into(), org_name(org)?)
        }
        Notice::Test => (
            "Notifications work".into(),
            "This is the test you asked for.".into(),
        ),
        Notice::Tests { org, failed, total } => {
            let title = match failed {
                0 => format!("All {total} tests passed"),
                n => format!("{n} of {total} tests failed"),
            };
            (title, org_name(org)?)
        }
        Notice::Jobs { org, classes } => {
            let ok = |c: &String| {
                !c.is_empty()
                    && c.len() <= 100
                    && c.chars()
                        .all(|x| x.is_ascii_alphanumeric() || "_.".contains(x))
            };
            if classes.is_empty() || classes.len() > 200 || !classes.iter().all(ok) {
                return Err(nothing());
            }
            let org = org_name(org)?;
            let title = match classes.len() {
                1 => format!("An Apex job failed in {org}"),
                n => format!("{n} Apex jobs failed in {org}"),
            };
            let mut names = classes.clone();
            names.sort();
            names.dedup();
            (title, few(&names))
        }
        Notice::Streams { org, failed, quiet } => {
            let ok = |n: &&String| {
                !n.is_empty() && n.chars().count() <= 100 && !n.chars().any(char::is_control)
            };
            let all: Vec<&String> = failed.iter().chain(quiet).collect();
            if all.is_empty() || all.len() > 1000 || !all.iter().all(ok) {
                return Err(nothing());
            }
            let org = org_name(org)?;
            let title = match (failed.len(), quiet.len()) {
                (0, 1) => format!("A data stream went quiet in {org}"),
                (0, n) => format!("{n} data streams went quiet in {org}"),
                (1, 0) => format!("A data stream failed in {org}"),
                (n, 0) => format!("{n} data streams failed in {org}"),
                (f, q) => format!("{f} data streams failed and {q} went quiet in {org}"),
            };
            (title, few(&all.into_iter().cloned().collect::<Vec<_>>()))
        }
        Notice::Tasks { ids } => {
            let due = crate::tasks::titles(dir, ids)?;
            match due.as_slice() {
                [] => return Err(nothing()),
                [(key, title)] => (format!("{key} is due"), title.clone()),
                all => {
                    let lines: Vec<String> = all.iter().map(|(k, t)| format!("{k} {t}")).collect();
                    (format!("{} tasks are due", all.len()), few(&lines))
                }
            }
        }
    })
}

#[tauri::command]
pub fn notice(app: AppHandle, state: State<'_, AppState>, notice: Notice) -> R<()> {
    let (title, body) = words(&state.dir, &notice)?;
    crate::backup::show(&app, Sound::of(&notice), &title, &body);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sounds_like_what_happened() {
        use serde_json::json;
        let of = |j: serde_json::Value| Sound::of(&serde_json::from_value(j).unwrap());
        let deploy = |ok: bool| json!({"what": "deploy", "org": "uat", "check": false, "ok": ok});
        let tests =
            |failed: u32| json!({"what": "tests", "org": "uat", "failed": failed, "total": 9});
        let streams = |failed: &[&str]| json!({"what": "streams", "org": "uat", "failed": failed, "quiet": ["A"]});
        assert_eq!(of(deploy(true)), Sound::Done);
        assert_eq!(of(deploy(false)), Sound::Failed);
        assert_eq!(of(tests(0)), Sound::Done);
        assert_eq!(of(tests(1)), Sound::Failed);
        assert_eq!(of(streams(&[])), Sound::Attention);
        assert_eq!(of(streams(&["B"])), Sound::Failed);
        assert_eq!(
            of(json!({"what": "jobs", "org": "uat", "classes": ["A"]})),
            Sound::Failed
        );
        assert_eq!(of(json!({"what": "tasks", "ids": [1]})), Sound::Attention);
        for f in ["done", "failed", "attention"] {
            let p = Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("sounds/{f}.wav"));
            assert!(p.is_file(), "{f}");
        }
    }

    #[test]
    fn writes_the_words_itself() {
        let dir = std::env::temp_dir().join(format!("mdivo-notices-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let say = |j: serde_json::Value| words(&dir, &serde_json::from_value(j).unwrap());
        use serde_json::json;
        assert_eq!(
            say(json!({"what": "deploy", "org": "uat", "check": true, "ok": false})).unwrap(),
            ("The check failed".into(), "uat".into())
        );
        assert_eq!(
            say(json!({"what": "tests", "org": "uat", "failed": 2, "total": 9}))
                .unwrap()
                .0,
            "2 of 9 tests failed"
        );
        let jobs = say(json!({"what": "jobs", "org": "uat", "classes": ["B", "A", "B"]}));
        assert_eq!(
            jobs.unwrap(),
            ("3 Apex jobs failed in uat".into(), "A\nB".into())
        );
        assert!(say(json!({"what": "jobs", "org": "uat", "classes": ["Call 555 now"]})).is_err());
        assert!(say(
            json!({"what": "deploy", "org": "https://x.example", "check": false, "ok": true})
        )
        .is_err());
        assert!(say(json!({"what": "tasks", "ids": [4]})).is_err());
        std::fs::write(
            dir.join("tasks.json"),
            r#"{"last":7,"tasks":[{"id":7,"title":"Fix accruals","notes":"","status":"todo","priority":"high","due":"2026-12-25","org":null,"created":1,"updated":2}]}"#,
        )
        .unwrap();
        let (title, body) = say(json!({"what": "tasks", "ids": [7, 99]})).unwrap();
        assert!(title.ends_with("-7 is due"), "{title}");
        assert_eq!(body, "Fix accruals");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
