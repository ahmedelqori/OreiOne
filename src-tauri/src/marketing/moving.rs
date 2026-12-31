//! What moving a journey to another business unit needs: finding things by their key or
//! name, and making the ones that aren't there. Everything goes through the gate in
//! `change.rs`. Each command looks first, sends one request once, and looks again. Only what
//! this app made since it was started can be taken back.

use super::change::{may_change, Change};
use super::journeys::{fresh, versions, APART, LOOKS, WRITE};
use super::*;
use std::collections::HashSet;

const WRITE_TABLE: Area = Area {
    what: "data extensions",
    scope: "data_extensions_write",
    tick: "Data Extensions",
};
const WRITE_CONTENT: Area = Area {
    what: "content",
    scope: "documents_and_images_write",
    tick: "Documents and Images",
};
const WRITE_QUERY: Area = Area {
    what: "queries",
    scope: "automations_write",
    tick: "Automations",
};
const CONTACTS: Area = Area {
    what: "attribute groups",
    scope: "list_and_subscribers_read",
    tick: "List and Subscribers",
};
const CHAT: Area = Area {
    what: "WhatsApp numbers",
    scope: "ott_channels_read",
    tick: "OTT Channels",
};

// ---------------------------------------------------------------------------
// Finding
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum What {
    Journey,
    Event,
    Table,
    Message,
    Query,
    Sender,
    Classification,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum By {
    Id,
    Key,
    Name,
    /// Emails only: the number a journey's step has for its email isn't the asset's own.
    Legacy,
}

/// The things of one kind with exactly this ID, key or name. None when nothing has it.
#[tauri::command]
pub async fn marketing_find(account: String, what: What, by: By, value: String) -> R<Vec<Value>> {
    find(&Door::open(&account)?, what, by, &value).await
}

async fn find(door: &Door, what: What, by: By, value: &str) -> R<Vec<Value>> {
    let value = check_text(value, 256, "what to look for")?;
    if by == By::Legacy && what != What::Message {
        return Err(invalid("Only emails have a second number."));
    }
    match what {
        What::Journey => {
            let field = match by {
                By::Id | By::Legacy => "id",
                By::Key => "key",
                By::Name => "nameOrDescription",
            };
            let v = encode(&value);
            let (items, _) = door
                .pages(JOURNEY, 10, |n| {
                    get(format!("/interaction/v1/interactions?{field}={v}&mostRecentVersionOnly=true&$page={n}&$pageSize=50"))
                })
                .await?;
            Ok(only(items, by, "id", "key", "name", &value))
        }
        What::Event => {
            if by != By::Name {
                return Ok(super::journeys::event(door, &value)
                    .await?
                    .into_iter()
                    .collect());
            }
            let v = encode(&value);
            let (items, _) = door
                .pages(JOURNEY, 10, |n| {
                    get(format!(
                        "/interaction/v1/eventDefinitions?name={v}&$page={n}&$pageSize=50"
                    ))
                })
                .await?;
            Ok(only(items, by, "id", "eventDefinitionKey", "name", &value))
        }
        What::Table => tables(door, by, &value).await,
        What::Message => {
            let (field, value_json) = match by {
                By::Id | By::Legacy => (
                    if by == By::Id {
                        "id"
                    } else {
                        "data.email.legacy.legacyId"
                    },
                    json!(value
                        .parse::<u64>()
                        .map_err(|_| invalid("That isn't a message's number."))?),
                ),
                By::Key => ("customerKey", json!(value)),
                By::Name => ("name", json!(value)),
            };
            let body = json!({
                "page": { "page": 1, "pageSize": 50 },
                "query": { "property": field, "simpleOperator": "equal", "value": &value_json },
            });
            // A POST, because the question is in the body: it changes nothing.
            let got = door
                .json(
                    CONTENT,
                    post("/asset/v1/content/assets/query".into(), &body),
                )
                .await?;
            let mut items = got["items"].as_array().cloned().unwrap_or_default();
            if by == By::Legacy {
                items.retain(|x| {
                    [
                        &x["legacyData"]["legacyId"],
                        &x["data"]["email"]["legacy"]["legacyId"],
                    ]
                    .iter()
                    .any(|n| **n == value_json || n.as_str() == Some(&value))
                });
                return Ok(items);
            }
            Ok(only(items, by, "id", "customerKey", "name", &value))
        }
        What::Query => {
            let (items, _) = door
                .pages(AUTOMATION, MOST_PAGES, |n| {
                    get(format!("/automation/v1/queries?$page={n}&$pageSize=100"))
                })
                .await?;
            Ok(only(items, by, "queryDefinitionId", "key", "name", &value))
        }
        What::Sender | What::Classification => {
            let (object, properties): (&str, &[&str]) = if what == What::Sender {
                (
                    "SenderProfile",
                    &["ObjectID", "CustomerKey", "Name", "FromName", "FromAddress"],
                )
            } else {
                (
                    "SendClassification",
                    &[
                        "ObjectID",
                        "CustomerKey",
                        "Name",
                        "SenderProfile.ObjectID",
                        "SenderProfile.CustomerKey",
                        "DeliveryProfile.ObjectID",
                        "DeliveryProfile.CustomerKey",
                    ],
                )
            };
            let (items, _) = door
                .retrieve(
                    SEND,
                    object,
                    properties,
                    (soap_field(by), "equals", &[&value]),
                )
                .await?;
            Ok(only(items, by, "ObjectID", "CustomerKey", "Name", &value))
        }
    }
}

fn soap_field(by: By) -> &'static str {
    match by {
        By::Id | By::Legacy => "ObjectID",
        By::Key => "CustomerKey",
        By::Name => "Name",
    }
}

/// Only what really has this value, whatever a search gave: capital letters don't count.
fn only(items: Vec<Value>, by: By, id: &str, key: &str, name: &str, value: &str) -> Vec<Value> {
    let field = match by {
        By::Id | By::Legacy => id,
        By::Key => key,
        By::Name => name,
    };
    let want = value.to_lowercase();
    items
        .into_iter()
        .filter(|x| match &x[field] {
            Value::String(s) => s.trim().to_lowercase() == want,
            Value::Number(n) => n.to_string() == want,
            _ => false,
        })
        .collect()
}

// Marketing Cloud writes a period's unit as `DataRetentionPeriod` and gives it back only as a number.
const TABLE: [&str; 14] = [
    "ObjectID",
    "CustomerKey",
    "Name",
    "Description",
    "IsSendable",
    "SendableDataExtensionField.Name",
    "SendableSubscriberField.Name",
    "DataRetentionPeriodLength",
    "DataRetentionPeriodUnitOfMeasure",
    "RowBasedRetention",
    "ResetRetentionPeriodOnImport",
    "DeleteAtEndOfRetentionPeriod",
    "RetainUntil",
    "CategoryID",
];
const COLUMN: [&str; 9] = [
    "ObjectID",
    "Name",
    "FieldType",
    "MaxLength",
    "Scale",
    "IsPrimaryKey",
    "IsRequired",
    "DefaultValue",
    "Ordinal",
];

async fn tables(door: &Door, by: By, value: &str) -> R<Vec<Value>> {
    if by == By::Id {
        check_id(value)?;
    }
    let (found, _) = door
        .retrieve(
            EXTENSION,
            "DataExtension",
            &TABLE,
            (soap_field(by), "equals", &[value]),
        )
        .await?;
    let mut out = only(found, by, "ObjectID", "CustomerKey", "Name", value);
    for x in &mut out {
        let key = x["CustomerKey"].as_str().unwrap_or_default().to_owned();
        let (mut fields, more) = door
            .retrieve(
                EXTENSION,
                "DataExtensionField",
                &COLUMN,
                ("DataExtension.CustomerKey", "equals", &[&key]),
            )
            .await?;
        if more {
            return Err(command(format!("{key} has too many columns to read.")));
        }
        fields.sort_by_key(|f| {
            f["Ordinal"]
                .as_str()
                .and_then(|n| n.parse::<u32>().ok())
                .unwrap_or(u32::MAX)
        });
        x["fields"] = Value::Array(fields);
    }
    Ok(out)
}

/// The attribute sets of Contact Builder with the IDs that conditions point at. A journey's
/// conditions name their set and, by ID, the way to it.
#[tauri::command]
pub async fn marketing_sets(account: String) -> R<Vec<Value>> {
    sets(&Door::open(&account)?).await
}

async fn sets(door: &Door) -> R<Vec<Value>> {
    let (items, _) = door
        .pages(CONTACTS, 20, |n| {
            get(format!(
                "/contacts/v1/attributeSetDefinitions?$page={n}&$pageSize=50"
            ))
        })
        .await?;
    Ok(items
        .iter()
        .map(|s| {
            let ways: Vec<Value> = s["relationships"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|r| {
                    json!({ "id": r["id"], "left": r["leftItem"]["identifier"], "right": r["rightItem"]["identifier"] })
                })
                .collect();
            let name = s["name"]["value"].as_str().or(s["name"].as_str());
            json!({ "id": s["id"], "name": name, "full": s["fullyQualifiedName"], "relationships": ways })
        })
        .collect())
}

/// The WhatsApp numbers this business unit has. Salesforce documents this call for other
/// chat services only, so the page also lets the person type a number.
#[tauri::command]
pub async fn marketing_numbers(account: String) -> R<Vec<Value>> {
    let (items, _) = Door::open(&account)?
        .pages(CHAT, 10, |n| {
            get(format!(
                "/ott/v1/registration/whatsapp?$page={n}&$pagesize=50"
            ))
        })
        .await?;
    // An account's keys for sending stay here: the page doesn't need them.
    Ok(items
        .iter()
        .map(|x| {
            let a = &x["ottPlatformAttributes"];
            json!({ "channel": a["channelId"], "app": a["applicationId"], "name": a["channelName"] })
        })
        .collect())
}

// ---------------------------------------------------------------------------
// Making
// ---------------------------------------------------------------------------

/// What became of something that was to be made or changed.
#[derive(Debug, Serialize)]
pub struct Made {
    /// Whether Marketing Cloud answered. Without an answer it was looked up.
    answered: bool,
    /// What's there now. Null when it couldn't be found or read.
    now: Option<Value>,
}

/// What this app made since it was started: the account, the kind and the ID.
fn mine() -> &'static Mutex<HashSet<(String, What, String)>> {
    static V: OnceLock<Mutex<HashSet<(String, What, String)>>> = OnceLock::new();
    V.get_or_init(Default::default)
}

fn id_of(what: What, x: &Value) -> Option<String> {
    let field = match what {
        What::Table | What::Sender | What::Classification => "ObjectID",
        What::Query => "queryDefinitionId",
        _ => "id",
    };
    match &x[field] {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// Nothing may have this key or name yet: a second one with it is what nobody can undo.
async fn free(door: &Door, what: What, key: &str, name: &str) -> R<()> {
    for (by, value) in [(By::Key, key), (By::Name, name)] {
        if let Some(x) = find(door, what, by, value).await?.first() {
            let name = x["name"].as_str().or(x["Name"].as_str()).unwrap_or(key);
            return Err(invalid(format!(
                "“{name}” is there already with this {}, so nothing was made. Compare the two again.",
                if by == By::Key { "key" } else { "name" }
            )));
        }
    }
    Ok(())
}

/// Looks for what was just made, and keeps that it's this app's. A look that fails after the
/// send says "not found" and never "failed".
async fn look(change: &Change, what: What, key: &str, answered: bool) -> Made {
    for n in 0..LOOKS {
        if n > 0 {
            tokio::time::sleep(APART).await;
        }
        let Ok(found) = find(change.door(), what, By::Key, key).await else {
            continue;
        };
        if let Some(x) = found.into_iter().next() {
            if let (Some(id), Ok(mut all)) = (id_of(what, &x), mine().lock()) {
                all.insert((change.door().key(), what, id));
            }
            return Made {
                answered,
                now: Some(x),
            };
        }
    }
    Made {
        answered,
        now: None,
    }
}

#[derive(Debug, Deserialize)]
pub struct NewColumn {
    name: String,
    kind: String,
    length: Option<u32>,
    scale: Option<u32>,
    key: bool,
    required: bool,
    standard: String,
}
/// How long each row is kept before it's deleted on its own day. A data extension that deletes
/// all rows together may go itself with them, and Salesforce's own pages say the opposite of
/// each other about the setting for that, so such a limit isn't copied: the plan says so.
#[derive(Debug, Deserialize)]
pub struct Keep {
    length: u32,
    unit: String,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTable {
    key: String,
    name: String,
    description: String,
    columns: Vec<NewColumn>,
    /// The column with the contact key, when people can be sent to from it.
    send_by: Option<String>,
    /// Whether that column has an email address instead.
    by_email: bool,
    keep: Option<Keep>,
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

fn column(c: &NewColumn) -> R<String> {
    let name = check_text(&c.name, 128, "a column's name")?;
    if !KINDS.contains(&c.kind.as_str()) {
        return Err(invalid(format!(
            "The column “{name}” has a type OreiOne doesn't know."
        )));
    }
    let mut out = format!(
        "<Name>{}</Name><FieldType>{}</FieldType>",
        escape_xml(&name),
        c.kind
    );
    if let ("Text" | "Decimal", Some(n)) = (c.kind.as_str(), c.length) {
        if !(1..=4000).contains(&n) {
            return Err(invalid(format!(
                "The column “{name}” needs a length up to 4,000."
            )));
        }
        out += &format!("<MaxLength>{n}</MaxLength>");
        if let ("Decimal", Some(s)) = (c.kind.as_str(), c.scale) {
            out += &format!("<Scale>{s}</Scale>");
        }
    }
    out += &format!(
        "<IsPrimaryKey>{}</IsPrimaryKey><IsRequired>{}</IsRequired>",
        c.key,
        c.key || c.required
    );
    if !c.standard.trim().is_empty() {
        let v = check_text(&c.standard, 200, "a column's standard value")?;
        out += &format!("<DefaultValue>{}</DefaultValue>", escape_xml(&v));
    }
    Ok(format!("<Field>{out}</Field>"))
}

fn columns(all: &[NewColumn]) -> R<String> {
    if all.is_empty() || all.len() > 1000 {
        return Err(invalid("A data extension has 1 to 1,000 columns."));
    }
    all.iter().map(column).collect()
}

fn one_line(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(200)
        .collect()
}

fn object(request: &str, kind: &str, inside: &str) -> String {
    format!("<{request} xmlns=\"http://exacttarget.com/wsdl/partnerAPI\"><Options/><Objects xsi:type=\"{kind}\">{inside}</Objects></{request}>")
}

fn new_table(t: &NewTable) -> R<String> {
    let mut out = format!(
        "<CustomerKey>{}</CustomerKey><Name>{}</Name><Description>{}</Description>",
        escape_xml(&check_text(&t.key, 36, "the data extension's key")?),
        escape_xml(&check_text(&t.name, 100, "the data extension's name")?),
        escape_xml(&one_line(&t.description))
    );
    if let Some(by) = &t.send_by {
        let c = t
            .columns
            .iter()
            .find(|c| c.name == *by)
            .ok_or_else(|| invalid("The column to send by isn't one of its columns."))?;
        out += &format!(
            "<IsSendable>true</IsSendable><SendableDataExtensionField><Name>{}</Name><FieldType>{}</FieldType></SendableDataExtensionField><SendableSubscriberField><Name>{}</Name><Value></Value></SendableSubscriberField>",
            escape_xml(&c.name), c.kind, if t.by_email { "Email Address" } else { "Subscriber Key" }
        );
    }
    if let Some(k) = &t.keep {
        if !(1..=999).contains(&k.length)
            || !["Days", "Weeks", "Months", "Years"].contains(&k.unit.as_str())
        {
            return Err(invalid(
                "Rows can be kept for 1 to 999 days, weeks, months or years.",
            ));
        }
        out += &format!(
            "<DataRetentionPeriodLength>{}</DataRetentionPeriodLength><DataRetentionPeriod>{}</DataRetentionPeriod><RowBasedRetention>true</RowBasedRetention><DeleteAtEndOfRetentionPeriod>false</DeleteAtEndOfRetentionPeriod>",
            k.length, k.unit
        );
    }
    Ok(out + &format!("<Fields>{}</Fields>", columns(&t.columns)?))
}

/// Makes a data extension without rows.
#[tauri::command]
pub async fn marketing_make_table(account: String, yes: String, table: NewTable) -> R<Made> {
    make_table(&may_change(&account, &yes)?, &table).await
}

async fn make_table(change: &Change, t: &NewTable) -> R<Made> {
    let inside = new_table(t)?;
    free(change.door(), What::Table, t.key.trim(), t.name.trim()).await?;
    let request = object("CreateRequest", "DataExtension", &inside);
    let answered = change.soap(WRITE_TABLE, "Create", &request).await?;
    Ok(look(change, What::Table, t.key.trim(), answered.is_some()).await)
}

/// Adds columns to a data extension that's there. It never changes or removes one.
#[tauri::command]
pub async fn marketing_add_columns(
    account: String,
    yes: String,
    key: String,
    columns: Vec<NewColumn>,
) -> R<Made> {
    add_columns(&may_change(&account, &yes)?, &key, &columns).await
}

async fn add_columns(change: &Change, key: &str, new: &[NewColumn]) -> R<Made> {
    let fields = columns(new)?;
    // Rows that are there would have nothing in it, so Marketing Cloud refuses these anyway.
    if let Some(c) = new
        .iter()
        .find(|c| c.key || (c.required && c.standard.trim().is_empty()))
    {
        return Err(invalid(format!(
            "The column “{}” can't be added: it must always be filled, and the rows that are there have nothing for it.",
            c.name
        )));
    }
    let names = |x: &Value| -> HashSet<String> {
        let all = x["fields"].as_array().into_iter().flatten();
        all.filter_map(|f| f["Name"].as_str().map(str::to_lowercase))
            .collect()
    };
    let live = tables(change.door(), By::Key, key).await?;
    let live = live
        .first()
        .ok_or_else(|| invalid("That data extension isn't there anymore."))?;
    let has = names(live);
    if let Some(c) = new.iter().find(|c| has.contains(&c.name.to_lowercase())) {
        return Err(invalid(format!(
            "The column “{}” is there already, so nothing was changed. Compare the two again.",
            c.name
        )));
    }
    let key = live["CustomerKey"].as_str().unwrap_or(key);
    let inside = format!(
        "<CustomerKey>{}</CustomerKey><Fields>{fields}</Fields>",
        escape_xml(key)
    );
    let request = object("UpdateRequest", "DataExtension", &inside);
    let answered = change
        .soap(WRITE_TABLE, "Update", &request)
        .await?
        .is_some();
    for n in 0..LOOKS {
        if n > 0 {
            tokio::time::sleep(APART).await;
        }
        let Ok(found) = tables(change.door(), By::Key, key).await else {
            continue;
        };
        if let Some(x) = found.into_iter().next() {
            let has = names(&x);
            if new.iter().all(|c| has.contains(&c.name.to_lowercase())) {
                return Ok(Made {
                    answered,
                    now: Some(x),
                });
            }
        }
    }
    Ok(Made {
        answered,
        now: None,
    })
}

/// What an event says about itself that may go along. Its schedule and its automation stay
/// behind: with them Marketing Cloud would start bringing people in by itself.
const EVENT: [&str; 13] = [
    "type",
    "name",
    "description",
    "mode",
    "eventDefinitionKey",
    "dataExtensionId",
    "sourceApplicationExtensionId",
    "iconUrl",
    "isVisibleInPicker",
    "isPlatformObject",
    "category",
    "disableDEDataLogging",
    "configurationArguments",
];
const TYPES: [&str; 5] = [
    "EmailAudience",
    "AutomationAudience",
    "APIEvent",
    "SalesforceObjectTriggerV2",
    "WaitUntilChatResponse",
];
const NOTHING: &str = "00000000-0000-0000-0000-000000000000";

fn new_event(event: &Value) -> R<Value> {
    let of = |k: &str| event[k].as_str().unwrap_or_default();
    check_text(of("name"), 256, "the event's name")?;
    check_text(of("eventDefinitionKey"), 200, "the event's key")?;
    check_id(of("dataExtensionId"))?;
    if !TYPES.contains(&of("type")) {
        return Err(invalid(format!(
            "OreiOne doesn't make events of the type “{}”. Make it in Journey Builder first.",
            one_line(of("type"))
        )));
    }
    let mut body: Map<String, Value> = EVENT
        .iter()
        .filter(|k| !event[**k].is_null())
        .map(|k| ((*k).to_owned(), event[*k].clone()))
        .collect();
    body.insert("automationId".into(), NOTHING.into());
    body.insert(
        "arguments".into(),
        json!({
            "eventDefinitionKey": of("eventDefinitionKey"), "dataExtensionId": of("dataExtensionId"),
            "automationId": NOTHING, "criteria": event["arguments"]["criteria"].as_str().unwrap_or_default(),
            "useHighWatermark": event["arguments"]["useHighWatermark"].as_bool().unwrap_or(false),
        }),
    );
    body.insert(
        "metaData".into(),
        json!({ "criteriaDescription": event["metaData"]["criteriaDescription"].as_str().unwrap_or_default(), "scheduleState": "No Schedule" }),
    );
    Ok(Value::Object(body))
}

/// Makes an event for a data extension that's there, without a schedule.
#[tauri::command]
pub async fn marketing_make_event(account: String, yes: String, event: Value) -> R<Made> {
    make_event(&may_change(&account, &yes)?, &event).await
}

async fn make_event(change: &Change, event: &Value) -> R<Made> {
    let body = new_event(event)?;
    let key = body["eventDefinitionKey"].as_str().unwrap_or_default();
    // Names of events may repeat: a journey made twice has two events with its name.
    if !find(change.door(), What::Event, By::Key, key)
        .await?
        .is_empty()
    {
        return Err(invalid(
            "An event with this key is there already, so nothing was made. Compare the two again.",
        ));
    }
    let request = post("/interaction/v1/eventDefinitions".into(), &body);
    let answered = change.send(WRITE, request).await?.is_some();
    Ok(look(change, What::Event, key, answered).await)
}

/// What a message or a block is made of. Its number, its folder and who made it stay behind.
const PARTS: [&str; 12] = [
    "name",
    "customerKey",
    "description",
    "assetType",
    "content",
    "design",
    "superContent",
    "views",
    "slots",
    "blocks",
    "data",
    "meta",
];

fn new_message(asset: &Value) -> R<Value> {
    let of = |k: &str| asset[k].as_str().unwrap_or_default();
    check_text(of("name"), 200, "the message's name")?;
    check_text(of("customerKey"), 36, "the message's key")?;
    if asset["assetType"]["id"].as_u64().is_none() && asset["assetType"]["name"].as_str().is_none()
    {
        return Err(invalid("That isn't a message of Content Builder."));
    }
    Ok(Value::Object(
        PARTS
            .iter()
            .filter(|k| !asset[**k].is_null())
            .map(|k| ((*k).to_owned(), asset[*k].clone()))
            .collect(),
    ))
}

/// Makes a message or a block in Content Builder.
#[tauri::command]
pub async fn marketing_make_message(account: String, yes: String, asset: Value) -> R<Made> {
    make_message(&may_change(&account, &yes)?, &asset).await
}

async fn make_message(change: &Change, asset: &Value) -> R<Made> {
    let body = new_message(asset)?;
    let of = |k: &str| body[k].as_str().unwrap_or_default().trim().to_owned();
    free(
        change.door(),
        What::Message,
        &of("customerKey"),
        &of("name"),
    )
    .await?;
    let request = post("/asset/v1/content/assets".into(), &body);
    let answered = change.send(WRITE_CONTENT, request).await?.is_some();
    Ok(look(change, What::Message, &of("customerKey"), answered).await)
}

/// Puts another text in a message that's there, unless somebody changed it since it was
/// looked at. Its name, its key and its folder stay.
#[tauri::command]
pub async fn marketing_change_message(
    account: String,
    yes: String,
    id: String,
    modified: String,
    asset: Value,
) -> R<Made> {
    change_message(&may_change(&account, &yes)?, &id, &modified, &asset).await
}

async fn change_message(change: &Change, id: &str, modified: &str, asset: &Value) -> R<Made> {
    let path = super::journeys::message_path(id)?;
    let live = change.door().json(CONTENT, get(path.clone())).await?;
    if live["modifiedDate"].as_str().unwrap_or_default() != modified {
        return Err(invalid(
            "Somebody changed this message since you looked at it. Nothing was saved: compare the two again.",
        ));
    }
    let mut body = new_message(asset)?;
    if let Some(b) = body.as_object_mut() {
        b.retain(|k, _| !["name", "customerKey", "assetType"].contains(&k.as_str()));
    }
    let request = Request {
        method: "PATCH".into(),
        ..post(path.clone(), &body)
    };
    let answered = change.send(WRITE_CONTENT, request).await?.is_some();
    Ok(Made {
        answered,
        // It was sent: not being able to look afterwards must not read as a failure.
        now: change.door().json(CONTENT, get(path)).await.ok(),
    })
}

/// Makes a journey that isn't there yet, as a draft. One that's there gets a new version with
/// `marketing_draft` instead, because two of the same write to everybody twice.
#[tauri::command]
pub async fn marketing_make_journey(account: String, yes: String, journey: Value) -> R<Made> {
    make_journey(&may_change(&account, &yes)?, journey).await
}

async fn make_journey(change: &Change, journey: Value) -> R<Made> {
    let of = |k: &str| journey[k].as_str().unwrap_or_default().to_owned();
    let key = check_text(&of("key"), 200, "the journey's key")?;
    let name = check_text(&of("name"), 200, "the journey's name")?;
    let steps = journey["activities"].as_array();
    if steps.is_none_or(Vec::is_empty) {
        return Err(invalid("That journey has no steps."));
    }
    let Value::Object(mut body) = journey else {
        return Err(invalid("That isn't a journey."));
    };
    free(change.door(), What::Journey, &key, &name).await?;
    fresh(&mut body);
    body.remove("categoryId");
    let request = post("/interaction/v1/interactions".into(), &Value::Object(body));
    let answered = change.send(WRITE, request).await?.is_some();
    let mut made = look(change, What::Journey, &key, answered).await;
    // The list gives it without its steps.
    if let Some(id) = made.now.as_ref().and_then(|j| id_of(What::Journey, j)) {
        made.now = match journey_path(&id, None) {
            Ok(path) => change.door().json(JOURNEY, get(path)).await.ok(),
            Err(_) => None,
        };
    }
    Ok(made)
}

#[derive(Debug, Deserialize)]
pub struct NewQuery {
    key: String,
    name: String,
    description: String,
    sql: String,
    /// The key of the data extension it writes to.
    target: String,
    /// Overwrite, Update or Append.
    mode: String,
}

/// Makes a query activity. It doesn't run it, and no automation has it.
#[tauri::command]
pub async fn marketing_make_query(account: String, yes: String, query: NewQuery) -> R<Made> {
    make_query(&may_change(&account, &yes)?, &query).await
}

async fn make_query(change: &Change, q: &NewQuery) -> R<Made> {
    let key = check_text(&q.key, 36, "the query's key")?;
    let name = check_text(&q.name, 100, "the query's name")?;
    let mode = ["Overwrite", "Update", "Append"]
        .iter()
        .position(|m| *m == q.mode)
        .ok_or_else(|| invalid("A query overwrites, updates or appends."))?;
    if q.sql.trim().is_empty() || q.sql.len() > 200_000 || q.sql.contains('\0') {
        return Err(invalid("That query has no SQL."));
    }
    let target = tables(change.door(), By::Key, &q.target).await?;
    let target = target.first().ok_or_else(|| {
        invalid("The data extension this query writes to isn't there. Make that one first.")
    })?;
    free(change.door(), What::Query, &key, &name).await?;
    let body = json!({
        "name": name, "key": key, "description": one_line(&q.description), "queryText": q.sql,
        "targetName": target["Name"], "targetKey": target["CustomerKey"], "targetId": target["ObjectID"],
        "targetUpdateTypeId": mode, "targetUpdateTypeName": q.mode,
    });
    let request = post("/automation/v1/queries/".into(), &body);
    let answered = change.send(WRITE_QUERY, request).await?.is_some();
    Ok(look(change, What::Query, &key, answered).await)
}

// ---------------------------------------------------------------------------
// Taking back
// ---------------------------------------------------------------------------

/// What became of taking one thing back.
#[derive(Debug, Serialize)]
pub struct Gone {
    answered: bool,
    /// Whether it's gone. Null when that couldn't be looked up.
    gone: Option<bool>,
}

/// Deletes one thing this app made since it was started, as long as nobody used it: a
/// journey that's still its first draft, or a data extension without rows.
#[tauri::command]
pub async fn marketing_take_back(account: String, yes: String, what: What, id: String) -> R<Gone> {
    take_back(&may_change(&account, &yes)?, what, &id).await
}

async fn take_back(change: &Change, what: What, id: &str) -> R<Gone> {
    let door = change.door();
    let me = (door.key(), what, check_id(id)?.to_owned());
    if !mine().lock().map_err(join_err)?.contains(&me) {
        return Err(invalid(
            "OreiOne only takes back what it made itself since it was started. Delete this one in Marketing Cloud.",
        ));
    }
    let gone = |found: &[Value]| found.is_empty();
    if gone(&find(door, what, By::Id, id).await?) {
        return Ok(Gone {
            answered: true,
            gone: Some(true),
        });
    }
    let delete = |path: String| Request {
        method: "DELETE".into(),
        ..get(path)
    };
    let answered = match what {
        What::Journey => {
            let all = versions(door, id).await?;
            let draft = |v: &Value| {
                v["version"] == 1
                    && v["status"]
                        .as_str()
                        .is_some_and(|s| s.eq_ignore_ascii_case("draft"))
            };
            if all.len() != 1 || !draft(&all[0]) {
                return Err(invalid(
                    "This journey was published or has another version since, so it stays.",
                ));
            }
            let path = format!("/interaction/v1/interactions/{id}?versionNumber=1");
            change.send(WRITE, delete(path)).await?.is_some()
        }
        What::Event => {
            let path = format!("/interaction/v1/eventDefinitions/{id}");
            change.send(WRITE, delete(path)).await?.is_some()
        }
        What::Message => {
            let path = super::journeys::message_path(id)?;
            change.send(WRITE_CONTENT, delete(path)).await?.is_some()
        }
        What::Table => {
            let live = tables(door, By::Id, id).await?;
            let key = live[0]["CustomerKey"].as_str().unwrap_or_default();
            let rows = door
                .json(EXTENSION, get(rows_path(key, 1, 1, None)?))
                .await?;
            // Without a count nobody knows, and rows can't be brought back.
            if rows["count"].as_u64() != Some(0) {
                return Err(invalid(
                    "This data extension has rows now, or they couldn't be counted, so it stays.",
                ));
            }
            let inside = format!("<CustomerKey>{}</CustomerKey>", escape_xml(key));
            let request = object("DeleteRequest", "DataExtension", &inside);
            change
                .soap(WRITE_TABLE, "Delete", &request)
                .await?
                .is_some()
        }
        _ => {
            return Err(invalid(
                "OreiOne doesn't delete this. Delete it in Marketing Cloud.",
            ))
        }
    };
    let mut state = None;
    for n in 0..LOOKS {
        if n > 0 {
            tokio::time::sleep(APART).await;
        }
        match find(door, what, By::Id, id).await {
            Ok(found) => state = Some(gone(&found)),
            // What's deleted isn't found, and some kinds say that with an error.
            Err(_) => continue,
        }
        if state == Some(true) {
            break;
        }
    }
    Ok(Gone {
        answered,
        gone: state,
    })
}

#[cfg(test)]
mod tests {
    use super::super::change::tests::{change, soap_said};
    use super::super::tests::{answered, message, token, Pretend, ALL};
    use super::*;
    use std::sync::Arc;

    /// A business unit that keeps what it's given.
    #[derive(Default)]
    struct Unit {
        tables: Vec<(String, String, String, Vec<String>)>,
        rows: u64,
        events: Vec<Value>,
        assets: Vec<Value>,
        journeys: Vec<Value>,
        queries: Vec<Value>,
        /// The next change is done, but its answer is lost.
        silent: bool,
        /// Nothing can be read once a change was sent.
        blind: bool,
        sent: usize,
        made: usize,
    }

    fn body(r: &str) -> Value {
        serde_json::from_str(r.split("\r\n\r\n").nth(1).unwrap_or("")).unwrap_or_default()
    }
    fn between<'a>(text: &'a str, start: &str, end: &str) -> &'a str {
        text.split_once(start)
            .and_then(|(_, r)| r.split_once(end))
            .map_or("", |(v, _)| v)
    }
    fn listed(items: Vec<Value>) -> (u16, String) {
        (
            200,
            json!({ "count": items.len(), "items": items }).to_string(),
        )
    }
    fn guid(n: usize) -> String {
        format!("ac3e0000-0000-4000-8000-{n:012}")
    }

    impl Unit {
        fn columns(xml: &str) -> Vec<String> {
            xml.split("<Field>")
                .skip(1)
                .map(|f| between(f, "<Name>", "</Name>").to_owned())
                .collect()
        }
        fn soap(&mut self, r: &str) -> (u16, String) {
            let ok = |kind: &str| {
                soap_said(&format!("<{kind}Response><Results><StatusCode>OK</StatusCode></Results><OverallStatus>OK</OverallStatus></{kind}Response>"))
            };
            if r.contains("<CreateRequest") {
                let new = between(r, "<Objects", "<Fields>");
                self.made += 1;
                self.tables.push((
                    guid(self.made),
                    between(new, "<CustomerKey>", "</CustomerKey>").into(),
                    between(new, "<Name>", "</Name>").into(),
                    Self::columns(r),
                ));
                return ok("Create");
            }
            if r.contains("<UpdateRequest") {
                let key = between(r, "<CustomerKey>", "</CustomerKey>");
                let t = self.tables.iter_mut().find(|t| t.1 == key).unwrap();
                t.3.extend(Self::columns(r));
                return ok("Update");
            }
            if r.contains("<DeleteRequest") {
                let key = between(r, "<CustomerKey>", "</CustomerKey>");
                self.tables.retain(|t| t.1 != key);
                return ok("Delete");
            }
            let value = between(r, "<Value>", "</Value>");
            let by = between(r, "<Property>", "</Property>");
            let hit = |t: &&(String, String, String, Vec<String>)| match by {
                "ObjectID" => t.0 == value,
                "Name" => t.2 == value,
                _ => t.1 == value,
            };
            let rows: String = self.tables.iter().filter(hit).map(|(id, key, name, columns)| {
                if r.contains("DataExtensionField") && by.contains('.') {
                    columns.iter().enumerate().map(|(i, c)| format!("<Results><ObjectID>{id}-{i}</ObjectID><Name>{c}</Name><FieldType>Text</FieldType><Ordinal>{i}</Ordinal></Results>")).collect()
                } else {
                    format!("<Results><ObjectID>{id}</ObjectID><CustomerKey>{key}</CustomerKey><Name>{name}</Name><SendableDataExtensionField><Name>{}</Name></SendableDataExtensionField></Results>", columns[0])
                }
            }).collect();
            answered("OK", &rows)
        }
        fn rest(&mut self, r: &str) -> (u16, String) {
            let line = r.lines().next().unwrap_or("");
            let mut line = line.split(' ');
            let (method, path) = (line.next().unwrap_or(""), line.next().unwrap_or(""));
            let last = path
                .split('?')
                .next()
                .unwrap_or("")
                .rsplit('/')
                .next()
                .unwrap_or("");
            let same = |x: &Value, field: &str, v: &str| {
                x[field].as_str() == Some(v) || x[field] == v.parse::<u64>().unwrap_or(0)
            };
            self.made += usize::from(method == "POST" && !path.ends_with("query"));
            let n = self.made;
            match (method, path) {
                ("GET", p) if p.contains("/rowset") => {
                    (200, json!({ "count": self.rows, "items": [] }).to_string())
                }
                ("POST", "/interaction/v1/eventDefinitions") => {
                    let mut e = body(r);
                    e["id"] = guid(n).into();
                    self.events.push(e.clone());
                    (200, e.to_string())
                }
                ("GET", p) if p.contains("eventDefinitions?name") => listed(self.events.clone()),
                (_, p) if p.contains("eventDefinitions/") => {
                    let id = last.trim_start_matches("key:");
                    let at = self
                        .events
                        .iter()
                        .position(|e| same(e, "id", id) || same(e, "eventDefinitionKey", id));
                    match at {
                        None => (404, "{}".into()),
                        Some(i) if method == "DELETE" => (200, self.events.remove(i).to_string()),
                        Some(i) => (200, self.events[i].to_string()),
                    }
                }
                ("POST", "/asset/v1/content/assets") => {
                    let mut a = body(r);
                    a["id"] = (9000 + n).into();
                    a["modifiedDate"] = "2026-12-01".into();
                    self.assets.push(a.clone());
                    (201, a.to_string())
                }
                ("POST", "/asset/v1/content/assets/query") => {
                    let q = body(r)["query"].clone();
                    let field = q["property"].as_str().unwrap_or("").to_owned();
                    listed(
                        self.assets
                            .iter()
                            .filter(|a| a[&field] == q["value"])
                            .cloned()
                            .collect(),
                    )
                }
                (_, p) if p.contains("/assets/") => {
                    let i = self
                        .assets
                        .iter()
                        .position(|a| same(a, "id", last))
                        .unwrap();
                    if method == "DELETE" {
                        return (200, self.assets.remove(i).to_string());
                    }
                    if method == "PATCH" {
                        for (k, v) in body(r).as_object().unwrap() {
                            self.assets[i][k] = v.clone();
                        }
                    }
                    (200, self.assets[i].to_string())
                }
                ("POST", "/interaction/v1/interactions") => {
                    let mut j = body(r);
                    let old = self
                        .journeys
                        .iter()
                        .filter(|x| x["key"] == j["key"])
                        .map(|x| (x["id"].clone(), x["version"].as_u64().unwrap()))
                        .max_by_key(|x| x.1);
                    let (id, v) = old.unwrap_or((guid(n).into(), 0));
                    j["id"] = id;
                    j["version"] = (v + 1).into();
                    j["status"] = "Draft".into();
                    j["modifiedDate"] = "2026-12-02".into();
                    self.journeys.push(j.clone());
                    (200, j.to_string())
                }
                ("DELETE", _) => {
                    self.journeys.retain(|j| !same(j, "id", last));
                    (200, "{}".into())
                }
                ("GET", p) if p.contains("/interactions/") => {
                    let mut mine = self.journeys.iter().filter(|j| {
                        same(j, "id", last)
                            && p.split("versionNumber=")
                                .nth(1)
                                .is_none_or(|v| j["version"] == v.parse::<u64>().unwrap_or(0))
                    });
                    mine.next_back()
                        .map_or((404, "{}".into()), |j| (200, j.to_string()))
                }
                ("GET", p) if p.contains("/interactions?") => {
                    let mut all = self.journeys.clone();
                    if let Some(id) = p.split("?id=").nth(1).and_then(|r| r.split('&').next()) {
                        all.retain(|j| same(j, "id", id));
                    }
                    listed(all)
                }
                ("POST", "/automation/v1/queries/") => {
                    let mut q = body(r);
                    q["queryDefinitionId"] = guid(n).into();
                    self.queries.push(q);
                    (200, "{}".into())
                }
                ("GET", p) if p.contains("/queries") => listed(self.queries.clone()),
                _ => (500, format!("{{\"message\":\"{method} {path}\"}}")),
            }
        }
        fn answer(&mut self, r: &str) -> (u16, String) {
            if r.contains("/v2/token") {
                return token("t", ALL);
            }
            let soap = r.contains("/Service.asmx");
            let writes = if soap {
                !r.contains("<RetrieveRequest>")
            } else {
                !r.starts_with("GET") && !r.contains("/assets/query")
            };
            if !writes && self.blind && self.sent > 0 {
                return (500, "{}".into());
            }
            let got = if soap { self.soap(r) } else { self.rest(r) };
            self.sent += usize::from(writes);
            if writes && std::mem::take(&mut self.silent) {
                return (0, String::new());
            }
            got
        }
    }

    fn unit(start: Unit) -> (Pretend, Arc<Mutex<Unit>>) {
        let u = Arc::new(Mutex::new(start));
        let keeps = u.clone();
        let mut p = Pretend::new(move |r, _| keeps.lock().unwrap().answer(r));
        // Each its own client: what one made isn't another's.
        p.door.sign.id = p.door.rest.clone();
        (p, u)
    }
    fn col(name: &str) -> NewColumn {
        NewColumn {
            name: name.into(),
            kind: "Text".into(),
            length: Some(50),
            scale: None,
            key: false,
            required: false,
            standard: String::new(),
        }
    }
    fn customers() -> NewTable {
        NewTable {
            key: "customers".into(),
            name: "Customers".into(),
            description: "Everyone\nwho bought".into(),
            columns: vec![
                NewColumn {
                    key: true,
                    ..col("ContactKey")
                },
                col("Phone"),
            ],
            send_by: Some("ContactKey".into()),
            by_email: false,
            keep: Some(Keep {
                length: 30,
                unit: "Days".into(),
            }),
        }
    }
    fn event(table: &str) -> Value {
        json!({ "type": "AutomationAudience", "name": "Everyone", "eventDefinitionKey": "customers-entry", "dataExtensionId": table,
            "schedule": { "frequency": "Daily" }, "automationId": "a-1", "id": "old", "arguments": { "automationId": "a-1", "criteria": "<x/>" } })
    }
    fn mail(text: &str) -> Value {
        json!({ "id": 12, "name": "Offer", "customerKey": "offer", "assetType": { "id": 230, "name": "jsonmessage" }, "category": { "id": 7 }, "views": { "text": { "content": text } } })
    }
    fn journey() -> Value {
        json!({ "id": "old", "definitionId": "old", "key": "welcome", "name": "Welcome", "version": 8, "status": "Published", "categoryId": 7, "workflowApiVersion": 1, "triggers": [],
            "activities": [{ "id": "x", "key": "WAIT-1", "type": "WAIT", "arguments": { "waitDefinitionId": "w" } }] })
    }

    #[tokio::test]
    async fn an_empty_business_unit_gets_everything_once() {
        let (p, u) = unit(Unit::default());
        let c = change(&p);
        let table = make_table(&c, &customers()).await.unwrap().now.unwrap();
        assert_eq!(table["SendableDataExtensionField.Name"], "ContactKey");
        let id = table["ObjectID"].as_str().unwrap();
        let e = make_event(&c, &event(id)).await.unwrap().now.unwrap();
        assert_eq!(e["dataExtensionId"], id);
        let m = make_message(&c, &mail("Hello")).await.unwrap().now.unwrap();
        assert_ne!(m["id"], 12);
        let j = make_journey(&c, journey()).await.unwrap().now.unwrap();
        assert_eq!(
            (j["version"].as_u64(), &j["status"]),
            (Some(1), &"Draft".into())
        );
        assert!(j.get("categoryId").is_none() && j["activities"][0].get("id").is_none());
        // What would start bringing people in by itself stayed behind.
        let made = u.lock().unwrap().events[0].clone();
        assert!(made.get("schedule").is_none() && made["automationId"] == NOTHING);
        assert_eq!(made["arguments"]["criteria"], "<x/>");
        assert!(u.lock().unwrap().assets[0].get("category").is_none());
        let sent = u.lock().unwrap().sent;
        assert_eq!(sent, 4);
        // A second try finds each of them, and makes nothing twice.
        let mut other = journey();
        other["key"] = "another".into();
        for why in [
            message(make_table(&c, &customers()).await.unwrap_err()),
            message(make_event(&c, &event(id)).await.unwrap_err()),
            message(make_message(&c, &mail("x")).await.unwrap_err()),
            message(make_journey(&c, journey()).await.unwrap_err()),
            message(make_journey(&c, other).await.unwrap_err()),
        ] {
            assert!(why.contains("there already"), "{why}");
        }
        assert_eq!(u.lock().unwrap().sent, sent);
    }

    #[tokio::test]
    async fn an_older_journey_gets_a_new_version_and_missing_columns() {
        let mut old = journey();
        old["id"] = guid(500).into();
        old["version"] = 1.into();
        old["modifiedDate"] = "2026-11-01".into();
        let (p, u) = unit(Unit {
            tables: vec![(
                guid(1),
                "customers".into(),
                "Customers".into(),
                vec!["ContactKey".into()],
            )],
            journeys: vec![old],
            ..Default::default()
        });
        let c = change(&p);
        let got = add_columns(&c, "customers", &[col("Phone")]).await.unwrap();
        assert_eq!(got.now.unwrap()["fields"].as_array().unwrap().len(), 2);
        let why = message(
            add_columns(&c, "customers", &[col("phone")])
                .await
                .unwrap_err(),
        );
        assert!(why.contains("there already"), "{why}");
        let must = NewColumn {
            required: true,
            ..col("Must")
        };
        assert!(add_columns(&c, "customers", &[must]).await.is_err());
        assert_eq!(u.lock().unwrap().sent, 1);
        let made =
            super::super::journeys::tests::draft_of(&c, &guid(500), 1, "2026-11-01", journey())
                .await
                .unwrap();
        assert_eq!(made["version"], 2);
        let all = u.lock().unwrap().journeys.clone();
        assert!(all.len() == 2 && all[0]["id"] == all[1]["id"]);
    }

    #[tokio::test]
    async fn what_got_no_answer_is_looked_up_and_never_sent_again() {
        let (p, u) = unit(Unit::default());
        let c = change(&p);
        let silent = || u.lock().unwrap().silent = true;
        silent();
        let t = make_table(&c, &customers()).await.unwrap();
        assert!(!t.answered);
        let id = t.now.unwrap()["ObjectID"].as_str().unwrap().to_owned();
        silent();
        let e = make_event(&c, &event(&id)).await.unwrap();
        silent();
        let m = make_message(&c, &mail("Hello")).await.unwrap();
        silent();
        let j = make_journey(&c, journey()).await.unwrap();
        for made in [&e, &m, &j] {
            assert!(!made.answered && made.now.is_some());
        }
        let u = u.lock().unwrap();
        assert_eq!(u.sent, 4);
        assert_eq!(
            (
                u.tables.len(),
                u.events.len(),
                u.assets.len(),
                u.journeys.len()
            ),
            (1, 1, 1, 1)
        );
    }

    #[tokio::test]
    async fn a_look_that_fails_after_the_send_is_not_a_failure() {
        for silent in [false, true] {
            let blind = || {
                unit(Unit {
                    blind: true,
                    silent,
                    ..Default::default()
                })
            };
            let (p, u) = blind();
            let t = make_table(&change(&p), &customers()).await.unwrap();
            assert!(t.now.is_none() && t.answered != silent && u.lock().unwrap().sent == 1);
            let (p, u) = blind();
            let j = make_journey(&change(&p), journey()).await.unwrap();
            assert!(j.now.is_none() && j.answered != silent && u.lock().unwrap().sent == 1);
            let (p, u) = blind();
            u.lock().unwrap().assets.push(
                json!({ "id": 9001, "name": "Offer", "customerKey": "offer", "modifiedDate": "d" }),
            );
            let m = change_message(&change(&p), "9001", "d", &mail("New"))
                .await
                .unwrap();
            assert!(m.now.is_none() && m.answered != silent && u.lock().unwrap().sent == 1);
        }
    }

    #[tokio::test]
    async fn a_message_somebody_changed_since_stays() {
        let (p, u) = unit(Unit::default());
        let c = change(&p);
        let m = make_message(&c, &mail("Hello")).await.unwrap().now.unwrap();
        let id = m["id"].to_string();
        let why = message(
            change_message(&c, &id, "2020-01-01", &mail("New"))
                .await
                .unwrap_err(),
        );
        assert!(why.contains("Somebody changed"), "{why}");
        let mut renamed = mail("New");
        renamed["name"] = "Another name".into();
        let now = change_message(&c, &id, "2026-12-01", &renamed)
            .await
            .unwrap()
            .now
            .unwrap();
        assert_eq!(now["views"]["text"]["content"], "New");
        assert_eq!(now["name"], "Offer");
        assert_eq!(u.lock().unwrap().sent, 2);
    }

    #[tokio::test]
    async fn takes_back_only_what_it_made_and_nobody_used() {
        let (p, u) = unit(Unit::default());
        let c = change(&p);
        let of = |m: Made, what| id_of(what, &m.now.unwrap()).unwrap();
        let t = of(make_table(&c, &customers()).await.unwrap(), What::Table);
        let e = of(make_event(&c, &event(&t)).await.unwrap(), What::Event);
        let m = of(
            make_message(&c, &mail("Hello")).await.unwrap(),
            What::Message,
        );
        let j = of(make_journey(&c, journey()).await.unwrap(), What::Journey);
        let sent = u.lock().unwrap().sent;
        // Somebody else's, and one from before this app was started.
        assert!(take_back(&c, What::Event, &guid(77)).await.is_err());
        // In use since.
        u.lock().unwrap().rows = 3;
        assert!(message(take_back(&c, What::Table, &t).await.unwrap_err()).contains("has rows"));
        u.lock().unwrap().journeys[0]["status"] = "Published".into();
        assert!(message(take_back(&c, What::Journey, &j).await.unwrap_err()).contains("published"));
        assert_eq!(u.lock().unwrap().sent, sent);
        u.lock().unwrap().rows = 0;
        u.lock().unwrap().journeys[0]["status"] = "Draft".into();
        for (what, id) in [
            (What::Journey, j),
            (What::Message, m),
            (What::Event, e),
            (What::Table, t),
        ] {
            assert_eq!(
                take_back(&c, what, &id).await.unwrap().gone,
                Some(true),
                "{what:?}"
            );
        }
        let u = u.lock().unwrap();
        assert!(
            u.tables.is_empty()
                && u.events.is_empty()
                && u.assets.is_empty()
                && u.journeys.is_empty()
        );
    }

    #[tokio::test]
    async fn a_query_is_made_for_a_table_that_is_there() {
        let (p, u) = unit(Unit::default());
        let c = change(&p);
        let q = || NewQuery {
            key: "fill".into(),
            name: "Fill customers".into(),
            description: String::new(),
            sql: "SELECT ContactKey FROM Orders".into(),
            target: "customers".into(),
            mode: "Update".into(),
        };
        assert!(message(make_query(&c, &q()).await.unwrap_err()).contains("isn't there"));
        make_table(&c, &customers()).await.unwrap();
        assert!(make_query(&c, &q()).await.unwrap().now.is_some());
        assert_eq!(u.lock().unwrap().queries[0]["targetUpdateTypeId"], 1);
        assert!(make_query(&c, &q()).await.is_err());
    }

    #[test]
    fn refuses_what_it_does_not_know() {
        let bad = |change: fn(&mut NewTable)| {
            let mut t = customers();
            change(&mut t);
            new_table(&t).is_err()
        };
        assert!(bad(|t| t.key = "x".repeat(37)));
        assert!(bad(|t| t.columns.clear()));
        assert!(bad(|t| t.columns[1].kind = "Text</FieldType>".into()));
        assert!(bad(|t| t.send_by = Some("Gone".into())));
        assert!(bad(|t| t.keep.as_mut().unwrap().unit = "Moons".into()));
        let mut t = customers();
        t.name = "A & <B>".into();
        assert!(new_table(&t)
            .unwrap()
            .contains("<Name>A &amp; &lt;B&gt;</Name>"));
        let mut e = event("ab-12");
        e["type"] = "Something".into();
        assert!(new_event(&e).is_err());
        assert!(new_event(&event("../x")).is_err());
        assert!(new_message(&json!({ "name": "x", "customerKey": "k" })).is_err());
    }

    #[tokio::test]
    async fn finds_an_email_by_the_number_a_step_has() {
        let (p, u) = unit(Unit::default());
        let mail = |id: u32, old: u32| json!({ "id": id, "name": "x", "data": { "email": { "legacy": { "legacyId": old } } }, "data.email.legacy.legacyId": 77 });
        // Whatever the search gives, only the email that really has the number counts.
        u.lock().unwrap().assets = vec![mail(1, 77), mail(77, 5)];
        let got = find(&p.door, What::Message, By::Legacy, "77")
            .await
            .unwrap();
        assert!(got.len() == 1 && got[0]["id"] == 1);
        assert!(find(&p.door, What::Table, By::Legacy, "77").await.is_err());
    }

    #[test]
    fn a_search_that_gives_more_is_cut_to_the_exact_name() {
        let all = vec![
            json!({ "id": 1, "key": "a", "name": "Offer 2" }),
            json!({ "id": 2, "key": "b", "name": "offer" }),
        ];
        let got = only(all.clone(), By::Name, "id", "key", "name", "Offer");
        assert!(got.len() == 1 && got[0]["id"] == 2);
        assert_eq!(only(all, By::Id, "id", "key", "name", "1").len(), 1);
    }
}
