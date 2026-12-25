//! Mission Control: how one org is doing right now. The page asks again and
//! again for several orgs, so everything comes back in a single request.

use crate::backup::{batch, version};
use crate::commands::{get_sf, AppState, QUICK, R};
use crate::devtools::{num, query, ran, shown_query, text};
use crate::orginfo::data_api;
use crate::sf::{self, Ran, SfError};
use serde_json::{json, Map, Value};
use std::time::Instant;
use tauri::State;

const LIMITS: [(&str, &str); 3] = [
    ("api", "DailyApiRequests"),
    ("data", "DataStorageMB"),
    ("files", "FileStorageMB"),
];
/// Batch workers belong to a job that's counted already, and scheduled Apex is always queued.
const RUNNING: &str = "SELECT Id, ApexClass.Name, JobType, JobItemsProcessed, TotalJobItems \
                       FROM AsyncApexJob \
                       WHERE JobType NOT IN ('BatchApexWorker', 'ScheduledApex') \
                       AND Status IN ('Queued', 'Preparing', 'Processing') \
                       ORDER BY CreatedDate LIMIT 50";
const FAILED: &str = "SELECT Id, ApexClass.Name, CompletedDate FROM AsyncApexJob \
                      WHERE JobType != 'BatchApexWorker' AND CompletedDate = LAST_N_DAYS:1 \
                      AND (Status = 'Failed' OR NumberOfErrors > 0) \
                      ORDER BY CompletedDate DESC LIMIT 200";
const DEPLOYS: &str = "SELECT Id, Status, Type, ChangeSetName, CheckOnly, CreatedDate, StartDate, \
                       CompletedDate, CreatedBy.Name, NumberComponentsTotal, \
                       NumberComponentsDeployed, NumberComponentErrors, NumberTestsTotal, \
                       NumberTestsCompleted, NumberTestErrors, StateDetail \
                       FROM DeployRequest WHERE CreatedDate = LAST_N_DAYS:1 \
                       ORDER BY CreatedDate DESC LIMIT 200";

const TESTS: &str = "SELECT Id, Status, StartTime, EndTime, MethodsEnqueued, MethodsCompleted, \
                     MethodsFailed FROM ApexTestRunResult ORDER BY StartTime DESC LIMIT 1";
const COVERAGE: &str = "SELECT PercentCovered FROM ApexOrgWideCoverage";
const PEOPLE: &str = "SELECT COUNT_DISTINCT(UserId) n FROM LoginHistory WHERE LoginTime = TODAY";
/// Who changed what in Setup.
const CHANGES: &str = "SELECT Id, CreatedDate, CreatedBy.Name, Section, Display \
                       FROM SetupAuditTrail ORDER BY CreatedDate DESC LIMIT 20";

#[tauri::command]
pub async fn wall_read(state: State<'_, AppState>, target: String) -> R<Ran> {
    let t = sf::check_target(&target)?;
    let s = get_sf(&state).await?;
    // The Tooling batch also answers what the data API does; the other way round it
    // sends deployments without their fields.
    let api = format!("{}/tooling", data_api(&s, &t).await);
    let v = version(api.trim_end_matches("/tooling"));
    let tooling = |q: &str| format!("{v}/tooling/query?q={}", crate::backup::encode(q));
    let urls = [
        format!("{v}/limits"),
        tooling(RUNNING),
        tooling(FAILED),
        tooling(DEPLOYS),
        tooling(TESTS),
        tooling(COVERAGE),
        // The Tooling API doesn't have sign-ins.
        format!("{v}/query?q={}", crate::backup::encode(PEOPLE)),
    ];
    let (answers, command, ms) = batch(&s, &t, &api, &urls, "wall").await?;
    Ok(Ran {
        command,
        ms,
        result: reading(&answers)?,
    })
}

/// The newest changes in Setup: `[{id, at, by, section, what}]`. The Tooling batch
/// can't read them, so this is a request of its own, for the page to make less often.
#[tauri::command]
pub async fn wall_changes(state: State<'_, AppState>, target: String) -> R<Ran> {
    let t = sf::check_target(&target)?;
    let s = get_sf(&state).await?;
    let started = Instant::now();
    let rows = query(&s, &t, CHANGES, false, QUICK).await?;
    Ok(ran(
        shown_query(&t, CHANGES, false),
        started,
        changes(&rows),
    ))
}

fn changes(rows: &[Value]) -> Value {
    rows.iter()
        .map(|r| {
            json!({
                "id": text(r, "Id"),
                "at": text(r, "CreatedDate"),
                "by": r.get("CreatedBy").map_or(Value::Null, |u| text(u, "Name")),
                "section": text(r, "Section"),
                "what": text(r, "Display"),
            })
        })
        .collect()
}

/// What couldn't be read is null, like limits this user may not see. Only when
/// nothing could is it an error.
fn reading(answers: &[Result<Value, String>]) -> R<Value> {
    if let Some(Err(first)) = answers.first() {
        if answers.iter().all(Result::is_err) {
            return Err(SfError::Command {
                message: first.clone(),
                name: None,
            });
        }
    }
    let body = |i: usize| answers.get(i).and_then(|a| a.as_ref().ok());
    let rows = |i: usize| body(i).and_then(|b| b.get("records")?.as_array());
    let limits = body(0).map(|b| {
        let pair = |name: &str| {
            let l = b.get(name)?;
            Some(json!({ "max": l.get("Max")?.as_f64()?, "remaining": l.get("Remaining")?.as_f64()? }))
        };
        LIMITS
            .iter()
            .map(|(key, name)| ((*key).to_owned(), json!(pair(name))))
            .collect::<Map<_, _>>()
    });
    let class = |j: &Value| j.get("ApexClass").map_or(Value::Null, |c| text(c, "Name"));
    let running = rows(1).map(|r| {
        r.iter()
            .map(|j| {
                json!({ "id": text(j, "Id"), "name": class(j), "type": text(j, "JobType"), "done": num(j, "JobItemsProcessed"), "total": num(j, "TotalJobItems") })
            })
            .collect::<Vec<_>>()
    });
    let test_run = rows(4).and_then(|r| r.first()).map(|r| {
        json!({ "status": text(r, "Status"), "at": text(r, "StartTime"), "total": num(r, "MethodsEnqueued"), "done": num(r, "MethodsCompleted"), "failed": num(r, "MethodsFailed") })
    });
    let failed = rows(2).map(|r| {
        r.iter()
            .map(|j| {
                json!({ "id": text(j, "Id"), "name": class(j), "at": text(j, "CompletedDate") })
            })
            .collect::<Vec<_>>()
    });
    Ok(json!({
        "limits": limits,
        "running": running,
        "failed": failed,
        "deploys": rows(3).map(|r| crate::deploy::deploy_rows(r)),
        "tests": test_run,
        "coverage": rows(5).and_then(|r| r.first()?.get("PercentCovered")?.as_u64()),
        "people": rows(6).and_then(|r| r.first()?.get("n")?.as_u64()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_it_can() {
        let v = reading(&[
            Ok(json!({"DailyApiRequests": {"Max": 100, "Remaining": 40}, "Other": {"Max": 1}})),
            Ok(json!({"records": [{"Id": "707", "ApexClass": {"Name": "Sync"}, "JobItemsProcessed": 2, "TotalJobItems": 8}]})),
            Ok(json!({"records": [{"Id": "707", "ApexClass": null, "CompletedDate": "2026-12-25T10:00:00.000+0000"}]})),
            Err("No access".into()),
            Ok(json!({"records": []})),
            Ok(json!({"records": [{"PercentCovered": 49}]})),
            Ok(json!({"records": [{"n": 7}]})),
        ])
        .unwrap();
        assert_eq!(v["limits"]["api"]["remaining"], 40.0);
        assert_eq!(v["limits"]["data"], Value::Null);
        assert_eq!(v["running"][0]["name"], "Sync");
        assert_eq!(v["running"][0]["total"], 8);
        assert_eq!(v["tests"], Value::Null);
        assert_eq!((&v["coverage"], &v["people"]), (&json!(49), &json!(7)));
        assert_eq!(v["failed"][0]["id"], "707");
        assert_eq!(v["failed"][0]["name"], Value::Null);
        assert_eq!(v["deploys"], Value::Null);
        let none = || Err("Session expired".to_owned());
        assert!(reading(&[none(), none(), none(), none()]).is_err());
    }
}
