//! The Data Cloud page: data streams and their last runs, a data lake object's
//! fields and newest rows, and what Data Cloud works out from them. It only reads.
//! Names follow the Data 360 Connect REST API, version 60.0 and later.

use super::tools::{run_sql, side, Rows};
use super::*;

/// The most the API gives at once.
const PAGE: usize = 200;
/// shortcut: streams after the first 1,000 aren't read; page through them in the window if an org has more.
const MAX_STREAMS: usize = 1000;
/// Mappings read for one object. Most have one or two.
const MAX_MAPS: usize = 20;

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

/// What a stream reads, and the formulas that fill the fields it doesn't.
fn came_in(s: &Value) -> Value {
    let formulas: Vec<Value> = list(s, "mappings")
        .iter()
        .filter(|m| !text(m, "formula").is_empty())
        .map(|m| json!({ "to": text(m, "targetFieldName"), "formula": text(m, "formula") }))
        .collect();
    let sent: Vec<&str> = list(s, "sourceFields")
        .iter()
        .map(|f| text(f, "name"))
        .collect();
    json!({ "sent": sent, "formulas": formulas })
}

/// The mappings that can be the object's: Salesforce names them "Orders_map_Account_1755672548340".
/// Each says itself what it maps, so a name too many does no harm.
fn maps_for(names: &[Value], table: &str) -> Vec<String> {
    let base = table.to_lowercase();
    let base = format!("{}_map_", base.trim_end_matches("__dll"));
    names
        .iter()
        .map(|n| text(n, "name"))
        .filter(|n| n.to_lowercase().contains(&base))
        .take(MAX_MAPS)
        .map(str::to_owned)
        .collect()
}

fn map(m: &Value) -> Value {
    let fields: Vec<Value> = list(m, "fieldMappings")
        .iter()
        .map(|f| json!({ "from": text(f, "sourceFieldDeveloperName"), "to": text(f, "targetFieldDeveloperName") }))
        .collect();
    json!({ "target": text(m, "targetEntityDeveloperName"), "status": text(m, "status"), "fields": fields })
}

/// The API lists mappings by their data model object only, so their names come from the org's metadata.
async fn maps(side: &Side, table: &str, space: &str) -> R<Vec<Value>> {
    let a = args(&[
        "org",
        "list",
        "metadata",
        "--metadata-type",
        "ObjectSourceTargetMap",
        "--target-org",
        &side.target,
        "--json",
    ]);
    let names = crate::deploy::members_of(&side.sf.run_data(&a, READ).await?.result);
    let space = encode(if space.is_empty() { "default" } else { space });
    let found = each(maps_for(&names, table), |name| {
        let side = side.clone();
        let path = format!(
            "ssot/data-model-object-mappings/{}?dataspace={space}",
            encode(&name)
        );
        async move {
            match side.request(&path, None).await {
                Ok(v) => Ok(Some(v)),
                // Another data space's.
                Err(e) if not_there(&e) => Ok(None),
                Err(e) => Err(e),
            }
        }
    })
    .await?;
    Ok(found
        .iter()
        .flatten()
        .filter(|m| text(m, "sourceEntityDeveloperName").eq_ignore_ascii_case(table))
        .map(map)
        .collect())
}

/// How a stream's rows get from their source to its data lake object, and on to data model objects.
/// Either part can be missing: the user may see streams and not metadata.
#[tauri::command]
pub async fn datacloud_path(
    state: State<'_, AppState>,
    target: String,
    stream: String,
    table: String,
    space: String,
) -> R<Value> {
    let side = side(&state, &target).await?;
    let path = format!("ssot/data-streams/{}?includeMappings=true", encode(&stream));
    let (source, maps) = tokio::join!(side.request(&path, None), maps(&side, &table, &space));
    let (source, source_error) = match source {
        // Like the object's answer, it can come in a list.
        Ok(v) => (came_in(list(&v, "dataStreams").first().unwrap_or(&v)), None),
        Err(e) => (came_in(&Value::Null), Some(e.to_string())),
    };
    let (maps, maps_error) = match maps {
        Ok(m) => (m, None),
        Err(e) => (Vec::new(), Some(e.to_string())),
    };
    Ok(
        json!({ "sent": source["sent"], "formulas": source["formulas"], "sourceError": source_error, "maps": maps, "mapsError": maps_error }),
    )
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

        let s = came_in(&json!({
            "sourceFields": [{ "datatype": "Text", "name": "Id" }],
            "mappings": [{ "sourceFieldName": "Key", "targetFieldName": "key__c", "formula": "UUID()" }, { "targetFieldName": "Id__c" }]
        }));
        assert_eq!(
            s,
            json!({ "sent": ["Id"], "formulas": [{ "to": "key__c", "formula": "UUID()" }] })
        );
        let names = [
            "exercise_map_Account_17",
            "ns__Exercise_map_X_1",
            "exercise2_map_Account_9",
        ]
        .map(|n| json!({ "name": n }));
        assert_eq!(
            maps_for(&names, "exercise__dll"),
            ["exercise_map_Account_17", "ns__Exercise_map_X_1"]
        );
        let m = map(&json!({
            "fieldMappings": [{ "developerName": "x", "sourceFieldDeveloperName": "runid__c", "targetFieldDeveloperName": "ssot__Id__c" }],
            "sourceEntityDeveloperName": "exercise__dll", "status": "ACTIVE", "targetEntityDeveloperName": "ssot__Account__dlm"
        }));
        assert_eq!(
            m,
            json!({ "target": "ssot__Account__dlm", "status": "ACTIVE", "fields": [{ "from": "runid__c", "to": "ssot__Id__c" }] })
        );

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
