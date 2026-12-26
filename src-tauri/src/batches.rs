//! An import in requests of 200 records, for what a Bulk API job can't do: save
//! records Salesforce's duplicate rules would stop, and pick the assignment rule.
//! The page follows it like a Bulk API job (`dataio::data_job`), and its results
//! are the same files.

use crate::commands::R;
use crate::dataio::{clean_error, JobFiles, Op};
use crate::direct::{self, Request};
use crate::restore::{collection_results, json_value};
use crate::sf::{Sf, SfError};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::sync::{Arc, Mutex};

const SIZE: usize = 200;
/// shortcut: held in memory and sent one request at a time, upgrade to several at
/// once when people load more than this with these options.
pub const MOST: usize = 50_000;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Options {
    /// The assignment rule to use, for leads and cases. Without one, none is.
    pub rule: Option<String>,
    /// Save records even when a duplicate rule shows an alert for them.
    pub duplicates: bool,
}

#[derive(Default)]
struct Progress {
    processed: usize,
    failed: usize,
    /// Empty while it runs.
    state: &'static str,
    error: Option<String>,
    stop: bool,
}

pub struct Batches {
    pub id: String,
    pub files: Arc<JobFiles>,
    now: Mutex<Progress>,
}

/// What to send.
pub struct Load {
    pub target: String,
    /// `services/data/v68.0`
    pub api: String,
    pub object: String,
    pub op: Op,
    pub external_id: Option<String>,
    pub options: Options,
    /// Each column's field type.
    pub kinds: Vec<String>,
    pub columns: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

impl Batches {
    pub fn new(id: String, files: Arc<JobFiles>) -> Self {
        Self {
            id,
            files,
            now: Mutex::default(),
        }
    }

    fn change<T>(&self, f: impl FnOnce(&mut Progress) -> T) -> T {
        f(&mut self.now.lock().unwrap_or_else(|e| e.into_inner()))
    }

    pub fn stop(&self) {
        self.change(|p| p.stop = true);
    }

    /// The same shape as `dataio::job_info`.
    pub fn info(&self) -> Value {
        self.change(|p| {
            json!({
                "id": self.id,
                "state": if p.state.is_empty() { "InProgress" } else { p.state },
                "processed": p.processed,
                "failed": p.failed,
                "errorMessage": p.error,
            })
        })
    }

    pub fn counts(&self) -> (usize, usize) {
        self.change(|p| (p.processed, p.failed))
    }
}

/// A row of the upload as a record. The upload leaves a cell empty to keep the
/// field, and has #N/A to clear it.
fn record(l: &Load, row: &[String]) -> Value {
    let mut out = Map::new();
    out.insert("attributes".into(), json!({ "type": l.object }));
    for ((name, kind), v) in l.columns.iter().zip(&l.kinds).zip(row) {
        if v.is_empty() {
            continue;
        }
        let value = if v == "#N/A" {
            Value::Null
        } else if name.contains('.') || v.len() > 15 {
            // A long number would lose its last digits.
            Value::String(v.clone())
        } else {
            json_value(kind, v)
        };
        match name.split_once('.') {
            Some((relation, _)) if value.is_null() => out.insert(relation.into(), Value::Null),
            Some((relation, field)) => out.insert(relation.into(), json!({ field: value })),
            None => out.insert(name.clone(), value),
        };
    }
    Value::Object(out)
}

fn request(l: &Load, rows: &[Vec<String>]) -> Request {
    let at = format!("/{}/composite/sobjects", l.api);
    let (method, path) = match (l.op, &l.external_id) {
        (Op::Insert, _) => ("POST", at),
        (Op::Upsert, Some(key)) => ("PATCH", format!("{at}/{}/{key}", l.object)),
        _ => ("PATCH", at),
    };
    let records: Vec<Value> = rows.iter().map(|r| record(l, r)).collect();
    Request {
        method: method.into(),
        path,
        headers: vec![
            ("Content-Type".into(), "application/json".into()),
            (
                "Sforce-Duplicate-Rule-Header".into(),
                format!("allowSave={}", l.options.duplicates),
            ),
            (
                "Sforce-Auto-Assign".into(),
                l.options.rule.clone().unwrap_or_else(|| "FALSE".into()),
            ),
        ],
        body: Some(
            json!({ "allOrNone": false, "records": records })
                .to_string()
                .into_bytes(),
        ),
    }
}

type Rows = Vec<Vec<String>>;

fn with(first: [&str; 2], columns: &[String]) -> Vec<String> {
    first
        .iter()
        .map(|s| (*s).to_owned())
        .chain(columns.iter().cloned())
        .collect()
}

/// Sends every batch, then writes the results. Stops at the first request that
/// Salesforce doesn't take as a whole: the next would end the same way.
pub async fn run(s: Sf, l: Load, job: Arc<Batches>) {
    let (mut saved, mut failed): (Rows, Rows) = (Vec::new(), Vec::new());
    let mut done = 0;
    let mut why = None;
    while done < l.rows.len() && why.is_none() && !job.change(|p| p.stop) {
        let rows = &l.rows[done..(done + SIZE).min(l.rows.len())];
        let (answers, created) = match direct::call(&s, &l.target, request(&l, rows)).await {
            Ok(r) if r.status < 300 => {
                let body = r.json();
                let made = (0..rows.len())
                    .map(|i| body[i]["created"].as_bool().unwrap_or(l.op == Op::Insert))
                    .collect();
                (collection_results(&body, rows.len()), made)
            }
            Ok(r) => {
                let (message, _) = crate::records::http_error(&r.json(), u64::from(r.status));
                let message = clean_error(&message);
                why = Some(message.clone());
                (vec![Err(message); rows.len()], Vec::new())
            }
            Err(e @ SfError::Network { .. }) => {
                why = Some(e.to_string());
                let text = "No answer came, so this may be saved anyway. Look for it in the org before you load it again.";
                (vec![Err(text.to_owned()); rows.len()], Vec::new())
            }
            // The production lock, a sign-in that's over: this batch never left.
            Err(e) => {
                why = Some(e.to_string());
                break;
            }
        };
        for (i, (row, a)) in rows.iter().zip(answers).enumerate() {
            let (list, first) = match &a {
                Ok(id) => (
                    &mut saved,
                    [id.as_str(), if created[i] { "true" } else { "false" }],
                ),
                Err(e) => (&mut failed, ["", e.as_str()]),
            };
            list.push(with(first, row));
        }
        done += rows.len();
        job.change(|p| {
            p.processed = done;
            p.failed = failed.len();
        });
    }
    let left = l.rows[done..].to_vec();
    let written = [
        (
            "success",
            with(["sf__Id", "sf__Created"], &l.columns),
            saved,
        ),
        ("failed", with(["sf__Id", "sf__Error"], &l.columns), failed),
        ("unprocessed", l.columns.clone(), left),
    ]
    .iter()
    .try_for_each(|(which, columns, rows)| job.files.write(which, columns, rows));
    job.change(|p| {
        p.state = match (&why, p.stop && done < l.rows.len()) {
            (Some(_), _) => "Failed",
            (None, true) => "Aborted",
            (None, false) => "JobComplete",
        };
        p.error = why.or(written.err().map(|e| e.to_string()));
    });
}

/// Only what these options can do: `rule` for objects that have assignment rules.
pub fn check(options: &Options, op: Op, external_id: Option<&str>, rows: usize) -> R<()> {
    let bad = |m: &str| Err(SfError::Invalid(m.into()));
    if let Some(rule) = &options.rule {
        crate::devtools::check_id(rule, "01Q", "assignment rule")?;
    }
    if !matches!(op, Op::Insert | Op::Update | Op::Upsert) {
        return bad("Those options are for saving records, not deleting them.");
    }
    if op == Op::Upsert && external_id.is_none_or(|k| k.eq_ignore_ascii_case("Id")) {
        return bad("With those options, match records by an external ID instead of Id.");
    }
    if rows > MOST {
        return Err(SfError::Invalid(format!(
            "With those options, one load takes up to {MOST} rows. Split the file, or turn them off."
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn strings(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    fn load(op: Op, key: Option<&str>) -> Load {
        Load {
            target: "x".into(),
            api: "services/data/v68.0".into(),
            object: "Lead".into(),
            op,
            external_id: key.map(str::to_owned),
            options: Options {
                rule: Some("01Q5j000000AbCdEAK".into()),
                duplicates: true,
            },
            kinds: strings(&[
                "string",
                "double",
                "boolean",
                "reference",
                "currency",
                "date",
            ]),
            columns: strings(&[
                "Name",
                "Score__c",
                "Hot__c",
                "Owner.Key__c",
                "Big__c",
                "Due__c",
            ]),
            rows: vec![],
        }
    }

    #[test]
    fn writes_a_row_as_a_record() {
        let l = load(Op::Insert, None);
        let row = strings(&["Ana", "2.5", "true", "7", "123456789012345678", "#N/A"]);
        assert_eq!(
            record(&l, &row),
            json!({ "attributes": { "type": "Lead" }, "Name": "Ana", "Score__c": 2.5, "Hot__c": true, "Owner": { "Key__c": "7" }, "Big__c": "123456789012345678", "Due__c": null })
        );
        // An empty cell leaves the field as it is.
        let blank = record(&l, &strings(&["Ana", "", "", "", "", ""]));
        assert_eq!(blank.as_object().unwrap().len(), 2);
    }

    #[test]
    fn asks_for_the_rule_and_for_duplicates() {
        let r = request(&load(Op::Upsert, Some("Key__c")), &[]);
        assert_eq!(
            (r.method.as_str(), r.path.as_str()),
            (
                "PATCH",
                "/services/data/v68.0/composite/sobjects/Lead/Key__c"
            )
        );
        let has = |k: &str, v: &str| r.headers.contains(&(k.to_owned(), v.to_owned()));
        assert!(has("Sforce-Duplicate-Rule-Header", "allowSave=true"));
        assert!(has("Sforce-Auto-Assign", "01Q5j000000AbCdEAK"));
        let mut none = load(Op::Insert, None);
        none.options.rule = None;
        assert!(request(&none, &[])
            .headers
            .contains(&("Sforce-Auto-Assign".into(), "FALSE".into())));
    }

    #[test]
    fn refuses_what_the_options_cannot_do() {
        let o = |rule: Option<&str>| Options {
            rule: rule.map(str::to_owned),
            duplicates: true,
        };
        assert!(check(&o(None), Op::Insert, None, 10).is_ok());
        assert!(check(&o(Some("FALSE\r\nX: y")), Op::Insert, None, 10).is_err());
        assert!(check(&o(None), Op::Delete, None, 10).is_err());
        assert!(check(&o(None), Op::Upsert, Some("Id"), 10).is_err());
        assert!(check(&o(None), Op::Insert, None, MOST + 1).is_err());
    }
}
