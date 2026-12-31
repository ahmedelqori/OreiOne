//! Requests and branches against a real git repository in a temporary folder and
//! the pretend orgs of release_e2e.rs.

use super::super::tests::{sh, Repo, CLASSES};
use super::*;
use crate::release_e2e::release;

const TEST: &str = "@isTest private class ChangedTest { Changed c; }";

fn asked(r: &Repo, number: Option<u64>, from: &str, sha: Option<String>) -> Wanted {
    Wanted {
        url: r.url.clone(),
        provider: Provider::Gitlab,
        number,
        from: from.into(),
        to: "uat".into(),
        sha,
    }
}

/// A branch that adds, changes and removes a class, and touches other files.
async fn with_request() -> (Repo, String) {
    let r = Repo::new().await;
    sh(&r.clone, &["checkout", "-q", "-b", "feature/LS-1", "main"]);
    r.write(&format!("{CLASSES}/util/Changed.cls"), "new");
    r.write(&format!("{CLASSES}/Added.cls"), "a, for 0D25g000000AbCdEAK");
    r.write(&format!("{CLASSES}/ChangedTest.cls"), TEST);
    r.write("src/app/main/profiles/Admin.profile-meta.xml", "<Profile/>");
    std::fs::remove_file(r.clone.join(format!("{CLASSES}/Gone.cls"))).unwrap();
    r.push("feature/LS-1", "LS-1 Rate");
    let sha = sh(&r.clone, &["rev-parse", "HEAD"]).trim().to_owned();
    (r, sha)
}

fn rows(v: &Value) -> Vec<String> {
    let of = |i: &Value| {
        format!(
            "{}={}",
            i["name"].as_str().unwrap(),
            i["state"].as_str().unwrap()
        )
    };
    v["items"].as_array().unwrap().iter().map(of).collect()
}

#[tokio::test]
async fn a_request_in_components() {
    let (r, sha) = with_request().await;
    let c = changes(
        &r.f.state,
        asked(&r, Some(7), "feature/LS-1", Some(sha.clone())),
    )
    .await
    .unwrap();
    assert_eq!(
        rows(&c),
        [
            "Added=new",
            "Changed=changed",
            "ChangedTest=new",
            "Gone=deleted"
        ]
    );
    assert_eq!(
        c["other"],
        json!(["src/app/main/profiles/Admin.profile-meta.xml"])
    );
    assert_eq!(c["tests"], json!(["ChangedTest"]));
    assert_eq!(c["clash"], json!([]));
    assert_eq!(c["commits"][0]["subject"], "LS-1 Rate");
    let f = |path: &str| format!("{CLASSES}/{path}");
    let base = c["base"].as_str().unwrap();
    let both = file(&r.f.state, &r.url, base, &sha, &f("util/Changed.cls"))
        .await
        .unwrap();
    assert_eq!(
        (&both["org"], &both["project"]),
        (&json!("old"), &json!("new"))
    );
    let gone = file(&r.f.state, &r.url, base, &sha, &f("Gone.cls"))
        .await
        .unwrap();
    assert_eq!(
        (&gone["org"], &gone["project"]),
        (&json!("g"), &Value::Null)
    );
    assert!(file(&r.f.state, &r.url, "HEAD", &sha, "x").await.is_err());
    assert!(file(&r.f.state, &r.url, base, &sha, "../x").await.is_err());
}

#[tokio::test]
async fn a_request_from_a_fork_is_found_by_its_number() {
    let (r, sha) = with_request().await;
    // Only the request's own name leads to it, as with a fork.
    sh(
        &r.clone,
        &[
            "push",
            "-q",
            "origin",
            "HEAD:refs/merge-requests/7/head",
            ":feature/LS-1",
        ],
    );
    let c = changes(&r.f.state, asked(&r, Some(7), "theirs", Some(sha.clone())))
        .await
        .unwrap();
    assert_eq!(c["head"], sha.as_str());
    // One the site knows and the repository doesn't yet.
    let e = changes(
        &r.f.state,
        asked(&r, Some(7), "theirs", Some("a".repeat(40))),
    )
    .await
    .unwrap_err();
    assert!(e.to_string().contains("new commits"), "{e}");
}

#[tokio::test]
async fn checks_the_merged_result_against_the_org() {
    let (r, sha) = with_request().await;
    // uat went on by itself: what's checked is both together.
    sh(&r.clone, &["checkout", "-q", "-b", "u", "origin/uat"]);
    r.write(&format!("{CLASSES}/Same.cls"), "uat's own");
    r.push("uat", "Hotfix");
    let c = compare_request(
        &r.f.state,
        asked(&r, Some(7), "feature/LS-1", Some(sha)),
        "uat@x.com",
    )
    .await
    .unwrap();
    // Same isn't part of the request, though uat's branch and org differ in it.
    assert_eq!(
        rows(&c),
        [
            "Added=new",
            "Changed=changed",
            "ChangedTest=new",
            "Gone=targetOnly"
        ]
    );
    assert_eq!(
        c["other"],
        json!(["src/app/main/profiles/Admin.profile-meta.xml"])
    );
    let mut input = release(&c, &["Added", "Changed", "ChangedTest"], &["Gone"]);
    let e = crate::release::start(&r.f.state, input).await.unwrap_err();
    assert!(e.to_string().contains("only be checked"), "{e}");
    input = release(&c, &["Added", "Changed", "ChangedTest"], &["Gone"]);
    input.options.check_only = true;
    let s = crate::release::start(&r.f.state, input).await.unwrap();
    assert!(s["deployId"].is_string());
    // The org is as it was.
    assert_eq!(r.f.get("uat@x.com", "Changed").as_deref(), Some("old"));
    assert!(r.f.get("uat@x.com", "Added").is_none());
}

#[tokio::test]
async fn one_that_cannot_merge_is_not_checked() {
    let (r, sha) = with_request().await;
    sh(&r.clone, &["checkout", "-q", "-b", "u", "origin/uat"]);
    r.write(&format!("{CLASSES}/util/Changed.cls"), "other");
    r.push("uat", "Hotfix");
    let c = changes(
        &r.f.state,
        asked(&r, Some(7), "feature/LS-1", Some(sha.clone())),
    )
    .await
    .unwrap();
    assert_eq!(c["clash"], json!([format!("{CLASSES}/util/Changed.cls")]));
    let e = compare_request(
        &r.f.state,
        asked(&r, Some(7), "feature/LS-1", Some(sha)),
        "uat@x.com",
    )
    .await
    .unwrap_err();
    assert!(e.to_string().contains("Resolve the conflicts"), "{e}");
}

#[tokio::test]
async fn what_one_branch_has_and_the_next_does_not() {
    let (r, _) = with_request().await;
    let git = |a: &[&str]| sh(&r.clone, a);
    git(&["checkout", "-q", "-b", "d", "origin/dev"]);
    let body = "Merge branch 'feature/LS-1' into 'dev'\n\nNew rate\n\nSee merge request team/app!7";
    git(&["merge", "-q", "--no-ff", "-m", body, "feature/LS-1"]);
    git(&["push", "-q", "origin", "HEAD:dev"]);
    let (dir, _) = repo(&r.f.state, &r.url).await.unwrap();
    fetch(&dir).await.unwrap();
    let b = between(&r.f.state, &r.url, "dev", "uat").await.unwrap();
    let all = b["commits"].as_array().unwrap();
    assert_eq!(all.len(), 2);
    let m = all.iter().find(|c| c["merge"] == true).unwrap();
    assert_eq!(m["request"], 7);
    // The merge counts for all it brought.
    assert_eq!(m["items"].as_array().unwrap().len(), 4);
    assert!(all.iter().all(|c| c["there"] == false));
    // Copied over by hand, the commit has another id and is there all the same.
    git(&["checkout", "-q", "-b", "u", "origin/uat"]);
    r.write("README.md", "uat");
    r.push("uat", "Else");
    git(&["cherry-pick", "feature/LS-1"]);
    git(&["push", "-q", "origin", "HEAD:uat"]);
    fetch(&dir).await.unwrap();
    let b = between(&r.f.state, &r.url, "dev", "uat").await.unwrap();
    let there: Vec<_> = b["commits"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| (&c["merge"], &c["there"]))
        .collect();
    assert!(there.contains(&(&json!(false), &json!(true))), "{there:?}");
    assert_eq!(
        between(&r.f.state, &r.url, "main", "uat").await.unwrap()["commits"],
        json!([])
    );
}

#[tokio::test]
async fn knows_the_older_version() {
    let r = Repo::new().await;
    let git = |a: &[&str]| sh(&r.clone, a);
    let class = |n: &str, t: &str| r.write(&format!("{CLASSES}/{n}.cls"), t);
    // Same: dev went on. Changed: both went their own way. Gone: uat dropped it.
    git(&["checkout", "-q", "-b", "d", "origin/dev"]);
    class("Same", "s2");
    class("util/Changed", "dev");
    class("Fresh", "f");
    r.push("dev", "Dev");
    git(&["checkout", "-q", "-b", "u", "origin/uat"]);
    class("util/Changed", "uat");
    r.push("uat", "Uat");
    let (dir, _) = repo(&r.f.state, &r.url).await.unwrap();
    fetch(&dir).await.unwrap();
    let names = ["dev", "uat", "main"].map(String::from);
    let a = align(&r.f.state, &r.url, &names).await.unwrap();
    let row = |n: &str| {
        a["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["name"] == n)
            .unwrap()
            .clone()
    };
    let same = row("Same");
    assert_eq!(same["versions"], json!([0, 1, 1]));
    assert_eq!(same["newest"], 0);
    assert_eq!(same["by"], "Dana");
    // main has the start of both, and neither of the two came after the other.
    assert_eq!(row("Changed")["versions"], json!([0, 1, 2]));
    assert_eq!(row("Changed")["newest"], Value::Null);
    assert_eq!(row("Fresh")["versions"], json!([0, null, null]));
    assert_eq!(row("Fresh")["newest"], 0);
    assert_eq!(a["tips"].as_array().unwrap().len(), 3);
    let one = async |n: &str| {
        component(&r.f.state, &r.url, "uat", "dev", "ApexClass", n)
            .await
            .unwrap()
    };
    let same = one("Same").await;
    assert_eq!(
        (&same["state"], &same["files"]),
        (&json!("changed"), &json!([format!("{CLASSES}/Same.cls")]))
    );
    assert_eq!(one("Fresh").await["state"], "new");
    assert_eq!(one("Gone").await["state"], "same");
    // dev's version arrives in uat, then uat goes on: dev's is the older one now.
    class("Same", "s2");
    r.push("uat", "Copied");
    class("Same", "s3");
    r.push("uat", "Fixed");
    fetch(&dir).await.unwrap();
    let a = align(&r.f.state, &r.url, &names).await.unwrap();
    let same = a["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["name"] == "Same")
        .unwrap()
        .clone();
    assert_eq!(
        (&same["versions"], &same["newest"]),
        (&json!([0, 1, 2]), &json!(1))
    );
}
