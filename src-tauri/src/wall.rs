//! Mission Control: how one org is doing right now. The page asks again and
//! again for several orgs, so everything comes back in a single request.

use crate::backup::{batch, version};
use crate::commands::{get_sf, AppState, QUICK, R};
use crate::devtools::{num, query, text};
use crate::orginfo::data_api;
use crate::sf::{self, Ran, SfError};
use serde_json::{json, Map, Value};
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
/// A failed Queueable never gets a CompletedDate. A failed test is in the last test run instead.
const FAILED: &str = "SELECT Id, ApexClass.Name, CreatedDate, CompletedDate FROM AsyncApexJob \
                      WHERE JobType NOT IN ('BatchApexWorker', 'TestRequest') \
                      AND (CompletedDate = LAST_N_DAYS:1 \
                      OR (CompletedDate = null AND CreatedDate = LAST_N_DAYS:1)) \
                      AND (Status = 'Failed' OR NumberOfErrors > 0) \
                      ORDER BY CreatedDate DESC LIMIT 200";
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
/// Every deployment of the last 14 days.
const PAST: &str = "SELECT Id, Status, Type, ChangeSetName, CheckOnly, CreatedDate, StartDate, \
                    CompletedDate, CreatedBy.Name, NumberComponentsTotal, \
                    NumberComponentsDeployed, NumberComponentErrors, NumberTestsTotal, \
                    NumberTestsCompleted, NumberTestErrors FROM DeployRequest \
                    WHERE CreatedDate = LAST_N_DAYS:14 ORDER BY CreatedDate DESC";
/// The last 14 days, today included, in the days of the user's own time zone.
const SIGN_INS: &str = "SELECT DAY_ONLY(convertTimezone(LoginTime)) d, COUNT_DISTINCT(UserId) n \
                        FROM LoginHistory WHERE LoginTime = LAST_N_DAYS:13 \
                        GROUP BY DAY_ONLY(convertTimezone(LoginTime))";
const JOB_FAILS: &str = "SELECT Id, ApexClass.Name, CreatedDate, CompletedDate FROM AsyncApexJob \
                         WHERE JobType NOT IN ('BatchApexWorker', 'TestRequest') \
                         AND (CompletedDate = LAST_N_DAYS:14 \
                         OR (CompletedDate = null AND CreatedDate = LAST_N_DAYS:14)) \
                         AND (Status = 'Failed' OR NumberOfErrors > 0) \
                         ORDER BY CreatedDate DESC LIMIT 1000";
const LICENSES: &str =
    "SELECT UsedLicenses, TotalLicenses FROM UserLicense WHERE Name = 'Salesforce'";
const STUCK: &str = "SELECT COUNT(Id) n FROM FlowInterview WHERE InterviewStatus = 'Error'";
const NEXT: &str = "SELECT Id, CronJobDetail.Name, NextFireTime FROM CronTrigger \
                    WHERE State = 'WAITING' AND NextFireTime != null ORDER BY NextFireTime LIMIT 5";
const SCHEDULED: &str = "SELECT COUNT(Id) n FROM CronTrigger WHERE State = 'WAITING'";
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

/// What changes slowly: the last 14 days, what's scheduled and the newest Setup
/// changes. The page asks for it less often.
#[tauri::command]
pub async fn wall_history(state: State<'_, AppState>, target: String) -> R<Ran> {
    let t = sf::check_target(&target)?;
    let s = get_sf(&state).await?;
    let api = data_api(&s, &t).await;
    let v = version(&api);
    let urls = [
        SIGN_INS, JOB_FAILS, LICENSES, STUCK, NEXT, SCHEDULED, CHANGES,
    ]
    .map(|q| format!("{v}/query?q={}", crate::backup::encode(q)));
    // Deployments are only in the Tooling API, and the two can't share a batch.
    let (rest, past) = tokio::join!(
        batch(&s, &t, &api, &urls, "wall"),
        query(&s, &t, PAST, true, QUICK)
    );
    let (answers, command, ms) = rest?;
    Ok(Ran {
        command,
        ms,
        result: history(&answers, past.ok().as_deref()),
    })
}

/// What couldn't be read is null.
fn history(answers: &[Result<Value, String>], past: Option<&[Value]>) -> Value {
    let rows = |i: usize| {
        let a = answers.get(i)?.as_ref().ok()?;
        a.get("records")?.as_array()
    };
    let count = |i: usize| rows(i)?.first()?.get("n")?.as_u64();
    json!({
        "deploys": past.map(crate::deploy::deploy_rows),
        "signIns": rows(0).map(|r| r.iter().map(|d| json!({ "day": text(d, "d"), "n": num(d, "n") })).collect::<Vec<_>>()),
        "failed": rows(1).map(|r| failed_jobs(r)),
        "licenses": rows(2).and_then(|r| r.first()).map(|l| json!({ "used": num(l, "UsedLicenses"), "total": num(l, "TotalLicenses") })),
        "stuck": count(3),
        "next": rows(4).map(|r| r.iter().map(|c| json!({
            "id": text(c, "Id"), "name": c.get("CronJobDetail").map_or(Value::Null, |d| text(d, "Name")), "at": text(c, "NextFireTime"),
        })).collect::<Vec<_>>()),
        "scheduled": count(5),
        "changes": rows(6).map_or(json!([]), |r| changes(r)),
    })
}

fn class(job: &Value) -> Value {
    job.get("ApexClass")
        .map_or(Value::Null, |c| text(c, "Name"))
}
fn failed_jobs(rows: &[Value]) -> Vec<Value> {
    rows.iter()
        .map(|j| {
            let at = match text(j, "CompletedDate") {
                Value::Null => text(j, "CreatedDate"),
                ended => ended,
            };
            json!({ "id": text(j, "Id"), "name": class(j), "at": at })
        })
        .collect()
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
    Ok(json!({
        "limits": limits,
        "running": running,
        "failed": rows(2).map(|r| failed_jobs(r)),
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
    fn reads_the_last_days() {
        let one = |r: Value| Ok(json!({ "records": [r] }));
        let past = [
            json!({"Id": "0Af", "Status": "Failed", "CheckOnly": true, "CreatedBy": {"Name": "Ann"}}),
        ];
        let v = history(
            &[
                one(json!({"d": "2026-12-24", "n": 9})),
                one(json!({"Id": "707", "ApexClass": {"Name": "Sync"}, "CompletedDate": "y"})),
                one(json!({"UsedLicenses": 11, "TotalLicenses": 12})),
                Err("No access".into()),
                one(
                    json!({"Id": "08e", "CronJobDetail": {"Name": "Nightly"}, "NextFireTime": "x"}),
                ),
                one(json!({"n": 29})),
                one(json!({"Id": "0Ym", "Display": "Changed"})),
            ],
            Some(&past),
        );
        assert_eq!(
            (&v["deploys"][0]["createdBy"], &v["deploys"][0]["checkOnly"]),
            (&json!("Ann"), &json!(true))
        );
        assert_eq!(
            (&v["signIns"][0]["n"], &v["failed"][0]["name"]),
            (&json!(9), &json!("Sync"))
        );
        assert_eq!(
            (&v["licenses"]["total"], &v["stuck"]),
            (&json!(12), &Value::Null)
        );
        assert_eq!(
            (&v["next"][0]["name"], &v["scheduled"]),
            (&json!("Nightly"), &json!(29))
        );
        assert_eq!(v["changes"][0]["what"], "Changed");
        assert_eq!(history(&[], None)["deploys"], Value::Null);
    }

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
        assert_eq!(v["failed"][0]["at"], "2026-12-25T10:00:00.000+0000");
        // A Queueable that failed has no end.
        let queued = failed_jobs(&[
            json!({"Id": "707", "CreatedDate": "2026-12-25T09:00:00.000+0000", "CompletedDate": null}),
        ]);
        assert_eq!(queued[0]["at"], "2026-12-25T09:00:00.000+0000");
        assert_eq!(v["deploys"], Value::Null);
        let none = || Err("Session expired".to_owned());
        assert!(reading(&[none(), none(), none(), none()]).is_err());
    }
}
