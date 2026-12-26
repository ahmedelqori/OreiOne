//! The commands behind the Where Used page. Salesforce keeps which component
//! uses which in MetadataComponentDependency. Its normal queries leave reports
//! out, so those come from a bulk query. Nothing here changes the org.

use crate::commands::{args, get_sf, AppState, TempFile, QUICK, R};
use crate::dataio::rest_body;
use crate::devtools::check_id;
use crate::sf::{self, Ran, Sf, SfError};
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tauri::State;

const WAIT: Duration = Duration::from_secs(3 * 60);
/// More than the custom fields an object can have.
const MOST: usize = 1000;

#[tauri::command]
pub async fn uses_read(state: State<'_, AppState>, target: String, queries: Vec<String>) -> R<Ran> {
    crate::loyalty::read_many(&state, &target, &queries, true).await
}

/// The reports in a bulk query's CSV, each once for a component. `of` is the component.
fn reports_in(csv: &str) -> R<Vec<Value>> {
    let mut out: Vec<Value> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for row in csv::Reader::from_reader(csv.as_bytes()).records() {
        let row =
            row.map_err(|e| SfError::Invalid(format!("Couldn’t read the list of reports: {e}")))?;
        let v = json!({ "id": row.get(0), "name": row.get(1), "of": row.get(2) });
        if seen.insert(v.to_string()) {
            out.push(v);
        }
    }
    Ok(out)
}

async fn rest(s: &Sf, target: &str, path: &str, more: &[&str]) -> R<Value> {
    let mut a = args(&["api", "request", "rest", path]);
    a.extend(args(more));
    a.extend(args(&["--target-org", target, "--json"]));
    rest_body(&s.run_raw(&a, QUICK).await?)
}

/// The reports that use any of these components.
#[tauri::command]
pub async fn uses_reports(state: State<'_, AppState>, target: String, ids: Vec<String>) -> R<Ran> {
    let t = sf::check_target(&target)?;
    if ids.is_empty() || ids.len() > MOST {
        return Err(SfError::Invalid(format!(
            "Ask about 1 to {MOST} components."
        )));
    }
    let ids = ids
        .iter()
        .map(|id| crate::records::check_record_id(id).map(|id| format!("'{id}'")))
        .collect::<R<Vec<_>>>()?
        .join(",");
    let s = get_sf(&state).await?;
    let started = Instant::now();
    let jobs = format!(
        "{}/tooling/jobs/query",
        crate::orginfo::data_api(&s, &t).await
    );
    let soql = format!("SELECT MetadataComponentId, MetadataComponentName, RefMetadataComponentId FROM MetadataComponentDependency WHERE MetadataComponentType = 'Report' AND RefMetadataComponentId IN ({ids})");
    let body = json!({ "operation": "query", "query": soql }).to_string();
    let file = TempFile::write("uses", "json", &body)?;
    let at = format!("@{}", file.arg());
    let job = rest(&s, &t, &jobs, &["--method", "POST", "--body", &at]).await?;
    drop(file);
    let job = check_id(job["id"].as_str().unwrap_or(""), "750", "job")?;
    let path = format!("{jobs}/{job}");
    loop {
        let j = rest(&s, &t, &path, &[]).await?;
        match j["state"].as_str() {
            Some("JobComplete") => break,
            Some("Failed" | "Aborted") => {
                let why = j["errorMessage"]
                    .as_str()
                    .unwrap_or("Salesforce stopped it.");
                return Err(SfError::Invalid(why.into()));
            }
            _ if started.elapsed() > WAIT => {
                return Err(SfError::Invalid(
                    "Salesforce is taking too long to list the reports. Try again later.".into(),
                ))
            }
            _ => tokio::time::sleep(Duration::from_secs(2)).await,
        }
    }
    let csv = rest(&s, &t, &format!("{path}/results"), &[]).await?;
    let found = reports_in(csv.as_str().unwrap_or(""))?;
    let shown = args(&[
        "api",
        "request",
        "rest",
        &jobs,
        "--method",
        "POST",
        "--body",
        &body,
        "--target-org",
        &t,
        "--json",
    ]);
    Ok(crate::devtools::ran(
        sf::display_command("sf", &shown),
        started,
        json!(found),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_reports_once_each() {
        let csv = "\"MetadataComponentId\",\"MetadataComponentName\",\"RefMetadataComponentId\"\n\"00O1\",\"Accruals, \"\"Q4\"\"\",\"00N1\"\n\"00O1\",\"Accruals, \"\"Q4\"\"\",\"00N1\"\n\"00O1\",\"Accruals, \"\"Q4\"\"\",\"00N2\"\n";
        assert_eq!(
            json!(reports_in(csv).unwrap()),
            json!([{"id": "00O1", "name": "Accruals, \"Q4\"", "of": "00N1"}, {"id": "00O1", "name": "Accruals, \"Q4\"", "of": "00N2"}])
        );
        assert!(reports_in("").unwrap().is_empty());
    }
}
