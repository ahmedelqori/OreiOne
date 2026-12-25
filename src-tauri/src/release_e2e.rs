//! Releases between pretend orgs (testdata/fake-sf.py: folders of classes), from
//! comparing to undoing. `reads_two_real_orgs` compares two real ones; it's
//! ignored by `cargo test` and only reads:
//!
//! ```text
//! MDIVO_SF_E2E_FROM=<sandbox> MDIVO_SF_E2E_TO=<sandbox> cargo test --lib release_e2e -- --ignored --nocapture
//! ```
//!
//! `checks_between_two_real_orgs` also sends a check (`--dry-run`) of
//! `MDIVO_SF_E2E_PICKS=ApexClass:Name,…`, which changes nothing but shows in the
//! target's deployment history. Without picks it only lists what differs.

use crate::commands::AppState;
use crate::deploy::{Item, WorkDir};
use crate::release::*;
use crate::settings::Settings;
use crate::sf::{Sf, SfError};
use serde_json::{json, Value};
use std::path::PathBuf;

pub(crate) struct Fake {
    pub(crate) dir: WorkDir,
    pub(crate) state: AppState,
}

impl Fake {
    pub(crate) async fn new(orgs: &[(&str, &[(&str, &str)])]) -> Self {
        let dir = WorkDir::new("release-e2e").unwrap();
        let sf = dir
            .write("sf", include_str!("testdata/fake-sf.py"))
            .unwrap();
        #[cfg(unix)]
        std::fs::set_permissions(&sf, std::os::unix::fs::PermissionsExt::from_mode(0o700)).unwrap();
        let state = AppState::new(dir.path().join("app"), Settings::default());
        *state.sf.lock().await = Some(Sf {
            path: sf,
            env_path: std::env::var_os("PATH"),
            pass: None,
        });
        let f = Fake { dir, state };
        for (org, classes) in orgs {
            std::fs::create_dir_all(f.dir.path().join("orgs").join(org)).unwrap();
            for (name, text) in *classes {
                f.put(org, name, text);
            }
        }
        f
    }
    fn class(&self, org: &str, name: &str) -> PathBuf {
        self.dir
            .path()
            .join("orgs")
            .join(org)
            .join(format!("{name}.cls"))
    }
    pub(crate) fn put(&self, org: &str, name: &str, text: &str) {
        std::fs::write(self.class(org, name), text).unwrap();
    }
    pub(crate) fn get(&self, org: &str, name: &str) -> Option<String> {
        std::fs::read_to_string(self.class(org, name)).ok()
    }
    async fn compare(&self, to: &str) -> Value {
        self.try_compare(to).await.unwrap()
    }
    async fn try_compare(&self, to: &str) -> Result<Value, SfError> {
        compare(
            &self.state,
            CompareInput {
                source: "dev@x.com".into(),
                target: to.into(),
                types: vec!["ApexClass".into()],
            },
        )
        .await
    }
    fn deploys(&self) -> usize {
        std::fs::read_to_string(self.dir.path().join("calls.log"))
            .unwrap()
            .lines()
            .filter(|l| l.starts_with("project deploy start"))
            .count()
    }
}

pub(crate) fn classes(names: &[&str]) -> Vec<Item> {
    vec![Item {
        kind: "ApexClass".into(),
        members: names.iter().map(|n| n.to_string()).collect(),
    }]
}

pub(crate) fn release(id: &Value, items: &[&str], deletes: &[&str]) -> StartInput {
    StartInput {
        id: id["id"].as_u64().unwrap() as u32,
        items: classes(items),
        deletes: classes(deletes),
        name: "Sprint 9".into(),
        notes: String::new(),
        quick: None,
        options: Options::default(),
    }
}

const DEV: (&str, &[(&str, &str)]) = (
    "dev@x.com",
    &[("Same", "s"), ("Changed", "new"), ("Added", "a")],
);
const UAT: (&str, &[(&str, &str)]) = (
    "uat@x.com",
    &[("Same", "s"), ("Changed", "old"), ("Gone", "g")],
);

#[tokio::test]
async fn releases_and_undoes() {
    let f = Fake::new(&[DEV, UAT]).await;
    let c = f.compare("uat@x.com").await;
    let states: Vec<String> = c["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| {
            format!(
                "{} {}",
                i["name"].as_str().unwrap(),
                i["state"].as_str().unwrap()
            )
        })
        .collect();
    assert_eq!(
        states,
        [
            "Added new",
            "Changed changed",
            "Gone targetOnly",
            "Same same"
        ]
    );

    // A check sends the same things and keeps nothing.
    let mut check = release(&c, &["Changed", "Added"], &["Gone"]);
    check.options.check_only = true;
    start(&f.state, check).await.unwrap();
    assert_eq!(f.get("uat@x.com", "Changed").unwrap(), "old");
    assert!(list(&f.state.dir).is_empty());

    let r = start(&f.state, release(&c, &["Changed", "Added"], &["Gone"]))
        .await
        .unwrap();
    assert_eq!(f.get("uat@x.com", "Changed").unwrap(), "new");
    assert_eq!(f.get("uat@x.com", "Added").unwrap(), "a");
    assert_eq!(f.get("uat@x.com", "Gone"), None);
    let id = r["release"]["id"].as_str().unwrap().to_owned();
    assert!(settle(&f.state, &id).await.unwrap().1);

    let l = look_at(&f.state, &id).await.unwrap();
    assert_eq!(l["differs"], json!([]), "the org is as released");
    assert_eq!(
        l["remove"],
        json!([{ "type": "ApexClass", "name": "Added" }])
    );

    // Someone changes it afterwards: undo stops, until told to go on.
    f.put("uat@x.com", "Changed", "hotfix");
    let input = |id: &str, overwrite| UndoInput {
        id: id.into(),
        overwrite,
        confirmed: None,
    };
    let e = undo(&f.state, input(&id, false)).await.unwrap_err();
    assert!(e.to_string().contains("Changed changed in the org"), "{e}");
    assert_eq!(f.get("uat@x.com", "Changed").unwrap(), "hotfix");

    let u = undo(&f.state, input(&id, true)).await.unwrap();
    assert_eq!(f.get("uat@x.com", "Changed").unwrap(), "old");
    assert_eq!(f.get("uat@x.com", "Added"), None);
    assert_eq!(f.get("uat@x.com", "Gone").unwrap(), "g");
    let undo_id = u["release"]["id"].as_str().unwrap().to_owned();
    settle(&f.state, &undo_id).await.unwrap();
    assert!(undo(&f.state, input(&id, true)).await.is_err(), "only once");

    // Undoing the undo brings back what was there just before it.
    undo(&f.state, input(&undo_id, false)).await.unwrap();
    assert_eq!(f.get("uat@x.com", "Changed").unwrap(), "hotfix");
    assert_eq!(f.get("uat@x.com", "Added").unwrap(), "a");
    assert_eq!(f.get("uat@x.com", "Gone"), None);
}

#[tokio::test]
async fn stops_when_the_target_changed_since_comparing() {
    let f = Fake::new(&[DEV, UAT]).await;
    let c = f.compare("uat@x.com").await;
    f.put("uat@x.com", "Changed", "hotfix");
    let e = start(&f.state, release(&c, &["Changed"], &[]))
        .await
        .unwrap_err();
    assert!(e.to_string().contains("Someone changed Changed"), "{e}");
    f.put("uat@x.com", "Added", "made by hand");
    assert!(start(&f.state, release(&c, &["Added"], &[])).await.is_err());
    assert_eq!(f.deploys(), 0);
    assert!(list(&f.state.dir).is_empty());
}

#[tokio::test]
async fn production_asks_first() {
    let f = Fake::new(&[DEV, ("prod@x.com", &[("Changed", "old")])]).await;
    let c = f.compare("prod@x.com").await;
    assert_eq!(c["production"], true);
    let e = start(&f.state, release(&c, &["Changed"], &[]))
        .await
        .unwrap_err();
    let SfError::Production { confirm, .. } = e else {
        panic!("{e}")
    };
    assert_eq!(f.deploys(), 0);
    let mut yes = release(&c, &["Changed"], &[]);
    yes.options.confirmed = Some(confirm);
    let r = start(&f.state, yes).await.unwrap();
    assert_eq!(f.get("prod@x.com", "Changed").unwrap(), "new");
    let id = r["release"]["id"].as_str().unwrap().to_owned();
    settle(&f.state, &id).await.unwrap();
    let e = undo(
        &f.state,
        UndoInput {
            id,
            overwrite: false,
            confirmed: None,
        },
    )
    .await
    .unwrap_err();
    assert!(matches!(e, SfError::Production { .. }), "{e}");
}

#[tokio::test]
async fn a_failed_read_is_not_an_empty_org() {
    let f = Fake::new(&[DEV, UAT]).await;
    f.dir.write("retrieve-fails", "").unwrap();
    assert!(f.try_compare("uat@x.com").await.is_err());
}

#[tokio::test]
async fn refuses_what_was_not_offered() {
    let f = Fake::new(&[DEV, UAT]).await;
    let c = f.compare("uat@x.com").await;
    for (items, deletes) in [
        (vec!["Same"], vec![]),
        (vec![], vec!["Changed"]),
        (vec!["*"], vec![]),
        (vec!["Nope"], vec![]),
    ] {
        assert!(
            start(&f.state, release(&c, &items, &deletes))
                .await
                .is_err(),
            "{items:?} {deletes:?}"
        );
    }
    let mut quick = release(&c, &["Changed"], &[]);
    quick.quick = Some("0Af000000000009AAA".into());
    assert!(
        start(&f.state, quick).await.is_err(),
        "a check of something else"
    );
    assert_eq!(f.deploys(), 0);
}

#[tokio::test]
#[ignore]
async fn reads_two_real_orgs() {
    let var = |k: &str| std::env::var(k).unwrap_or_else(|_| panic!("set {k}"));
    let (from, to) = (var("MDIVO_SF_E2E_FROM"), var("MDIVO_SF_E2E_TO"));
    let types = std::env::var("MDIVO_SF_E2E_TYPES").unwrap_or_else(|_| "ApexClass".into());
    let dir = WorkDir::new("release-real").unwrap();
    let state = AppState::new(dir.path().to_path_buf(), Settings::default());
    let at = std::time::Instant::now();
    let c = compare(
        &state,
        CompareInput {
            source: from,
            target: to,
            types: types.split(',').map(str::to_owned).collect(),
        },
    )
    .await
    .unwrap();
    let mut counts = std::collections::BTreeMap::new();
    for i in c["items"].as_array().unwrap() {
        *counts
            .entry(format!("{} {}", i["type"], i["state"]))
            .or_insert(0) += 1;
    }
    println!(
        "{:?}\n{counts:#?}\nproduction {} unread {} skipped {} notes {}",
        at.elapsed(),
        c["production"],
        c["unread"],
        c["skipped"],
        c["notes"]
    );
}

#[tokio::test]
#[ignore]
async fn checks_between_two_real_orgs() {
    let var = |k: &str| std::env::var(k).unwrap_or_else(|_| panic!("set {k}"));
    let (from, to) = (var("MDIVO_SF_E2E_FROM"), var("MDIVO_SF_E2E_TO"));
    let picks = std::env::var("MDIVO_SF_E2E_PICKS").unwrap_or_default();
    let types = std::env::var("MDIVO_SF_E2E_TYPES").unwrap_or_else(|_| "ApexClass".into());
    let dir = WorkDir::new("release-check").unwrap();
    let state = AppState::new(dir.path().to_path_buf(), Settings::default());
    let again = || {
        compare(
            &state,
            CompareInput {
                source: from.clone(),
                target: to.clone(),
                types: types.split(',').map(str::to_owned).collect(),
            },
        )
    };
    let c = again().await.unwrap();
    assert_eq!(c["production"], false, "only between sandboxes");
    let items: Vec<Item> = picks
        .split(',')
        .filter_map(|p| p.split_once(':'))
        .map(|(kind, name)| Item {
            kind: kind.into(),
            members: vec![name.into()],
        })
        .collect();
    if items.is_empty() {
        for i in c["items"].as_array().unwrap() {
            if i["state"] == "new" || i["state"] == "changed" {
                println!("{} {}:{}", i["state"], i["type"], i["name"]);
            }
        }
        return;
    }
    let mut input = release(&c, &[], &[]);
    input.items = items;
    input.options.check_only = true;
    let r = start(&state, input).await.unwrap();
    println!("sent {r}");
    let cli = crate::commands::get_sf(&state).await.unwrap();
    let id = r["deployId"].as_str().unwrap();
    let mut info = Value::Null;
    for _ in 0..60 {
        info = crate::deploy::status_of(&cli, &to, id, true)
            .await
            .unwrap()
            .result;
        if FINISHED.contains(&info["status"].as_str().unwrap_or("")) {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_secs(3)).await;
    }
    println!("{info:#}");
    assert!(list(&state.dir).is_empty(), "a check keeps no release");
    let after = again().await.unwrap();
    assert_eq!(after["items"], c["items"], "the target didn't change");
}
