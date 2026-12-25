//! Mission Control: how one org is doing right now. The page asks again and
//! again for several orgs, so everything comes back in a single request.

use crate::backup::{batch, version};
use crate::commands::{get_sf, AppState, R};
use crate::devtools::text;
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
const RUNNING: &str = "SELECT COUNT(Id) n FROM AsyncApexJob \
                       WHERE JobType NOT IN ('BatchApexWorker', 'ScheduledApex') \
                       AND Status IN ('Queued', 'Preparing', 'Processing')";
const FAILED: &str = "SELECT Id, ApexClass.Name, CompletedDate FROM AsyncApexJob \
                      WHERE JobType != 'BatchApexWorker' AND CompletedDate = TODAY \
                      AND (Status = 'Failed' OR NumberOfErrors > 0) \
                      ORDER BY CompletedDate DESC LIMIT 100";
const DEPLOYS: &str = "SELECT Id, Status, Type, ChangeSetName, CheckOnly, CreatedDate, StartDate, \
                       CompletedDate, CreatedBy.Name, NumberComponentsTotal, \
                       NumberComponentsDeployed, NumberComponentErrors, NumberTestsTotal, \
                       NumberTestsCompleted, NumberTestErrors, StateDetail \
                       FROM DeployRequest ORDER BY CreatedDate DESC LIMIT 20";

#[tauri::command]
pub async fn wall_read(state: State<'_, AppState>, target: String) -> R<Ran> {
    let t = sf::check_target(&target)?;
    let s = get_sf(&state).await?;
    // The Tooling batch also answers what the data API does; the other way round it
    // sends deployments without their fields.
    let api = format!("{}/tooling", data_api(&s, &t).await);
    let v = version(api.trim_end_matches("/tooling"));
    let query = |q: &str| format!("{v}/tooling/query?q={}", crate::backup::encode(q));
    let urls = [
        format!("{v}/limits"),
        query(RUNNING),
        query(FAILED),
        query(DEPLOYS),
    ];
    let (answers, command, ms) = batch(&s, &t, &api, &urls, "wall").await?;
    Ok(Ran {
        command,
        ms,
        result: reading(&answers)?,
    })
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
    let failed = rows(2).map(|r| {
        r.iter()
            .map(|j| {
                let class = j.get("ApexClass").map_or(Value::Null, |c| text(c, "Name"));
                json!({ "id": text(j, "Id"), "name": class, "at": text(j, "CompletedDate") })
            })
            .collect::<Vec<_>>()
    });
    Ok(json!({
        "limits": limits,
        "running": rows(1).and_then(|r| r.first()?.get("n")?.as_u64()),
        "failed": failed,
        "deploys": rows(3).map(|r| crate::deploy::deploy_rows(r)),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_it_can() {
        let v = reading(&[
            Ok(json!({"DailyApiRequests": {"Max": 100, "Remaining": 40}, "Other": {"Max": 1}})),
            Ok(json!({"records": [{"n": 3}]})),
            Ok(json!({"records": [{"Id": "707", "ApexClass": null, "CompletedDate": "2026-12-25T10:00:00.000+0000"}]})),
            Err("No access".into()),
        ])
        .unwrap();
        assert_eq!(v["limits"]["api"]["remaining"], 40.0);
        assert_eq!(v["limits"]["data"], Value::Null);
        assert_eq!(v["running"], 3);
        assert_eq!(v["failed"][0]["id"], "707");
        assert_eq!(v["failed"][0]["name"], Value::Null);
        assert_eq!(v["deploys"], Value::Null);
        let none = || Err("Session expired".to_owned());
        assert!(reading(&[none(), none(), none(), none()]).is_err());
    }
}
