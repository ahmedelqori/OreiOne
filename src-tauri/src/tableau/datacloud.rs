//! The Data Cloud page: data streams and their last runs, a data lake object's
//! fields and newest rows, and what Data Cloud works out from them. It only reads.
//! Names follow the Data 360 Connect REST API, version 60.0 and later.

use super::tools::{run_sql, side, Rows};
use super::*;

/// The most the API gives at once.
const PAGE: usize = 200;
/// shortcut: streams after the first 1,000 aren't read; page through them in the window if an org has more.
const MAX_STREAMS: usize = 1000;

/// What the window shows of a stream. Its answer also has every field, twice.
fn stream(s: &Value) -> Value {
    let lake = &s["dataLakeObjectInfo"];
    let connector = &s["connectorInfo"];
    let details = &connector["connectorDetails"];
    let refresh = &s["refreshConfig"];
    let source = match text(details, "sourceObject") {
        "" => text(details, "name"),
        object => object,
    };
    json!({
        "name": text(s, "name"),
        "label": match text(s, "label") { "" => text(s, "name"), label => label },
        "table": text(lake, "name"),
        "category": text(lake, "category"),
        "space": list(lake, "dataSpaceInfo").first().map_or("", |d| text(d, "name")),
        "connector": text(connector, "connectorType"),
        "source": source,
        "mode": text(refresh, "refreshMode"),
        "every": text(&refresh["frequency"], "frequencyType"),
        "status": text(s, "status"),
        "run": text(s, "lastRunStatus"),
        "at": s.get("lastRefreshDate").and_then(Value::as_str),
        "added": s.get("lastAddedRecords").and_then(Value::as_u64),
        "processed": s.get("lastProcessedRecords").and_then(Value::as_u64),
        "total": s.get("totalRecords").and_then(Value::as_u64),
        "direct": text(s, "dataAccessMode").eq_ignore_ascii_case("direct_access"),
    })
}

/// Every stream. The page asks again and again, so these stay out of the Tableau Next log.
#[tauri::command]
pub async fn datacloud_streams(state: State<'_, AppState>, target: String) -> R<Vec<Value>> {
    let side = side(&state, &target).await?;
    let mut all = Vec::new();
    while all.len() < MAX_STREAMS {
        let path = format!("ssot/data-streams?limit={PAGE}&offset={}", all.len());
        let got = side.request(&path, None).await?;
        let page = list(&got, "dataStreams");
        all.extend(page.iter().map(stream));
        if page.len() < PAGE {
            break;
        }
    }
    Ok(all)
}

fn lake(got: &Value) -> Value {
    let o = list(got, "dataLakeObjects").first().unwrap_or(got);
    let fields: Vec<Value> = list(o, "dataLakeFieldInfoRepresentation")
        .iter()
        .map(|f| {
            json!({
                "name": text(f, "name"),
                "label": text(f, "label"),
                "type": text(f, "dataType"),
                "key": f["isPrimaryKey"] == true,
            })
        })
        .collect();
    json!({
        "fields": fields,
        "event": text(o, "eventDateTimeFieldName"),
        "modified": text(o, "recordModifiedFieldName"),
    })
}

#[tauri::command]
pub async fn datacloud_object(
    state: State<'_, AppState>,
    target: String,
    name: String,
) -> R<Value> {
    let path = format!("ssot/data-lake-objects/{}", encode(&name));
    let side = side(&state, &target).await?;
    Ok(lake(&side.request(&path, None).await?))
}

/// A query in a data space. Unlike the SQL tab's, it doesn't stop the one before it.
#[tauri::command]
pub async fn datacloud_rows(
    state: State<'_, AppState>,
    target: String,
    space: String,
    sql: String,
) -> R<Rows> {
    run_sql(&side(&state, &target).await?, &sql, &space).await
}

fn insight(i: &Value) -> Value {
    json!({
        "name": text(i, "apiName"),
        "label": text(i, "displayName"),
        "status": text(i, "calculatedInsightStatus"),
        "run": text(i, "lastRunStatus"),
        "at": i.get("lastRunDateTime").and_then(Value::as_str),
        "note": text(i, "lastRunStatusErrorCode"),
    })
}

fn ruleset(i: &Value) -> Value {
    let unified = i.get("totalUnifiedProfiles").and_then(Value::as_u64);
    let sources = i.get("sourceProfiles").and_then(Value::as_u64);
    let note = match (sources, unified) {
        (Some(s), Some(u)) if s > 0 => format!("{s} profiles became {u}"),
        _ => String::new(),
    };
    json!({
        "name": text(i, "id"),
        "label": text(i, "label"),
        "status": text(i, "rulesetStatus"),
        "run": text(i, "lastJobStatus"),
        "at": i.get("lastJobCompleted").and_then(Value::as_str),
        "note": note,
    })
}

fn segment(i: &Value) -> Value {
    json!({
        "name": text(i, "apiName"),
        "label": text(i, "displayName"),
        "status": text(i, "segmentStatus"),
        "run": "",
        "at": null,
        "note": text(i, "description"),
    })
}

/// The list, or why it couldn't be read: an org can have one of these and not another.
fn part(got: R<Value>, at: &str, each: fn(&Value) -> Value) -> Value {
    match got {
        Ok(v) => {
            let items = v.pointer(at).and_then(Value::as_array);
            let items: Vec<Value> = items.into_iter().flatten().map(each).collect();
            json!({ "items": items, "error": null })
        }
        Err(e) => json!({ "items": [], "error": e.to_string() }),
    }
}

#[tauri::command]
pub async fn datacloud_processing(state: State<'_, AppState>, target: String) -> R<Value> {
    let side = side(&state, &target).await?;
    let (insights, identity, segments) = tokio::join!(
        side.request("ssot/calculated-insights?batchSize=200", None),
        side.request("ssot/identity-resolutions", None),
        side.request("ssot/segments?batchSize=200", None),
    );
    Ok(json!({
        "insights": part(insights, "/collection/items", insight),
        "identity": part(identity, "/identityResolutions", ruleset),
        "segments": part(segments, "/segments", segment),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Cut from the samples in Salesforce's API specification.
    #[test]
    fn reads_what_salesforce_documents() {
        let s = stream(&json!({
            "name": "Case_Home", "label": "Case", "status": "ACTIVE", "dataAccessMode": "INGEST",
            "connectorInfo": { "connectorType": "SalesforceDotCom", "connectorDetails": { "name": "SalesforceDotCom_Home", "sourceObject": "Case" } },
            "dataLakeObjectInfo": { "name": "Case_Home__dll", "category": "Engagement", "dataSpaceInfo": [{ "name": "default" }] },
            "refreshConfig": { "refreshMode": "UPSERT", "frequency": { "frequencyType": "BATCH" } },
            "lastRunStatus": "SUCCESS", "lastAddedRecords": 0, "lastRefreshDate": "2025-01-08T20:21:03.000Z"
        }));
        assert_eq!(s["table"], "Case_Home__dll");
        assert_eq!(
            (&s["source"], &s["space"]),
            (&json!("Case"), &json!("default"))
        );
        assert_eq!((&s["added"], &s["total"]), (&json!(0), &Value::Null));
        // A stream with next to nothing still has a name to show.
        assert_eq!(stream(&json!({ "name": "X" }))["label"], "X");

        let one = json!({ "recordModifiedFieldName": "SystemModstamp", "dataLakeFieldInfoRepresentation": [{ "name": "id__c", "dataType": "Text", "isPrimaryKey": true }] });
        for got in [one.clone(), json!({ "dataLakeObjects": [one] })] {
            let l = lake(&got);
            assert_eq!(
                (&l["fields"][0]["key"], &l["modified"]),
                (&json!(true), &json!("SystemModstamp"))
            );
        }

        let got = json!({ "collection": { "items": [{ "apiName": "a__cio", "displayName": "A", "lastRunStatus": "SUCCESS" }] } });
        assert_eq!(
            part(Ok(got), "/collection/items", insight)["items"][0]["label"],
            "A"
        );
        let none = part(Err(invalid("Not enabled")), "/segments", segment);
        assert!(none["error"].is_string() && none["items"] == json!([]));
        assert_eq!(
            ruleset(&json!({ "sourceProfiles": 10, "totalUnifiedProfiles": 8 }))["note"],
            "10 profiles became 8"
        );
    }
}
