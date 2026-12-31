//! What the Channels page reads from a Marketing Cloud Engagement account: emails sent
//! and bounced, sending domains, push apps, messages and their text. Only reads, from a
//! fixed list: the window names one, never an address or an object of its own.

use super::*;

const EMAIL: Area = Area {
    what: "emails",
    scope: "email_read",
    tick: "Email",
};
const SMS: Area = Area {
    what: "SMS messages",
    scope: "sms_read",
    tick: "SMS",
};
const PUSH: Area = Area {
    what: "push messages",
    scope: "push_read",
    tick: "Push",
};
const OTT: Area = Area {
    what: "WhatsApp and LINE messages",
    scope: "ott_read",
    tick: "OTT",
};
const CONTENT: Area = Area {
    what: "content",
    scope: "documents_and_images_read",
    tick: "Documents and Images",
};

const LISTS: Area = Area {
    what: "lists",
    scope: "list_and_subscribers_read",
    tick: "List and Subscribers",
};

const EACH: usize = 50;
/// Enough for 1,000 of anything here; the page says when there's more.
const MOST: usize = 20;
/// Marketing Cloud keeps results for longer, but a year of sends is more than a page shows.
const DAYS: u32 = 190;

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum What {
    Sends,
    Bounces,
    Domains,
    Profiles,
    Lists,
    Ips,
    Apps,
    Pushes,
    EmailDefinitions,
    SmsDefinitions,
    PushDefinitions,
    OttDefinitions,
    EmailMessages,
    MobileMessages,
}

/// One of the lists, whole or `cut` at the page's limit.
#[tauri::command]
pub async fn marketing_channel_read(account: String, what: What, days: Option<u32>) -> R<Value> {
    read(&Door::open(&account)?, what, days, chrono::Utc::now()).await
}

/// One message from Content Builder, with its text.
#[tauri::command]
pub async fn marketing_channel_message(account: String, id: u64) -> R<Value> {
    message(&Door::open(&account)?, id).await
}

async fn message(door: &Door, id: u64) -> R<Value> {
    door.json(CONTENT, get(format!("/asset/v1/content/assets/{id}")))
        .await
}

async fn read(
    door: &Door,
    what: What,
    days: Option<u32>,
    now: chrono::DateTime<chrono::Utc>,
) -> R<Value> {
    let since = || -> R<String> {
        match days {
            Some(d) if (1..=DAYS).contains(&d) => {
                // Marketing Cloud's own clock is UTC−6 all year.
                let at = now - chrono::Duration::hours(6) - chrono::Duration::days(d.into());
                Ok(at.format("%Y-%m-%dT00:00:00").to_string())
            }
            _ => Err(invalid(format!("Pick 1 to {DAYS} days."))),
        }
    };
    let (items, cut) = match what {
        What::Sends => {
            let properties = [
                "ID",
                "EmailName",
                "Subject",
                "FromAddress",
                "FromName",
                "SentDate",
                "Status",
                "NumberSent",
                "NumberDelivered",
                "NumberExcluded",
                "NumberErrored",
                "HardBounces",
                "SoftBounces",
                "OtherBounces",
                "UniqueOpens",
                "UniqueClicks",
                "Unsubscribes",
                "InvalidAddresses",
                "MissingAddresses",
                "Duplicates",
                "ExistingUndeliverables",
                "ExistingUnsubscribes",
            ];
            dated(door, "Send", &properties, "SentDate", &since()?).await?
        }
        What::Bounces => {
            let properties = [
                "SendID",
                "SubscriberKey",
                "EventDate",
                "BounceCategory",
                "BounceType",
                "SMTPCode",
                "SMTPReason",
            ];
            dated(door, "BounceEvent", &properties, "EventDate", &since()?).await?
        }
        What::Profiles => {
            let properties = ["Name", "FromName", "FromAddress"];
            let all: (&str, &str, &[&str]) = ("Name", "isNotNull", &[]);
            door.retrieve(EMAIL, "SenderProfile", &properties, all)
                .await?
        }
        // Publication and suppression lists too: their names, never who is on them.
        What::Lists => {
            let properties = [
                "ID",
                "ListName",
                "ListClassification",
                "Description",
                "ModifiedDate",
            ];
            let all: (&str, &str, &[&str]) = ("ListName", "isNotNull", &[]);
            door.retrieve(LISTS, "List", &properties, all).await?
        }
        What::Ips => {
            let properties = ["Name", "IPAddress", "IsActive"];
            let all: (&str, &str, &[&str]) = ("Name", "isNotNull", &[]);
            door.retrieve(EMAIL, "PrivateIP", &properties, all).await?
        }
        What::Domains => {
            list(door, EMAIL, |n| {
                get(paged("/messaging/v1/domainverification", n))
            })
            .await?
        }
        What::Pushes => list(door, PUSH, |n| get(paged("/push/v1/message", n))).await?,
        What::EmailDefinitions => definitions(door, EMAIL, "email/definitions").await?,
        What::SmsDefinitions => definitions(door, SMS, "sms/definitions").await?,
        What::PushDefinitions => definitions(door, PUSH, "push/definitions").await?,
        What::OttDefinitions => definitions(door, OTT, "ott/definitions/").await?,
        // The account's keys for sending pushes stay here: the page doesn't need them.
        What::Apps => {
            let apps = door.json(PUSH, get("/push/v1/application".into())).await?;
            let keep = [
                "id",
                "name",
                "description",
                "modifiedDate",
                "apnsEnabled",
                "gcmEnabled",
            ];
            let only = |app: &Value| {
                Value::Object(
                    keep.iter()
                        .map(|k| ((*k).to_owned(), app[*k].clone()))
                        .collect::<Map<_, _>>(),
                )
            };
            (
                apps.as_array()
                    .map(|l| l.iter().map(only).collect())
                    .unwrap_or_default(),
                false,
            )
        }
        // Content Builder's kinds: emails from a template, as HTML and as text; then mobile messages.
        What::EmailMessages => assets(door, &[207, 208, 209]).await?,
        What::MobileMessages => assets(door, &[230]).await?,
    };
    Ok(json!({ "items": items, "cut": cut }))
}

fn paged(path: &str, page: usize) -> String {
    format!("{path}?$page={page}&$pageSize={EACH}")
}

async fn definitions(door: &Door, area: Area, path: &str) -> R<(Vec<Value>, bool)> {
    list(door, area, |n| {
        get(paged(&format!("/messaging/v1/{path}"), n))
    })
    .await
}

async fn assets(door: &Door, kinds: &[u32]) -> R<(Vec<Value>, bool)> {
    list(door, CONTENT, |n| {
        post(
            "/asset/v1/content/assets/query".into(),
            &json!({
                "page": { "page": n, "pageSize": EACH },
                "query": { "property": "assetType.id", "simpleOperator": "in", "value": kinds },
                "sort": [{ "property": "modifiedDate", "direction": "DESC" }],
                "fields": ["id", "customerKey", "name", "assetType", "status", "modifiedDate", "category"],
            }),
        )
    })
    .await
}

/// Page after page, until the count is reached or a page is empty.
async fn list(door: &Door, area: Area, page: impl Fn(usize) -> Request) -> R<(Vec<Value>, bool)> {
    let mut out: Vec<Value> = Vec::new();
    for n in 1..=MOST {
        let mut answer = door.json(area, page(n)).await?;
        let count = answer["count"].as_u64();
        let had = ["items", "definitions"]
            .iter()
            .find_map(|k| match answer.get_mut(*k).map(Value::take) {
                Some(Value::Array(l)) => Some(l),
                _ => None,
            })
            .unwrap_or_default();
        let empty = had.is_empty();
        out.extend(had);
        if empty || count.is_none_or(|c| out.len() as u64 >= c) {
            return Ok((out, false));
        }
    }
    Ok((out, true))
}

/// SOAP rows from a day on. Dates have an element of their own in its filter.
async fn dated(
    door: &Door,
    object: &str,
    properties: &[&str],
    date: &str,
    since: &str,
) -> R<(Vec<Value>, bool)> {
    let wanted: String = properties
        .iter()
        .map(|p| format!("<Properties>{p}</Properties>"))
        .collect();
    let mut inside = format!("<ObjectType>{object}</ObjectType>{wanted}<Filter xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" xsi:type=\"SimpleFilterPart\"><Property>{date}</Property><SimpleOperator>greaterThanOrEqual</SimpleOperator><DateValue>{since}</DateValue></Filter>");
    let mut out = Vec::new();
    for _ in 0..MOST_BATCHES {
        let answer = door.soap(EMAIL, &inside).await?;
        out.extend(answer.rows.iter().map(|row| {
            let had = children(row);
            let of = |p: &&str| {
                let text = had.iter().find(|(n, _)| n == p).map_or("", |(_, v)| v);
                ((*p).to_owned(), Value::String(unescape_xml(text)))
            };
            Value::Object(properties.iter().map(of).collect::<Map<_, _>>())
        }));
        match answer.next {
            None => return Ok((out, false)),
            Some(id) => {
                inside = format!("<ContinueRequest>{}</ContinueRequest>", check_id(&id)?);
            }
        }
    }
    Ok((out, true))
}

#[cfg(test)]
mod tests {
    use super::super::tests::{answered, message as said, token, Pretend};
    use super::*;

    const ALL: &str = "email_read sms_read push_read ott_read documents_and_images_read";
    fn now() -> chrono::DateTime<chrono::Utc> {
        "2026-05-31T03:00:00Z".parse().unwrap()
    }

    #[tokio::test]
    async fn reads_sends_from_a_day_on() {
        let p = Pretend::new(|r, _| {
            match r {
            r if r.starts_with("POST /v2/token") => token("t", ALL),
            _ => answered(
                "OK",
                "<Results><ID>7</ID><EmailName>A &amp; B</EmailName><NumberSent>3</NumberSent></Results>",
            ),
        }
        });
        let v = read(&p.door, What::Sends, Some(7), now()).await.unwrap();
        assert_eq!(v["cut"], false);
        assert_eq!(v["items"][0]["EmailName"], "A & B");
        assert_eq!(v["items"][0]["NumberSent"], "3");
        // 03:00 in London is still the day before for Marketing Cloud.
        let asked = &p.seen()[1];
        assert!(
            asked.contains("<DateValue>2026-05-23T00:00:00</DateValue>"),
            "{asked}"
        );
        for days in [None, Some(0), Some(191)] {
            assert!(read(&p.door, What::Sends, days, now()).await.is_err());
        }
    }

    #[tokio::test]
    async fn a_list_ends_at_its_count_or_at_an_empty_page() {
        let p = Pretend::new(|r, _| {
            let body = if r.starts_with("POST /v2/token") {
                return token("t", ALL);
            } else if r.starts_with("GET /messaging/v1/ott/definitions/?$page=1&") {
                json!({ "count": 3, "definitions": [{ "name": "a" }, { "name": "b" }] })
            } else if r.starts_with("GET /messaging/v1/ott/definitions/?$page=2&") {
                json!({ "count": 3, "definitions": [{ "name": "c" }] })
            } else if r.starts_with("GET /push/v1/message?$page=1&") {
                json!({ "count": 9, "items": [{ "id": 1 }] })
            } else {
                json!({ "count": 9, "items": [] })
            };
            (200, body.to_string())
        });
        let v = read(&p.door, What::OttDefinitions, None, now())
            .await
            .unwrap();
        assert_eq!(v["items"].as_array().unwrap().len(), 3);
        let v = read(&p.door, What::Pushes, None, now()).await.unwrap();
        assert_eq!(v, json!({ "items": [{ "id": 1 }], "cut": false }));
        assert_eq!(p.seen().len(), 5);
    }

    #[tokio::test]
    async fn an_endless_list_is_cut_and_says_so() {
        let p = Pretend::new(|r, _| match r {
            r if r.starts_with("POST /v2/token") => token("t", ALL),
            r => {
                assert!(r.starts_with("POST /asset/v1/content/assets/query "), "{r}");
                (
                    200,
                    json!({ "count": 5000, "items": [{ "id": 1 }] }).to_string(),
                )
            }
        });
        let v = read(&p.door, What::EmailMessages, None, now())
            .await
            .unwrap();
        assert_eq!(v["items"].as_array().unwrap().len(), MOST);
        assert_eq!(v["cut"], true);
        assert!(p.seen()[1].contains("[207,208,209]"));
    }

    #[tokio::test]
    async fn reads_the_names_of_lists() {
        let p = Pretend::new(|r, _| {
            match r {
            r if r.starts_with("POST /v2/token") => token("t", "list_and_subscribers_read"),
            _ => answered(
                "OK",
                "<Results><ID>5</ID><ListName>News</ListName><ListClassification>PublicationList</ListClassification></Results>",
            ),
        }
        });
        let v = read(&p.door, What::Lists, None, now()).await.unwrap();
        assert_eq!(v["items"][0]["ListClassification"], "PublicationList");
        let asked = &p.seen()[1];
        assert!(asked.contains("<ObjectType>List</ObjectType>"), "{asked}");
        assert!(!asked.contains("Subscriber"), "{asked}");
    }

    #[tokio::test]
    async fn an_apps_keys_dont_reach_the_window() {
        let p = Pretend::new(|r, _| {
            match r {
            r if r.starts_with("POST /v2/token") => token("t", ALL),
            _ => (200, json!([{ "id": "1", "name": "Acme", "apnsEnabled": true, "key": "s3cret", "configuration": { "password": "s3cret" } }]).to_string()),
        }
        });
        let v = read(&p.door, What::Apps, None, now()).await.unwrap();
        assert_eq!(v["items"][0]["name"], "Acme");
        assert!(!v.to_string().contains("s3cret"));
    }

    #[tokio::test]
    async fn says_which_box_to_tick_for_each_channel() {
        let p = Pretend::new(|r, _| match r {
            r if r.starts_with("POST /v2/token") => token("t", "journeys_read"),
            _ => (403, "{}".into()),
        });
        for (what, tick) in [
            (What::Domains, "Email"),
            (What::SmsDefinitions, "SMS"),
            (What::OttDefinitions, "OTT"),
            (What::MobileMessages, "Documents and Images"),
        ] {
            let e = said(read(&p.door, what, None, now()).await.unwrap_err());
            assert!(e.contains(&format!("tick Read under {tick}")), "{e}");
        }
        assert!(message(&p.door, 12).await.is_err());
        assert!(p
            .seen()
            .last()
            .unwrap()
            .starts_with("GET /asset/v1/content/assets/12 "));
    }
}
