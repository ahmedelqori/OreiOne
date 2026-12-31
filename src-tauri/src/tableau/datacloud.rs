//! The Data Cloud page: data streams and their last runs, a data lake object's
//! fields and newest rows, and what Data Cloud works out from them. It only reads.
//! Names follow the Data 360 Connect REST API, version 60.0 and later.

use super::tools::{run_sql, Rows};
use super::*;
use crate::commands::AppState;

/// The most streams the API gives at once. It takes longer for each one, so the
/// window asks for a few at a time.
const PAGE: usize = 200;
/// Mappings asked for side by side: each is small and answers in half a second.
const MAPS_AT_ONCE: usize = 10;
/// What the Ingestion API takes in one request.
const MAX_EVENT: usize = 200_000;

async fn side(state: &AppState, target: &str) -> R<Side> {
    let side = super::tools::side(state, target).await?;
    Ok(Side {
        quick: true,
        ..side
    })
}

/// The data space to read an object in: the default one when it's there, since the others can hold a part of it.
fn space(lake: &Value) -> &str {
    let all = list(lake, "dataSpaceInfo");
    let default = all.iter().find(|d| text(d, "name") == "default");
    default.or(all.first()).map_or("", |d| text(d, "name"))
}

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
        "space": space(lake),
        "connector": text(connector, "connectorType"),
        "connection": text(details, "name"),
        "fields": list(lake, "dataLakeFieldInfoRepresentation").iter().map(|f| text(f, "name")).collect::<Vec<_>>(),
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

/// Some of the streams, and how many there are. The page asks again and again, so these stay out of the Tableau Next log.
#[tauri::command]
pub async fn datacloud_streams(
    state: State<'_, AppState>,
    target: String,
    offset: usize,
    limit: usize,
) -> R<Value> {
    let side = side(&state, &target).await?;
    let limit = limit.clamp(1, PAGE);
    let path = format!("ssot/data-streams?limit={limit}&offset={offset}");
    let got = side.request(&path, None).await?;
    let streams: Vec<Value> = list(&got, "dataStreams").iter().map(stream).collect();
    Ok(json!({ "streams": streams, "total": got.get("totalSize").and_then(Value::as_u64) }))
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
/// Without an object, all of them.
fn maps_for(names: &[Value], table: Option<&str>) -> Vec<String> {
    let base = table.map_or(String::new(), |t| {
        let t = t.to_lowercase();
        format!("{}_map_", t.trim_end_matches("__dll"))
    });
    names
        .iter()
        .map(|n| text(n, "name"))
        .filter(|n| n.to_lowercase().contains(&base))
        .map(str::to_owned)
        .collect()
}

/// The mappings read, and the ones Salesforce couldn't give: it fails on some of its own.
#[derive(Default)]
struct Maps {
    found: Vec<Value>,
    unread: Vec<Value>,
}

impl Maps {
    /// Everything, or the first error when nothing could be read.
    fn of(answers: Vec<(String, R<Option<Value>>)>) -> R<Self> {
        let mut maps = Maps::default();
        let mut first = None;
        for (name, answer) in answers {
            match answer {
                // How a stream fills its own data lake object is listed with them.
                Ok(Some(m)) if text(&m, "targetEntityDeveloperName").ends_with("__dll") => {}
                Ok(Some(m)) => maps.found.push(m),
                Ok(None) => {}
                Err(e) => {
                    maps.unread
                        .push(json!({ "name": name, "message": e.to_string() }));
                    first.get_or_insert(e);
                }
            }
        }
        match first {
            Some(e) if maps.found.is_empty() => Err(e),
            _ => Ok(maps),
        }
    }
}

fn map(m: &Value) -> Value {
    let fields: Vec<Value> = list(m, "fieldMappings")
        .iter()
        .map(|f| json!({ "from": text(f, "sourceFieldDeveloperName"), "to": text(f, "targetFieldDeveloperName") }))
        .collect();
    json!({ "source": text(m, "sourceEntityDeveloperName"), "target": text(m, "targetEntityDeveloperName"), "status": text(m, "status"), "fields": fields })
}

/// The API lists mappings by their data model object only, so their names come from the org's metadata.
async fn maps(side: &Side, table: Option<&str>, spaces: &[String]) -> R<Maps> {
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
    let mut spaces: Vec<String> = spaces
        .iter()
        .map(|s| encode(if s.is_empty() { "default" } else { s }))
        .collect();
    spaces.sort();
    spaces.dedup();
    let answers = each_of(MAPS_AT_ONCE, maps_for(&names, table), |name| {
        let (side, spaces) = (side.clone(), spaces.clone());
        async move {
            let mut answer = Ok(None);
            for space in spaces {
                let path = format!(
                    "ssot/data-model-object-mappings/{}?dataspace={space}",
                    encode(&name)
                );
                match side.request(&path, None).await {
                    Ok(v) => {
                        answer = Ok(Some(v));
                        break;
                    }
                    // Another data space's.
                    Err(e) if not_there(&e) => {}
                    Err(e @ SfError::Command { .. }) => answer = Err(e),
                    // The connection, not this mapping.
                    Err(e) => return Err(e),
                }
            }
            Ok((name, answer))
        }
    })
    .await?;
    let mut maps = Maps::of(answers)?;
    maps.found.retain(|m| {
        table.is_none_or(|t| text(m, "sourceEntityDeveloperName").eq_ignore_ascii_case(t))
    });
    maps.found = maps.found.iter().map(map).collect();
    Ok(maps)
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
    let spaces = [space];
    let path = format!("ssot/data-streams/{}?includeMappings=true", encode(&stream));
    let (source, maps) = tokio::join!(
        side.request(&path, None),
        maps(&side, Some(&table), &spaces)
    );
    let (source, source_error) = match source {
        // Like the object's answer, it can come in a list.
        Ok(v) => (came_in(list(&v, "dataStreams").first().unwrap_or(&v)), None),
        Err(e) => (came_in(&Value::Null), Some(e.to_string())),
    };
    let (maps, maps_error) = match maps {
        Ok(m) => {
            let failed = m.unread.first().map(|u| text(u, "message").to_owned());
            (m.found, failed)
        }
        Err(e) => (Vec::new(), Some(e.to_string())),
    };
    Ok(
        json!({ "sent": source["sent"], "formulas": source["formulas"], "sourceError": source_error, "maps": maps, "mapsError": maps_error }),
    )
}

/// Every mapping from a data lake object to a data model object, and the ones Salesforce couldn't read.
#[tauri::command]
pub async fn datacloud_maps(
    state: State<'_, AppState>,
    target: String,
    spaces: Vec<String>,
) -> R<Value> {
    if spaces.is_empty() || spaces.len() > 50 {
        return Err(invalid("Say which data spaces."));
    }
    let got = maps(&side(&state, &target).await?, None, &spaces).await?;
    Ok(json!({ "maps": got.found, "unread": got.unread }))
}

fn check_part(name: &str) -> R<String> {
    let ok = !name.is_empty()
        && name.len() <= 100
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_-.".contains(c));
    ok.then(|| name.to_owned()).ok_or_else(|| {
        invalid("Type the names of the Ingestion API source and object, as in Setup.")
    })
}

/// Sends records to a stream through the Ingestion API, or only has them
/// checked. Never to production.
#[tauri::command]
pub async fn datacloud_ingest(
    state: State<'_, AppState>,
    target: String,
    source: String,
    object: String,
    records: Vec<Value>,
    check: bool,
) -> R<()> {
    let t = sf::check_target(&target)?;
    let (source, object) = (check_part(&source)?, check_part(&object)?);
    if records.is_empty() || !records.iter().all(Value::is_object) {
        return Err(invalid("Write one record, or a list of records."));
    }
    let body = json!({ "data": records }).to_string().into_bytes();
    if body.len() > MAX_EVENT {
        return Err(invalid(
            "That's more than the 200 KB the Ingestion API takes at once.",
        ));
    }
    let s = get_sf(&state).await?;
    if crate::commands::org_class(&state, &s, &t).await?.production {
        return Err(invalid(
            "Test events only go to sandboxes and developer orgs. This one is production, or couldn't be checked.",
        ));
    }
    let (base, token) = crate::direct::data_cloud(&s, &t).await?;
    let end = if check { "/actions/test" } else { "" };
    let request = crate::direct::Request {
        method: "POST".into(),
        path: format!("/api/v1/ingest/sources/{source}/{object}{end}"),
        headers: vec![("Content-Type".into(), "application/json".into())],
        body: Some(body),
    };
    let reply = tauri::async_runtime::spawn_blocking(move || {
        crate::direct::send(&base, &token, &request, "Data Cloud")
    })
    .await
    .map_err(crate::commands::join_err)??;
    if reply.status < 300 {
        return Ok(());
    }
    let (message, name) = crate::records::http_error(&reply.json(), u64::from(reply.status));
    Err(SfError::Command { message, name })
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
        "run": text(i, "publishStatus"),
        "at": i.get("lastPublishedEndDateTime").and_then(Value::as_str),
        "note": text(i, "description"),
    })
}

/// The items, and why the others couldn't be read: an org can have one of these lists and not another.
fn part((items, error): (Vec<Value>, Option<SfError>), each: fn(&Value) -> Value) -> Value {
    let items: Vec<Value> = items.iter().map(each).collect();
    json!({ "items": items, "error": error.map(|e| e.to_string()) })
}

/// The page after this one, when there is one. Segments count from the start; insights say where to go on.
fn after(got: &Value, first: &str, read: usize) -> Option<String> {
    if let Some(total) = got.get("totalSize").and_then(Value::as_u64) {
        return (total > read as u64).then(|| format!("{first}&offset={read}"));
    }
    let next = got.pointer("/collection/nextPageUrl")?.as_str()?;
    next.find("ssot/").map(|i| next[i..].to_owned())
}

/// Every item of a list, page after page. What was read before an error is kept.
async fn whole(side: &Side, first: &str, at: &str) -> (Vec<Value>, Option<SfError>) {
    let mut all = Vec::new();
    let mut next = Some(first.to_owned());
    while let Some(path) = next {
        let got = match side.request(&path, None).await {
            Ok(got) => got,
            Err(e) => return (all, Some(e)),
        };
        let items = got.pointer(at).and_then(Value::as_array);
        let items = items.map_or(&[][..], Vec::as_slice);
        all.extend_from_slice(items);
        next = if items.is_empty() {
            None
        } else {
            after(&got, first, all.len())
        };
    }
    (all, None)
}

#[tauri::command]
pub async fn datacloud_processing(state: State<'_, AppState>, target: String) -> R<Value> {
    let side = side(&state, &target).await?;
    let (insights, identity, segments) = tokio::join!(
        whole(
            &side,
            "ssot/calculated-insights?batchSize=200",
            "/collection/items"
        ),
        whole(&side, "ssot/identity-resolutions", "/identityResolutions"),
        whole(&side, "ssot/segments?batchSize=200", "/segments"),
    );
    Ok(json!({
        "insights": part(insights, insight),
        "identity": part(identity, ruleset),
        "segments": part(segments, segment),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Cut from the samples in Salesforce's API specification.
    #[test]
    fn reads_in_the_default_space_when_it_can() {
        let of = |names: &[&str]| {
            let all: Vec<Value> = names.iter().map(|n| json!({ "name": n })).collect();
            space(&json!({ "dataSpaceInfo": all })).to_owned()
        };
        assert_eq!(of(&["retail", "default"]), "default");
        assert_eq!(of(&["retail"]), "retail");
        assert_eq!(of(&[]), "");
    }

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
            maps_for(&names, Some("exercise__dll")),
            ["exercise_map_Account_17", "ns__Exercise_map_X_1"]
        );
        assert_eq!(maps_for(&names, None).len(), 3);
        assert!(check_part("a/b").is_err() && check_part("Core_Banking-1").is_ok());
        let m = map(&json!({
            "fieldMappings": [{ "developerName": "x", "sourceFieldDeveloperName": "runid__c", "targetFieldDeveloperName": "ssot__Id__c" }],
            "sourceEntityDeveloperName": "exercise__dll", "status": "ACTIVE", "targetEntityDeveloperName": "ssot__Account__dlm"
        }));
        assert_eq!(
            m,
            json!({ "source": "exercise__dll", "target": "ssot__Account__dlm", "status": "ACTIVE", "fields": [{ "from": "runid__c", "to": "ssot__Id__c" }] })
        );

        let to = |t: &str| Ok(Some(json!({ "targetEntityDeveloperName": t })));
        let broken = || {
            Err(SfError::Command {
                message: "Unable to fetch DMOs due to invalid data".into(),
                name: Some("DG_UNABLE_TO_FETCH_DMOS".into()),
            })
        };
        let named = |r: Vec<R<Option<Value>>>| {
            let all = r.into_iter().enumerate();
            Maps::of(all.map(|(i, r)| (format!("m{i}"), r)).collect())
        };
        // One Salesforce can't read hides only itself; a stream's own object isn't a data model one.
        let some = named(vec![to("a__dll"), broken(), to("b__dlm"), Ok(None)]).unwrap();
        assert_eq!((some.found.len(), some.unread.len()), (1, 1));
        assert_eq!(some.unread[0]["name"], "m1");
        assert!(named(vec![broken(), broken()]).is_err());
        assert!(named(vec![Ok(None)]).unwrap().unread.is_empty());

        let got = json!({ "apiName": "a__cio", "displayName": "A", "lastRunStatus": "SUCCESS" });
        let some = part((vec![got], Some(invalid("Dropped"))), insight);
        assert_eq!(some["items"][0]["label"], "A");
        assert!(some["error"].is_string());
        assert!(part((Vec::new(), None), segment)["error"].is_null());
        assert_eq!(
            ruleset(&json!({ "sourceProfiles": 10, "totalUnifiedProfiles": 8 }))["note"],
            "10 profiles became 8"
        );
    }

    #[test]
    fn goes_on_after_the_first_page() {
        let first = "ssot/segments?batchSize=200";
        let got = json!({ "totalSize": 340 });
        assert_eq!(
            after(&got, first, 200).unwrap(),
            "ssot/segments?batchSize=200&offset=200"
        );
        assert_eq!(after(&got, first, 340), None);
        let got = json!({ "collection": { "nextPageUrl": "/services/data/v64.0/ssot/calculated-insights?pageToken=x" } });
        assert_eq!(
            after(&got, first, 200).unwrap(),
            "ssot/calculated-insights?pageToken=x"
        );
        let last = json!({ "collection": { "nextPageUrl": null } });
        assert_eq!(after(&last, first, 201), None);
    }
}
