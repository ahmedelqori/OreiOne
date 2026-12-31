//! What the Journey Workshop reads and changes in Marketing Cloud's journeys. Each change
//! goes through the gate in `change.rs` and is sent once. Then the thing is read again, so
//! the window gets what is true now and not what was asked for.

use super::change::{may_change, Change};
use super::*;

pub(super) const WRITE: Area = Area {
    what: "journeys",
    scope: "journeys_write",
    tick: "Journeys",
};
const RUN: Area = Area {
    what: "journeys",
    scope: "journeys_aspr",
    tick: "Journeys",
};
const MESSAGE: Area = Area {
    what: "messages in Content Builder",
    scope: "documents_and_images_read",
    tick: "Documents and Images",
};
const WRITE_MESSAGE: Area = Area {
    what: "messages in Content Builder",
    scope: "documents_and_images_write",
    tick: "Documents and Images",
};
/// The most people one request takes out of a journey.
const PEOPLE: usize = 50;
/// How often a change is looked for when no answer came to it, and how long apart.
pub(super) const LOOKS: u32 = 4;
pub(super) const APART: Duration = if cfg!(test) {
    Duration::from_millis(1)
} else {
    Duration::from_secs(3)
};

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/// Every version of one journey, without its steps.
#[tauri::command]
pub async fn marketing_versions(account: String, id: String) -> R<Vec<Value>> {
    versions(&Door::open(&account)?, &id).await
}

pub(super) async fn versions(door: &Door, id: &str) -> R<Vec<Value>> {
    let id = check_id(id)?;
    let (items, _) = door
        .pages(JOURNEY, 4, |n| {
            get(format!(
                "/interaction/v1/interactions?id={id}&mostRecentVersionOnly=false&$page={n}&$pageSize=50"
            ))
        })
        .await?;
    // Only this journey's, whatever came back.
    Ok(items.into_iter().filter(|v| v["id"] == id).collect())
}

/// An event by its key, or by its ID. Null when it isn't there.
#[tauri::command]
pub async fn marketing_event(account: String, key: String) -> R<Option<Value>> {
    event(&Door::open(&account)?, &key).await
}

pub(super) async fn event(door: &Door, key: &str) -> R<Option<Value>> {
    let key = check_text(key, 200, "an event's key")?;
    let by_id = key.len() == 36 && check_id(&key).is_ok();
    let path = if by_id {
        format!("/interaction/v1/eventDefinitions/{key}")
    } else {
        format!("/interaction/v1/eventDefinitions/key:{}", encode(&key))
    };
    there(door, JOURNEY, path).await
}

/// A message of Content Builder by its number. Null when it isn't there.
#[tauri::command]
pub async fn marketing_message(account: String, id: String) -> R<Option<Value>> {
    there(&Door::open(&account)?, MESSAGE, message_path(&id)?).await
}

pub(super) fn message_path(id: &str) -> R<String> {
    if id.is_empty() || id.len() > 15 || !id.bytes().all(|b| b.is_ascii_digit()) {
        return Err(invalid("That isn't a message's number."));
    }
    Ok(format!("/asset/v1/content/assets/{id}"))
}

/// What's at an address, or None when Marketing Cloud says there's nothing.
async fn there(door: &Door, area: Area, path: String) -> R<Option<Value>> {
    let mut now = door.session(None).await?;
    let mut got = ask(&door.rest, &now.token, get(path.clone())).await?;
    if got.status == 401 {
        now = door.session(Some(&now)).await?;
        got = ask(&door.rest, &now.token, get(path)).await?;
    }
    match got.status {
        404 => Ok(None),
        0..=299 => Ok(Some(whole(got)?.json())),
        status => Err(door.refused(area, &now, status, why(&got.json()))),
    }
}

/// A data extension with its columns, by its ID or by its name. Null when it isn't there.
#[tauri::command]
pub async fn marketing_table(account: String, by_name: bool, value: String) -> R<Option<Value>> {
    table(&Door::open(&account)?, by_name, &value).await
}

async fn table(door: &Door, by_name: bool, value: &str) -> R<Option<Value>> {
    let value = check_text(value, 200, "a data extension")?;
    let by = if by_name { "Name" } else { "ObjectID" };
    if !by_name {
        check_id(&value)?;
    }
    let (found, _) = door
        .retrieve(
            EXTENSION,
            "DataExtension",
            &["ObjectID", "CustomerKey", "Name"],
            (by, "equals", &[&value]),
        )
        .await?;
    let Some(mut x) = found.into_iter().next() else {
        return Ok(None);
    };
    let key = x["CustomerKey"].as_str().unwrap_or_default().to_owned();
    let columns = [
        "ObjectID",
        "Name",
        "FieldType",
        "MaxLength",
        "IsPrimaryKey",
        "IsRequired",
    ];
    let (fields, _) = door
        .retrieve(
            EXTENSION,
            "DataExtensionField",
            &columns,
            ("DataExtension.CustomerKey", "equals", &[&key]),
        )
        .await?;
    x["fields"] = Value::Array(fields);
    Ok(Some(x))
}

/// Asks Marketing Cloud to check a draft. It changes nothing. Gives the number to ask with.
#[tauri::command]
pub async fn marketing_validate(account: String, id: String, version: u32) -> R<String> {
    let path = format!(
        "/interaction/v1/interactions/validateAsync/{}?versionNumber={version}",
        check_id(&id)?
    );
    let got = Door::open(&account)?
        .json(JOURNEY, post(path, &json!({})))
        .await?;
    ticket(&got).ok_or_else(|| command("Marketing Cloud didn't start its check.".into()))
}

fn ticket(answer: &Value) -> Option<String> {
    let id = answer["statusId"].as_str()?;
    check_id(id).ok().map(str::to_owned)
}

/// How far a check or a publish is, with what Marketing Cloud found.
#[tauri::command]
pub async fn marketing_progress(account: String, publish: bool, id: String) -> R<Value> {
    let which = if publish {
        "publishStatus"
    } else {
        "validateStatus"
    };
    let path = format!("/interaction/v1/interactions/{which}/{}", check_id(&id)?);
    Door::open(&account)?.json(JOURNEY, get(path)).await
}

/// Which journeys these people are in now.
#[tauri::command]
pub async fn marketing_membership(account: String, contacts: Vec<String>) -> R<Value> {
    let keys = people(&contacts)?;
    let request = post(
        "/interaction/v1/interactions/contactMembership".into(),
        &json!({ "ContactKeyList": keys }),
    );
    Door::open(&account)?.json(JOURNEY, request).await
}

fn people(contacts: &[String]) -> R<Vec<String>> {
    if contacts.is_empty() || contacts.len() > PEOPLE {
        return Err(invalid(format!(
            "From 1 to {PEOPLE} people can go in one request."
        )));
    }
    contacts
        .iter()
        .map(|c| check_text(c, 200, "a contact key"))
        .collect()
}

// ---------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------

/// What Marketing Cloud fills in itself when a version is made.
const OWN: [&str; 10] = [
    "id",
    "definitionId",
    "version",
    "status",
    "createdDate",
    "modifiedDate",
    "lastPublishedDate",
    "stats",
    "healthStats",
    "scheduledStatus",
];

/// Leaves out what Marketing Cloud fills in itself when a version is made.
pub(super) fn fresh(body: &mut Map<String, Value>) {
    for key in OWN {
        body.remove(key);
    }
    for a in body
        .get_mut("activities")
        .and_then(Value::as_array_mut)
        .into_iter()
        .flatten()
    {
        if let Some(a) = a.as_object_mut() {
            a.remove("id");
            if let Some(args) = a.get_mut("arguments").and_then(Value::as_object_mut) {
                args.remove("waitDefinitionId");
            }
        }
    }
}

/// The draft that was made or changed.
#[derive(Debug, Serialize)]
pub struct Drafted {
    /// Whether Marketing Cloud answered. Without an answer it was looked up.
    answered: bool,
    /// The version as it is now. Null when it couldn't be found or read.
    journey: Option<Value>,
}

/// Saves a journey as a draft: a new version, or the draft it was made from. The version it
/// was made from is read again first, and nothing is saved when it changed since.
#[tauri::command]
pub async fn marketing_draft(
    account: String,
    yes: String,
    id: String,
    version: u32,
    modified: String,
    journey: Value,
) -> R<Drafted> {
    draft(
        &may_change(&account, &yes)?,
        &id,
        version,
        &modified,
        journey,
    )
    .await
}

async fn draft(
    change: &Change,
    id: &str,
    version: u32,
    modified: &str,
    journey: Value,
) -> R<Drafted> {
    let door = change.door();
    let read = |v: u32| {
        let path = journey_path(id, Some(v));
        async move { door.json(JOURNEY, get(path?)).await }
    };
    let live = read(version).await?;
    same(&live, version, modified)?;
    let Value::Object(mut body) = journey else {
        return Err(invalid("That isn't a journey."));
    };
    if body.get("key") != Some(&live["key"]) || live["key"].as_str().unwrap_or("").is_empty() {
        return Err(invalid("That's another journey than the one it says."));
    }
    if !body.get("activities").is_some_and(Value::is_array) {
        return Err(invalid("That journey has no steps."));
    }
    if is(&live, "Draft") {
        for key in ["stats", "healthStats"] {
            body.remove(key);
        }
        for key in ["id", "version", "status", "modifiedDate", "definitionId"] {
            body.insert(key.into(), live[key].clone());
        }
        let request = Request {
            method: "PUT".into(),
            ..post(
                "/interaction/v1/interactions".into(),
                &Value::Object(body.clone()),
            )
        };
        let answered = change.send(WRITE, request).await?.is_some();
        return Ok(Drafted {
            answered,
            // It was sent: not being able to look afterwards must not read as a failure.
            journey: read(version).await.ok(),
        });
    }
    let all = versions(door, id).await?;
    if let Some(d) = all.iter().find(|v| is(v, "Draft")) {
        return Err(invalid(format!(
            "Version {} is already a draft of this journey. Open that one here and change it, or delete it in Journey Builder first.",
            d["version"]
        )));
    }
    let last = all
        .iter()
        .filter_map(|v| v["version"].as_u64())
        .max()
        .unwrap_or(version.into());
    fresh(&mut body);
    let answered = change
        .send(
            WRITE,
            post("/interaction/v1/interactions".into(), &Value::Object(body)),
        )
        .await?
        .is_some();
    for look in 0..LOOKS {
        if look > 0 {
            tokio::time::sleep(APART).await;
        }
        // Sent already, so a look that fails says "not found" and not "failed".
        let Ok(all) = versions(door, id).await else {
            break;
        };
        let newer = all
            .iter()
            .filter_map(|v| v["version"].as_u64())
            .filter(|v| *v > last)
            .max();
        if let Some(n) = newer.and_then(|n| u32::try_from(n).ok()) {
            return Ok(Drafted {
                answered,
                journey: read(n).await.ok(),
            });
        }
    }
    Ok(Drafted {
        answered,
        journey: None,
    })
}

fn is(journey: &Value, status: &str) -> bool {
    journey["status"]
        .as_str()
        .is_some_and(|s| s.eq_ignore_ascii_case(status))
}

/// Whether it's still the version that was looked at.
fn same(live: &Value, version: u32, modified: &str) -> R<()> {
    if live["version"].as_u64() != Some(version.into())
        || live["modifiedDate"].as_str().unwrap_or_default() != modified
    {
        return Err(invalid(
            "Somebody changed this version since you opened it. Nothing was saved: open it again and look at it first.",
        ));
    }
    Ok(())
}

/// What became of a change.
#[derive(Debug, Serialize)]
pub struct Done {
    /// Whether Marketing Cloud answered. Without an answer it may have been done or not.
    answered: bool,
    /// The version's status after it, as Marketing Cloud says it: `Stopped`.
    status: String,
    /// The number to ask how far a publish is.
    ticket: Option<String>,
}

/// Publishes a draft. From then on people enter this version, and answers go to it.
#[tauri::command]
pub async fn marketing_publish(
    account: String,
    yes: String,
    id: String,
    version: u32,
    modified: String,
) -> R<Done> {
    publish(&may_change(&account, &yes)?, &id, version, &modified).await
}

async fn publish(change: &Change, id: &str, version: u32, modified: &str) -> R<Done> {
    let path = journey_path(id, Some(version))?;
    let live = change.door().json(JOURNEY, get(path)).await?;
    same(&live, version, modified)?;
    if !is(&live, "Draft") {
        return Err(invalid(format!(
            "Version {version} isn't a draft anymore, so there's nothing to publish."
        )));
    }
    run(change, WRITE, "publishAsync", id, version, &json!({})).await
}

/// Stops one version. The people inside leave it and don't come back.
#[tauri::command]
pub async fn marketing_stop_journey(
    account: String,
    yes: String,
    id: String,
    version: u32,
) -> R<Done> {
    run(
        &may_change(&account, &yes)?,
        RUN,
        "stop",
        &id,
        version,
        &json!({}),
    )
    .await
}

#[derive(Debug, Deserialize)]
pub struct Pause {
    days: u32,
    /// What happens after them: resume, stop or none.
    then: String,
    /// Whether waits get longer by the pause.
    longer: bool,
    /// Whether people who'd enter meanwhile come in when it goes on.
    keep: bool,
}

/// Pauses one version for some days.
#[tauri::command]
pub async fn marketing_pause_journey(
    account: String,
    yes: String,
    id: String,
    version: u32,
    options: Pause,
) -> R<Done> {
    let body = pause(&options)?;
    run(
        &may_change(&account, &yes)?,
        RUN,
        "pause",
        &id,
        version,
        &body,
    )
    .await
}

fn pause(p: &Pause) -> R<Value> {
    if !(1..=14).contains(&p.days) || !["resume", "stop", "none"].contains(&p.then.as_str()) {
        return Err(invalid("A journey can be paused for 1 to 14 days."));
    }
    Ok(
        json!({ "ExtendWaitEndDates": p.longer, "PausedDays": p.days, "GuardrailAction": p.then, "RetainContactInjectionWhileJourneyPaused": p.keep }),
    )
}

/// Lets a paused version go on.
#[tauri::command]
pub async fn marketing_resume_journey(
    account: String,
    yes: String,
    id: String,
    version: u32,
) -> R<Done> {
    run(
        &may_change(&account, &yes)?,
        RUN,
        "resume",
        &id,
        version,
        &json!({}),
    )
    .await
}

/// Sends it, and reads the version's status after it.
async fn run(
    change: &Change,
    area: Area,
    what: &str,
    id: &str,
    version: u32,
    body: &Value,
) -> R<Done> {
    let path = format!(
        "/interaction/v1/interactions/{what}/{}?versionNumber={version}",
        check_id(id)?
    );
    let reply = change.send(area, post(path, body)).await?;
    let now = change
        .door()
        .json(JOURNEY, get(journey_path(id, Some(version))?))
        .await;
    Ok(Done {
        answered: reply.is_some(),
        // It was sent: not being able to look afterwards must not read as a failure.
        status: now
            .ok()
            .and_then(|n| n["status"].as_str().map(str::to_owned))
            .unwrap_or_default(),
        ticket: reply.and_then(|r| ticket(&r.json())),
    })
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

/// Takes people out of one version of a journey, or out of all its versions.
#[tauri::command]
pub async fn marketing_take_out(
    account: String,
    yes: String,
    key: String,
    version: Option<u32>,
    contacts: Vec<String>,
) -> R<Value> {
    let body = exits(&key, version, &contacts)?;
    let change = may_change(&account, &yes)?;
    let reply = change
        .send(
            WRITE,
            post("/interaction/v1/interactions/contactexit".into(), &body),
        )
        .await?;
    Ok(json!({ "answered": reply.is_some(), "result": reply.map(|r| r.json()) }))
}

/// How far taking them out is.
#[tauri::command]
pub async fn marketing_taken_out(
    account: String,
    key: String,
    version: Option<u32>,
    contacts: Vec<String>,
) -> R<Value> {
    let body = exits(&key, version, &contacts)?;
    let request = post(
        "/interaction/v1/interactions/contactexit/status".into(),
        &body,
    );
    Door::open(&account)?.json(JOURNEY, request).await
}

fn exits(key: &str, version: Option<u32>, contacts: &[String]) -> R<Value> {
    let key = check_text(key, 200, "a journey's key")?;
    let one = |c: String| {
        let mut v = json!({ "ContactKey": c, "DefinitionKey": key });
        if let Some(n) = version {
            v["Versions"] = json!([n]);
        }
        v
    };
    Ok(Value::Array(
        people(contacts)?.into_iter().map(one).collect(),
    ))
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

/// One value in a WhatsApp message: what a button sends, or what a variable is filled with.
#[derive(Debug, Deserialize)]
pub struct Set {
    kind: String,
    /// `button2`, or the variable's number.
    key: String,
    was: String,
    now: String,
}

const BLOCK: &str = "/views/whatsAppTemplate/meta/options/customBlockData";

/// Changes values of a WhatsApp message in Content Builder, unless one isn't what it was.
/// Gives the message before and after. `after` is null when it couldn't be read again.
#[tauri::command]
pub async fn marketing_set_message(
    account: String,
    yes: String,
    id: String,
    values: Vec<Set>,
) -> R<Value> {
    set_message(&may_change(&account, &yes)?, &id, &values).await
}

async fn set_message(change: &Change, id: &str, values: &[Set]) -> R<Value> {
    let path = message_path(id)?;
    let before = change.door().json(MESSAGE, get(path.clone())).await?;
    let mut after = before.clone();
    for v in values {
        let ok = !v.key.is_empty()
            && v.key.len() <= 20
            && v.key.chars().all(|c| c.is_ascii_alphanumeric())
            && v.now.chars().count() <= 1000
            && !v.now.chars().any(char::is_control);
        let (group, field) = match v.kind.as_str() {
            "button" => ("display:buttons", "paramValue"),
            "variable" => ("display:message:parameters", "display:argument"),
            _ => ("", ""),
        };
        if !ok || group.is_empty() {
            return Err(invalid("That can't be written in a message."));
        }
        let Some(at) = after.pointer_mut(&format!("{BLOCK}/{group}/{}", v.key)) else {
            return Err(invalid(format!(
                "The message has no {} {}. Open the journey again.",
                v.kind, v.key
            )));
        };
        if at[field].as_str().unwrap_or_default() != v.was || !at.is_object() {
            return Err(invalid(
                "Somebody changed this message since you opened it. Nothing was saved: open the journey again and look first.",
            ));
        }
        at[field] = Value::String(v.now.clone());
    }
    let request = Request {
        method: "PATCH".into(),
        ..post(path.clone(), &json!({ "views": after["views"] }))
    };
    let answered = change.send(WRITE_MESSAGE, request).await?.is_some();
    // It was sent: not being able to look afterwards must not read as a failure.
    let now = change.door().json(MESSAGE, get(path)).await.ok();
    let done = now.as_ref().is_some_and(|now| {
        now["views"] == after["views"]
            || values.iter().all(|v| {
                let (group, field) = if v.kind == "button" {
                    ("display:buttons", "paramValue")
                } else {
                    ("display:message:parameters", "display:argument")
                };
                now.pointer(&format!("{BLOCK}/{group}/{}/{field}", v.key))
                    .and_then(Value::as_str)
                    == Some(&v.now)
            })
    });
    Ok(json!({ "answered": answered, "done": done, "before": before, "after": now }))
}

#[cfg(test)]
pub(super) mod tests {
    use super::super::change::tests::change;
    use super::super::tests::{message, token, Pretend, ALL};
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    /// The draft that a journey ends as, for the tests of moving one.
    pub(in super::super) async fn draft_of(
        change: &Change,
        id: &str,
        version: u32,
        modified: &str,
        journey: Value,
    ) -> Option<Value> {
        let got = draft(change, id, version, modified, journey).await;
        got.unwrap().journey
    }
    fn sent(p: &Pretend, start: &str) -> Vec<Value> {
        p.seen()
            .iter()
            .filter(|r| r.starts_with(start))
            .map(|r| {
                serde_json::from_str(r.split("\r\n\r\n").nth(1).unwrap_or("")).unwrap_or_default()
            })
            .collect()
    }
    fn journey(version: u32, status: &str) -> Value {
        json!({ "id": "ab-12", "definitionId": format!("d{version}"), "key": "welcome", "name": "Welcome", "version": version, "status": status, "modifiedDate": "2026-12-01T10:00:00", "workflowApiVersion": 1, "stats": { "currentPopulation": 3 },
            "activities": [{ "id": "x1", "key": "WAIT-1", "type": "WAIT", "arguments": { "waitDefinitionId": "w1", "keep": 1 } }] })
    }
    /// Has versions 1 and 2. Once something was posted there's a draft 3, unless it's `lost`.
    fn account(post_status: u16, lost: bool, drafts: bool) -> Pretend {
        let made = Arc::new(AtomicBool::new(false));
        Pretend::new(move |r, _| {
            if r.contains("/v2/token") {
                return token("t", ALL);
            }
            if r.starts_with("POST") || r.starts_with("PUT") {
                made.store(!lost, Ordering::SeqCst);
                return (post_status, r#"{"statusId":"st-1"}"#.into());
            }
            if r.contains("mostRecentVersionOnly=false") {
                let mut all = vec![journey(1, "Stopped"), journey(2, "Published")];
                if drafts || made.load(Ordering::SeqCst) {
                    all.push(journey(3, "Draft"));
                }
                let count = all.len();
                return (200, json!({ "count": count, "items": all }).to_string());
            }
            let v = if r.contains("versionNumber=3") {
                journey(3, "Draft")
            } else {
                journey(2, "Published")
            };
            (200, v.to_string())
        })
    }
    const SEEN: &str = "2026-12-01T10:00:00";

    #[tokio::test]
    async fn a_running_version_gets_a_new_draft_without_what_marketing_cloud_fills_in() {
        for status in [200, 0, 504] {
            let p = account(status, false, false);
            let got = draft(&change(&p), "ab-12", 2, SEEN, journey(2, "Published"))
                .await
                .unwrap();
            assert_eq!(got.answered, status == 200);
            assert_eq!(got.journey.unwrap()["version"], 3);
            let bodies = sent(&p, "POST /interaction/v1/interactions ");
            assert_eq!(bodies.len(), 1, "{status}");
            for key in OWN {
                assert!(bodies[0].get(key).is_none(), "{key}");
            }
            assert_eq!(bodies[0]["key"], "welcome");
            assert_eq!(
                bodies[0]["activities"],
                json!([{ "key": "WAIT-1", "type": "WAIT", "arguments": { "keep": 1 } }])
            );
        }
    }

    #[tokio::test]
    async fn a_draft_nobody_can_find_is_not_sent_again() {
        let p = account(0, true, false);
        let got = draft(&change(&p), "ab-12", 2, SEEN, journey(2, "Published"))
            .await
            .unwrap();
        assert!(!got.answered && got.journey.is_none());
        assert_eq!(sent(&p, "POST /interaction").len(), 1);
    }

    #[tokio::test]
    async fn a_look_that_fails_after_the_send_is_not_a_failed_save() {
        // What fails once it was sent: every read, or only the one of the new version.
        for (version, fails) in [
            (2, "GET /interaction"),
            (2, "versionNumber=3"),
            (3, "GET /interaction"),
        ] {
            for status in [200, 504] {
                let sent_it = Arc::new(AtomicBool::new(false));
                let p = Pretend::new(move |r, _| {
                    if r.contains("/v2/token") {
                        return token("t", ALL);
                    }
                    if r.starts_with("POST") || r.starts_with("PUT") {
                        sent_it.store(true, Ordering::SeqCst);
                        return (status, "{}".into());
                    }
                    let done = sent_it.load(Ordering::SeqCst);
                    if done && r.contains(fails) {
                        return (500, String::new());
                    }
                    if r.contains("mostRecentVersionOnly=false") {
                        let mut all = vec![journey(2, "Published")];
                        if done {
                            all.push(journey(3, "Draft"));
                        }
                        return (200, json!({ "count": all.len(), "items": all }).to_string());
                    }
                    let state = if version == 3 { "Draft" } else { "Published" };
                    (200, journey(version, state).to_string())
                });
                let got = draft(&change(&p), "ab-12", version, SEEN, journey(version, "x"))
                    .await
                    .unwrap();
                assert!(got.journey.is_none(), "{version} {fails}");
                assert_eq!(got.answered, status == 200);
                let method = if version == 3 { "PUT" } else { "POST" };
                assert_eq!(sent(&p, &format!("{method} /interaction")).len(), 1);
            }
        }
    }

    #[tokio::test]
    async fn nothing_is_saved_over_somebody_elses_work() {
        let p = account(200, false, false);
        let c = change(&p);
        let no = |e: R<Drafted>| message(e.unwrap_err());
        let mine = || journey(2, "Published");
        assert!(
            no(draft(&c, "ab-12", 2, "2026-11-30T10:00:00", mine()).await)
                .contains("Somebody changed")
        );
        let mut other = mine();
        other["key"] = "another".into();
        assert!(no(draft(&c, "ab-12", 2, SEEN, other).await).contains("another journey"));
        let mut bare = mine();
        bare["activities"] = Value::Null;
        assert!(no(draft(&c, "ab-12", 2, SEEN, bare).await).contains("no steps"));
        assert!(sent(&p, "POST /interaction").is_empty());
        // There's a draft already: it isn't doubled.
        let p = account(200, false, true);
        let why = no(draft(&change(&p), "ab-12", 2, SEEN, mine()).await);
        assert!(why.contains("Version 3 is already a draft"), "{why}");
        assert!(sent(&p, "POST /interaction").is_empty());
    }

    #[tokio::test]
    async fn a_draft_is_changed_in_place() {
        let p = account(200, false, true);
        let mut mine = journey(3, "Draft");
        mine["name"] = "Welcome back".into();
        mine["modifiedDate"] = "1999-01-01".into();
        let got = draft(&change(&p), "ab-12", 3, SEEN, mine).await.unwrap();
        assert_eq!(got.journey.unwrap()["version"], 3);
        let bodies = sent(&p, "PUT /interaction/v1/interactions ");
        assert_eq!(bodies.len(), 1);
        assert_eq!(bodies[0]["name"], "Welcome back");
        assert_eq!(bodies[0]["modifiedDate"], SEEN);
        assert_eq!(bodies[0]["activities"][0]["id"], "x1");
        assert!(bodies[0].get("stats").is_none());
    }

    #[tokio::test]
    async fn publishes_only_the_draft_that_was_looked_at() {
        let p = account(200, false, true);
        let c = change(&p);
        let done = publish(&c, "ab-12", 3, SEEN).await.unwrap();
        assert!(done.answered);
        assert_eq!(done.ticket.as_deref(), Some("st-1"));
        assert!(message(publish(&c, "ab-12", 2, SEEN).await.unwrap_err()).contains("isn't a draft"));
        assert!(
            message(publish(&c, "ab-12", 3, "x").await.unwrap_err()).contains("Somebody changed")
        );
        let all = p.seen();
        let posts: Vec<_> = all
            .iter()
            .filter(|r| r.starts_with("POST /interaction"))
            .collect();
        assert_eq!(posts.len(), 1);
        assert!(posts[0]
            .starts_with("POST /interaction/v1/interactions/publishAsync/ab-12?versionNumber=3 "));
    }

    #[tokio::test]
    async fn stopping_gives_the_status_it_has_then() {
        for answer in [202, 0] {
            let p = Pretend::new(move |r, _| {
                if r.contains("/v2/token") {
                    token("t", ALL)
                } else if r.starts_with("POST") {
                    (answer, r#"{"status":"Accepted"}"#.into())
                } else {
                    (200, r#"{"version":4,"status":"Stopped"}"#.into())
                }
            });
            let done = run(&change(&p), RUN, "stop", "ab-12", 4, &json!({}))
                .await
                .unwrap();
            assert_eq!((done.answered, &*done.status), (answer == 202, "Stopped"));
            assert_eq!(
                sent(
                    &p,
                    "POST /interaction/v1/interactions/stop/ab-12?versionNumber=4 "
                )
                .len(),
                1
            );
        }
        let p = Pretend::new(|_, _| (500, String::new()));
        assert!(run(&change(&p), RUN, "stop", "a/../b", 1, &json!({}))
            .await
            .is_err());
        assert!(p.seen().is_empty());
    }

    #[test]
    fn a_pause_and_an_exit_say_exactly_what_was_picked() {
        let of = |days, then: &str| {
            pause(&Pause {
                days,
                then: then.into(),
                longer: true,
                keep: false,
            })
        };
        assert_eq!(
            of(3, "resume").unwrap(),
            json!({ "ExtendWaitEndDates": true, "PausedDays": 3, "GuardrailAction": "resume", "RetainContactInjectionWhileJourneyPaused": false })
        );
        assert!(of(0, "resume").is_err());
        assert!(of(15, "resume").is_err());
        assert!(of(3, "delete").is_err());
        let who = |n: usize| (0..n).map(|i| format!("ACME-{i}")).collect::<Vec<_>>();
        assert_eq!(
            exits("welcome", Some(4), &who(1)).unwrap(),
            json!([{ "ContactKey": "ACME-0", "DefinitionKey": "welcome", "Versions": [4] }])
        );
        assert_eq!(
            exits("welcome", None, &who(1)).unwrap(),
            json!([{ "ContactKey": "ACME-0", "DefinitionKey": "welcome" }])
        );
        assert!(exits("welcome", None, &who(50)).is_ok());
        assert!(exits("welcome", None, &who(51)).is_err());
        assert!(exits("welcome", None, &[]).is_err());
        assert!(exits(" ", None, &who(1)).is_err());
        assert!(exits("welcome", None, &["a\nb".into()]).is_err());
    }

    fn asset(sends: &str) -> Value {
        json!({ "id": 12, "name": "Offer", "views": { "whatsAppTemplate": { "meta": { "options": { "customBlockData": {
            "display:buttons": { "button1": { "title": "Yes", "paramValue": "yes" }, "button2": { "title": "No thanks", "paramValue": sends } },
            "display:message:parameters": { "1": { "display:argument": "%%Name%%" } } } } } } } })
    }
    fn set(kind: &str, key: &str, was: &str, now: &str) -> Set {
        Set {
            kind: kind.into(),
            key: key.into(),
            was: was.into(),
            now: now.into(),
        }
    }

    #[tokio::test]
    async fn a_message_changes_in_the_picked_places_only() {
        let changed = Arc::new(AtomicBool::new(false));
        let p = Pretend::new(move |r, _| {
            if r.contains("/v2/token") {
                return token("t", ALL);
            }
            if r.starts_with("PATCH") {
                changed.store(true, Ordering::SeqCst);
                return (200, "{}".into());
            }
            let now = if changed.load(Ordering::SeqCst) {
                "no"
            } else {
                "nope"
            };
            (200, asset(now).to_string())
        });
        let c = change(&p);
        let got = set_message(&c, "12", &[set("button", "button2", "nope", "no")])
            .await
            .unwrap();
        assert_eq!(
            (got["answered"].as_bool(), got["done"].as_bool()),
            (Some(true), Some(true))
        );
        let bodies = sent(&p, "PATCH /asset/v1/content/assets/12 ");
        assert_eq!(bodies, [json!({ "views": asset("no")["views"] })]);
        for (id, bad) in [
            ("12", set("button", "button2", "nope", "no")),
            ("12", set("button", "button9", "", "no")),
            ("12", set("name", "button1", "yes", "no")),
            ("12", set("button", "../x", "", "no")),
            ("1/2", set("button", "button1", "yes", "no")),
        ] {
            assert!(set_message(&c, id, &[bad]).await.is_err());
        }
        assert_eq!(sent(&p, "PATCH").len(), 1);
    }

    #[tokio::test]
    async fn a_message_that_cannot_be_read_again_is_not_a_failed_change() {
        for status in [200, 504] {
            let sent_it = Arc::new(AtomicBool::new(false));
            let p = Pretend::new(move |r, _| {
                if r.contains("/v2/token") {
                    token("t", ALL)
                } else if r.starts_with("PATCH") {
                    sent_it.store(true, Ordering::SeqCst);
                    (status, "{}".into())
                } else if sent_it.load(Ordering::SeqCst) {
                    (500, String::new())
                } else {
                    (200, asset("nope").to_string())
                }
            });
            let got = set_message(&change(&p), "12", &[set("button", "button2", "nope", "no")])
                .await
                .unwrap();
            assert_eq!(got["answered"], status == 200);
            assert_eq!(got["done"], false);
            assert!(got["after"].is_null());
            assert_eq!(sent(&p, "PATCH").len(), 1);
        }
    }

    #[tokio::test]
    async fn what_is_not_there_is_none_and_not_an_error() {
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                token("t", ALL)
            } else if r.contains("gone") {
                (404, r#"{"message":"Not found"}"#.into())
            } else {
                (403, r#"{"message":"Insufficient Privileges"}"#.into())
            }
        });
        let gone = there(&p.door, JOURNEY, "/interaction/v1/x/gone".into()).await;
        assert!(gone.unwrap().is_none());
        let why = message(
            there(&p.door, MESSAGE, message_path("12").unwrap())
                .await
                .unwrap_err(),
        );
        assert!(
            why.contains("tick Read under Documents and Images"),
            "{why}"
        );
    }
}
