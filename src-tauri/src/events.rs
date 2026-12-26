//! Live platform events and change events. Salesforce's Streaming API (CometD) is
//! long polling: a handshake, a subscription for each channel, then requests that
//! wait until events come. They go through `direct::call`, so each one passes the
//! production lock, and nothing here changes the org.

use crate::commands::{get_sf, AppState, R};
use crate::direct::{self, Reply, Request};
use crate::sf::{self, Sf, SfError};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::State;
use tokio::sync::oneshot;

/// Channels one page listens to.
const MOST: usize = 20;
/// Failed requests in a row before it gives up.
const TRIES: u32 = 5;

fn invalid(text: impl Into<String>) -> SfError {
    SfError::Invalid(text.into())
}

/// The listeners that are open, each with what stops it.
fn open() -> &'static Mutex<HashMap<u32, oneshot::Sender<()>>> {
    static V: OnceLock<Mutex<HashMap<u32, oneshot::Sender<()>>>> = OnceLock::new();
    V.get_or_init(Default::default)
}

/// `/event/Order__e`, `/data/ChangeEvents`: nothing else can be listened to.
fn check_channel(c: &str) -> R<String> {
    let name = c.strip_prefix("/event/").or(c.strip_prefix("/data/"));
    match name {
        Some(n)
            if !n.is_empty()
                && n.len() <= 120
                && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') =>
        {
            Ok(c.to_owned())
        }
        _ => Err(invalid(format!(
            "“{c}” isn't a channel. Channels look like /event/Order__e or /data/AccountChangeEvent."
        ))),
    }
}

/// What a round of messages means for the connection.
#[derive(Debug, PartialEq)]
enum Next {
    Connect,
    /// The server forgot this client.
    Handshake {
        expired: bool,
    },
    Stop(String),
}

/// Salesforce's `401::Authentication invalid`, without the codes.
fn reason(m: &Value) -> String {
    let text = m
        .pointer("/ext/sfdc/failureReason")
        .or(m.get("error"))
        .and_then(Value::as_str)
        .unwrap_or("Salesforce didn't say why.");
    text.rsplit("::").next().unwrap_or(text).to_owned()
}

/// The events in an answer, and what to do next. Keeps each channel's last replay ID.
fn read(answer: &Value, replay: &mut BTreeMap<String, i64>) -> (Vec<Value>, Next) {
    let mut events = Vec::new();
    let mut next = Next::Connect;
    for m in answer.as_array().into_iter().flatten() {
        let channel = m["channel"].as_str().unwrap_or("");
        if !channel.starts_with("/meta/") {
            if let Some(data) = m.get("data") {
                if let (Some(id), Some(at)) = (
                    data.pointer("/event/replayId").and_then(Value::as_i64),
                    replay.get_mut(channel),
                ) {
                    *at = id;
                }
                events.push(json!({ "type": "event", "channel": channel, "data": data }));
            }
            continue;
        }
        if channel != "/meta/connect" || m["successful"] == json!(true) {
            continue;
        }
        let error = m["error"].as_str().unwrap_or("");
        next = match m.pointer("/advice/reconnect").and_then(Value::as_str) {
            Some("none") => Next::Stop(reason(m)),
            Some("retry") if !error.starts_with("40") => Next::Connect,
            _ => Next::Handshake {
                expired: error.starts_with("401"),
            },
        };
    }
    (events, next)
}

/// A CometD session: the server's name for this client, and its cookies.
struct Line {
    path: String,
    client: String,
    cookies: BTreeMap<String, String>,
}

impl Line {
    fn keep_cookies(&mut self, r: &Reply) {
        for (k, v) in &r.headers {
            if k.eq_ignore_ascii_case("set-cookie") {
                if let Some((name, value)) = v.split(';').next().and_then(|c| c.split_once('=')) {
                    self.cookies.insert(name.trim().into(), value.trim().into());
                }
            }
        }
    }

    async fn post(&mut self, s: &Sf, target: &str, body: Value) -> R<Value> {
        let mut headers = vec![("Content-Type".into(), "application/json".into())];
        if !self.cookies.is_empty() {
            let all: Vec<_> = self
                .cookies
                .iter()
                .map(|(k, v)| format!("{k}={v}"))
                .collect();
            headers.push(("Cookie".into(), all.join("; ")));
        }
        let r = direct::call(
            s,
            target,
            Request {
                method: "POST".into(),
                path: self.path.clone(),
                headers,
                body: Some(body.to_string().into_bytes()),
            },
        )
        .await?;
        self.keep_cookies(&r);
        let answer = r.json();
        if r.status >= 300 || !answer.is_array() {
            return Err(SfError::Command {
                message: format!(
                    "Salesforce's Streaming API answered {}. This user may not be allowed to use it.",
                    r.status
                ),
                name: Some(format!("HTTP_{}", r.status)),
            });
        }
        Ok(answer)
    }

    /// Shakes hands and subscribes. Says which channels didn't work.
    async fn start(
        &mut self,
        s: &Sf,
        target: &str,
        replay: &mut BTreeMap<String, i64>,
        say: &Channel<Value>,
    ) -> R<()> {
        self.client.clear();
        self.cookies.clear();
        let hello = json!([{
            "channel": "/meta/handshake",
            "version": "1.0",
            "minimumVersion": "1.0",
            "supportedConnectionTypes": ["long-polling"],
            "ext": { "replay": true },
        }]);
        let got = self.post(s, target, hello).await?;
        let m = &got[0];
        self.client = match m["clientId"].as_str() {
            Some(c) if m["successful"] == json!(true) => c.to_owned(),
            _ => {
                return Err(SfError::Command {
                    message: format!("Salesforce refused to send events: {}", reason(m)),
                    name: Some("HANDSHAKE".into()),
                })
            }
        };
        let asks: Vec<Value> = replay
            .iter()
            .map(|(c, from)| {
                json!({
                    "channel": "/meta/subscribe",
                    "clientId": self.client,
                    "subscription": c,
                    "ext": { "replay": { c: from } },
                })
            })
            .collect();
        let got = self.post(s, target, json!(asks)).await?;
        let (mut events, _) = read(&got, replay);
        for m in got.as_array().into_iter().flatten() {
            if m["channel"] == "/meta/subscribe" && m["successful"] != json!(true) {
                let c = m["subscription"].as_str().unwrap_or("");
                replay.remove(c);
                let _ = say.send(json!({ "type": "refused", "channel": c, "message": reason(m) }));
            }
        }
        if replay.is_empty() {
            return Err(invalid("None of the channels could be listened to."));
        }
        let _ = say.send(json!({ "type": "live" }));
        for e in events.drain(..) {
            let _ = say.send(e);
        }
        Ok(())
    }
}

async fn listen(
    s: &Sf,
    target: &str,
    line: &mut Line,
    mut replay: BTreeMap<String, i64>,
    say: &Channel<Value>,
) -> R<()> {
    line.start(s, target, &mut replay, say).await?;
    let mut failed = 0;
    loop {
        let ask = json!([{ "channel": "/meta/connect", "clientId": line.client, "connectionType": "long-polling" }]);
        let again = match line.post(s, target, ask).await {
            Ok(got) => {
                let (events, next) = read(&got, &mut replay);
                for e in events {
                    // The page is gone.
                    if say.send(e).is_err() {
                        return Ok(());
                    }
                }
                match next {
                    Next::Connect => {
                        failed = 0;
                        continue;
                    }
                    Next::Stop(why) => {
                        return Err(invalid(format!("Salesforce ended it: {why}")));
                    }
                    Next::Handshake { expired } => {
                        if expired {
                            direct::forget();
                        }
                        None
                    }
                }
            }
            Err(e) => Some(e),
        };
        // The network went, or the server forgot this client: start over from the last event.
        failed += 1;
        if failed >= TRIES || matches!(again, Some(SfError::Invalid(_) | SfError::Locked)) {
            return Err(again.unwrap_or_else(|| invalid("Salesforce keeps ending the connection.")));
        }
        let _ = say.send(json!({ "type": "again" }));
        tokio::time::sleep(Duration::from_secs(2 * u64::from(failed - 1))).await;
        // When this fails too, the next round has no client and comes back here.
        if let Err(e @ (SfError::Invalid(_) | SfError::Locked)) =
            line.start(s, target, &mut replay, say).await
        {
            return Err(e);
        }
    }
}

/// Listens until `events_close`. `channels` have the replay ID to start after: -1
/// for new events only, -2 for every event Salesforce still has.
#[tauri::command]
pub async fn events_open(
    state: State<'_, AppState>,
    target: String,
    channels: Vec<(String, i64)>,
    output: Channel<Value>,
) -> R<u32> {
    static NEXT: AtomicU32 = AtomicU32::new(1);
    let t = sf::check_target(&target)?;
    if channels.is_empty() || channels.len() > MOST {
        return Err(invalid(format!("Pick 1 to {MOST} channels.")));
    }
    let mut replay = BTreeMap::new();
    for (c, from) in &channels {
        if *from < -2 {
            return Err(invalid("That isn't a replay ID."));
        }
        replay.insert(check_channel(c)?, *from);
    }
    let s = get_sf(&state).await?;
    let api = crate::orginfo::data_api(&s, &t).await;
    let version = api.rsplit('v').next().unwrap_or("60.0").to_owned();
    let (tx, rx) = oneshot::channel();
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    open()
        .lock()
        .map_err(crate::commands::join_err)?
        .insert(id, tx);
    tauri::async_runtime::spawn(async move {
        let mut line = Line {
            path: format!("/cometd/{version}"),
            client: String::new(),
            cookies: BTreeMap::new(),
        };
        let ended = tokio::select! {
            r = listen(&s, &t, &mut line, replay, &output) => Some(r),
            _ = rx => None,
        };
        if let Ok(mut all) = open().lock() {
            all.remove(&id);
        }
        if let Some(Err(e)) = ended {
            let _ = output.send(json!({ "type": "ended", "error": e }));
        } else if !line.client.is_empty() {
            let bye = json!([{ "channel": "/meta/disconnect", "clientId": line.client }]);
            let _ = line.post(&s, &t, bye).await;
        }
    });
    Ok(id)
}

#[tauri::command]
pub fn events_close(id: u32) {
    if let Some(tx) = open().lock().ok().and_then(|mut all| all.remove(&id)) {
        let _ = tx.send(());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_event_channels() {
        for c in ["/event/Order__e", "/data/ChangeEvents", "/data/Big__chn"] {
            assert!(check_channel(c).is_ok(), "{c}");
        }
        for c in [
            "/meta/connect",
            "/event/",
            "/event/a/b",
            "/topic/X",
            "Order__e",
            "/event/*",
        ] {
            assert!(check_channel(c).is_err(), "{c}");
        }
    }

    #[test]
    fn reads_events_and_what_to_do_next() {
        let mut replay = BTreeMap::from([("/event/A__e".to_owned(), -1)]);
        let (events, next) = read(
            &json!([
                { "channel": "/event/A__e", "data": { "event": { "replayId": 42 }, "payload": { "X__c": 1 } } },
                { "channel": "/meta/connect", "successful": true, "clientId": "c" }
            ]),
            &mut replay,
        );
        assert_eq!((events.len(), next), (1, Next::Connect));
        assert_eq!(events[0]["data"]["payload"]["X__c"], 1);
        // Listening again starts after the last event seen.
        assert_eq!(replay["/event/A__e"], 42);

        let mut after = |m: Value| read(&json!([m]), &mut replay).1;
        assert_eq!(
            after(
                json!({ "channel": "/meta/connect", "successful": false, "error": "403::Unknown client", "advice": { "reconnect": "handshake" } })
            ),
            Next::Handshake { expired: false }
        );
        assert_eq!(
            after(
                json!({ "channel": "/meta/connect", "successful": false, "error": "401::Authentication invalid", "advice": { "reconnect": "handshake" } })
            ),
            Next::Handshake { expired: true }
        );
        assert_eq!(
            after(
                json!({ "channel": "/meta/connect", "successful": false, "error": "403::Not allowed", "advice": { "reconnect": "none" } })
            ),
            Next::Stop("Not allowed".into())
        );
    }
}
