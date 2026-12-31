//! The site through stand-ins for `gh` and `glab`: what's asked, what's written,
//! and what their errors turn into. No site is ever reached.

use super::*;
use crate::deploy::WorkDir;
use crate::settings::Settings;

/// Notes its arguments and input, then answers with the files `out`, `err` and `code`.
const TOOL: &str = r#"#!/bin/sh
here=$(dirname "$0")
printf '%s\n' "$*" >> "$here/asked"
case "$*" in *--input*) cat >> "$here/sent"; printf '\n' >> "$here/sent";; esac
[ -f "$here/out" ] && cat "$here/out"
[ -f "$here/err" ] && cat "$here/err" >&2
exit $(cat "$here/code" 2>/dev/null || echo 0)
"#;
const URL: &str = "git@gitlab.example.com:team/sub/app.git";
const HUB: &str = "https://github.com/team/app";
const SHA: &str = "0123456789012345678901234567890123456789";

struct Fake {
    _dir: WorkDir,
    state: AppState,
    bin: PathBuf,
}

fn fake(out: &str, err: &str, code: u8) -> Fake {
    let dir = WorkDir::new("requests").unwrap();
    let state = AppState::new(dir.path().join("app"), Settings::default());
    let bin = state.dir.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    for t in ["gh", "glab"] {
        std::fs::write(bin.join(t), TOOL).unwrap();
        #[cfg(unix)]
        std::fs::set_permissions(
            bin.join(t),
            std::os::unix::fs::PermissionsExt::from_mode(0o700),
        )
        .unwrap();
    }
    std::fs::write(bin.join("out"), out).unwrap();
    std::fs::write(bin.join("err"), err).unwrap();
    std::fs::write(bin.join("code"), code.to_string()).unwrap();
    Fake {
        _dir: dir,
        state,
        bin,
    }
}
impl Fake {
    fn file(&self, name: &str) -> Vec<String> {
        let t = std::fs::read_to_string(self.bin.join(name)).unwrap_or_default();
        t.lines().map(str::to_owned).collect()
    }
}

#[test]
fn names_the_project_as_each_site_does() {
    let at = |web: &str, p| place(web, p).unwrap();
    assert_eq!(
        at("https://github.com/team/app", Github),
        ("github.com".into(), "repos/team/app".into())
    );
    assert_eq!(
        at("https://altssh.gitlab.com/a/b/c", Gitlab),
        ("gitlab.com".into(), "projects/a%2Fb%2Fc".into())
    );
    for (web, p) in [
        ("https://github.com/a/b/c", Github),
        ("https://github.com/a", Github),
        ("https://git.example.com/a/../b", Gitlab),
        ("https://git.example.com/a//b", Gitlab),
    ] {
        assert!(place(web, p).is_err(), "{web}");
    }
}

#[test]
fn asks_only_what_is_on_the_list() {
    let ask = |v: Value, p: Provider| -> R<String> {
        let a: Ask = serde_json::from_value(v).map_err(|e| bad(e.to_string()))?;
        path_of(&a, p, "projects/a%2Fb")
    };
    let ok = |v: Value, p| ask(v, p).unwrap();
    assert_eq!(
        ok(json!({ "what": "one", "number": 7 }), Gitlab),
        "projects/a%2Fb/merge_requests/7"
    );
    assert_eq!(
        ok(json!({ "what": "merged", "page": 2, "since": "2026-11-28T10:00:00.000Z" }), Gitlab),
        "projects/a%2Fb/merge_requests?state=merged&updated_after=2026-11-28T10:00:00Z&order_by=updated_at&sort=desc&per_page=100&page=2"
    );
    assert_eq!(
        ok(
            json!({ "what": "jobs", "project": 5, "pipeline": 9 }),
            Gitlab
        ),
        "projects/5/pipelines/9/jobs?scope[]=failed&per_page=100"
    );
    assert_eq!(
        ok(json!({ "what": "log", "project": null, "job": 3 }), Gitlab),
        "projects/a%2Fb/jobs/3/trace"
    );
    for (v, p) in [
        (json!({ "what": "delete", "number": 7 }), Gitlab),
        (json!({ "what": "one", "number": "7/merge" }), Gitlab),
        (json!({ "what": "checks", "sha": "main" }), Github),
        (json!({ "what": "checks", "sha": SHA }), Gitlab),
        (json!({ "what": "talks", "number": 7, "page": 1 }), Github),
        (json!({ "what": "open", "page": 0 }), Github),
        (
            json!({ "what": "merged", "page": 1, "since": "x&state=all" }),
            Gitlab,
        ),
    ] {
        assert!(ask(v.clone(), p).is_err(), "{v}");
    }
}

#[tokio::test]
async fn reads_with_get_and_says_who_it_is() {
    let f = fake(r#"{"username":"dana","email":"dana@example.com"}"#, "", 0);
    let r = ready(&f.state, URL, Gitlab).await.unwrap();
    // Only the name goes on to the window.
    assert_eq!(
        r,
        json!({ "state": "ready", "host": "gitlab.example.com", "tool": "glab", "me": "dana" })
    );
    assert_eq!(
        f.file("asked"),
        ["api --hostname gitlab.example.com --method GET user"]
    );
    assert!(f.file("sent").is_empty());
}

#[tokio::test]
async fn says_what_is_missing() {
    let state =
        async |f: &Fake, p, url: &str| ready(&f.state, url, p).await.unwrap()["state"].clone();
    let out = fake(
        "",
        "To get started with GitHub CLI, please run:  gh auth login\n",
        4,
    );
    assert_eq!(state(&out, Github, HUB).await, "signedOut");
    let out = fake(
        r#"{"message":"401 Unauthorized"}"#,
        "glab: 401 Unauthorized (HTTP 401)\n",
        1,
    );
    assert_eq!(state(&out, Gitlab, URL).await, "signedOut");
    std::fs::remove_file(out.bin.join("glab")).unwrap();
    assert_eq!(state(&out, Gitlab, URL).await, "noTool");
}

#[tokio::test]
async fn errors_say_what_to_do() {
    let why = async |out: &str, err: &str| {
        let f = fake(out, err, 1);
        let e = read(&f.state, HUB, Github, &Ask::One { number: 1 })
            .await
            .unwrap_err();
        (e.to_string(), f.file("asked").len())
    };
    let (e, _) = why(r#"{"message":"Not Found"}"#, "gh: Not Found (HTTP 404)").await;
    assert!(e.contains("your account there can’t open it"), "{e}");
    let (e, _) = why(
        r#"{"message":"API rate limit exceeded for user"}"#,
        "gh: x (HTTP 403)",
    )
    .await;
    assert!(e.contains("wants a pause"), "{e}");
    let (e, _) = why(
        "",
        "glab: HTTP 429\nglab: rate limited by burst_traffic_per_user_free_plan, retry after 14s",
    )
    .await;
    assert!(e.contains("wants a pause"), "{e}");
    let (e, _) = why(
        r#"{"message":"Must have admin rights"}"#,
        "gh: x (HTTP 403)",
    )
    .await;
    assert!(
        e.contains("isn’t allowed") && e.contains("Must have admin rights"),
        "{e}"
    );
    // A connection that broke is tried once more, as reading does no harm.
    let (e, asked) = why("", "Get \"https://api.github.com\": dial tcp: i/o timeout").await;
    assert!(e.contains("didn’t answer"), "{e}");
    assert_eq!(asked, 2);
    assert_eq!(
        said(r#"{"message":{"base":["is wrong","is old"]}}glab: 400 (HTTP 400)"#).unwrap(),
        "is wrong. is old"
    );
    assert_eq!(
        said(r#"{"message":"Validation Failed","errors":[{"message":"A pull request already exists"}]}"#).unwrap(),
        "Validation Failed. A pull request already exists"
    );
}

#[tokio::test]
async fn writes_once_and_exactly_what_was_shown() {
    let text = "Checked: 2 components\n`$(whoami)` \"quoted\"";
    let f = fake(r#"{"iid":14}"#, "", 0);
    comment(&f.state, URL, Gitlab, 7, text).await.unwrap();
    approve(&f.state, URL, Gitlab, 7, SHA).await.unwrap();
    merge(&f.state, URL, Gitlab, 7, SHA).await.unwrap();
    let new = |draft| NewRequest {
        from: "feature/a".into(),
        to: "uat".into(),
        title: "Rate".into(),
        text: "What it does".into(),
        draft,
    };
    let made = create(&f.state, URL, Gitlab, &new(true)).await.unwrap();
    assert_eq!(made["number"], 14);
    let p = "projects/team%2Fsub%2Fapp/merge_requests";
    let head = "api --hostname gitlab.example.com --method";
    let json = "--header Content-Type: application/json --input -";
    assert_eq!(
        f.file("asked"),
        [
            format!("{head} POST {json} {p}/7/notes"),
            format!("{head} POST {json} {p}/7/approve"),
            format!("{head} PUT {json} {p}/7/merge"),
            format!("{head} POST {json} {p}"),
        ]
    );
    let sent: Vec<Value> = f
        .file("sent")
        .iter()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(sent[0], json!({ "body": text }));
    assert_eq!(sent[1], json!({ "sha": SHA }));
    assert_eq!(
        sent[2],
        json!({ "sha": SHA, "should_remove_source_branch": false })
    );
    assert_eq!(sent[3]["title"], "Draft: Rate");

    let f = fake(r#"{"number":15}"#, "", 0);
    merge(&f.state, HUB, Github, 7, SHA).await.unwrap();
    create(&f.state, HUB, Github, &new(false)).await.unwrap();
    comment(&f.state, HUB, Github, 7, "Hi").await.unwrap();
    approve(&f.state, HUB, Github, 7, SHA).await.unwrap();
    let paths: Vec<String> = f
        .file("asked")
        .iter()
        .map(|l| l.rsplit(' ').next().unwrap().to_owned())
        .collect();
    assert_eq!(
        paths,
        [
            "repos/team/app/pulls/7/merge",
            "repos/team/app/pulls",
            "repos/team/app/issues/7/comments",
            "repos/team/app/pulls/7/reviews"
        ]
    );
    let sent: Vec<Value> = f
        .file("sent")
        .iter()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(sent[0], json!({ "sha": SHA, "merge_method": "merge" }));
    assert_eq!(sent[1]["head"], "feature/a");
    assert_eq!(sent[3], json!({ "event": "APPROVE", "commit_id": SHA }));
}

#[tokio::test]
async fn a_write_is_never_sent_twice() {
    let f = fake("", "Post \"https://x\": read: connection reset by peer", 1);
    let e = comment(&f.state, URL, Gitlab, 7, "Hi")
        .await
        .unwrap_err()
        .to_string();
    assert!(e.contains("isn’t known whether it went through"), "{e}");
    assert_eq!(f.file("asked").len(), 1);
    let f = fake(
        r#"{"message":"401 Unauthorized"}"#,
        "glab: 401 Unauthorized (HTTP 401)",
        1,
    );
    let e = merge(&f.state, URL, Gitlab, 7, SHA)
        .await
        .unwrap_err()
        .to_string();
    assert!(e.contains("may not merge this one"), "{e}");
    // Refused before anything is asked.
    let f = fake("", "", 0);
    assert!(comment(&f.state, URL, Gitlab, 7, "  ").await.is_err());
    assert!(merge(&f.state, URL, Gitlab, 7, "main").await.is_err());
    let same = NewRequest {
        from: "uat".into(),
        to: "uat".into(),
        title: "x".into(),
        text: String::new(),
        draft: false,
    };
    assert!(create(&f.state, URL, Gitlab, &same).await.is_err());
    let odd = NewRequest {
        from: "--flag".into(),
        to: "uat".into(),
        title: "x".into(),
        text: String::new(),
        draft: false,
    };
    assert!(create(&f.state, URL, Gitlab, &odd).await.is_err());
    assert!(f.file("asked").is_empty());
}

#[test]
fn a_log_ends_at_its_error() {
    let hub = "\u{feff}2026-12-28T10:00:00.1234567Z ##[group]Run\n2026-12-28T10:00:01.1234567Z \u{1b}[31mBad\u{1b}[0m thing\n2026-12-28T10:00:02.1234567Z ##[error]Process completed with exit code 1.\n2026-12-28T10:00:03.1234567Z Cleaning up";
    assert_eq!(
        tail(hub),
        "##[group]Run\nBad thing\n##[error]Process completed with exit code 1."
    );
    let lab = "section_start:1:x\r\u{1b}[0Kone\n10%\r90%\rtwo\n\nERROR: Job failed: exit code 1";
    assert_eq!(tail(lab), "one\ntwo\nERROR: Job failed: exit code 1");
    let long: Vec<String> = (0..500).map(|i| i.to_string()).collect();
    assert_eq!(tail(&long.join("\n")).lines().count(), LOG_LINES);
}

#[test]
fn leaves_out_whole_repositories() {
    let mut v = json!([{ "number": 1, "_links": {}, "head": { "ref": "a", "sha": "1", "user": {}, "repo": { "full_name": "t/a", "size": 5 } }, "base": { "ref": "b", "repo": null } }]);
    slim(&mut v);
    assert_eq!(
        v,
        json!([{ "number": 1, "head": { "ref": "a", "sha": "1", "repo": { "full_name": "t/a" } }, "base": { "ref": "b", "repo": { "full_name": null } } }])
    );
}
