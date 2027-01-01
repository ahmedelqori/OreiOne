//! Answers the `sf` commands that only read straight over HTTPS. Starting `sf`
//! takes about a second, longer than most reads do. `Sf` asks here before it
//! starts a command, so every page gets this without knowing.
//!
//! The answer has the JSON that `sf --json` prints. Anything not known here, and
//! anything that doesn't get a clear answer, goes to sf as before. Nothing that
//! can change an org is ever sent from here: a retry through sf must be harmless.

use crate::backup::encode;
use crate::commands::R;
use crate::direct::{self, Reply, Request};
use crate::sf::{Sf, SfError};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// A longer address than this is refused, so sf sends the query.
const ADDRESS: usize = 14_000;
/// Most records sf reads for one query, unless its settings say otherwise.
const ROWS: u64 = 50_000;
/// How long an org that couldn't be reached from here is left to sf.
const REST: Duration = Duration::from_secs(30);

#[derive(Debug, PartialEq)]
enum What {
    /// The address after the API version, like `/query?q=…`.
    Query(String),
    Get(String),
    Objects,
    Limits,
    Log(String),
    Members(String),
    /// `sf api request rest`, with the whole address.
    Rest {
        path: String,
        body: Option<Vec<u8>>,
    },
}

#[derive(Debug, PartialEq)]
struct Plan {
    target: String,
    what: What,
}

/// What a command reads, or None when it isn't one of the reads known here.
/// A flag that isn't known means None too: it could change the answer.
fn plan(args: &[String]) -> Option<Plan> {
    let words: Vec<&str> = args.iter().map(String::as_str).collect();
    let (name, mut rest) = match words.as_slice() {
        ["data", "query", r @ ..] => ("query", r),
        ["data", "get", "record", r @ ..] => ("record", r),
        ["sobject", "describe", r @ ..] => ("describe", r),
        ["sobject", "list", r @ ..] => ("objects", r),
        ["org", "list", "limits", r @ ..] => ("limits", r),
        ["org", "list", "metadata", r @ ..] => ("members", r),
        ["apex", "get", "log", r @ ..] => ("log", r),
        ["api", "request", "rest", r @ ..] => ("rest", r),
        _ => return None,
    };
    let mut flags: HashMap<&str, &str> = HashMap::new();
    let mut path = None;
    if name == "rest" {
        path = Some(*rest.first()?);
        rest = &rest[1..];
    }
    while let Some((flag, more)) = rest.split_first() {
        let known = match (name, *flag) {
            (_, "--json") | ("query", "--all-rows") => false,
            ("query" | "describe" | "record", "--use-tooling-api") => false,
            (_, "--target-org")
            | ("query", "--query" | "--file")
            | ("describe" | "record" | "objects", "--sobject")
            | ("record", "--record-id")
            | ("members", "--metadata-type")
            | ("log", "--log-id")
            | ("rest", "--method" | "--body") => true,
            _ => return None,
        };
        rest = more;
        let value = if known {
            let (v, more) = rest.split_first()?;
            rest = more;
            *v
        } else {
            ""
        };
        flags.insert(flag, value);
    }
    // Without --json sf answers in plain text.
    flags.get("--json")?;
    let tool = if flags.contains_key("--use-tooling-api") {
        "/tooling"
    } else {
        ""
    };
    let flag = |k: &str| flags.get(k).copied();
    let what = match name {
        "query" => {
            let soql = match (flag("--query"), flag("--file")) {
                (Some(q), None) => q.to_owned(),
                (None, Some(f)) => std::fs::read_to_string(f).ok()?,
                _ => return None,
            };
            // The production lock and the Apex check go by this one: it stays sf's.
            if soql == crate::guard::QUERY {
                return None;
            }
            let all = flags.contains_key("--all-rows");
            if all && !tool.is_empty() {
                return None;
            }
            let call = if all { "queryAll" } else { "query" };
            What::Query(format!("{tool}/{call}?q={}", encode(&soql)))
        }
        "record" => What::Get(format!(
            "{tool}/sobjects/{}/{}",
            encode(flag("--sobject")?),
            encode(flag("--record-id")?)
        )),
        "describe" => What::Get(format!(
            "{tool}/sobjects/{}/describe",
            encode(flag("--sobject")?)
        )),
        "objects" if flag("--sobject")? == "all" => What::Objects,
        "limits" => What::Limits,
        "members" => What::Members(flag("--metadata-type")?.to_owned()),
        "log" => What::Log(flag("--log-id")?.to_owned()),
        "rest" => {
            let path = direct::check_path(&format!("/{}", path?.trim_start_matches('/'))).ok()?;
            match flag("--method").unwrap_or("GET") {
                "GET" if !direct::can_change("GET", &path, &[]) => What::Rest { path, body: None },
                // A batch of reads is sent as a POST.
                "POST" if path.ends_with("/composite/batch") => {
                    let body = std::fs::read(flag("--body")?.strip_prefix('@')?).ok()?;
                    only_gets(&body).then_some(What::Rest {
                        path,
                        body: Some(body),
                    })?
                }
                _ => return None,
            }
        }
        _ => return None,
    };
    Some(Plan {
        target: flag("--target-org")?.to_owned(),
        what,
    })
}

fn only_gets(body: &[u8]) -> bool {
    let v: Value = serde_json::from_slice(body).unwrap_or_default();
    v["batchRequests"].as_array().is_some_and(|all| {
        all.iter().all(|r| {
            r["method"] == "GET"
                && r["url"]
                    .as_str()
                    .is_some_and(|u| !direct::can_change("GET", u, &[]))
        })
    })
}

/// What `sf --json` would have printed, and whether it would have succeeded.
pub struct Answer {
    pub json: Value,
    pub ok: bool,
    pub ms: u64,
}

/// An answer, or None to let sf do it. Boxed: signing in runs sf, which asks here.
pub fn answer<'a>(
    s: &'a Sf,
    args: &'a [String],
    limit: Duration,
) -> Pin<Box<dyn Future<Output = Option<R<Answer>>> + Send + 'a>> {
    Box::pin(async move {
        // The tests' pretend sf has pretend orgs, which aren't on the network.
        if cfg!(test) {
            return None;
        }
        let plan = plan(args)?;
        if left_to_sf(&plan.target) {
            return None;
        }
        let started = Instant::now();
        match tokio::time::timeout(limit, read(s, &plan)).await {
            Err(_) => Some(Err(SfError::Timeout)),
            Ok(Ok(found)) => found.map(|(json, ok)| {
                Ok(Answer {
                    json,
                    ok,
                    ms: started.elapsed().as_millis() as u64,
                })
            }),
            Ok(Err(e)) => {
                // It can't sign in, or only sf gets through this network. Other
                // reads of this org don't try that again one by one.
                if !matches!(e, SfError::Locked) {
                    leave_to_sf(&plan.target);
                }
                None
            }
        }
    })
}

fn left() -> &'static Mutex<HashMap<String, Instant>> {
    static V: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();
    V.get_or_init(Default::default)
}
fn left_to_sf(target: &str) -> bool {
    left()
        .lock()
        .is_ok_and(|m| m.get(target).is_some_and(|at| at.elapsed() < REST))
}
fn leave_to_sf(target: &str) {
    if let Ok(mut m) = left().lock() {
        m.insert(target.to_owned(), Instant::now());
    }
}
/// After a sign-in, every org is worth another try.
pub fn forget() {
    if let Ok(mut m) = left().lock() {
        m.clear();
    }
}

async fn get(s: &Sf, target: &str, path: String) -> R<Reply> {
    let request = Request {
        method: "GET".into(),
        path,
        ..Default::default()
    };
    direct::call(s, target, request).await
}

async fn read(s: &Sf, plan: &Plan) -> R<Option<(Value, bool)>> {
    let t = &plan.target;
    if let What::Rest { path, body } = &plan.what {
        let request = Request {
            method: if body.is_some() { "POST" } else { "GET" }.into(),
            path: path.clone(),
            headers: body
                .iter()
                .map(|_| ("Content-Type".into(), "application/json".into()))
                .collect(),
            body: body.clone(),
        };
        return Ok(rest(&direct::call(s, t, request).await?));
    }
    // First, so an org that can't sign in is known at once.
    direct::token(s, t, false).await?;
    let api = crate::orginfo::data_api(s, t).await;
    let path = match &plan.what {
        What::Query(q) => format!("/{api}{q}"),
        What::Get(p) => format!("/{api}{p}"),
        What::Objects => format!("/{api}/sobjects"),
        What::Limits => format!("/{api}/limits"),
        What::Log(id) => format!("/{api}/tooling/sobjects/ApexLog/{}/Body", encode(id)),
        What::Members(kind) => {
            let version = api.rsplit('v').next().unwrap_or_default();
            return match direct::metadata(
                s,
                t,
                version,
                &crate::workspace::ask(std::slice::from_ref(kind), version),
            )
            .await
            {
                Ok(r) if !r.cut => {
                    let xml = String::from_utf8_lossy(&r.body);
                    Ok(Some(done(json!(crate::workspace::listed_raw(&xml, kind)))))
                }
                // A type Salesforce won't list: sf says so its own way.
                Ok(_) | Err(SfError::Command { .. }) => Ok(None),
                Err(e) => Err(e),
            };
        }
        What::Rest { .. } => return Ok(None),
    };
    if path.len() > ADDRESS {
        return Ok(None);
    }
    let reply = get(s, t, path).await?;
    let first = match sorted(&reply) {
        Sorted::Good => reply,
        Sorted::Refused(e) => return Ok(Some((e, false))),
        Sorted::Unclear => return Ok(None),
    };
    if let What::Log(_) = plan.what {
        let text = String::from_utf8_lossy(&first.body);
        return Ok(Some(done(json!([{ "log": text }]))));
    }
    let body = first.json();
    Ok(match plan.what {
        What::Query(_) => pages(s, t, body).await?.map(done),
        What::Objects => objects(&body).map(done),
        What::Limits => limits(&body).map(done),
        _ => body.is_object().then(|| done(body)),
    })
}

fn done(result: Value) -> (Value, bool) {
    (json!({ "status": 0, "result": result }), true)
}

enum Sorted {
    Good,
    /// What sf prints for the same refusal.
    Refused(Value),
    Unclear,
}

fn sorted(r: &Reply) -> Sorted {
    match r.status {
        200..=299 if !r.cut => Sorted::Good,
        400 | 403 | 404 => {
            let body = r.json();
            let first = &body[0];
            match (first["message"].as_str(), first["errorCode"].as_str()) {
                (Some(m), Some(c)) => {
                    Sorted::Refused(json!({ "status": 1, "name": c, "message": m }))
                }
                _ => Sorted::Unclear,
            }
        }
        _ => Sorted::Unclear,
    }
}

/// `sf api request rest` gives Salesforce's answer with its status, also a refusal.
fn rest(r: &Reply) -> Option<(Value, bool)> {
    if r.cut || r.status == 401 || r.status >= 500 {
        return None;
    }
    let headers: serde_json::Map<String, Value> = r
        .headers
        .iter()
        .map(|(k, v)| (k.clone(), json!(v)))
        .collect();
    let result = json!({ "statusCode": r.status, "headers": headers, "body": r.json() });
    Some((json!({ "status": 0, "result": result }), r.status < 400))
}

/// The rest of a query's records, as sf follows them to the end.
async fn pages(s: &Sf, target: &str, mut body: Value) -> R<Option<Value>> {
    let total = body["totalSize"].as_u64().unwrap_or(0);
    let mut rows = Vec::new();
    loop {
        let Value::Array(page) = body["records"].take() else {
            return Ok(None);
        };
        // More than sf's own limit, or children that go on: sf knows what to do.
        if total > ROWS || page.iter().any(goes_on) {
            return Ok(None);
        }
        rows.extend(page);
        let next = body["nextRecordsUrl"].as_str().map(str::to_owned);
        let Some(next) = next else { break };
        if !next.starts_with("/services/data/") {
            return Ok(None);
        }
        let reply = get(s, target, next).await?;
        if !matches!(sorted(&reply), Sorted::Good) {
            return Ok(None);
        }
        body = reply.json();
    }
    Ok(Some(
        json!({ "records": rows, "totalSize": total, "done": true }),
    ))
}

/// Whether a record has a list of children that isn't all there.
fn goes_on(record: &Value) -> bool {
    record
        .as_object()
        .is_some_and(|m| m.values().any(|v| v["nextRecordsUrl"].is_string()))
}

fn objects(body: &Value) -> Option<Value> {
    let all = body["sobjects"].as_array()?;
    Some(all.iter().map(|o| o["name"].clone()).collect())
}

fn limits(body: &Value) -> Option<Value> {
    let all = body.as_object()?.iter();
    Some(
        all.map(|(k, v)| json!({ "name": k, "max": v["Max"], "remaining": v["Remaining"] }))
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::args;

    fn reply(status: u16, body: &str) -> Reply {
        Reply {
            status,
            headers: vec![("content-type".into(), "application/json".into())],
            body: body.into(),
            cut: false,
            ms: 1,
        }
    }
    fn what(a: &[&str]) -> Option<What> {
        let mut a = args(a);
        a.extend(args(&["--target-org", "me", "--json"]));
        plan(&a).map(|p| {
            assert_eq!(p.target, "me");
            p.what
        })
    }

    #[test]
    fn knows_the_commands_that_only_read() {
        assert_eq!(
            what(&["data", "query", "--query", "SELECT Id FROM A"]),
            Some(What::Query("/query?q=SELECT%20Id%20FROM%20A".into()))
        );
        assert_eq!(
            what(&["data", "query", "--query", "x", "--use-tooling-api"]),
            Some(What::Query("/tooling/query?q=x".into()))
        );
        assert_eq!(
            what(&["data", "query", "--query", "x", "--all-rows"]),
            Some(What::Query("/queryAll?q=x".into()))
        );
        assert_eq!(
            what(&["sobject", "describe", "--sobject", "Account"]),
            Some(What::Get("/sobjects/Account/describe".into()))
        );
        assert_eq!(
            what(&["sobject", "list", "--sobject", "all"]),
            Some(What::Objects)
        );
        assert_eq!(what(&["org", "list", "limits"]), Some(What::Limits));
        assert_eq!(
            what(&["api", "request", "rest", "services/data/v1/a b"]),
            Some(What::Rest {
                path: "/services/data/v1/a%20b".into(),
                body: None
            })
        );
    }

    #[test]
    fn leaves_everything_else_to_sf() {
        for a in [
            &["data", "query", "--query", "x", "--result-format", "csv"][..],
            &["data", "query", "--query", crate::guard::QUERY],
            &["data", "update", "record", "--sobject", "A"],
            &["data", "delete", "record", "--sobject", "A"],
            &["apex", "run", "--file", "x"],
            &["project", "deploy", "start"],
            &["org", "display"],
            &[
                "api",
                "request",
                "rest",
                "/services/data/v1/x",
                "--method",
                "DELETE",
            ],
            &[
                "api",
                "request",
                "rest",
                "/services/data/v1/x",
                "--method",
                "POST",
                "--body",
                "@x",
            ],
            &["api", "request", "rest", "/services/apexrest/x"],
            &[
                "api",
                "request",
                "rest",
                "/services/data/v1/tooling/executeAnonymous?a=b",
            ],
        ] {
            assert_eq!(what(a), None, "{a:?}");
        }
        // Plain text, and no org named.
        assert!(plan(&args(&["org", "list", "limits", "--target-org", "me"])).is_none());
        assert!(plan(&args(&["org", "list", "limits", "--json"])).is_none());
    }

    #[test]
    fn a_batch_goes_only_when_all_of_it_reads() {
        assert!(only_gets(
            br#"{"batchRequests":[{"method":"GET","url":"v1/limits"}]}"#
        ));
        for b in [
            &br#"{"batchRequests":[{"method":"GET","url":"a"},{"method":"DELETE","url":"b"}]}"#[..],
            br#"{"batchRequests":[{"method":"GET","url":"v1/tooling/executeAnonymous"}]}"#,
            b"{}",
            b"no",
        ] {
            assert!(!only_gets(b));
        }
    }

    #[test]
    fn answers_the_way_sf_does() {
        let (v, ok) = rest(&reply(404, r#"[{"errorCode":"NOT_FOUND","message":"No"}]"#)).unwrap();
        assert!(!ok);
        assert_eq!(v["result"]["statusCode"], 404);
        assert_eq!(v["result"]["body"][0]["message"], "No");
        assert!(rest(&reply(401, "[]")).is_none());
        assert!(rest(&reply(503, "<html>")).is_none());

        let Sorted::Refused(e) = sorted(&reply(
            400,
            r#"[{"errorCode":"INVALID_TYPE","message":"\nFROM X\n     ^"}]"#,
        )) else {
            panic!()
        };
        assert_eq!(
            (&e["name"], &e["message"]),
            (&json!("INVALID_TYPE"), &json!("\nFROM X\n     ^"))
        );
        assert!(matches!(sorted(&reply(400, "<html>")), Sorted::Unclear));
        assert!(matches!(sorted(&reply(302, "")), Sorted::Unclear));

        assert_eq!(
            limits(&json!({ "A": { "Max": 5, "Remaining": 2 } })),
            Some(json!([{ "name": "A", "max": 5, "remaining": 2 }]))
        );
        assert_eq!(
            objects(&json!({ "sobjects": [{ "name": "A" }, { "name": "B__c" }] })),
            Some(json!(["A", "B__c"]))
        );
        assert!(goes_on(
            &json!({ "Contacts": { "records": [], "nextRecordsUrl": "/x" } })
        ));
        assert!(!goes_on(&json!({ "Name": "a", "Contacts": null })));
    }

    /// A pretend org on this computer.
    #[tokio::test]
    async fn reads_a_query_to_its_last_page() {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        direct::pretend("quick@test", &format!("http://{}", l.local_addr().unwrap()));
        let served = std::thread::spawn(move || {
            let mut asked = Vec::new();
            for (status, body) in [
                (
                    "200 OK",
                    r#"{"totalSize":3,"done":false,"nextRecordsUrl":"/services/data/v1/query/01g-2","records":[{"Id":"1"},{"Id":"2"}]}"#,
                ),
                (
                    "200 OK",
                    r#"{"totalSize":3,"done":true,"records":[{"Id":"3"}]}"#,
                ),
                (
                    "400 Bad Request",
                    r#"[{"errorCode":"INVALID_FIELD","message":"No such column"}]"#,
                ),
            ] {
                let (mut c, _) = l.accept().unwrap();
                let mut got = String::new();
                let mut buf = [0u8; 4096];
                while !got.contains("\r\n\r\n") {
                    let n = c.read(&mut buf).unwrap();
                    got.push_str(&String::from_utf8_lossy(&buf[..n]));
                }
                asked.push(got.lines().next().unwrap_or("").to_owned());
                write!(
                    c,
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
            asked
        });
        let s = Sf {
            path: "/nowhere/sf".into(),
            env_path: None,
            pass: None,
        };
        let a = args(&[
            "data",
            "query",
            "--query",
            "SELECT Id FROM A",
            "--target-org",
            "quick@test",
            "--json",
        ]);
        let p = plan(&a).unwrap();
        let (v, ok) = read(&s, &p).await.unwrap().unwrap();
        assert!(ok);
        assert_eq!(
            v["result"],
            json!({ "records": [{"Id":"1"},{"Id":"2"},{"Id":"3"}], "totalSize": 3, "done": true })
        );
        let (v, ok) = read(&s, &p).await.unwrap().unwrap();
        assert_eq!((ok, &v["name"]), (false, &json!("INVALID_FIELD")));
        let asked = served.join().unwrap();
        // The token only goes to the org itself.
        let elsewhere = json!({ "records": [], "nextRecordsUrl": "https://evil.example/" });
        assert!(pages(&s, "quick@test", elsewhere).await.unwrap().is_none());
        assert!(
            asked[0].contains("/query?q=SELECT%20Id%20FROM%20A"),
            "{}",
            asked[0]
        );
        assert!(asked[1].starts_with("GET /services/data/v1/query/01g-2 "));
    }
}
