//! What the Impact, Change safely and What changed tabs read and change in Marketing Cloud:
//! queries, automations, scripts, imports and data extensions. Each change goes through the
//! gate in `change.rs`, looks at the thing again first, is sent once, and gives back what is
//! true afterwards. Pictures of the setup and backups go to a folder the person picks.

use super::change::{may_change, Change};
use super::files::{put, remember, Part};
use super::*;
use crate::commands::{download_file_name, AppState};
use std::collections::HashSet;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::State;

const WRITE: Area = Area {
    what: "automations, queries and scripts",
    scope: "automations_write",
    tick: "Automations",
};
const RUN: Area = Area {
    what: "automations and queries",
    scope: "automations_execute",
    tick: "Automations",
};
const WRITE_TABLE: Area = Area {
    what: "data extensions",
    scope: "data_extensions_write",
    tick: "Data Extensions",
};
/// Batches of 2,500 for a whole account's data extensions, or folders.
const MANY: usize = 40;
/// Data extensions whose columns are asked for together.
const TOGETHER: usize = 40;
/// Rows on a page, and the most a backup holds.
const PAGE: u64 = 2500;
const MOST_ROWS: u64 = 2_000_000;
const LEGACY: &str = "/legacy/v1/beta/bulk/automations/automation/definition/";

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/// Every query, script, import, filter or data extract of the business unit.
#[tauri::command]
pub async fn marketing_activities(account: String, kind: String) -> R<Value> {
    activities(&Door::open(&account)?, &kind).await
}

async fn activities(door: &Door, kind: &str) -> R<Value> {
    if !["queries", "scripts", "imports", "filters", "dataextracts"].contains(&kind) {
        return Err(invalid("OreiOne can't list that."));
    }
    let (items, count) = door
        .pages(AUTOMATION, MOST_PAGES, |n| {
            get(format!("/automation/v1/{kind}?$page={n}&$pageSize=200"))
        })
        .await?;
    Ok(json!({ "items": items, "count": count }))
}

/// One data extract, with the data extension it reads.
#[tauri::command]
pub async fn marketing_extract(account: String, id: String) -> R<Value> {
    let path = format!("/automation/v1/dataextracts/{}", check_id(&id)?);
    Door::open(&account)?.json(AUTOMATION, get(path)).await
}

/// Every event people can enter a journey with.
#[tauri::command]
pub async fn marketing_events(account: String) -> R<Value> {
    let (items, count) = Door::open(&account)?
        .pages(JOURNEY, MOST_PAGES, |n| {
            get(format!(
                "/interaction/v1/eventDefinitions?$page={n}&$pageSize=200"
            ))
        })
        .await?;
    Ok(json!({ "items": items, "count": count }))
}

const TABLE: [&str; 14] = [
    "ObjectID",
    "CustomerKey",
    "Name",
    "Description",
    "CategoryID",
    "CreatedDate",
    "ModifiedDate",
    "IsSendable",
    "DataRetentionPeriodLength",
    "DataRetentionPeriodUnitOfMeasure",
    "RowBasedRetention",
    "ResetRetentionPeriodOnImport",
    "DeleteAtEndOfRetentionPeriod",
    "RetainUntil",
];

/// Every data extension of the business unit with its settings, without its columns.
#[tauri::command]
pub async fn marketing_tables(account: String) -> R<Value> {
    let (items, more) = Door::open(&account)?
        .retrieve_most(
            EXTENSION,
            "DataExtension",
            &TABLE,
            ("CustomerKey", "isNotNull", &[]),
            MANY,
        )
        .await?;
    Ok(json!({ "items": items, "more": more }))
}

/// The columns of these data extensions, each with its data extension's key.
#[tauri::command]
pub async fn marketing_columns(account: String, keys: Vec<String>) -> R<Value> {
    if keys.len() > 5000 {
        return Err(invalid(
            "At most 5,000 data extensions can be read at once.",
        ));
    }
    let keys = keys
        .iter()
        .map(|k| check_text(k, 200, "a data extension's key"))
        .collect::<R<Vec<_>>>()?;
    columns(&Door::open(&account)?, &keys).await
}

async fn columns(door: &Door, keys: &[String]) -> R<Value> {
    let properties = [
        "ObjectID",
        "Name",
        "FieldType",
        "MaxLength",
        "Scale",
        "IsPrimaryKey",
        "IsRequired",
        "DefaultValue",
        "Ordinal",
        "DataExtension.CustomerKey",
    ];
    let mut items = Vec::new();
    let mut more = false;
    let mut left = keys.chunks(TOGETHER);
    let mut running = JoinSet::new();
    loop {
        while running.len() < READING {
            let Some(some) = left.next() else { break };
            let (door, some) = (door.clone(), some.to_vec());
            running.spawn(async move {
                let some: Vec<&str> = some.iter().map(String::as_str).collect();
                // IN is for a list: one value goes as itself.
                let how = if some.len() == 1 { "equals" } else { "IN" };
                door.retrieve_most(
                    EXTENSION,
                    "DataExtensionField",
                    &properties,
                    ("DataExtension.CustomerKey", how, &some),
                    MANY,
                )
                .await
            });
        }
        let Some(done) = running.join_next().await else {
            break;
        };
        let (rows, cut) = done.map_err(join_err)??;
        items.extend(rows);
        more |= cut;
    }
    Ok(json!({ "items": items, "more": more }))
}

/// The folders of data extensions.
#[tauri::command]
pub async fn marketing_folders(account: String) -> R<Value> {
    let (items, more) = folders(&Door::open(&account)?, "dataextension").await?;
    Ok(json!({ "items": items, "more": more }))
}

async fn folders(door: &Door, kind: &str) -> R<(Vec<Value>, bool)> {
    door.retrieve_most(
        EXTENSION,
        "DataFolder",
        &["ID", "Name", "Description", "ParentFolder.ID"],
        ("ContentType", "equals", &[kind]),
        MANY,
    )
    .await
}

/// The other list of automations: only there they have the ID that a schedule wants.
async fn definitions(door: &Door) -> R<Vec<Value>> {
    let mut out: Vec<Value> = Vec::new();
    for page in 0..MOST_PAGES {
        let mut got = door
            .json(AUTOMATION, get(format!("{LEGACY}?$top=50&$skip={page}")))
            .await?;
        let all = got["totalResults"].as_u64().unwrap_or(0);
        let Value::Array(some) = got["entry"].take() else {
            break;
        };
        let short = some.len() < 50;
        out.extend(some);
        if short || out.len() as u64 >= all {
            break;
        }
    }
    Ok(out)
}

/// Who saved and who paused each automation last, and when.
#[tauri::command]
pub async fn marketing_automation_people(account: String) -> R<Vec<Value>> {
    automation_people(&Door::open(&account)?).await
}

async fn automation_people(door: &Door) -> R<Vec<Value>> {
    let all = definitions(door).await?;
    let mut left = all.into_iter();
    let mut running = JoinSet::new();
    let mut out = Vec::new();
    loop {
        while running.len() < READING {
            let Some(x) = left.next() else { break };
            let Some(id) = x["id"].as_str().and_then(|i| check_id(i).ok()) else {
                continue;
            };
            let (door, path) = (door.clone(), format!("{LEGACY}{id}"));
            running.spawn(async move { door.json(AUTOMATION, get(path)).await });
        }
        let Some(done) = running.join_next().await else {
            break;
        };
        let x = done.map_err(join_err)??;
        out.push(json!({
            "key": x["key"],
            "savedBy": x["lastSavedBy"]["name"],
            "savedAt": x["lastSaveDate"],
            "pausedBy": x["lastPausedBy"]["name"],
            "pausedAt": x["lastPausedDate"],
        }));
    }
    Ok(out)
}

/// Marketing Cloud's own check of a query's SQL. It changes nothing.
#[tauri::command]
pub async fn marketing_query_check(account: String, sql: String) -> R<Value> {
    let sql = check_sql(&sql)?;
    let request = post(
        "/automation/v1/queries/actions/validate/".into(),
        &json!({ "Text": sql }),
    );
    Door::open(&account)?.json(AUTOMATION, request).await
}

/// How far a query is that was started, by the number it got.
#[tauri::command]
pub async fn marketing_query_progress(account: String, task: String) -> R<Value> {
    let task = check_task(&task)?;
    let (items, _) = Door::open(&account)?
        .retrieve(
            AUTOMATION,
            "AsyncActivityStatus",
            &[
                "Status",
                "StartTime",
                "EndTime",
                "CompletedDate",
                "ErrorMsg",
                "StatusMessage",
            ],
            ("TaskID", "equals", &[&task]),
        )
        .await?;
    Ok(json!({ "items": items }))
}

fn check_task(task: &str) -> R<String> {
    let ok = !task.is_empty()
        && task.len() <= 80
        && task.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    ok.then(|| task.to_owned())
        .ok_or_else(|| invalid("That isn't the number of a run."))
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

/// Text of several lines, like SQL or a script.
fn check_long(text: &str, most: usize, what: &str) -> R<String> {
    if text.trim().is_empty() {
        return Err(invalid(format!("{what} is empty.")));
    }
    let odd = |c: char| c.is_control() && !matches!(c, '\n' | '\r' | '\t');
    if text.chars().count() > most || text.chars().any(odd) {
        return Err(invalid(format!(
            "{what} is too long, or has characters in it that can't be saved."
        )));
    }
    Ok(text.to_owned())
}

/// A query: one SELECT, without the comments Marketing Cloud refuses when saving.
fn check_sql(sql: &str) -> R<String> {
    let sql = check_long(sql, 100_000, "The query")?;
    if dashes(&sql) {
        return Err(invalid(
            "Marketing Cloud refuses a query with a “--” comment when it's saved from outside. Write it as /* … */, or take it out.",
        ));
    }
    Ok(sql)
}

/// Whether there's a `--` outside texts, names in brackets and other comments.
fn dashes(sql: &str) -> bool {
    let mut rest = sql;
    while let Some(at) = rest.find(['\'', '[', '"', '/', '-']) {
        let from = &rest[at..];
        if from.starts_with("--") {
            return true;
        }
        let close = match from.as_bytes()[0] {
            b'\'' => "'",
            b'[' => "]",
            b'"' => "\"",
            b'/' if from.starts_with("/*") => {
                match comment(from) {
                    Some(end) => rest = &from[end..],
                    None => return false,
                }
                continue;
            }
            _ => {
                rest = &from[1..];
                continue;
            }
        };
        match from[1..].find(close) {
            Some(end) => rest = &from[1 + end + close.len()..],
            None => return false,
        }
    }
    false
}

/// Where a comment at the start ends. SQL Server lets one hold another one.
fn comment(text: &str) -> Option<usize> {
    let (mut at, mut depth) = (0, 0);
    loop {
        at += text[at..].find(['/', '*'])?;
        if text[at..].starts_with("/*") {
            depth += 1;
            at += 2;
        } else if text[at..].starts_with("*/") {
            depth -= 1;
            at += 2;
            if depth == 0 {
                return Some(at);
            }
        } else {
            at += 1;
        }
    }
}

/// A folder's number, or none.
fn check_folder(folder: Option<u64>) -> R<Option<u64>> {
    match folder {
        Some(n) if n == 0 || n > 99_999_999_999 => Err(invalid("That isn't a folder's number.")),
        f => Ok(f),
    }
}

/// Whether it's still what the person looked at.
fn unchanged(live: &Value, was: &Was, text: &str) -> R<()> {
    if live["modifiedDate"].as_str().unwrap_or_default() != was.modified
        || live[text].as_str().unwrap_or_default() != was.text
    {
        return Err(invalid(
            "Somebody changed this since you opened it. Nothing was saved: read it again and look at it first.",
        ));
    }
    Ok(())
}

/// The thing as the person saw it: when it was changed last, and its text.
#[derive(Debug, Deserialize)]
pub struct Was {
    modified: String,
    text: String,
}

/// What became of a change, with the thing as it is now. Null when it couldn't be read.
#[derive(Debug, Serialize)]
pub struct Changed {
    answered: bool,
    now: Option<Value>,
}

// ---------------------------------------------------------------------------
// Queries and scripts
// ---------------------------------------------------------------------------

/// Puts other SQL in a query, unless somebody changed it meanwhile.
#[tauri::command]
pub async fn marketing_query_save(
    account: String,
    yes: String,
    id: String,
    was: Was,
    sql: String,
) -> R<Changed> {
    query_save(&may_change(&account, &yes)?, &id, &was, &sql).await
}

async fn query_save(change: &Change, id: &str, was: &Was, sql: &str) -> R<Changed> {
    let sql = check_sql(sql)?;
    let path = format!("/automation/v1/queries/{}", check_id(id)?);
    save_text(
        change,
        path,
        was,
        "queryText",
        &sql,
        &[
            "queryDefinitionId",
            "name",
            "key",
            "description",
            "targetName",
            "targetKey",
            "targetId",
            "targetUpdateTypeId",
            "categoryId",
        ],
    )
    .await
}

/// Puts another version in a script activity, unless somebody changed it meanwhile.
#[tauri::command]
pub async fn marketing_script_save(
    account: String,
    yes: String,
    id: String,
    was: Was,
    script: String,
) -> R<Changed> {
    script_save(&may_change(&account, &yes)?, &id, &was, &script).await
}

async fn script_save(change: &Change, id: &str, was: &Was, script: &str) -> R<Changed> {
    let script = check_long(script, 500_000, "The script")?;
    let path = format!("/automation/v1/scripts/{}", check_id(id)?);
    save_text(
        change,
        path,
        was,
        "script",
        &script,
        &["ssjsActivityId", "name", "key", "description", "categoryId"],
    )
    .await
}

/// Reads it, sends it back with another text and with `keep` as it is, and reads it again.
async fn save_text(
    change: &Change,
    path: String,
    was: &Was,
    text: &str,
    now: &str,
    keep: &[&str],
) -> R<Changed> {
    let live = change.door().json(AUTOMATION, get(path.clone())).await?;
    unchanged(&live, was, text)?;
    let mut body = Map::new();
    for k in keep {
        if let Some(v) = live.get(*k) {
            body.insert((*k).to_owned(), v.clone());
        }
    }
    body.insert(text.to_owned(), now.into());
    let request = Request {
        method: "PATCH".into(),
        ..post(path.clone(), &Value::Object(body))
    };
    let answered = change.send(WRITE, request).await?.is_some();
    Ok(Changed {
        answered,
        // It was sent: not being able to look afterwards must not read as a failure.
        now: change.door().json(AUTOMATION, get(path)).await.ok(),
    })
}

#[derive(Debug, Deserialize)]
pub struct NewQuery {
    name: String,
    key: String,
    description: String,
    sql: String,
    /// The key of the data extension it writes to.
    target: String,
    /// Overwrite, Update or Append.
    mode: String,
}

/// Makes a query activity. Nothing runs it until somebody puts it in an automation.
#[tauri::command]
pub async fn marketing_query_create(account: String, yes: String, query: NewQuery) -> R<Changed> {
    query_create(&may_change(&account, &yes)?, &query).await
}

async fn query_create(change: &Change, q: &NewQuery) -> R<Changed> {
    let door = change.door();
    let name = check_text(&q.name, 100, "the query's name")?;
    let key = check_text(&q.key, 36, "the query's key")?;
    let sql = check_sql(&q.sql)?;
    let mode = ["Overwrite", "Update", "Append"]
        .iter()
        .position(|m| *m == q.mode)
        .ok_or_else(|| invalid("A query overwrites, updates or appends."))?;
    let target = table(door, &q.target).await?.ok_or_else(|| {
        invalid(
            "The data extension it writes to isn't in this business unit. Create that one first.",
        )
    })?;
    if let Some(x) = find_query(door, &name, &key).await? {
        return Err(invalid(format!(
            "There's already a query “{}” with this name or key. Open that one and change it instead.",
            x["name"].as_str().unwrap_or("")
        )));
    }
    let folder = root(door, "queryactivity").await?;
    let mut body = json!({
        "name": name, "key": key, "description": one_line(&q.description), "queryText": sql,
        "targetName": target["Name"], "targetKey": target["CustomerKey"], "targetId": target["ObjectID"],
        "targetUpdateTypeId": mode, "targetUpdateTypeName": q.mode,
    });
    if let Some(n) = folder {
        body["categoryId"] = n.into();
    }
    let answered = change
        .send(WRITE, post("/automation/v1/queries/".into(), &body))
        .await?
        .is_some();
    Ok(Changed {
        answered,
        now: find_query(door, &name, &key).await.ok().flatten(),
    })
}

async fn find_query(door: &Door, name: &str, key: &str) -> R<Option<Value>> {
    let mut all = activities(door, "queries").await?;
    let Value::Array(items) = all["items"].take() else {
        return Ok(None);
    };
    Ok(items
        .into_iter()
        .find(|x| x["key"] == key || x["name"] == name))
}

fn one_line(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(200)
        .collect()
}

/// The folder at the top for one kind of thing.
async fn root(door: &Door, kind: &str) -> R<Option<u64>> {
    let (all, _) = folders(door, kind).await?;
    Ok(all
        .iter()
        .find(|f| f["ParentFolder.ID"] == "0" || f["ParentFolder.ID"] == "")
        .and_then(|f| f["ID"].as_str()?.parse().ok()))
}

/// Runs a query once, now. Gives the number to ask how far it is.
#[tauri::command]
pub async fn marketing_query_run(account: String, yes: String, id: String, was: Was) -> R<Value> {
    query_run(&may_change(&account, &yes)?, &id, &was).await
}

async fn query_run(change: &Change, id: &str, was: &Was) -> R<Value> {
    let id = check_id(id)?;
    let path = format!("/automation/v1/queries/{id}");
    let live = change.door().json(AUTOMATION, get(path)).await?;
    unchanged(&live, was, "queryText")?;
    let inside = format!(
        "<PerformRequestMsg xmlns=\"http://exacttarget.com/wsdl/partnerAPI\"><Action>Start</Action><Definitions><Definition xsi:type=\"QueryDefinition\"><ObjectID>{id}</ObjectID></Definition></Definitions></PerformRequestMsg>"
    );
    let got = change.soap(RUN, "Perform", &inside).await?;
    let task = got
        .as_ref()
        .and_then(|t| child(child(&t.result, "Task")?, "ID"))
        .and_then(|t| check_task(t.trim()).ok());
    Ok(json!({ "answered": got.is_some(), "task": task }))
}

// ---------------------------------------------------------------------------
// Automations
// ---------------------------------------------------------------------------

/// Pauses an automation's schedule. It doesn't run again until it's scheduled again.
#[tauri::command]
pub async fn marketing_automation_pause(account: String, yes: String, id: String) -> R<Changed> {
    plan(&may_change(&account, &yes)?, &id, "pauseSchedule", None).await
}

/// Puts an automation's own schedule on again, when it's still the one the person saw.
#[tauri::command]
pub async fn marketing_automation_schedule(
    account: String,
    yes: String,
    id: String,
    when: When,
) -> R<Changed> {
    plan(&may_change(&account, &yes)?, &id, "schedule", Some(&when)).await
}

/// A schedule as it was shown.
#[derive(Debug, Deserialize)]
pub struct When {
    /// How often, as Marketing Cloud writes it.
    rule: String,
    zone: String,
    /// The time of day, like 06:00. Empty when it isn't shown, as with every 15 minutes.
    time: String,
}

/// An automation as the question described it.
#[derive(Debug, Deserialize)]
pub struct Seen {
    /// The activities of each step: kind, ID and name.
    steps: Vec<Vec<[String; 3]>>,
    /// The queries, scripts and imports in it, with when each was changed last.
    parts: Vec<Described>,
}
#[derive(Debug, Deserialize)]
pub struct Described {
    kind: String,
    id: String,
    modified: String,
}

/// A value of JSON as the window reads it.
fn say(v: &Value) -> String {
    match v {
        Value::String(s) => s.trim().to_owned(),
        Value::Number(_) | Value::Bool(_) => v.to_string(),
        _ => String::new(),
    }
}

/// Whether a schedule is still the one that was shown.
fn same_schedule(live: &Value, when: &When) -> R<()> {
    let s = &live["schedule"];
    let time = [&s["scheduledTime"], &s["startDate"]]
        .into_iter()
        .find_map(|t| Some(say(t).split_once('T')?.1.get(..5)?.to_owned()))
        .unwrap_or_default();
    if say(&s["icalRecur"]) != when.rule
        || say(&s["timezoneName"]) != when.zone
        || (!when.time.is_empty() && time != when.time)
    {
        return Err(invalid(
            "Somebody changed its schedule since it was read. It wasn't scheduled: read the setup again and look at it first.",
        ));
    }
    Ok(())
}

/// The activities of each step, in the order they run. Those of one step start together, so
/// their order says nothing. None when there are no steps to read.
fn steps_of(live: &Value) -> Option<Vec<Vec<[String; 3]>>> {
    let mut steps: Vec<(f64, Vec<[String; 3]>)> = live["steps"]
        .as_array()?
        .iter()
        .enumerate()
        .map(|(i, x)| {
            let n = say(&x["step"]).parse().unwrap_or(0.0);
            let mut all: Vec<_> = x["activities"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|a| ["objectTypeId", "activityObjectId", "name"].map(|k| say(&a[k])))
                .collect();
            all.sort();
            (if n == 0.0 { i as f64 + 1.0 } else { n }, all)
        })
        .collect();
    steps.sort_by(|a, b| a.0.total_cmp(&b.0));
    Some(steps.into_iter().map(|(_, a)| a).collect())
}

/// Whether an automation still has the steps that were shown, and each of them still does it.
async fn same_steps(door: &Door, live: &Value, seen: &Seen) -> R<()> {
    let now = steps_of(live)
        .ok_or_else(|| invalid("Its steps couldn't be read, so nothing was run. Try again."))?;
    let was: Vec<Vec<[String; 3]>> = seen
        .steps
        .iter()
        .map(|x| {
            let mut x = x.clone();
            x.sort();
            x
        })
        .collect();
    if now != was {
        return Err(invalid(
            "Somebody changed the steps of this automation since it was read. Nothing was run: read the setup again and look at it first.",
        ));
    }
    let mut imports = None;
    for p in &seen.parts {
        let live = match p.kind.as_str() {
            "queries" | "scripts" => {
                let path = format!("/automation/v1/{}/{}", p.kind, check_id(&p.id)?);
                door.json(AUTOMATION, get(path)).await?
            }
            "imports" => {
                if imports.is_none() {
                    imports = Some(activities(door, "imports").await?);
                }
                imports
                    .as_ref()
                    .and_then(|all| all["items"].as_array())
                    .into_iter()
                    .flatten()
                    .find(|x| say(&x["importDefinitionId"]).eq_ignore_ascii_case(&p.id))
                    .cloned()
                    .ok_or_else(|| {
                        invalid("An import this automation runs isn't there anymore. Nothing was run: read the setup again and look at it first.")
                    })?
            }
            _ => return Err(invalid("OreiOne doesn't know that kind of activity.")),
        };
        if say(&live["modifiedDate"]) != p.modified {
            return Err(invalid(format!(
                "Somebody changed “{}” since it was read, and this automation runs it. Nothing was run: read the setup again and look at it first.",
                live["name"].as_str().unwrap_or("one of its activities")
            )));
        }
    }
    Ok(())
}

fn is_running(live: &Value) -> bool {
    say(&live["status"]).eq_ignore_ascii_case("running")
        || (say(&live["status"]).is_empty() && say(&live["statusId"]) == "3")
}

fn automation_path(id: &str) -> R<String> {
    Ok(format!("/automation/v1/automations/{}", check_id(id)?))
}

async fn plan(change: &Change, id: &str, action: &str, when: Option<&When>) -> R<Changed> {
    let door = change.door();
    let path = automation_path(id)?;
    let live = door.json(AUTOMATION, get(path.clone())).await?;
    if let Some(when) = when {
        same_schedule(&live, when)?;
    }
    let schedule = live["schedule"]["id"]
        .as_str()
        .filter(|s| check_id(s).is_ok())
        .ok_or_else(|| {
            invalid("This automation has no schedule of its own. Set one in Automation Studio.")
        })?;
    let other = definitions(door).await?;
    let legacy = other
        .iter()
        .find(|x| x["key"] == live["key"])
        .and_then(|x| check_id(x["id"].as_str()?).ok())
        .ok_or_else(|| {
            invalid("Marketing Cloud doesn't say how to reach this automation's schedule. Do it in Automation Studio.")
        })?;
    let request = post(
        format!("{LEGACY}?action={action}"),
        &json!({ "id": legacy, "scheduleObject": { "id": schedule } }),
    );
    let answered = change.send(WRITE, request).await?.is_some();
    Ok(Changed {
        answered,
        now: door.json(AUTOMATION, get(path)).await.ok(),
    })
}

/// Runs every step of an automation once, now, when they're still the ones the person saw.
#[tauri::command]
pub async fn marketing_automation_run(
    account: String,
    yes: String,
    id: String,
    seen: Seen,
) -> R<Changed> {
    automation_run(&may_change(&account, &yes)?, &id, &seen).await
}

async fn automation_run(change: &Change, id: &str, seen: &Seen) -> R<Changed> {
    let path = automation_path(id)?;
    let door = change.door();
    let live = door.json(AUTOMATION, get(path.clone())).await?;
    if is_running(&live) {
        return Err(invalid(
            "This automation is running now. Wait until it has finished.",
        ));
    }
    same_steps(door, &live, seen).await?;
    let answered = change
        .send(RUN, post(format!("{path}/actions/runallonce"), &json!({})))
        .await?
        .is_some();
    Ok(Changed {
        answered,
        now: change.door().json(AUTOMATION, get(path)).await.ok(),
    })
}

// ---------------------------------------------------------------------------
// Data extensions
// ---------------------------------------------------------------------------

/// A data extension with its settings, or None when it isn't there.
async fn table(door: &Door, key: &str) -> R<Option<Value>> {
    let key = check_text(key, 200, "a data extension's key")?;
    let (found, _) = door
        .retrieve(
            EXTENSION,
            "DataExtension",
            &TABLE,
            ("CustomerKey", "equals", &[&key]),
        )
        .await?;
    Ok(found.into_iter().next())
}

async fn count(door: &Door, key: &str) -> R<u64> {
    let got = door
        .json(EXTENSION, get(rows_path(key, 1, 1, None)?))
        .await?;
    got["count"]
        .as_u64()
        .ok_or_else(|| command("Marketing Cloud doesn't say how many rows it has.".into()))
}

/// What clearing came to.
#[derive(Debug, Serialize)]
pub struct Cleared {
    answered: bool,
    /// Where the rows were saved, and how many.
    path: String,
    saved: u64,
    /// The rows that are there now. Null when that couldn't be read.
    left: Option<u64>,
}

/// Saves every row to a CSV file in the folder, reads them all once more, and then clears the
/// data extension. It stops before clearing when the name isn't the one the person typed, when
/// its rows aren't as many as they saw, when one row less was saved, when a row isn't what it
/// was while saving, or while one of the automations that write to it runs.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn marketing_table_clear(
    state: State<'_, AppState>,
    account: String,
    yes: String,
    key: String,
    name: String,
    rows: u64,
    folder: String,
    writers: Vec<String>,
) -> R<Cleared> {
    let change = may_change(&account, &yes)?;
    let done = table_clear(&change, &key, &name, rows, Path::new(&folder), &writers).await?;
    remember(&state, PathBuf::from(&done.path))?;
    Ok(done)
}

/// Whether none of these automations runs now.
async fn none_runs(door: &Door, automations: &[String]) -> R<()> {
    for id in automations {
        let live = door.json(AUTOMATION, get(automation_path(id)?)).await?;
        if is_running(&live) {
            return Err(invalid(format!(
                "Nothing was cleared: “{}” runs now, and it writes to this data extension. Wait until it has finished.",
                say(&live["name"])
            )));
        }
    }
    Ok(())
}

async fn table_clear(
    change: &Change,
    key: &str,
    name: &str,
    rows: u64,
    folder: &Path,
    writers: &[String],
) -> R<Cleared> {
    let door = change.door();
    let live = table(door, key).await?.ok_or_else(|| {
        invalid("This data extension isn't there anymore, or it belongs to another business unit.")
    })?;
    if live["Name"] != name {
        return Err(invalid(
            "Nothing was cleared: that isn't the name of this data extension.",
        ));
    }
    none_runs(door, writers).await?;
    let (path, all) = save_rows(door, key, name, rows, folder).await?;
    // As many rows can still be other rows: a query may have written them anew meanwhile.
    let again = read_rows(door, key, rows, |_| Ok(())).await?;
    if again != all || count(door, key).await? != rows {
        return Err(invalid(format!(
            "Nothing was cleared: its rows changed while they were being saved. Those from before are in {}. Look at what fills it, then try again.",
            path.display()
        )));
    }
    none_runs(door, writers).await?;
    let inside = format!(
        "<PerformRequestMsg xmlns=\"http://exacttarget.com/wsdl/partnerAPI\"><Action>ClearData</Action><Definitions><Definition xsi:type=\"DataExtension\"><CustomerKey>{}</CustomerKey></Definition></Definitions></PerformRequestMsg>",
        escape_xml(live["CustomerKey"].as_str().unwrap_or(key))
    );
    let answered = change
        .soap(WRITE_TABLE, "Perform", &inside)
        .await?
        .is_some();
    Ok(Cleared {
        answered,
        path: path.to_string_lossy().into_owned(),
        saved: rows,
        left: count(door, key).await.ok(),
    })
}

/// Saves every row of a data extension to a CSV file in the folder.
#[tauri::command]
pub async fn marketing_table_backup(
    state: State<'_, AppState>,
    account: String,
    key: String,
    name: String,
    folder: String,
) -> R<Value> {
    let door = Door::open(&account)?;
    let rows = count(&door, &key).await?;
    let (path, _) = save_rows(&door, &key, &name, rows, Path::new(&folder)).await?;
    Ok(json!({ "path": remember(&state, path)?, "saved": rows }))
}

/// What a set of rows comes to: how many different ones, and a sum over what's in each. Two
/// readings of the same rows give the same, in whatever order they come.
#[derive(Debug, PartialEq)]
struct Rows {
    keys: HashSet<u64>,
    sum: u64,
}

fn hash(of: &impl Hash) -> u64 {
    let mut h = DefaultHasher::new();
    of.hash(&mut h);
    h.finish()
}

/// Reads all rows page by page, so that a large table doesn't fill the memory, and gives the
/// cells of each to `row`, by the column's name in lower case.
async fn read_rows(
    door: &Door,
    key: &str,
    rows: u64,
    mut row: impl FnMut(&HashMap<String, &Value>) -> R<()>,
) -> R<Rows> {
    let mut all = Rows {
        keys: HashSet::new(),
        sum: 0,
    };
    for page in 1..=rows.div_ceil(PAGE).max(1) {
        let got = door
            .json(
                EXTENSION,
                get(rows_path(key, page as u32, PAGE as u32, None)?),
            )
            .await?;
        for x in got["items"].as_array().into_iter().flatten() {
            let mut cells: HashMap<String, &Value> = HashMap::new();
            for part in ["keys", "values"] {
                for (k, v) in x[part].as_object().into_iter().flatten() {
                    cells.insert(k.to_lowercase(), v);
                }
            }
            // The same row on two pages means that another one was left out.
            all.keys.insert(hash(&x["keys"].to_string()));
            let mut sorted: Vec<_> = cells.iter().map(|(k, v)| (k, v.to_string())).collect();
            sorted.sort();
            all.sum = all.sum.wrapping_add(hash(&sorted));
            row(&cells)?;
        }
    }
    Ok(all)
}

/// Writes the rows into a new file. It's an error when they aren't exactly `rows` different
/// ones, and then no file stays.
async fn save_rows(
    door: &Door,
    key: &str,
    name: &str,
    rows: u64,
    folder: &Path,
) -> R<(PathBuf, Rows)> {
    if !folder.is_absolute() || !folder.is_dir() {
        return Err(invalid(
            "The folder for backups isn't there. Pick another one.",
        ));
    }
    if rows > MOST_ROWS {
        return Err(invalid(
            "It has more than 2,000,000 rows, too many to save from here. Make a data extract in Automation Studio first, and clear it there.",
        ));
    }
    let head = table_columns(door, key).await?;
    let stamp = chrono::Local::now().format("%Y-%m-%d %H-%M");
    let part = Part::new(folder, |n| {
        download_file_name(&format!("{name} {stamp}"), "csv", n)
    })?;
    let mut out = std::io::BufWriter::new(&part.file);
    let line = |cells: Vec<String>| format!("{}\r\n", cells.join(","));
    // The byte order mark tells Excel that it's UTF-8.
    out.write_all("\u{feff}".as_bytes())?;
    out.write_all(line(head.iter().map(|h| csv(h)).collect()).as_bytes())?;
    let low: Vec<String> = head.iter().map(|h| h.to_lowercase()).collect();
    let all = read_rows(door, key, rows, |cells| {
        let text = |k: &String| match cells.get(k) {
            None | Some(Value::Null) => String::new(),
            Some(Value::String(s)) => csv(s),
            Some(v) => csv(&v.to_string()),
        };
        Ok(out.write_all(line(low.iter().map(text).collect()).as_bytes())?)
    })
    .await?;
    out.flush()?;
    drop(out);
    let saved = all.keys.len() as u64;
    if saved != rows {
        return Err(invalid(format!(
            "Only {saved} of {rows} rows could be read, so no file was kept and nothing else was done. Rows may have come in or gone meanwhile: read it again, then try once more."
        )));
    }
    Ok((part.finish()?, all))
}

async fn table_columns(door: &Door, key: &str) -> R<Vec<String>> {
    let key = check_text(key, 200, "a data extension's key")?;
    let got = columns(door, &[key]).await?;
    let mut all: Vec<(u32, String)> = got["items"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|c| {
            let of = |k: &str| c[k].as_str().unwrap_or_default().to_owned();
            (of("Ordinal").parse().unwrap_or(0), of("Name"))
        })
        .collect();
    if all.is_empty() {
        return Err(command(
            "Its columns couldn't be read, so its rows weren't saved.".into(),
        ));
    }
    all.sort();
    Ok(all.into_iter().map(|(_, n)| n).collect())
}

fn csv(text: &str) -> String {
    if text.contains([',', '"', '\n', '\r', ';']) {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text.to_owned()
    }
}

#[derive(Debug, Deserialize)]
pub struct Column {
    name: String,
    kind: String,
    length: Option<u32>,
    scale: Option<u32>,
    key: bool,
    required: bool,
    standard: String,
}

/// How long each row is kept before it's deleted on its own day. Marketing Cloud can also
/// delete all rows together, and then `DeleteAtEndOfRetentionPeriod` says whether the data
/// extension itself goes with them. Salesforce's own pages say the opposite of each other about
/// which value that is, so OreiOne never picks it and never touches a table that works that way.
/// A copy gets it as it was read in the original.
#[derive(Debug, Clone, Deserialize)]
pub struct Keep {
    length: u32,
    /// Days, Weeks, Months or Years.
    unit: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTable {
    name: String,
    key: String,
    description: String,
    folder: Option<u64>,
    columns: Vec<Column>,
    /// The column a message is sent to, if it's for sending: a contact key.
    send_by: Option<String>,
    keep: Option<Keep>,
    /// `DeleteAtEndOfRetentionPeriod` as it was read in the one this copies.
    at_end: Option<bool>,
}

/// Makes a data extension. Gives it back as it is.
#[tauri::command]
pub async fn marketing_table_create(account: String, yes: String, table: NewTable) -> R<Changed> {
    table_create(&may_change(&account, &yes)?, &table).await
}

const KINDS: [&str; 8] = [
    "Text",
    "Number",
    "Decimal",
    "Date",
    "Boolean",
    "EmailAddress",
    "Phone",
    "Locale",
];

fn field(c: &Column) -> R<String> {
    let name = check_text(&c.name, 128, "a column's name")?;
    let bad = |why: &str| invalid(format!("The column “{name}” {why}."));
    if !KINDS.contains(&c.kind.as_str()) {
        return Err(bad("has a type Marketing Cloud doesn't have"));
    }
    let mut out = format!(
        "<Name>{}</Name><FieldType>{}</FieldType>",
        escape_xml(&name),
        c.kind
    );
    match (c.kind.as_str(), c.length) {
        ("Text", Some(n)) if (1..=4000).contains(&n) => {
            out.push_str(&format!("<MaxLength>{n}</MaxLength>"));
        }
        ("Text", None) if !c.key => {}
        ("Text", _) => return Err(bad("needs a length from 1 to 4,000")),
        ("Decimal", n) => {
            let (n, scale) = (n.unwrap_or(18), c.scale.unwrap_or(2));
            if !(1..=38).contains(&n) || scale > n {
                return Err(bad("needs a length up to 38, with fewer decimals"));
            }
            out.push_str(&format!("<MaxLength>{n}</MaxLength><Scale>{scale}</Scale>"));
        }
        _ => {}
    }
    out.push_str(&format!(
        "<IsPrimaryKey>{}</IsPrimaryKey><IsRequired>{}</IsRequired>",
        c.key,
        c.key || c.required
    ));
    if !c.standard.trim().is_empty() {
        let v = check_text(&c.standard, 200, "a column's standard value")?;
        out.push_str(&format!("<DefaultValue>{}</DefaultValue>", escape_xml(&v)));
    }
    Ok(out)
}

fn keep(k: &Keep) -> R<String> {
    if !(1..=999).contains(&k.length)
        || !["Days", "Weeks", "Months", "Years"].contains(&k.unit.as_str())
    {
        return Err(invalid(
            "Rows can be kept for 1 to 999 days, weeks, months or years.",
        ));
    }
    Ok(format!(
        "<DataRetentionPeriodLength>{}</DataRetentionPeriodLength><DataRetentionPeriod>{}</DataRetentionPeriod>",
        k.length, k.unit
    ))
}

/// Whether a data extension surely deletes each row on its own day, and nothing else: the only
/// kind whose time OreiOne changes.
fn each_row(live: &Value) -> bool {
    let is = |k: &str, v: &str| say(&live[k]).eq_ignore_ascii_case(v);
    is("RowBasedRetention", "true")
        && is("DeleteAtEndOfRetentionPeriod", "false")
        && is("RetainUntil", "")
        && say(&live["DataRetentionPeriodLength"])
            .parse::<u32>()
            .is_ok_and(|n| n > 0)
}

fn new_table(t: &NewTable) -> R<String> {
    let name = check_text(&t.name, 100, "the data extension's name")?;
    let key = check_text(&t.key, 36, "the data extension's key")?;
    if t.columns.is_empty() || t.columns.len() > 1000 {
        return Err(invalid("A data extension needs 1 to 1,000 columns."));
    }
    let mut names = HashSet::new();
    let mut fields = String::new();
    for c in &t.columns {
        if !names.insert(c.name.trim().to_lowercase()) {
            return Err(invalid(format!("The column “{}” is there twice.", c.name)));
        }
        fields.push_str(&format!("<Field>{}</Field>", field(c)?));
    }
    let mut out = format!(
        "<CustomerKey>{}</CustomerKey><Name>{}</Name><Description>{}</Description>",
        escape_xml(&key),
        escape_xml(&name),
        escape_xml(&one_line(&t.description))
    );
    if let Some(n) = check_folder(t.folder)? {
        out.push_str(&format!("<CategoryID>{n}</CategoryID>"));
    }
    if let Some(by) = &t.send_by {
        let c = t
            .columns
            .iter()
            .find(|c| c.name.trim() == by.trim())
            .ok_or_else(|| invalid("The column to send by isn't one of its columns."))?;
        out.push_str(&format!(
            "<IsSendable>true</IsSendable><SendableDataExtensionField><Name>{}</Name><FieldType>{}</FieldType></SendableDataExtensionField><SendableSubscriberField><Name>Subscriber Key</Name><Value></Value></SendableSubscriberField>",
            escape_xml(c.name.trim()), c.kind
        ));
    }
    if let Some(k) = &t.keep {
        // Salesforce lets this one be set only when it's made.
        out.push_str(&format!(
            "{}<RowBasedRetention>true</RowBasedRetention>",
            keep(k)?
        ));
        if let Some(as_read) = t.at_end {
            out.push_str(&format!(
                "<DeleteAtEndOfRetentionPeriod>{as_read}</DeleteAtEndOfRetentionPeriod>"
            ));
        }
    }
    out.push_str(&format!("<Fields>{fields}</Fields>"));
    Ok(out)
}

fn object(request: &str, kind: &str, inside: &str) -> String {
    format!("<{request} xmlns=\"http://exacttarget.com/wsdl/partnerAPI\"><Options/><Objects xsi:type=\"{kind}\">{inside}</Objects></{request}>")
}

async fn table_create(change: &Change, t: &NewTable) -> R<Changed> {
    let door = change.door();
    let inside = new_table(t)?;
    let (key, name) = (t.key.trim(), t.name.trim());
    let (same, _) = door
        .retrieve(
            EXTENSION,
            "DataExtension",
            &["CustomerKey"],
            ("Name", "equals", &[name]),
        )
        .await?;
    if !same.is_empty() || table(door, key).await?.is_some() {
        return Err(invalid(
            "There's already a data extension with this name or key. Pick another one.",
        ));
    }
    let answered = change
        .soap(
            WRITE_TABLE,
            "Create",
            &object("CreateRequest", "DataExtension", &inside),
        )
        .await?
        .is_some();
    Ok(Changed {
        answered,
        now: with_columns(door, key).await,
    })
}

async fn with_columns(door: &Door, key: &str) -> Option<Value> {
    let mut x = table(door, key).await.ok().flatten()?;
    x["fields"] = columns(door, &[key.to_owned()])
        .await
        .map(|c| c["items"].clone())
        .unwrap_or_default();
    Some(x)
}

/// What to change of a data extension's own settings. What's left out stays.
#[derive(Debug, Deserialize)]
pub struct Settings {
    folder: Option<u64>,
    description: Option<String>,
    keep: Option<Keep>,
}

/// Moves a data extension to a folder, describes it, or changes how long rows are kept,
/// unless somebody changed it since `modified`.
#[tauri::command]
pub async fn marketing_table_change(
    account: String,
    yes: String,
    key: String,
    modified: String,
    settings: Settings,
) -> R<Changed> {
    table_change(&may_change(&account, &yes)?, &key, &modified, &settings).await
}

async fn table_change(change: &Change, key: &str, modified: &str, s: &Settings) -> R<Changed> {
    let door = change.door();
    let live = table(door, key).await?.ok_or_else(|| {
        invalid("This data extension isn't there anymore, or it belongs to another business unit.")
    })?;
    if live["ModifiedDate"] != modified {
        return Err(invalid(
            "Somebody changed this data extension since it was read. Nothing was changed: read it again first.",
        ));
    }
    let mut inside = format!(
        "<CustomerKey>{}</CustomerKey><Name>{}</Name>",
        escape_xml(key.trim()),
        escape_xml(live["Name"].as_str().unwrap_or_default())
    );
    let start = inside.len();
    if let Some(n) = check_folder(s.folder)? {
        inside.push_str(&format!("<CategoryID>{n}</CategoryID>"));
    }
    if let Some(d) = &s.description {
        inside.push_str(&format!(
            "<Description>{}</Description>",
            escape_xml(&one_line(d))
        ));
    }
    if let Some(k) = &s.keep {
        if !each_row(&live) {
            return Err(invalid(
                "Nothing was changed: OreiOne only changes how long rows are kept where each row is deleted on its own day. Do it in Contact Builder.",
            ));
        }
        inside.push_str(&keep(k)?);
    }
    if inside.len() == start {
        return Err(invalid("There's nothing to change."));
    }
    let answered = change
        .soap(
            WRITE_TABLE,
            "Update",
            &object("UpdateRequest", "DataExtension", &inside),
        )
        .await?
        .is_some();
    Ok(Changed {
        answered,
        now: table(door, key).await.ok().flatten(),
    })
}

/// Makes a folder for data extensions inside another one. Gives its number.
#[tauri::command]
pub async fn marketing_folder_create(
    account: String,
    yes: String,
    parent: u64,
    name: String,
) -> R<Value> {
    folder_create(&may_change(&account, &yes)?, parent, &name).await
}

async fn folder_create(change: &Change, parent: u64, name: &str) -> R<Value> {
    let name = check_text(name, 100, "the folder's name")?;
    check_folder(Some(parent))?;
    let there = |all: Vec<Value>| {
        all.into_iter().find(|f| {
            f["ParentFolder.ID"].as_str() == Some(parent.to_string().as_str())
                && f["Name"]
                    .as_str()
                    .is_some_and(|n| n.eq_ignore_ascii_case(&name))
        })
    };
    let (before, _) = folders(change.door(), "dataextension").await?;
    if let Some(f) = there(before) {
        return Ok(json!({ "answered": true, "id": f["ID"] }));
    }
    let inside = format!(
        "<ParentFolder><ID>{parent}</ID></ParentFolder><Name>{0}</Name><Description>{0}</Description><ContentType>dataextension</ContentType><IsActive>true</IsActive><IsEditable>true</IsEditable><AllowChildren>true</AllowChildren>",
        escape_xml(&name)
    );
    let answered = change
        .soap(
            WRITE_TABLE,
            "Create",
            &object("CreateRequest", "DataFolder", &inside),
        )
        .await?
        .is_some();
    // It was sent: not being able to look afterwards must not read as a failure.
    let id = folders(change.door(), "dataextension")
        .await
        .ok()
        .and_then(|(after, _)| there(after))
        .map(|f| f["ID"].clone());
    Ok(json!({ "answered": answered, "id": id }))
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

/// Writes a text to the folder for backups, as a new file: a query, a script or its settings.
#[tauri::command]
pub async fn marketing_backup(
    state: State<'_, AppState>,
    folder: String,
    name: String,
    ext: String,
    content: String,
) -> R<String> {
    if !["sql", "js", "json", "txt"].contains(&ext.as_str()) {
        return Err(invalid("A backup is a .sql, .js, .json or .txt file."));
    }
    let saved = tauri::async_runtime::spawn_blocking(move || {
        let folder = check_dir(&folder)?;
        put(&folder, &content, |n| download_file_name(&name, &ext, n))
    })
    .await
    .map_err(join_err)??;
    remember(&state, saved)
}

fn check_dir(folder: &str) -> R<PathBuf> {
    let folder = PathBuf::from(folder);
    if !folder.is_absolute() || !folder.is_dir() {
        return Err(invalid("That folder isn't there. Pick another one."));
    }
    Ok(folder)
}

#[derive(Debug, Deserialize)]
pub struct File {
    /// Its folder in the picture, like `queries`.
    part: String,
    name: String,
    ext: String,
    text: String,
}

/// The file that has the whole picture in it. It's written last: without it, a picture isn't complete.
const WHOLE: &str = "picture.json";

/// Writes a picture of the setup to a new folder in the one the person picked. Gives its path.
#[tauri::command]
pub async fn marketing_picture_save(
    folder: String,
    name: String,
    files: Vec<File>,
    whole: String,
) -> R<String> {
    tauri::async_runtime::spawn_blocking(move || {
        picture_save(&check_dir(&folder)?, &name, &files, &whole)
    })
    .await
    .map_err(join_err)?
}

fn picture_save(folder: &Path, name: &str, files: &[File], whole: &str) -> R<String> {
    if serde_json::from_str::<serde::de::IgnoredAny>(whole).is_err() {
        return Err(invalid("That isn't a picture of the setup."));
    }
    let base = download_file_name(name, "", 1);
    let base = base.trim_end_matches('.');
    let mut dir = None;
    for n in 1..100 {
        let at = folder.join(if n == 1 {
            base.to_owned()
        } else {
            format!("{base} ({n})")
        });
        match std::fs::create_dir(&at) {
            Ok(()) => {
                dir = Some(at);
                break;
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.into()),
        }
    }
    let dir = dir.ok_or_else(|| invalid("Couldn't find a free name in that folder."))?;
    for f in files {
        let part_ok = !f.part.is_empty()
            && f.part.len() <= 40
            && f.part.chars().all(|c| c.is_ascii_lowercase() || c == '-');
        if !part_ok || !["sql", "js", "json", "txt"].contains(&f.ext.as_str()) {
            return Err(invalid("That file can't be part of a picture."));
        }
        let at = dir.join(&f.part);
        std::fs::create_dir_all(&at)?;
        put(&at, &f.text, |n| download_file_name(&f.name, &f.ext, n))?;
    }
    put(&dir, whole, |_| WHOLE.into())?;
    Ok(dir.to_string_lossy().into_owned())
}

/// The pictures in a folder, by their paths. A folder without its last file isn't one.
#[tauri::command]
pub async fn marketing_pictures(folder: String) -> R<Vec<String>> {
    tauri::async_runtime::spawn_blocking(move || pictures(&check_dir(&folder)?))
        .await
        .map_err(join_err)?
}

fn pictures(folder: &Path) -> R<Vec<String>> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(folder)? {
        let at = entry?.path();
        if at.join(WHOLE).is_file() {
            out.push(at.to_string_lossy().into_owned());
        }
    }
    out.sort();
    Ok(out)
}

/// One picture, as it was saved.
#[tauri::command]
pub async fn marketing_picture_read(path: String) -> R<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let at = check_dir(&path)?.join(WHOLE);
        if std::fs::metadata(&at)?.len() > 200 * 1024 * 1024 {
            return Err(invalid("That picture is too big to open."));
        }
        Ok(std::fs::read_to_string(at)?)
    })
    .await
    .map_err(join_err)?
}

#[cfg(test)]
mod tests {
    use super::super::change::tests::{change, soap_said};
    use super::super::tests::{message, token, Pretend, ALL};
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    fn said(v: Value) -> (u16, String) {
        (200, v.to_string())
    }
    fn body(r: &str) -> Value {
        serde_json::from_str(r.split("\r\n\r\n").nth(1).unwrap_or("")).unwrap_or_default()
    }
    /// What was asked with this in it.
    fn asked(p: &Pretend, what: &str) -> Vec<String> {
        p.seen().into_iter().filter(|r| r.contains(what)).collect()
    }
    fn found(rows: &str) -> (u16, String) {
        soap_said(&format!("<RetrieveResponseMsg><OverallStatus>OK</OverallStatus><RequestID>ab-12</RequestID>{rows}</RetrieveResponseMsg>"))
    }
    fn done(inside: &str) -> (u16, String) {
        soap_said(&format!("<PerformResponseMsg><Results><Result><StatusCode>OK</StatusCode>{inside}</Result></Results><OverallStatus>OK</OverallStatus></PerformResponseMsg>"))
    }
    fn was(modified: &str, text: &str) -> Was {
        Was {
            modified: modified.into(),
            text: text.into(),
        }
    }
    fn temp(name: &str) -> PathBuf {
        let at = std::env::temp_dir().join(format!("oreione-data-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&at);
        std::fs::create_dir_all(&at).unwrap();
        at
    }

    #[test]
    fn finds_the_comments_marketing_cloud_refuses() {
        for no in [
            "select 1 -- x",
            "/* /* */ */ select 1 -- x",
            "select '--' a --b",
            "a/b--c",
            "[--] -- x",
        ] {
            assert!(check_sql(no).is_err(), "{no}");
        }
        for ok in [
            "select '--'",
            "select 'it''s --'",
            "select [a--b]",
            "/* -- */ select a - -1",
            "/* /* */ -- */ select 1",
        ] {
            assert!(check_sql(ok).is_ok(), "{ok}");
        }
        assert!(check_sql(" \n").is_err() && check_sql("select \u{0}").is_err());
    }

    fn queries(now: &'static str, status: u16) -> Pretend {
        let saved = AtomicBool::new(false);
        Pretend::new(move |r, _| {
            if r.contains("/v2/token") {
                return token("t", ALL);
            }
            if r.starts_with("PATCH ") {
                saved.store(true, Ordering::Relaxed);
                return (status, "{}".into());
            }
            let sql = if saved.load(Ordering::Relaxed) {
                "select 2"
            } else {
                now
            };
            said(json!({
                "queryDefinitionId": "q1", "name": "Fill customers", "key": "fill", "queryText": sql,
                "targetKey": "customers", "targetUpdateTypeId": 1, "categoryId": 7,
                "modifiedDate": "2026-12-01", "isFrozen": false
            }))
        })
    }

    #[tokio::test]
    async fn saves_a_query_only_when_nobody_changed_it() {
        let p = queries("select 1", 200);
        let got = query_save(
            &change(&p),
            "q1",
            &was("2026-12-01", "select 1"),
            "select 2",
        )
        .await
        .unwrap();
        assert!(got.answered && got.now.unwrap()["queryText"] == "select 2");
        let sent = asked(&p, "PATCH /automation/v1/queries/q1 ");
        assert_eq!(sent.len(), 1);
        let b = body(&sent[0]);
        assert_eq!(b["queryText"], "select 2");
        // Everything else goes back as it was, and nothing Marketing Cloud decides itself.
        assert!(b["targetKey"] == "customers" && b["targetUpdateTypeId"] == 1);
        assert!(b.get("isFrozen").is_none() && b.get("modifiedDate").is_none());

        for w in [was("2026-11-30", "select 1"), was("2026-12-01", "select 0")] {
            let p = queries("select 1", 200);
            let why = message(
                query_save(&change(&p), "q1", &w, "select 2")
                    .await
                    .unwrap_err(),
            );
            assert!(why.contains("Somebody changed this"), "{why}");
            assert!(asked(&p, "PATCH ").is_empty());
        }
        // No answer: once, and what's there now is looked up.
        let p = queries("select 1", 504);
        let got = query_save(
            &change(&p),
            "q1",
            &was("2026-12-01", "select 1"),
            "select 2",
        )
        .await
        .unwrap();
        assert!(!got.answered && got.now.is_some());
        assert_eq!(asked(&p, "PATCH ").len(), 1);
    }

    #[tokio::test]
    async fn runs_a_query_and_gives_its_number() {
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                token("t", ALL)
            } else if r.contains("PerformRequestMsg") {
                done("<Task><ID>task-9</ID></Task>")
            } else {
                said(json!({ "modifiedDate": "d", "queryText": "select 1" }))
            }
        });
        let got = query_run(&change(&p), "q1", &was("d", "select 1"))
            .await
            .unwrap();
        assert_eq!(got, json!({ "answered": true, "task": "task-9" }));
        let sent = asked(&p, "PerformRequestMsg");
        assert!(sent.len() == 1 && sent[0].contains("<Action>Start</Action>"));
        assert!(sent[0].contains("<ObjectID>q1</ObjectID>"));
        assert!(query_run(&change(&p), "q1</ObjectID>", &was("d", ""))
            .await
            .is_err());
    }

    fn automation(status: &'static str) -> Pretend {
        Pretend::new(move |r, _| {
            if r.contains("/v2/token") {
                token("t", ALL)
            } else if r.contains("GET /automation/v1/automations/a1") {
                said(json!({
                    "id": "a1", "key": "night", "name": "Night", "status": status,
                    "schedule": { "id": "s1", "icalRecur": "FREQ=DAILY;INTERVAL=1", "scheduledTime": "0001-01-01T06:00:00", "timezoneName": "UTC" },
                    "steps": [
                        { "step": 2, "activities": [{ "objectTypeId": 423, "activityObjectId": "c1", "name": "Close" }] },
                        { "step": 1, "activities": [
                            { "objectTypeId": 300, "activityObjectId": "q1", "name": "Fill " },
                            { "objectTypeId": 43, "activityObjectId": "i1", "name": "Feed" }
                        ] }
                    ]
                }))
            } else if r.contains("GET /automation/v1/imports?") {
                said(
                    json!({ "count": 1, "items": [{ "importDefinitionId": "I1", "name": "Feed", "modifiedDate": "m-i1" }] }),
                )
            } else if r.contains("GET /automation/v1/queries/q1") {
                said(json!({ "name": "Fill", "modifiedDate": "m-q1" }))
            } else if r.starts_with("GET /legacy") {
                let entry: Vec<Value> = if r.contains("$skip=0") {
                    (0..50)
                        .map(|n| json!({ "id": format!("x{n}"), "key": n.to_string() }))
                        .collect()
                } else {
                    vec![json!({ "id": "leg7", "key": "night" })]
                };
                said(json!({ "totalResults": 51, "entry": entry }))
            } else {
                said(json!({}))
            }
        })
    }

    #[tokio::test]
    async fn pauses_and_schedules_by_the_other_id() {
        for action in ["pauseSchedule", "schedule"] {
            let p = automation("Scheduled");
            assert!(
                plan(&change(&p), "a1", action, Some(&when("06:00")))
                    .await
                    .unwrap()
                    .answered
            );
            let sent = asked(&p, "POST /legacy");
            assert!(sent.len() == 1 && sent[0].contains(&format!("?action={action} ")));
            assert_eq!(
                body(&sent[0]),
                json!({ "id": "leg7", "scheduleObject": { "id": "s1" } })
            );
        }
        // Another schedule than the one that was shown isn't put on. Without a time, only how often.
        let p = automation("PausedSchedule");
        let why = message(
            plan(&change(&p), "a1", "schedule", Some(&when("07:00")))
                .await
                .unwrap_err(),
        );
        assert!(why.contains("changed its schedule"), "{why}");
        assert!(asked(&p, "POST /legacy").is_empty());
        assert!(plan(&change(&p), "a1", "schedule", Some(&when("")))
            .await
            .is_ok());
    }

    fn when(time: &str) -> When {
        When {
            rule: "FREQ=DAILY;INTERVAL=1".into(),
            zone: "UTC".into(),
            time: time.into(),
        }
    }
    /// The steps as they are, with one more in the first when `more`.
    fn seen(more: bool, query: &str, import: &str) -> Seen {
        let one = |kind: &str, id: &str, name: &str| [kind.into(), id.into(), name.into()];
        let part = |kind: &str, id: &str, modified: &str| Described {
            kind: kind.into(),
            id: id.into(),
            modified: modified.into(),
        };
        let mut first = vec![one("43", "i1", "Feed"), one("300", "q1", "Fill")];
        if more {
            first.push(one("300", "q2", "Other"));
        }
        Seen {
            steps: vec![first, vec![one("423", "c1", "Close")]],
            parts: vec![part("queries", "q1", query), part("imports", "i1", import)],
        }
    }

    #[tokio::test]
    async fn runs_only_the_steps_that_were_shown() {
        let p = automation("PausedSchedule");
        assert!(
            automation_run(&change(&p), "a1", &seen(false, "m-q1", "m-i1"))
                .await
                .unwrap()
                .answered
        );
        assert_eq!(
            asked(&p, "POST /automation/v1/automations/a1/actions/runallonce").len(),
            1
        );
        // Not on top of a run that's going.
        let p = automation("Running");
        assert!(
            automation_run(&change(&p), "a1", &seen(false, "m-q1", "m-i1"))
                .await
                .is_err()
        );
        assert!(asked(&p, "runallonce").is_empty());
        // A step more or less, or one that does something else now.
        for (s, says) in [
            (seen(true, "m-q1", "m-i1"), "changed the steps"),
            (seen(false, "m-q0", "m-i1"), "changed “Fill”"),
            (seen(false, "m-q1", "m-i0"), "changed “Feed”"),
        ] {
            let p = automation("PausedSchedule");
            let why = message(automation_run(&change(&p), "a1", &s).await.unwrap_err());
            assert!(why.contains(says), "{why}");
            assert!(asked(&p, "runallonce").is_empty());
        }
    }

    /// A data extension of `rows` rows. The last page repeats the first row when `twice`.
    fn customers(rows: u64, twice: bool) -> Pretend {
        table_of(rows, twice, false, "true")
    }
    /// `moving`: its values are others each time they're read. `each`: whether each row goes on its own day.
    fn table_of(rows: u64, twice: bool, moving: bool, each: &'static str) -> Pretend {
        let empty = AtomicBool::new(false);
        let read = AtomicUsize::new(0);
        Pretend::new(move |r, _| {
            if r.contains("/v2/token") {
                return token("t", ALL);
            }
            if r.contains("<Action>ClearData</Action>") {
                empty.store(true, Ordering::Relaxed);
                return done("");
            }
            if r.contains("<ObjectType>DataExtensionField<") {
                return found("<Results><Name>Name</Name><Ordinal>1</Ordinal></Results><Results><Name>ContactKey</Name><Ordinal>0</Ordinal></Results>");
            }
            if r.contains("<ObjectType>DataExtension<") {
                let other = if each == "true" { "false" } else { "true" };
                return found(&format!("<Results><CustomerKey>customers</CustomerKey><Name>Customers</Name><ModifiedDate>m1</ModifiedDate><DataRetentionPeriodLength>3</DataRetentionPeriodLength><RowBasedRetention>{each}</RowBasedRetention><DeleteAtEndOfRetentionPeriod>{other}</DeleteAtEndOfRetentionPeriod></Results>"));
            }
            if r.contains("UpdateRequest") {
                return soap_said("<UpdateResponse><Results><StatusCode>OK</StatusCode></Results><OverallStatus>OK</OverallStatus></UpdateResponse>");
            }
            if r.contains("GET /automation/v1/automations/") {
                let status = if r.contains("/busy ") {
                    "Running"
                } else {
                    "Scheduled"
                };
                return said(json!({ "name": "Night", "status": status }));
            }
            let n = if moving {
                read.fetch_add(1, Ordering::Relaxed)
            } else {
                0
            };
            let name = format!("Ana, \"A\"{}", " ".repeat(n));
            let of = |what: &str| -> u64 {
                let rest = r.split(what).nth(1).unwrap();
                rest.split(['&', ' ']).next().unwrap().parse().unwrap()
            };
            let (size, page) = (of("$pageSize="), of("$page="));
            let items: Vec<Value> = ((page - 1) * size..(page * size).min(rows))
                .map(|n| if twice && n == rows - 1 { 0 } else { n })
                .map(|n| json!({ "keys": { "contactkey": format!("C-{n}") }, "values": { "name": name } }))
                .collect();
            let count = if empty.load(Ordering::Relaxed) {
                0
            } else {
                rows
            };
            said(json!({ "count": count, "items": items }))
        })
    }

    #[tokio::test]
    async fn clears_only_after_every_row_is_saved() {
        let at = temp("clear");
        let p = customers(2600, false);
        let quiet = ["night".to_owned()];
        let got = table_clear(&change(&p), "customers", "Customers", 2600, &at, &quiet)
            .await
            .unwrap();
        assert!(got.answered && got.saved == 2600 && got.left == Some(0));
        let text = std::fs::read_to_string(&got.path).unwrap();
        assert!(text.starts_with("\u{feff}ContactKey,Name\r\nC-0,\"Ana, \"\"A\"\"\"\r\n"));
        assert_eq!(text.lines().count(), 2601);
        let files = || std::fs::read_dir(&at).unwrap().count();
        assert_eq!(files(), 1);

        // The wrong name, another count than the person saw, a row twice: nothing is cleared.
        for (name, rows, twice) in [
            ("customers", 3, false),
            ("Customers", 2, false),
            ("Customers", 3, true),
        ] {
            let p = customers(3, twice);
            assert!(
                table_clear(&change(&p), "customers", name, rows, &at, &quiet)
                    .await
                    .is_err()
            );
            assert!(asked(&p, "ClearData").is_empty(), "{name} {rows} {twice}");
        }
        // One that was cut off leaves no file that looks whole.
        assert_eq!(files(), 1);

        // As many rows, but with other values, and an automation that writes to it now.
        let p = table_of(3, false, true, "true");
        let c = change(&p);
        let why = message(
            table_clear(&c, "customers", "Customers", 3, &at, &quiet)
                .await
                .unwrap_err(),
        );
        assert!(why.contains("its rows changed"), "{why}");
        let busy = ["night".to_owned(), "busy".to_owned()];
        let q = customers(3, false);
        let why = message(
            table_clear(&change(&q), "customers", "Customers", 3, &at, &busy)
                .await
                .unwrap_err(),
        );
        assert!(why.contains("“Night” runs now"), "{why}");
        assert!(asked(&p, "ClearData").is_empty() && asked(&q, "ClearData").is_empty());
        std::fs::remove_dir_all(at).unwrap();
    }

    #[tokio::test]
    async fn changes_only_the_settings_that_were_asked_for() {
        let p = customers(1, false);
        let keep = || Keep {
            length: 6,
            unit: "Months".into(),
        };
        let s = |k| Settings {
            folder: Some(12),
            description: None,
            keep: k,
        };
        table_change(&change(&p), "customers", "m1", &s(Some(keep())))
            .await
            .unwrap();
        let sent = asked(&p, "UpdateRequest");
        assert_eq!(sent.len(), 1);
        assert!(
            sent[0].contains("<CategoryID>12</CategoryID>") && !sent[0].contains("<Description>")
        );
        assert!(sent[0].contains("<DataRetentionPeriod>Months</DataRetentionPeriod>"));
        // What else is set about it stays as it is, and is never sent.
        for no in ["RowBased", "DeleteAtEnd", "ResetRetention", "RetainUntil"] {
            assert!(!sent[0].contains(no), "{no}");
        }
        // Where all rows go together, the data extension itself may go with them: never touched.
        for each in ["false", ""] {
            let p = table_of(1, false, false, each);
            let why = message(
                table_change(&change(&p), "customers", "m1", &s(Some(keep())))
                    .await
                    .unwrap_err(),
            );
            assert!(why.contains("Contact Builder"), "{why}");
            assert!(asked(&p, "UpdateRequest").is_empty());
        }
        // Changed since, or nothing to do.
        let p = customers(1, false);
        let c = change(&p);
        assert!(table_change(&c, "customers", "m0", &s(None)).await.is_err());
        let none = Settings {
            folder: None,
            description: None,
            keep: None,
        };
        assert!(table_change(&c, "customers", "m1", &none).await.is_err());
        assert!(asked(&p, "UpdateRequest").is_empty());
    }

    #[test]
    fn builds_a_data_extension_from_checked_columns() {
        let col = |name: &str, kind: &str, length| Column {
            name: name.into(),
            kind: kind.into(),
            length,
            scale: None,
            key: name == "Id",
            required: false,
            standard: String::new(),
        };
        let of = |columns| NewTable {
            name: "R&D".into(),
            key: "r-d".into(),
            description: "a\n b".into(),
            folder: None,
            columns,
            send_by: Some("Id".into()),
            keep: None,
            at_end: None,
        };
        let xml = new_table(&of(vec![
            col("Id", "Text", Some(50)),
            col("Spent", "Decimal", None),
        ]))
        .unwrap();
        assert!(xml.contains("<Name>R&amp;D</Name><Description>a b</Description>"));
        assert!(xml.contains("<MaxLength>18</MaxLength><Scale>2</Scale>"));
        assert!(xml.contains("<IsPrimaryKey>true</IsPrimaryKey><IsRequired>true</IsRequired>"));
        let mut kept = of(vec![col("Id", "Text", Some(9))]);
        kept.keep = Some(Keep {
            length: 6,
            unit: "Months".into(),
        });
        let xml = new_table(&kept).unwrap();
        assert!(xml.contains("<RowBasedRetention>true</RowBasedRetention>"));
        assert!(!xml.contains("DeleteAtEnd"));
        kept.at_end = Some(false);
        let xml = new_table(&kept).unwrap();
        assert!(xml.contains("<DeleteAtEndOfRetentionPeriod>false</DeleteAtEndOfRetentionPeriod>"));
        for bad in [
            vec![],
            vec![col("Id", "Text", Some(9)), col("id", "Date", None)],
            vec![col("Id", "Text", None)],
            vec![col("Id", "Money", None)],
            vec![col("Other", "Date", None)],
        ] {
            assert!(new_table(&of(bad)).is_err());
        }
    }

    #[tokio::test]
    async fn a_folder_that_was_made_is_no_failure_when_it_cant_be_read_back() {
        let made = AtomicBool::new(false);
        let p = Pretend::new(move |r, _| {
            if r.contains("/v2/token") {
                token("t", ALL)
            } else if r.contains("CreateRequest") {
                made.store(true, Ordering::Relaxed);
                soap_said("<CreateResponse><Results><StatusCode>OK</StatusCode></Results><OverallStatus>OK</OverallStatus></CreateResponse>")
            } else if made.load(Ordering::Relaxed) {
                (500, String::new())
            } else {
                found("")
            }
        });
        let got = folder_create(&change(&p), 12, "Calls").await.unwrap();
        assert_eq!(got, json!({ "answered": true, "id": null }));
    }

    #[test]
    fn a_picture_is_complete_only_with_its_last_file() {
        let at = temp("picture");
        let file = |part: &str, ext: &str| File {
            part: part.into(),
            name: "Fill: customers".into(),
            ext: ext.into(),
            text: "select 1".into(),
        };
        let one = picture_save(
            &at,
            "2026-12-28 09-00",
            &[file("queries", "sql"), file("queries", "sql")],
            "{}",
        )
        .unwrap();
        let two = picture_save(&at, "2026-12-28 09-00", &[], "{}").unwrap();
        assert_ne!(one, two);
        assert_eq!(
            std::fs::read_dir(Path::new(&one).join("queries"))
                .unwrap()
                .count(),
            2
        );
        assert!(picture_save(&at, "x", &[file("../up", "sql")], "{}").is_err());
        assert!(picture_save(&at, "y", &[file("queries", "sh")], "{}").is_err());
        assert_eq!(pictures(&at).unwrap().len(), 2);
        std::fs::remove_dir_all(at).unwrap();
    }
}
