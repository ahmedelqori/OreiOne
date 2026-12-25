//! The command behind the Loyalty page: reads several queries at once. The
//! page writes the SOQL (src/lib/loyalty.ts) and nothing here changes the org.
//! The Query page's own command can't do this: a new query there stops the last.

use crate::commands::{get_sf, AppState, QUICK, R};
use crate::devtools::{query, ran, shown_query};
use crate::jobs::error_json;
use crate::sf::{self, Ran, SfError};
use serde_json::{json, Value};
use std::time::Instant;
use tauri::State;
use tokio::task::JoinSet;

/// Each query is an `sf` of its own, so only a few run at a time.
const AT_ONCE: usize = 4;
const MOST: usize = 10;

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

    let mut results: Vec<R<Vec<Value>>> = Vec::new();
    results.resize_with(queries.len(), || Ok(Vec::new()));
    let mut waiting = queries.into_iter().enumerate();
    let mut running = JoinSet::new();
    loop {
        while running.len() < AT_ONCE {
            let Some((i, q)) = waiting.next() else { break };
            let (s, t) = (s.clone(), t.clone());
            running.spawn(async move { (i, query(&s, &t, &q, tooling, QUICK).await) });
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
}
