//! The commands behind the Loyalty page: several queries at once, and the files
//! that hold each program's processes. The page writes the SOQL
//! (src/lib/loyalty.ts) and nothing here changes the org.
//! The Query page's own command can't do this: a new query there stops the last.

use crate::backup::encode;
use crate::commands::{args, get_sf, AppState, QUICK, R};
use crate::deploy::{manifest_xml, mdapi_root, members_of, retrieve_messages, Item, WorkDir};
use crate::devtools::{query, ran, shown_query};
use crate::direct::{self, Request};
use crate::jobs::error_json;
use crate::sf::{self, Ran, Sf, SfError};
use serde_json::{json, Value};
use std::path::Path;
use std::time::{Duration, Instant};
use tauri::State;
use tokio::task::JoinSet;

/// How many run at a time when each query is an `sf` of its own.
const AT_ONCE: usize = 4;
const MOST: usize = 10;
/// Most records one query reads, as with `sf data query`.
const ROWS: usize = 10_000;
/// A longer address than this is refused, so sf sends the query.
const ADDRESS: usize = 14_000;
/// The metadata type that holds a program's processes: one file for each program.
const PROCESSES: &str = "LoyaltyProgramSetup";
const RETRIEVE: Duration = Duration::from_secs(10 * 60);

/// One entry per query, in order: `{records}`, or `{error}` when it couldn't be
/// read, like an object this org doesn't have. Only when none could is it an error.
fn answers(results: Vec<R<Vec<Value>>>) -> R<Value> {
    if results.iter().all(Result::is_err) {
        if let Some(Err(e)) = results.into_iter().next() {
            return Err(e);
        }
        return Ok(json!([]));
    }
    Ok(results
        .iter()
        .map(|r| match r {
            Ok(rows) => json!({ "records": rows }),
            Err(e) => json!({ "error": error_json(e) }),
        })
        .collect())
}

#[tauri::command]
pub async fn loyalty_read(
    state: State<'_, AppState>,
    target: String,
    queries: Vec<String>,
) -> R<Ran> {
    read_many(&state, &target, &queries, false).await
}

/// Runs one query straight over HTTPS: starting `sf` takes longer than most queries do.
async fn read_one(s: &Sf, target: &str, api: &str, soql: &str, tooling: bool) -> R<Vec<Value>> {
    let tool = if tooling { "/tooling" } else { "" };
    let mut path = format!("/{api}{tool}/query?q={}", encode(soql));
    let mut rows = Vec::new();
    while path.len() <= ADDRESS {
        let request = Request {
            method: "GET".into(),
            path,
            ..Default::default()
        };
        match direct::call(s, target, request).await {
            Ok(r) if r.status < 300 && !r.cut => {
                let (page, next) = page(r.json());
                rows.extend(page);
                match next {
                    Some(next) if rows.len() < ROWS => path = next,
                    _ => return Ok(rows),
                }
            }
            Ok(r) if r.status < 300 => break,
            Ok(r) => {
                let (message, name) = crate::records::http_error(&r.json(), u64::from(r.status));
                return Err(SfError::Command { message, name });
            }
            // No token to use, or a network only sf gets through: sf asks.
            Err(SfError::Invalid(_) | SfError::Network { .. }) => break,
            Err(e) => return Err(e),
        }
    }
    query(s, target, soql, tooling, QUICK).await
}

/// A query answer's records, and the address of the next ones.
fn page(mut v: Value) -> (Vec<Value>, Option<String>) {
    let next = v["nextRecordsUrl"]
        .as_str()
        .filter(|u| u.starts_with("/services/data/"))
        .map(str::to_owned);
    match v["records"].take() {
        Value::Array(rows) => (rows, next),
        _ => (Vec::new(), None),
    }
}

/// Runs the queries and answers in their order. `tooling`: against the Tooling API.
pub(crate) async fn read_many(
    state: &State<'_, AppState>,
    target: &str,
    queries: &[String],
    tooling: bool,
) -> R<Ran> {
    let t = sf::check_target(target)?;
    if queries.is_empty() || queries.len() > MOST {
        return Err(SfError::Invalid(format!("Send 1 to {MOST} queries.")));
    }
    let queries = queries
        .iter()
        .map(|q| sf::check_soql(q))
        .collect::<Result<Vec<_>, _>>()?;
    let s = get_sf(state).await?;
    let started = Instant::now();
    let shown = shown_query(&t, &queries[0], tooling);

    // Both start sf the first time, so they go together. Later they're remembered.
    let (api, token) = tokio::join!(
        crate::orginfo::data_api(&s, &t),
        direct::token(&s, &t, false)
    );
    let quick = token.is_ok();

    let mut results: Vec<R<Vec<Value>>> = Vec::new();
    results.resize_with(queries.len(), || Ok(Vec::new()));
    let mut waiting = queries.into_iter().enumerate();
    let mut running = JoinSet::new();
    loop {
        while running.len() < if quick { MOST } else { AT_ONCE } {
            let Some((i, q)) = waiting.next() else { break };
            let (s, t, api) = (s.clone(), t.clone(), api.clone());
            running.spawn(async move {
                let r = if quick {
                    read_one(&s, &t, &api, &q, tooling).await
                } else {
                    query(&s, &t, &q, tooling, QUICK).await
                };
                (i, r)
            });
        }
        match running.join_next().await {
            Some(done) => {
                let (i, r) = done.map_err(crate::commands::join_err)?;
                results[i] = r;
            }
            None => break,
        }
    }
    Ok(ran(shown, started, answers(results)?))
}

/// Each program's file in a retrieved folder: `{name, xml}`.
fn process_files(md: &Path) -> R<Vec<Value>> {
    let Some(dir) = mdapi_root(md).map(|d| d.join("loyaltyProgramSetups")) else {
        return Ok(Vec::new());
    };
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for e in std::fs::read_dir(&dir)? {
        let p = e?.path();
        if p.extension().is_some_and(|x| x == "loyaltyProgramSetup") {
            let name = p.file_stem().unwrap_or_default().to_string_lossy();
            out.push(json!({ "name": name, "xml": std::fs::read_to_string(&p)? }));
        }
    }
    out.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    Ok(out)
}

/// The files with every program's processes and their rules, which no query
/// returns. The result is `{files: [{name, xml}], notes}`.
#[tauri::command]
pub async fn loyalty_processes(state: State<'_, AppState>, target: String) -> R<Ran> {
    let t = sf::check_target(&target)?;
    let s = get_sf(&state).await?;
    let started = Instant::now();
    let list = args(&[
        "org",
        "list",
        "metadata",
        "--metadata-type",
        PROCESSES,
        "--target-org",
        &t,
        "--json",
    ]);
    let listed = s.run_data(&list, QUICK).await?;
    let members: Vec<String> = members_of(&listed.result)
        .iter()
        .filter_map(|m| m["name"].as_str().map(str::to_owned))
        .collect();
    if members.is_empty() {
        return Ok(ran(
            listed.command,
            started,
            json!({ "files": [], "notes": [] }),
        ));
    }
    let work = WorkDir::new("loyalty")?;
    let api = crate::orginfo::data_api(&s, &t).await;
    let version = api.rsplit('v').next().unwrap_or_default();
    crate::backup_meta::project(work.path(), version)?;
    let items = [Item {
        kind: PROCESSES.into(),
        members,
    }];
    let manifest = work.write("package.xml", &manifest_xml(&items, Some(version)))?;
    let md = work.path().join("md");
    let a = args(&[
        "project",
        "retrieve",
        "start",
        "--manifest",
        &manifest.to_string_lossy(),
        "--target-metadata-dir",
        &md.to_string_lossy(),
        "--unzip",
        "--target-org",
        &t,
        "--wait",
        "9",
        "--json",
    ]);
    let raw = s.run_raw_in(&a, work.path(), RETRIEVE).await?;
    let result = raw.json.as_ref().and_then(|j| j.get("result"));
    // A retrieve that failed must not read as a program without processes.
    let status = result.and_then(|r| r["status"].as_str());
    if !matches!(status, Some("Succeeded" | "SucceededPartial")) {
        return Err(raw.error());
    }
    let notes = result.map(retrieve_messages).unwrap_or_default();
    let shown = sf::display_command(
        "sf",
        &args(&[
            "project",
            "retrieve",
            "start",
            "--metadata",
            PROCESSES,
            "--target-org",
            &t,
        ]),
    );
    Ok(ran(
        shown,
        started,
        json!({ "files": process_files(&md)?, "notes": notes }),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_missing_object_does_not_hide_the_rest() {
        let missing = || SfError::Command {
            name: Some("INVALID_TYPE".into()),
            message: "sObject type 'Voucher' is not supported.".into(),
        };
        let v = answers(vec![Ok(vec![json!({"n": 3})]), Err(missing())]).unwrap();
        assert_eq!(v[0]["records"][0]["n"], 3);
        assert_eq!(v[1]["error"]["name"], "INVALID_TYPE");
        assert!(answers(vec![Err(missing()), Err(missing())]).is_err());
    }

    #[test]
    fn reads_a_page_and_where_the_next_one_is() {
        let next = "/services/data/v66.0/query/01g-2000";
        let (rows, more) = page(json!({"records": [{"Id": 1}], "nextRecordsUrl": next}));
        assert_eq!((rows.len(), more.as_deref()), (1, Some(next)));
        // Only an address in the org is followed.
        let (_, more) = page(json!({"records": [], "nextRecordsUrl": "https://evil.example/"}));
        assert_eq!(more, None);
        assert_eq!(page(json!({"records": []})), (vec![], None));
    }

    #[test]
    fn finds_the_files_of_processes() {
        let work = WorkDir::new("loyalty-test").unwrap();
        assert!(process_files(work.path()).unwrap().is_empty());
        let dir = work.path().join("unpackaged/loyaltyProgramSetups");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(work.path().join("unpackaged/package.xml"), "").unwrap();
        std::fs::write(dir.join("B.loyaltyProgramSetup"), "<b/>").unwrap();
        std::fs::write(dir.join("A.loyaltyProgramSetup"), "<a/>").unwrap();
        std::fs::write(dir.join("other.txt"), "x").unwrap();
        assert_eq!(
            process_files(work.path()).unwrap(),
            vec![
                json!({"name": "A", "xml": "<a/>"}),
                json!({"name": "B", "xml": "<b/>"})
            ]
        );
    }
}
