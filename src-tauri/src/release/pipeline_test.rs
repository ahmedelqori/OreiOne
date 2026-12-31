//! The pipeline against a real git repository in a temporary folder and the
//! pretend orgs of release_e2e.rs.

use super::*;
use crate::release_e2e::{classes, release, Fake};

pub(crate) fn sh(dir: &Path, a: &[&str]) -> String {
    let o = std::process::Command::new("git")
        .args(["-c", "user.name=Dana", "-c", "user.email=dana@example.com"])
        .args(a)
        .current_dir(dir)
        .output()
        .unwrap();
    assert!(
        o.status.success(),
        "{a:?}: {}",
        String::from_utf8_lossy(&o.stderr)
    );
    String::from_utf8(o.stdout).unwrap()
}

pub(crate) struct Repo {
    pub(crate) f: Fake,
    pub(crate) url: String,
    pub(crate) clone: PathBuf,
}

pub(crate) const CLASSES: &str = "src/app/main/core/classes";

impl Repo {
    /// Branches dev, uat and main, all with the same project.
    pub(crate) async fn new() -> Repo {
        let f = Fake::new(&[
            (
                "dev@x.com",
                &[("Same", "s"), ("Changed", "new"), ("Added", "a")],
            ),
            (
                "uat@x.com",
                &[("Same", "s"), ("Changed", "old"), ("Gone", "g")],
            ),
        ])
        .await;
        let root = f.dir.path().to_owned();
        sh(&root, &["init", "--bare", "-q", "-b", "main", "remote.git"]);
        sh(&root, &["clone", "-q", "remote.git", "clone"]);
        let clone = root.join("clone");
        let r = Repo {
            url: root.join("remote.git").display().to_string(),
            f,
            clone,
        };
        r.write(
            "sfdx-project.json",
            r#"{"packageDirectories":[{"path":"src/app","default":true}]}"#,
        );
        r.write("README.md", "hello");
        r.write(&format!("{CLASSES}/util/Changed.cls"), "old");
        r.write(&format!("{CLASSES}/Same.cls"), "s");
        r.write(&format!("{CLASSES}/Gone.cls"), "g");
        r.push("main", "Start");
        for b in ["dev", "uat"] {
            sh(&r.clone, &["push", "-q", "origin", &format!("main:{b}")]);
        }
        r
    }
    pub(crate) fn write(&self, path: &str, text: &str) {
        let p = self.clone.join(path);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, text).unwrap();
    }
    pub(crate) fn push(&self, to: &str, message: &str) {
        sh(&self.clone, &["add", "-A"]);
        sh(&self.clone, &["commit", "-q", "-m", message]);
        sh(
            &self.clone,
            &["push", "-q", "origin", &format!("HEAD:{to}")],
        );
    }
    fn remote(&self, a: &[&str]) -> String {
        sh(Path::new(&self.url), a)
    }
    fn files(&self, branch: &str) -> Vec<String> {
        let out = self.remote(&["ls-tree", "-r", "--name-only", branch]);
        out.lines().map(str::to_owned).collect()
    }
    async fn compare(&self, branch: &str, org: &str, save: bool) -> R<Value> {
        let input = BranchInput {
            url: self.url.clone(),
            branch: branch.into(),
            org: org.into(),
            types: vec!["ApexClass".into()],
            save,
            drift: false,
            align: false,
        };
        compare_branch(&self.f.state, input).await
    }
    async fn save(
        &self,
        c: &Value,
        items: &[&str],
        deletes: &[&str],
        to: Option<&str>,
    ) -> R<Value> {
        // commit-tree needs a name, whatever this computer's git settings are.
        let dir = repo(&self.f.state, &self.url).await?.0;
        plain(&dir, &["config", "user.name", "Dana"]).await?;
        plain(&dir, &["config", "user.email", "dana@example.com"]).await?;
        let input = SaveInput {
            id: c["id"].as_u64().unwrap() as u32,
            items: classes(items),
            deletes: classes(deletes),
            message: "Sprint 9\n\nFrom DEV".into(),
            to: to.map(Into::into),
        };
        save(&self.f.state, input).await
    }
}

fn states(c: &Value) -> Vec<String> {
    c["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| {
            format!(
                "{}={}",
                i["name"].as_str().unwrap(),
                i["state"].as_str().unwrap()
            )
        })
        .collect()
}

#[tokio::test]
async fn saves_only_the_picks_where_the_project_keeps_them() {
    let r = Repo::new().await;
    let c = r.compare("dev", "dev@x.com", true).await.unwrap();
    assert_eq!(
        states(&c),
        [
            "Added=new",
            "Changed=changed",
            "Gone=targetOnly",
            "Same=same"
        ]
    );
    // It can't be sent to an org by mistake.
    assert!(start(&r.f.state, release(&c, &["Changed"], &[]))
        .await
        .is_err());
    let s = r
        .save(&c, &["Added", "Changed"], &["Gone"], None)
        .await
        .unwrap();
    assert_eq!(
        (s["branch"].as_str(), s["files"].as_u64()),
        (Some("dev"), Some(3))
    );
    assert_eq!(
        r.files("dev"),
        [
            "README.md",
            "sfdx-project.json",
            &format!("{CLASSES}/Added.cls"),
            &format!("{CLASSES}/Same.cls"),
            &format!("{CLASSES}/util/Changed.cls"),
        ]
    );
    assert_eq!(
        r.remote(&["show", &format!("dev:{CLASSES}/util/Changed.cls")]),
        "new"
    );
    assert_eq!(
        r.remote(&["log", "-1", "--format=%s|%an|%b", "dev"]).trim(),
        "Sprint 9|Dana|From DEV"
    );
    // One new commit on top of what was there; the other branches didn't move.
    assert_eq!(r.remote(&["rev-list", "--count", "main..dev"]).trim(), "1");
    assert_eq!(r.files("uat").len(), 5);
    let again = r.compare("dev", "dev@x.com", true).await.unwrap();
    assert_eq!(states(&again), ["Added=same", "Changed=same", "Same=same"]);
}

#[tokio::test]
async fn never_overwrites_a_push_it_did_not_see() {
    let r = Repo::new().await;
    let c = r.compare("dev", "dev@x.com", true).await.unwrap();
    r.write(&format!("{CLASSES}/Same.cls"), "theirs");
    r.push("dev", "Their change");
    let e = r.save(&c, &["Added"], &[], None).await.unwrap_err();
    assert!(e.to_string().contains("Someone pushed"), "{e}");
    assert_eq!(
        r.remote(&["log", "-1", "--format=%s", "dev"]).trim(),
        "Their change"
    );
}

#[tokio::test]
async fn dates_merged_work_by_its_merge() {
    let r = Repo::new().await;
    // An old commit that reaches uat only with a later merge.
    sh(&r.clone, &["checkout", "-q", "-b", "work"]);
    r.write(&format!("{CLASSES}/util/Changed.cls"), "merged");
    sh(&r.clone, &["add", "-A"]);
    let old = "2020-01-01T00:00:00Z";
    let at = |date: &str, a: &[&str]| {
        let o = std::process::Command::new("git")
            .args(["-c", "user.name=Sam", "-c", "user.email=sam@example.com"])
            .args(a)
            .env("GIT_COMMITTER_DATE", date)
            .current_dir(&r.clone)
            .output()
            .unwrap();
        assert!(o.status.success(), "{o:?}");
    };
    at(old, &["commit", "-q", "-m", "Work"]);
    sh(&r.clone, &["checkout", "-q", "main"]);
    let merged = "2030-01-02T03:04:05Z";
    at(merged, &["merge", "-q", "--no-ff", "-m", "Merge", "work"]);
    sh(&r.clone, &["push", "-q", "origin", "HEAD:uat"]);
    let c = r.compare("uat", "dev@x.com", true).await.unwrap();
    let find = |n: &str| {
        let all = c["items"].as_array().unwrap();
        all.iter().find(|i| i["name"] == n).unwrap().clone()
    };
    let i = find("Changed");
    assert!(i["targetModified"]
        .as_str()
        .unwrap()
        .starts_with("2030-01-02T03:04:05"));
    assert_eq!(i["targetModifiedBy"], "Sam");
    assert_eq!(find("Same")["targetModifiedBy"], "Dana");
}

#[tokio::test]
async fn a_protected_branch_takes_a_new_branch_instead() {
    let r = Repo::new().await;
    let hook = Path::new(&r.url).join("hooks/pre-receive");
    std::fs::write(
        &hook,
        "#!/bin/sh\nwhile read a b ref; do [ $ref = refs/heads/main ] && exit 1; done; exit 0\n",
    )
    .unwrap();
    #[cfg(unix)]
    std::fs::set_permissions(&hook, std::os::unix::fs::PermissionsExt::from_mode(0o700)).unwrap();
    let c = r.compare("main", "dev@x.com", true).await.unwrap();
    let e = r.save(&c, &["Added"], &[], None).await.unwrap_err();
    assert!(e.to_string().contains("new branch"), "{e}");
    assert!(r
        .save(&c, &["Added"], &[], Some("uat"))
        .await
        .unwrap_err()
        .to_string()
        .contains("already"));
    r.save(&c, &["Added"], &[], Some("save/main-1"))
        .await
        .unwrap();
    assert_eq!(
        r.remote(&["rev-list", "--count", "main..save/main-1"])
            .trim(),
        "1"
    );
}

#[tokio::test]
async fn deploys_a_branch_and_shows_the_board() {
    let r = Repo::new().await;
    let c = r.compare("dev", "dev@x.com", true).await.unwrap();
    r.save(&c, &["Added", "Changed"], &[], None).await.unwrap();
    let names = ["dev", "uat", "main", "nope"].map(String::from);
    let b = board(&r.f.state, &r.url, &names).await.unwrap();
    assert_eq!(b["steps"][0], json!({ "ahead": 1, "behind": 0 }));
    assert_eq!(b["steps"][2], json!({ "ahead": null, "behind": null }));
    assert_eq!(b["rows"][0]["name"], "Added");
    assert_eq!(b["rows"][0]["versions"], json!([0, null, null, null]));
    assert_eq!(b["rows"][1]["versions"], json!([0, 1, 1, null]));

    let c = r.compare("dev", "uat@x.com", false).await.unwrap();
    assert_eq!(
        states(&c),
        ["Added=new", "Changed=changed", "Gone=same", "Same=same"]
    );
    assert!(r.save(&c, &["Added"], &[], None).await.is_err());
    let x = start(&r.f.state, release(&c, &["Added", "Changed"], &[]))
        .await
        .unwrap();
    assert_eq!(x["release"]["source"], "dev branch");
    assert_eq!(r.f.get("uat@x.com", "Changed").as_deref(), Some("new"));
}

#[tokio::test]
async fn several_reads_at_once_do_not_meet() {
    let state = AppState::new(
        std::env::temp_dir().join(format!("pipeline-at-once-{}", std::process::id())),
        Default::default(),
    );
    let url = "https://gitlab.com/acme/at-once";
    let four = || async {
        let (a, b, c, d) = tokio::join!(
            repo(&state, url),
            repo(&state, url),
            repo(&state, url),
            repo(&state, url)
        );
        [a, b, c, d]
    };
    let (a, b, c) = tokio::join!(four(), four(), four());
    let bad: Vec<_> = [a, b, c]
        .into_iter()
        .flatten()
        .filter_map(Result::err)
        .collect();
    let _ = std::fs::remove_dir_all(&state.dir);
    assert!(bad.is_empty(), "{bad:?}");
}

#[tokio::test]
async fn starts_an_empty_repository_and_makes_branches() {
    let mut r = Repo::new().await;
    sh(
        r.f.dir.path(),
        &["init", "--bare", "-q", "-b", "main", "empty.git"],
    );
    r.url = r.f.dir.path().join("empty.git").display().to_string();
    let c = r.compare("dev", "dev@x.com", true).await.unwrap();
    r.save(&c, &["Added"], &[], None).await.unwrap();
    assert_eq!(
        r.files("dev"),
        [
            "force-app/main/default/classes/Added.cls",
            "sfdx-project.json"
        ]
    );
    branch(&r.f.state, &r.url, "uat", "dev").await.unwrap();
    assert!(branch(&r.f.state, &r.url, "uat", "dev").await.is_err());
    let o = open(&r.f.state, &r.url, true).await.unwrap();
    assert_eq!(o["branches"].as_array().unwrap().len(), 2);
    // A branch that isn't there is a mistake once the repository has others.
    assert!(r.compare("sit", "dev@x.com", true).await.is_err());
}

#[test]
fn takes_only_addresses_without_secrets() {
    let web = |u: &str| check_url(u).map(|x| x.1).ok();
    assert_eq!(
        web("https://gitlab.com/a/b/c.git").as_deref(),
        Some("https://gitlab.com/a/b/c")
    );
    assert_eq!(
        web("git@github.com:team/app.git").as_deref(),
        Some("https://github.com/team/app")
    );
    assert_eq!(
        web("ssh://git@git.bank.ae:2222/a/b.git").as_deref(),
        Some("https://git.bank.ae/a/b")
    );
    for bad in [
        "https://me:glpat-secret@gitlab.com/a/b",
        "https://ghp_0123456789abcdefghijkl@github.com/a/b",
        "ext::sh -c id",
        "http://gitlab.com/a/b",
        "--upload-pack=x",
        "git@-oProxyCommand=x:a/b",
        "https://gitlab.com/a/../b",
        "",
    ] {
        assert_eq!(web(bad), None, "{bad}");
    }
    assert!(check_branch("feature/LS-12").is_ok());
    for bad in ["", "-x", "a..b", "a b", "a/.b", "x.lock", "HEAD", "a//b"] {
        assert!(check_branch(bad).is_err(), "{bad}");
    }
}

#[tokio::test]
async fn finds_the_site_behind_an_ssh_name() {
    assert_eq!(
        site_of("host work\nuser git\nhostname gitlab.com\nport 22\n"),
        Some("gitlab.com")
    );
    assert_eq!(site_of("hostname work\n"), None);
    assert_eq!(site_of("hostname a.b/evil\n"), None);
    // Real sites and HTTPS addresses stay as they are.
    for u in ["git@gitlab.com:a/b.git", "https://intranet/a/b"] {
        let (url, web) = check_url(u).unwrap();
        assert_eq!(real_web(&url, web.clone()).await, web);
    }
    let e = explain("git@gitlab.com: Permission denied (publickey).").to_string();
    assert!(e.contains(".ssh/config"), "{e}");
}

#[test]
fn knows_whose_file_it_is() {
    let is = |p: &str| component_of(p).map(|((k, n), t)| format!("{k}|{n}|{t}"));
    for (p, want) in [
        ("a/classes/util/A.cls-meta.xml", "ApexClass|A|cls-meta.xml"),
        ("a/lwc/box/box.js", "LightningComponentBundle|box|box.js"),
        (
            "a/objects/T__c/fields/X__c.field-meta.xml",
            "CustomField|T__c.X__c|field-meta.xml",
        ),
        (
            "a/objects/T__c/T__c.object-meta.xml",
            "CustomObject|T__c|object-meta.xml",
        ),
        (
            "a/layouts/T__c-My %28x%29.layout-meta.xml",
            "Layout|T__c-My (x)|layout-meta.xml",
        ),
        (
            "a/customMetadata/T.R.md-meta.xml",
            "CustomMetadata|T.R|md-meta.xml",
        ),
        (
            "a/reports/F/R.report-meta.xml",
            "Report|F/R|report-meta.xml",
        ),
        ("a/staticresources/x/js/a.js", "StaticResource|x|/js/a.js"),
        (
            "a/staticresources/x.resource-meta.xml",
            "StaticResource|x|.resource-meta.xml",
        ),
        // A package folder called pages.
        ("pages/main/classes/A.cls", "ApexClass|A|cls"),
        // Apex in a folder of any name.
        ("a/tests/System/A.cls", "ApexClass|A|cls"),
        (
            "a/rate/T.trigger-meta.xml",
            "ApexTrigger|T|trigger-meta.xml",
        ),
    ] {
        assert_eq!(is(p).as_deref(), Some(want));
    }
    assert_eq!(is("a/classes/README.md"), None);
    assert_eq!(is("a/tests/x.flow-meta.xml"), None);
    let own = |k: &str, n: &str| ours(&(k.into(), n.into()));
    assert!(own("CustomField", "Account.Tier__c") && own("CustomObject", "Tier__c"));
    assert!(
        !own("CustomObject", "Account")
            && !own("CustomField", "Account.pkg__Tier__c")
            && !own("ApexClass", "pkg__A")
    );
}

#[tokio::test]
async fn follows_tasks_through_the_branches() {
    let r = Repo::new().await;
    let git = |a: &[&str]| sh(&r.clone, a);
    let file = |n: &str| format!("{CLASSES}/{n}.cls");
    // LS-1: merged into dev by a merge request, then deleted. Its commit doesn't name the key.
    git(&["checkout", "-q", "-b", "feature/LS-1-rate", "main"]);
    r.write(&file("Rate"), "1");
    r.push("feature/LS-1-rate", "Add the rate");
    git(&["push", "-q", "origin", "HEAD:refs/merge-requests/12/head"]);
    git(&["checkout", "-q", "-b", "dev", "origin/dev"]);
    let body = "See merge request team/app!12";
    git(&[
        "merge",
        "-q",
        "--no-ff",
        "-m",
        "Merge branch 'feature/LS-1-rate' into 'dev'",
        "-m",
        body,
        "feature/LS-1-rate",
    ]);
    git(&["push", "-q", "origin", "dev", ":feature/LS-1-rate"]);
    // ls-2: a second commit isn't merged yet.
    r.write(&file("Two"), "1");
    r.push("dev", "ls-2: first part");
    git(&["checkout", "-q", "-b", "fix/ls-2"]);
    r.write(&file("Two"), "2");
    r.push("fix/ls-2", "second part");
    git(&["push", "-q", "origin", "HEAD:refs/merge-requests/13/head"]);
    // LS-3: a new branch without work. Linked by hand: no key, cherry-picked into uat.
    git(&["push", "-q", "origin", "main:LS-3"]);
    git(&["checkout", "-q", "-b", "onboarding", "main"]);
    r.write(&file("Partner"), "1");
    r.push("onboarding", "Onboard partners");
    git(&["checkout", "-q", "-b", "uat", "origin/uat"]);
    r.write(&file("Other"), "1");
    r.push("uat", "LS-10: other work");
    git(&["cherry-pick", "onboarding"]);
    git(&["push", "-q", "origin", "uat"]);

    let ask = async |fresh: bool| {
        let wanted = |key: &str, b: &[&str]| track::Wanted {
            key: key.into(),
            branches: b.iter().map(|x| x.to_string()).collect(),
        };
        let input = track::TrackInput {
            url: r.url.clone(),
            fresh,
            stages: ["dev", "uat", "main"].map(String::from).into(),
            tasks: vec![
                wanted("LS-1", &[]),
                wanted("LS-2", &[]),
                wanted("LS-3", &[]),
                wanted("T-4", &["onboarding"]),
                wanted("T-5", &[]),
            ],
        };
        track::track(&r.f.state, input).await.unwrap()
    };
    let all = ask(true).await;
    let t = &all["tasks"];
    assert_eq!(t["LS-1"]["stages"], json!(["all", "none", "none"]));
    assert_eq!(
        t["LS-1"]["requests"],
        json!([{ "number": 12, "merged": true }])
    );
    assert_eq!(t["LS-1"]["branches"], json!([]));
    assert_eq!(t["LS-2"]["stages"], json!(["some", "none", "none"]));
    assert_eq!(
        t["LS-2"]["requests"],
        json!([{ "number": 13, "merged": false }])
    );
    assert_eq!(
        t["LS-3"],
        json!({ "branches": ["LS-3"], "commits": [], "count": 0, "requests": [], "stages": [null, null, null] })
    );
    assert_eq!(t["T-4"]["stages"], json!(["none", "all", "none"]));
    assert!(t["T-5"].is_null());
    let names: Vec<_> = all["branches"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["LS-3", "fix/ls-2", "onboarding"]);
    // Without asking the server again, it still knows the requests.
    assert_eq!(ask(false).await["tasks"], *t);
}

#[test]
fn finds_keys_in_names() {
    let k = |t: &str| track::keys_in(t).join(" ");
    assert_eq!(k("feature/lsad-10-fix LS-6612"), "LSAD-10 LS-6612");
    assert_eq!(k("LS-1a 2026-12 -5 x- LS-12, é-3"), "LS-12");
}

#[tokio::test]
async fn warns_when_two_branches_change_the_same_component() {
    let r = Repo::new().await;
    let git = |a: &[&str]| sh(&r.clone, a);
    let start = |b: &str, from: &str| {
        git(&["checkout", "-q", "-b", b, from]);
    };
    let class = |n: &str, text: &str| r.write(&format!("{CLASSES}/{n}.cls"), text);
    // Two tasks on one class: git can't merge these.
    start("feature/LS-1-rate", "main");
    class("Same", "one");
    r.push("feature/LS-1-rate", "Rate");
    // The same task again, for another org, isn't a third side.
    git(&["push", "-q", "origin", "HEAD:LS-1-uat"]);
    start("LS-1-sit", "main");
    class("Same", "one, for sit");
    r.push("LS-1-sit", "Rate for sit");
    start("feature/LS-2-tier", "main");
    class("Same", "two");
    class("util/Added", "2");
    r.write("README.md", "two");
    r.push("feature/LS-2-tier", "Tier");
    // Built on LS-2, and adds its own to another class.
    start("feature/LS-3-more", "feature/LS-2-tier");
    class("Gone", "3");
    r.push("feature/LS-3-more", "More");
    // One bundle, other files: they merge, and still need a look.
    let bundle = |f: &str| r.write(&format!("src/app/main/lwc/card/{f}"), "x");
    start("feature/LS-4-card", "main");
    bundle("card.js");
    r.push("feature/LS-4-card", "Card");
    start("card-style", "main");
    bundle("card.css");
    r.push("card-style", "Style");

    let ask = async |linked: &[&str]| {
        let input = track::TrackInput {
            url: r.url.clone(),
            fresh: false,
            stages: ["dev", "uat", "main"].map(String::from).into(),
            tasks: vec![track::Wanted {
                key: "LS-4".into(),
                branches: linked.iter().map(|x| x.to_string()).collect(),
            }],
        };
        let all = conflicts::conflicts(&r.f.state, input).await.unwrap();
        let row = |v: &Value| {
            let of = |b: &Value| keys(b["name"].as_str().unwrap());
            let mut b: Vec<String> = v["branches"].as_array().unwrap().iter().map(of).collect();
            b.sort();
            let name = v["name"].as_str().unwrap();
            format!("{name} {} {}", v["clash"], b.join(","))
        };
        let rows: Vec<String> = all.as_array().unwrap().iter().map(row).collect();
        rows
    };
    fn keys(name: &str) -> String {
        track::keys_in(name).pop().unwrap_or(name.to_owned())
    }
    let (dir, _) = repo(&r.f.state, &r.url).await.unwrap();
    fetch(&dir).await.unwrap();
    let found = ask(&[]).await;
    assert_eq!(found.len(), 2, "{found:?}");
    assert!(
        found[0] == "Same true LS-1,LS-2" || found[0] == "Same true LS-1,LS-3",
        "{found:?}"
    );
    assert_eq!(found[1], "card false LS-4,card-style");
    let stem = |n: &str| conflicts::stem(n, &["env/qa".into(), "qa".into()]);
    assert_eq!(
        ["feature/Rate-uat", "rate_dev-qa", "dev"].map(stem),
        ["rate", "rate", "dev"]
    );
    // Linked to the same task, the two branches are one piece of work.
    assert_eq!(ask(&["card-style"]).await.len(), 1);
    // Once a stage has it, it's no longer waiting.
    git(&["push", "-q", "origin", "feature/LS-2-tier:dev"]);
    fetch(&dir).await.unwrap();
    assert_eq!(ask(&[]).await.len(), 1);
}
