//! Moving Tableau Next assets from one org to another: the Tableau Next page.
//!
//! 1. `tableau_check` (only reads): the assets picked in a workspace and the ones
//!    they need (a dashboard's visualizations, their semantic models), which of them
//!    the other org has already, and the Data Cloud fields its models would miss.
//! 2. `tableau_create`, once per asset, models first: adds it to the workspace of the
//!    same name, or, when asked, replaces the other org's version. Assets find each
//!    other by API name, so Ids are left behind.
//!
//! An asset the other org has stays as it is unless the person ticks Update; its
//! version is saved to Downloads first. Assets themselves are never deleted.
//! The page's other tabs (Explore, Numbers, SQL, Backups) are in `tools`.
//! Production orgs, and orgs that can't be checked, ask first (see `guard`).

use crate::backup::{encode, invalid};
use crate::commands::{
    args, cancel, cancellable, download_file_name, get_sf, org_class, AppState, TempFile, R,
};
use crate::dataio::rest_body;
use crate::orginfo::{data_api, known_release};
use crate::release::in_org;
use crate::sf::{self, Sf, SfError};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::task::JoinSet;

pub mod datacloud;
pub mod tools;

const READ: Duration = Duration::from_secs(90);
const WRITE: Duration = Duration::from_secs(180);
/// Assets read at a time. With 8, sf's requests start failing.
const READING: usize = 4;
const MAX_ITEMS: usize = 500;
/// The folder in Downloads for versions that updates replaced.
const KEPT: &str = "mdivo-sf Tableau Next backups";

/// In the order they're created: each needs only the ones before it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Workspace,
    Model,
    Visualization,
    Dashboard,
}

impl Kind {
    fn path(self) -> &'static str {
        match self {
            Kind::Workspace => "tableau/workspaces",
            Kind::Model => "ssot/semantic/models",
            Kind::Visualization => "tableau/visualizations",
            Kind::Dashboard => "tableau/dashboards",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct Asset {
    pub kind: Kind,
    pub name: String,
}

/// An asset's API name, which goes into a web address.
fn check_name(n: &str) -> R<String> {
    if n.starts_with(|c: char| c.is_ascii_alphabetic())
        && n.len() <= 255
        && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
    {
        Ok(n.to_owned())
    } else {
        Err(invalid(format!("“{n}” isn't a valid API name.")))
    }
}

// ---------------------------------------------------------------------------
// The log at the bottom of the page
// ---------------------------------------------------------------------------

/// Where log lines go: the window, once the app has started.
static LOG: OnceLock<Box<dyn Fn(Value) + Send + Sync>> = OnceLock::new();

pub fn log_to(app: AppHandle) {
    let _ = LOG.set(Box::new(move |line| {
        let _ = app.emit("tableau-log", line);
    }));
}

/// One request in the log: `running`, then the same id again with how it ended. It
/// holds the method, path and error, never what was sent or a credential.
struct Logged {
    line: Value,
    started: Instant,
}

impl Logged {
    fn start(org: &str, method: &str, path: &str) -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let line = json!({ "id": id, "org": org, "method": method, "path": path });
        let mut it = Logged {
            line,
            started: Instant::now(),
        };
        it.say("running", None);
        it
    }

    fn say(&mut self, state: &str, error: Option<String>) {
        self.line["state"] = json!(state);
        self.line["error"] = json!(error);
        self.line["ms"] = json!(self.started.elapsed().as_millis() as u64);
        if let Some(log) = LOG.get() {
            log(self.line.clone());
        }
    }
}

/// Dropped before it ended: the person pressed Stop.
impl Drop for Logged {
    fn drop(&mut self) {
        if self.line["state"] == "running" {
            self.say("stopped", None);
        }
    }
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/// One of the two orgs.
#[derive(Clone)]
struct Side {
    sf: Sf,
    target: String,
    /// Where assets are read and written: the newest version both orgs have, when there are two.
    api: String,
    /// The org's own newest version.
    own: String,
    /// Requests go straight to the org, without an sf process for each.
    quick: bool,
}

impl Side {
    async fn new(s: &Sf, target: &str) -> R<Self> {
        let target = sf::check_target(target)?;
        let api = data_api(s, &target).await;
        Ok(Side {
            sf: s.clone(),
            target,
            own: api.clone(),
            api,
            quick: false,
        })
    }

    /// The same org at its own newest version.
    fn newest(&self) -> Side {
        Side {
            api: self.own.clone(),
            ..self.clone()
        }
    }

    /// An asset, and whether it takes a newer version than the two orgs share to read it.
    async fn read(&self, a: &Asset) -> R<(Option<Value>, bool)> {
        let r = self.asset(a).await;
        // An older version can also answer that there's no such thing.
        let unsure = matches!(&r, Ok(None)) || matches!(&r, Err(e) if too_new(e));
        if self.api != self.own && unsure {
            let found = self.newest().asset(a).await?;
            let newer = found.is_some();
            return Ok((found, newer));
        }
        Ok((r?, false))
    }

    /// A GET, or `write` with its method and body, shown in the log.
    async fn send(&self, path: &str, write: Option<(&str, &Value)>) -> R<Value> {
        let mut logged = Logged::start(&self.target, write.map_or("GET", |w| w.0), path);
        let r = self.request(path, write).await;
        match &r {
            Ok(_) => logged.say("ok", None),
            // Looking for something that isn't there is an answer, not a problem.
            Err(e) if write.is_none() && not_there(e) => logged.say("none", None),
            Err(e) => logged.say("failed", Some(e.to_string())),
        }
        r
    }

    async fn request(&self, path: &str, write: Option<(&str, &Value)>) -> R<Value> {
        let path = format!("{}/{path}", self.api);
        if self.quick {
            let request = crate::direct::Request {
                method: write.map_or("GET", |w| w.0).into(),
                path: format!("/{path}"),
                headers: write
                    .map(|_| ("Content-Type".into(), "application/json".into()))
                    .into_iter()
                    .collect(),
                body: write.map(|(_, b)| b.to_string().into_bytes()),
            };
            match crate::direct::call(&self.sf, &self.target, request).await {
                Ok(r) if r.status < 300 => return Ok(r.json()),
                Ok(r) => {
                    let (message, name) =
                        crate::records::http_error(&r.json(), u64::from(r.status));
                    return Err(SfError::Command {
                        message: unescape(&message),
                        name,
                    });
                }
                // No token to use, or a network only sf gets through: sf asks.
                Err(SfError::Invalid(_) | SfError::Network { .. }) => {}
                Err(e) => return Err(e),
            }
        }
        let file = write
            .map(|(_, b)| TempFile::write("tableau", "json", &b.to_string()))
            .transpose()?;
        let mut a = args(&["api", "request", "rest", &path]);
        if let (Some(f), Some((method, _))) = (&file, write) {
            a.extend(args(&["--method", method, "--body"]));
            a.push(format!("@{}", f.arg()));
        }
        a.extend(args(&["--target-org", &self.target, "--json"]));
        let raw = self
            .sf
            .run_raw(&a, if file.is_some() { WRITE } else { READ })
            .await?;
        rest_body(&raw).map_err(|e| match e {
            SfError::Command { message, name } => SfError::Command {
                message: unescape(&message),
                name,
            },
            e => e,
        })
    }

    async fn get(&self, path: &str) -> R<Value> {
        match self.send(path, None).await {
            // The connection dropped; reading again is harmless.
            Err(SfError::Command { message, .. })
                if message.contains("fetch failed") || message.contains("ECANCELED") =>
            {
                self.send(path, None).await
            }
            r => r,
        }
    }

    /// `get`, or None when the org has no such thing.
    async fn find(&self, path: &str) -> R<Option<Value>> {
        match self.get(path).await {
            Ok(v) => Ok(Some(v)),
            Err(e) if not_there(&e) => Ok(None),
            Err(e) => Err(e),
        }
    }

    async fn asset(&self, a: &Asset) -> R<Option<Value>> {
        self.find(&format!("{}/{}", a.kind.path(), a.name)).await
    }

    async fn needed(&self, a: &Asset) -> R<Value> {
        self.asset(a).await?.ok_or_else(|| gone(a))
    }

    async fn write(&self, method: &str, path: &str, body: &Value) -> R<Value> {
        self.send(path, Some((method, body))).await.map_err(|e| match e {
            SfError::Timeout => invalid(
                "Salesforce took too long to answer, so this may be there anyway. Check again before moving more.",
            ),
            e => e,
        })
    }
}

/// Whether an error says the asset was made with a newer version than it's asked for at.
fn too_new(e: &SfError) -> bool {
    const SAID: &str = "DOWNGRADE_VERSION";
    let SfError::Command { message, name } = e else {
        return false;
    };
    message.contains(SAID) || name.as_deref().is_some_and(|n| n.contains(SAID))
}

fn gone(a: &Asset) -> SfError {
    invalid(format!("{} isn't in the source org anymore.", a.name))
}

/// "68.0" of `services/data/v68.0`, as a number to compare.
fn version_of(api: &str) -> f64 {
    let v = api.rsplit('v').next().unwrap_or_default();
    v.parse().unwrap_or_default()
}

/// Has both orgs asked at the older one's version: two versions can describe the
/// same asset in two ways, and the older org can't take the newer way.
fn level(a: &mut Side, b: &mut Side) {
    let older = if version_of(&a.own) <= version_of(&b.own) {
        a.own.clone()
    } else {
        b.own.clone()
    };
    a.api = older.clone();
    b.api = older;
}

/// Whether an error says the thing asked for doesn't exist, as each API puts it.
fn not_there(e: &SfError) -> bool {
    let SfError::Command { message, name } = e else {
        return false;
    };
    matches!(
        name.as_deref(),
        Some("RESOURCE_NOT_FOUND" | "ITEM_NOT_FOUND" | "NOT_FOUND")
    ) || message.starts_with("Semantic object not found")
        || message.contains("valid developerName for a Data Lake Object")
}

/// Runs `f` for each item, a few at a time, and keeps their order. Dropping it
/// stops the ones still running.
async fn each<T, O, F, Fut>(items: Vec<T>, f: F) -> R<Vec<O>>
where
    O: Send + 'static,
    F: Fn(T) -> Fut,
    Fut: Future<Output = R<O>> + Send + 'static,
{
    each_of(READING, items, f).await
}

/// The same, `width` at a time.
async fn each_of<T, O, F, Fut>(width: usize, items: Vec<T>, f: F) -> R<Vec<O>>
where
    O: Send + 'static,
    F: Fn(T) -> Fut,
    Fut: Future<Output = R<O>> + Send + 'static,
{
    let mut out: BTreeMap<usize, O> = BTreeMap::new();
    let mut running = JoinSet::new();
    let mut left = items.into_iter().enumerate();
    loop {
        while running.len() < width {
            let Some((i, item)) = left.next() else { break };
            let work = f(item);
            running.spawn(async move { (i, work.await) });
        }
        let Some(done) = running.join_next().await else {
            break;
        };
        let (i, r) = done.map_err(crate::commands::join_err)?;
        out.insert(i, r?);
    }
    Ok(out.into_values().collect())
}

// ---------------------------------------------------------------------------
// Reading what an asset says
// ---------------------------------------------------------------------------

fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

fn list<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    v.get(k)
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

/// Whether there's anything in it.
fn filled(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::String(s) => !s.is_empty(),
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
        _ => true,
    }
}

/// The APIs answer with HTML-escaped formulas and store what they're sent as it
/// is, so sending one back unchanged breaks it. Some were escaped more than once.
fn unescape(s: &str) -> String {
    let mut s = s.to_owned();
    while ["&quot;", "&#39;", "&apos;", "&lt;", "&gt;", "&amp;"]
        .iter()
        .any(|e| s.contains(e))
    {
        s = s
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&apos;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&");
    }
    s
}

/// The assets this one can't do without.
fn needs(kind: Kind, body: &Value) -> BTreeSet<Asset> {
    let mut out = BTreeSet::new();
    let mut add = |kind, name: &str| {
        if !name.is_empty() {
            let name = name.to_owned();
            out.insert(Asset { kind, name });
        }
    };
    match kind {
        Kind::Visualization => {
            if let Some(d) = body.get("dataSource") {
                if text(d, "type") == "SemanticModel" {
                    add(Kind::Model, text(d, "name"));
                }
            }
        }
        Kind::Dashboard => {
            for w in widgets(body).values() {
                if let Some(s) = w.get("source") {
                    match text(s, "type") {
                        "Visualization" => add(Kind::Visualization, text(s, "name")),
                        "SemanticModel" => add(Kind::Model, text(s, "name")),
                        _ => {}
                    }
                }
                if let Some(m) = w.pointer("/parameters/metricOption") {
                    add(Kind::Model, text(m, "sdmApiName"));
                }
            }
        }
        Kind::Workspace | Kind::Model => {}
    }
    out
}

fn widgets(body: &Value) -> Map<String, Value> {
    body.get("widgets")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default()
}

/// The Data Cloud objects a model reads, as (type, name), and the fields of each.
fn data_objects(model: &Value) -> BTreeMap<(String, String), BTreeSet<String>> {
    let mut out: BTreeMap<_, BTreeSet<String>> = BTreeMap::new();
    let views = list(model, "semanticLogicalViews");
    let all = views.iter().chain(std::iter::once(model));
    for o in all.flat_map(|v| list(v, "semanticDataObjects")) {
        let key = (
            text(o, "dataObjectType").to_owned(),
            text(o, "dataObjectName").to_owned(),
        );
        let fields = ["semanticDimensions", "semanticMeasurements"]
            .iter()
            .flat_map(|k| list(o, k))
            .map(|f| text(f, "dataObjectFieldName"))
            .filter(|f| !f.is_empty())
            .map(str::to_owned);
        out.entry(key).or_default().extend(fields);
    }
    out
}

/// Where an org describes a Data Cloud object; None for a kind OreiOne can't look up.
fn object_path(kind: &str, name: &str) -> Option<String> {
    match kind {
        "Dlo" => Some(format!("ssot/data-lake-objects/{}", encode(name))),
        "Dmo" => Some(format!("ssot/data-model-objects/{}", encode(name))),
        _ => None,
    }
}

/// The field names in the answer from `object_path`.
fn object_fields(body: &Value) -> HashSet<String> {
    let lake = list(body, "dataLakeObjects")
        .iter()
        .flat_map(|o| list(o, "dataLakeFieldInfoRepresentation"));
    lake.chain(list(body, "fields"))
        .map(|f| text(f, "name").to_owned())
        .collect()
}

/// Filled settings that aren't sent and that Salesforce doesn't just work out itself.
/// A newer release can bring some that OreiOne doesn't know yet.
fn left_out(kind: Kind, body: &Value) -> Option<String> {
    let mut known = vec![
        "id",
        "url",
        "createdBy",
        "createdDate",
        "lastModifiedBy",
        "lastModifiedDate",
        "permissions",
    ];
    known.extend_from_slice(match kind {
        Kind::Workspace => return None,
        Kind::Model => &[
            // Has its own message.
            "baseModels",
            "cacheKey",
            // Where the boxes are in Salesforce's diagram.
            "extProperties",
            "isAiDrafted",
            "isEphemeral",
            "isGoalEditingBlocked",
            "isLocked",
            "isPartialSdm",
            "isQueryable",
            "isUpsertable",
            "hasUnmapped",
            "lockedActions",
            "semanticModelInfo",
            "sourceCreation",
            "workspaceId",
        ],
        Kind::Visualization => &["sourceVersion", "targetVersion", "templateSource"],
        // Has its own message.
        Kind::Dashboard => &["customViews"],
    });
    let sent = comparable(kind, body);
    let names: Vec<&str> = body
        .as_object()?
        .iter()
        .filter(|(k, v)| {
            filled(v)
                && **v != Value::Bool(false)
                && !k.ends_with("Url")
                && sent.get(k.as_str()).is_none()
                && !known.contains(&k.as_str())
        })
        .map(|(k, _)| k.as_str())
        .collect();
    (!names.is_empty()).then(|| {
        format!(
            "OreiOne doesn't deploy these settings of it: {}. Set them in the other org yourself.",
            names.join(", ")
        )
    })
}

fn key_names<'a>(v: &'a Value, out: &mut BTreeSet<&'a str>) {
    match v {
        Value::Object(o) => o.iter().filter(|(_, v)| filled(v)).for_each(|(k, v)| {
            out.insert(k);
            key_names(v, out);
        }),
        Value::Array(a) => a.iter().for_each(|v| key_names(v, out)),
        _ => {}
    }
}

/// Settings that are gone when an asset is read at the older version both orgs have:
/// Salesforce leaves them out without a word.
fn lost_to_version(kind: Kind, own: &Value, shared: &Value) -> Option<String> {
    let (own, shared) = (comparable(kind, own), comparable(kind, shared));
    let (mut all, mut kept) = (BTreeSet::new(), BTreeSet::new());
    key_names(&own, &mut all);
    key_names(&shared, &mut kept);
    let lost: Vec<&str> = all.difference(&kept).copied().collect();
    (!lost.is_empty()).then(|| {
        format!(
            "The other org's release doesn't have these settings, so they aren't deployed: {}.",
            lost.join(", ")
        )
    })
}

/// What moving leaves out or can't check.
fn notes(kind: Kind, body: &Value) -> Vec<String> {
    let mut out = Vec::new();
    if kind == Kind::Dashboard {
        let parts: BTreeSet<String> = widgets(body)
            .values()
            .filter(|w| text(w, "type") == "extension")
            .filter_map(|w| w.get("source").map(|s| text(s, "name").to_owned()))
            .collect();
        for p in parts {
            out.push(format!(
                "Uses the component {p}. Deploy it to the other org first."
            ));
        }
        if body.get("customViews").is_some_and(filled) {
            out.push("Its saved views aren't deployed.".into());
        }
    }
    if kind == Kind::Model {
        for (t, n) in data_objects(body).keys() {
            if object_path(t, n).is_none() {
                out.push(format!(
                    "OreiOne couldn't check that the other org has {n}."
                ));
            }
        }
    }
    out
}

// ---------------------------------------------------------------------------
// What gets sent
// ---------------------------------------------------------------------------

/// The keys of `from` that have something in them.
fn pick(from: &Value, keys: &[&str]) -> Map<String, Value> {
    keys.iter()
        .filter_map(|k| {
            let v = from.get(*k).filter(|v| filled(v))?;
            Some(((*k).to_owned(), v.clone()))
        })
        .collect()
}

/// Removes keys at every level. "…Url" keys always go: the APIs refuse them.
fn strip(v: &mut Value, keys: &[&str]) {
    match v {
        Value::Object(o) => {
            o.retain(|k, _| k != "url" && !k.ends_with("Url") && !keys.contains(&k.as_str()));
            o.values_mut().for_each(|v| strip(v, keys));
        }
        Value::Array(a) => a.iter_mut().for_each(|v| strip(v, keys)),
        _ => {}
    }
}

fn unescape_all(v: &mut Value) {
    match v {
        Value::String(s) => *s = unescape(s),
        Value::Object(o) => o.values_mut().for_each(unescape_all),
        Value::Array(a) => a.iter_mut().for_each(unescape_all),
        _ => {}
    }
}

const MODEL_READ_ONLY: &[&str] = &[
    "id",
    "createdBy",
    "createdDate",
    "lastModifiedBy",
    "lastModifiedDate",
    "isQueryable",
    "logicalViewId",
    "overriddenProperties",
    "cacheKey",
    "isGoalEditingBlocked",
];

/// All of a model. Replacing one takes this: what's left out gets deleted.
fn whole_model(source: &Value, workspace_id: &str) -> Value {
    let mut m = source.clone();
    strip(&mut m, MODEL_READ_ONLY);
    unescape_all(&mut m);
    let mut body = pick(
        &m,
        &[
            "apiName",
            "label",
            "description",
            "dataspace",
            "currency",
            "agentEnabled",
            "queryUnrelatedDataObjects",
            "semanticDataObjects",
            "semanticLogicalViews",
            "semanticRelationships",
            "semanticCalculatedDimensions",
            "semanticCalculatedMeasurements",
            "semanticParameters",
            "semanticGroupings",
            "semanticDimensionHierarchies",
            "semanticModelFilters",
            "semanticMetrics",
            "fieldsOverrides",
        ],
    );
    body.insert("workspaceId".into(), json!(workspace_id));
    Value::Object(body)
}

/// A new model, and what to add once it's there: Salesforce doesn't make the row
/// counts itself, and metrics point at the model's fields.
fn new_model(source: &Value, workspace_id: &str) -> (Value, Vec<(&'static str, Value)>) {
    let mut body = whole_model(source, workspace_id);
    let mut later = Vec::new();
    if let Some(Value::Array(all)) = body.get_mut("semanticCalculatedMeasurements") {
        let (system, own): (Vec<_>, Vec<_>) = std::mem::take(all)
            .into_iter()
            .partition(|c| c.get("isSystemDefinition") == Some(&Value::Bool(true)));
        *all = own;
        later.extend(system.into_iter().map(|c| ("calculated-measurements", c)));
    }
    let metrics = body
        .as_object_mut()
        .and_then(|b| b.remove("semanticMetrics"));
    if let Some(Value::Array(all)) = metrics {
        later.extend(all.into_iter().map(|c| ("metrics", c)));
    }
    (body, later)
}

fn visualization_body(source: &Value, workspace: &str) -> Value {
    let mut v = source.clone();
    strip(&mut v, &[]);
    if let Some(Value::Object(fields)) = v.get_mut("fields") {
        for f in fields.values_mut() {
            strip(f, &["id"]);
            if let Some(Value::String(e)) = f.pointer_mut("/adHocCalc/expression") {
                *e = unescape(e);
            }
        }
    }
    let mut body = pick(
        &v,
        &[
            "name",
            "label",
            "description",
            "fields",
            "visualSpecification",
        ],
    );
    // Required, even when empty.
    let interactions = v.get("interactions").cloned().unwrap_or(json!([]));
    body.insert("interactions".into(), interactions);
    if let Some(d) = v.get("dataSource") {
        body.insert("dataSource".into(), pick(d, &["name", "type"]).into());
    }
    if let Some(w) = v.get("view") {
        let view = pick(w, &["label", "name", "viewSpecification"]);
        body.insert("view".into(), view.into());
    }
    body.insert("workspace".into(), json!({ "name": workspace }));
    Value::Object(body)
}

/// `models`: the other org's Id of each model that a metric names by Id.
fn dashboard_body(source: &Value, workspace: &str, models: &BTreeMap<String, String>) -> Value {
    let mut body = pick(
        source,
        &["name", "label", "description", "style", "customConfig"],
    );
    let mut layouts = source.get("layouts").cloned().unwrap_or(json!([]));
    strip(&mut layouts, &["id"]);
    body.insert("layouts".into(), layouts);
    let mut all = widgets(source);
    for w in all.values_mut() {
        let extension = text(w, "type") == "extension";
        let Some(o) = w.as_object_mut() else { continue };
        o.remove("id");
        o.remove("status");
        if let Some(Value::Object(s)) = o.get_mut("source") {
            // Only extensions say what their source is.
            s.retain(|k, _| {
                !matches!(k.as_str(), "id" | "label" | "url") && (extension || k != "type")
            });
        }
        if let Some(Value::Object(m)) = w.pointer_mut("/parameters/metricOption") {
            let id = m
                .get("sdmApiName")
                .and_then(Value::as_str)
                .and_then(|n| models.get(n));
            match id {
                Some(id) => m.insert("sdmId".into(), json!(id)),
                None => m.remove("sdmId"),
            };
        }
    }
    body.insert("widgets".into(), all.into());
    body.insert("workspaceIdOrApiName".into(), json!(workspace));
    Value::Object(body)
}

// ---------------------------------------------------------------------------
// Comparing the two orgs' versions
// ---------------------------------------------------------------------------

/// What updating would do to the other org's version, by name.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Changes {
    pub added: Vec<String>,
    pub changed: Vec<String>,
    /// Only the other org has these.
    pub removed: Vec<String>,
}

/// Puts named things in lists in one order: the orgs list them as they like.
fn in_order(v: &mut Value) {
    match v {
        Value::Object(o) => o.values_mut().for_each(in_order),
        Value::Array(a) => {
            a.iter_mut().for_each(in_order);
            if a.iter().all(|x| x.get("apiName").is_some()) {
                a.sort_by(|x, y| text(x, "apiName").cmp(text(y, "apiName")));
            }
        }
        _ => {}
    }
}

/// An asset as it would be sent, without what differs between any two orgs.
fn comparable(kind: Kind, body: &Value) -> Value {
    let mut v = match kind {
        Kind::Workspace => Value::Null,
        Kind::Model => whole_model(body, ""),
        Kind::Visualization => visualization_body(body, ""),
        Kind::Dashboard => dashboard_body(body, "", &BTreeMap::new()),
    };
    in_order(&mut v);
    v
}

/// The parts of an asset that have a name, from `comparable`.
fn parts(kind: Kind, v: &Value) -> BTreeMap<String, Value> {
    let mut out = BTreeMap::new();
    let mut add = |name: &str, v: &Value| {
        out.insert(name.to_owned(), v.clone());
    };
    match kind {
        Kind::Workspace => {}
        Kind::Model => {
            for k in [
                "semanticCalculatedDimensions",
                "semanticCalculatedMeasurements",
                "semanticMetrics",
                "semanticParameters",
                "semanticRelationships",
            ] {
                list(v, k).iter().for_each(|x| add(text(x, "apiName"), x));
            }
            let views = list(v, "semanticLogicalViews");
            for view in views {
                let mut own = view.clone();
                if let Some(o) = own.as_object_mut() {
                    o.remove("semanticDataObjects");
                }
                add(text(view, "apiName"), &own);
            }
            for o in views
                .iter()
                .chain(std::iter::once(v))
                .flat_map(|x| list(x, "semanticDataObjects"))
            {
                let object = text(o, "apiName");
                add(object, &json!(text(o, "dataObjectName")));
                for f in list(o, "semanticDimensions")
                    .iter()
                    .chain(list(o, "semanticMeasurements"))
                {
                    add(&format!("{object}.{}", text(f, "apiName")), f);
                }
            }
        }
        Kind::Visualization | Kind::Dashboard => {
            let key = if kind == Kind::Dashboard {
                "widgets"
            } else {
                "fields"
            };
            for (name, x) in v.get(key).and_then(Value::as_object).into_iter().flatten() {
                let label = ["label", "fieldName"]
                    .iter()
                    .map(|k| text(x, k))
                    .find(|l| !l.is_empty());
                match label {
                    Some(l) => add(&format!("{l} ({name})"), x),
                    None => add(name, x),
                }
            }
        }
    }
    out
}

/// What replacing `there` with `source` would change, or None when they're alike.
fn changes(kind: Kind, source: &Value, there: &Value) -> Option<Changes> {
    let (new, old) = (comparable(kind, source), comparable(kind, there));
    if new == old {
        return None;
    }
    let (a, b) = (parts(kind, &new), parts(kind, &old));
    let mut out = Changes::default();
    for (name, v) in &a {
        match b.get(name) {
            None => out.added.push(name.clone()),
            Some(o) if o != v => out.changed.push(name.clone()),
            Some(_) => {}
        }
    }
    out.removed = b.into_keys().filter(|n| !a.contains_key(n)).collect();
    if out == Changes::default() {
        out.changed.push("name, layout or formatting".into());
    }
    Some(out)
}

/// One named part that differs. `before` is the other org's.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PartDiff {
    pub name: String,
    pub before: Option<Value>,
    pub after: Option<Value>,
}

/// What's left of an asset without its named parts: its layout, filters and formatting.
fn rest(kind: Kind, v: &Value) -> Value {
    let mut v = v.clone();
    if let Some(o) = v.as_object_mut() {
        o.retain(|k, _| match kind {
            Kind::Model => !k.starts_with("semantic") || k == "semanticModelFilters",
            Kind::Dashboard => k != "widgets",
            _ => k != "fields",
        });
    }
    v
}

/// Each part that updating would add, change or remove, with both versions.
fn part_diffs(kind: Kind, source: &Value, there: Option<&Value>) -> Vec<PartDiff> {
    let new = comparable(kind, source);
    let old = there.map(|t| comparable(kind, t)).unwrap_or(json!({}));
    let (mut a, mut b) = (parts(kind, &new), parts(kind, &old));
    if there.is_some() {
        let name = "Layout, filters and formatting";
        a.insert(name.into(), rest(kind, &new));
        b.insert(name.into(), rest(kind, &old));
    }
    let names: BTreeSet<String> = a.keys().chain(b.keys()).cloned().collect();
    names
        .into_iter()
        .filter_map(|name| {
            let (after, before) = (a.remove(&name), b.remove(&name));
            (after != before).then_some(PartDiff {
                name,
                before,
                after,
            })
        })
        .collect()
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

const PAGE: usize = 200;

/// A whole list. Salesforce gives 100 when not asked for more, and doesn't say that there are more.
async fn whole_list(side: &Side, path: &str, key: &str) -> R<Value> {
    let mut rows: Vec<Value> = Vec::new();
    loop {
        let at = rows.len();
        let body = side
            .get(&format!("{path}?limit={PAGE}&offset={at}"))
            .await?;
        rows.extend_from_slice(list(&body, key));
        if rows.len() < at + PAGE {
            return Ok(json!({ key: rows }));
        }
    }
}

/// What's in a workspace, with the data objects.
async fn workspace_assets(side: &Side, workspace: &str) -> R<Value> {
    let path = format!("tableau/workspaces/{workspace}/assets");
    whole_list(side, &path, "workspaceAssets").await
}

async fn read_workspaces(side: &Side) -> R<Vec<Value>> {
    let body = whole_list(side, "tableau/workspaces", "workspaces").await?;
    Ok(list(&body, "workspaces")
        .iter()
        .map(|w| {
            json!({
                "name": text(w, "name"),
                "label": text(w, "label"),
                "assets": w.get("assetsCount").and_then(Value::as_u64),
            })
        })
        .collect())
}

/// The org's Salesforce release: `version` ("68.0") and `label` ("Winter '27"),
/// each null when it can't be read.
#[tauri::command]
pub async fn tableau_release(state: State<'_, AppState>, target: String) -> R<Value> {
    let target = sf::check_target(&target)?;
    let r = known_release(&get_sf(&state).await?, &target).await;
    Ok(json!({ "version": r.get("version"), "label": r.get("label") }))
}

/// The org's Tableau Next workspaces.
#[tauri::command]
pub async fn tableau_workspaces(state: State<'_, AppState>, target: String) -> R<Vec<Value>> {
    let s = get_sf(&state).await?;
    read_workspaces(&Side::new(&s, &target).await?).await
}

/// A workspace's models, visualizations and dashboards.
fn assets_of(body: &Value) -> Vec<Value> {
    list(body, "workspaceAssets")
        .iter()
        .filter_map(|a| {
            let kind = match text(a, "assetType") {
                "SemanticModel" => Kind::Model,
                "AnalyticsVisualization" => Kind::Visualization,
                "AnalyticsDashboard" => Kind::Dashboard,
                _ => return None,
            };
            Some(json!({ "kind": kind, "name": text(a, "name"), "label": text(a, "label") }))
        })
        .collect()
}

#[tauri::command]
pub async fn tableau_assets(
    state: State<'_, AppState>,
    target: String,
    workspace: String,
) -> R<Value> {
    let w = check_name(&workspace)?;
    let s = get_sf(&state).await?;
    let side = Side::new(&s, &target).await?;
    let body = workspace_assets(&side, &w).await?;
    // `listed` counts the data objects too, to compare with the workspace's own count.
    Ok(json!({ "assets": assets_of(&body), "listed": list(&body, "workspaceAssets").len() }))
}

#[derive(Debug, Clone, Deserialize)]
pub struct CheckInput {
    pub from: String,
    pub to: String,
    pub workspace: String,
    pub items: Vec<Asset>,
}

/// Fields of one Data Cloud object that the other org doesn't have.
#[derive(Debug, Clone, Serialize)]
pub struct Missing {
    pub object: String,
    /// None when the object itself isn't there.
    pub fields: Option<Vec<String>>,
}

/// When an asset was last changed, and by whom.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Edit {
    pub at: String,
    pub by: Option<String>,
}

fn edit(body: &Value) -> Option<Edit> {
    let at = Some(text(body, "lastModifiedDate")).filter(|a| !a.is_empty())?;
    let by = body.get("lastModifiedBy")?;
    // Models give only the person's Id; `name_people` looks it up.
    let by = by.as_str().or_else(|| by.get("name")?.as_str());
    Some(Edit {
        at: at.into(),
        by: by.map(unescape),
    })
}

fn is_user_id(s: &str) -> bool {
    s.len() == 18 && s.starts_with("005") && s.chars().all(|c| c.is_ascii_alphanumeric())
}

/// Puts names where there are only Ids. Someone who can't be read stays unnamed.
async fn name_people(side: &Side, edits: Vec<&mut Edit>) -> R<()> {
    let id = |e: &Edit| e.by.clone().filter(|b| is_user_id(b));
    let ids: BTreeSet<String> = edits.iter().filter_map(|e| id(e)).collect();
    let names: BTreeMap<String, Option<String>> = each(ids.into_iter().collect(), |id| {
        let side = side.newest();
        async move {
            let user = side.get(&format!("sobjects/User/{id}?fields=Name")).await;
            let name = user.ok().map(|u| text(&u, "Name").to_owned());
            Ok((id, name.filter(|n| !n.is_empty())))
        }
    })
    .await?
    .into_iter()
    .collect();
    for e in edits {
        if let Some(id) = id(e) {
            e.by = names.get(&id).cloned().flatten();
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
pub struct Planned {
    #[serde(flatten)]
    pub asset: Asset,
    pub label: String,
    /// Whether the person picked it, rather than another asset needing it.
    pub picked: bool,
    /// new, same (in both orgs), changed or blocked.
    pub state: &'static str,
    /// Whether the other org has it, in some version.
    pub exists: bool,
    /// What updating it would do, when it's there and differs.
    pub changes: Option<Changes>,
    /// Its last change in the source org.
    pub edited: Option<Edit>,
    /// Its last change in the other org.
    #[serde(rename = "editedThere")]
    pub edited_there: Option<Edit>,
    pub why: Option<String>,
    pub needs: BTreeSet<Asset>,
    pub missing: Vec<Missing>,
    pub notes: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub workspace_exists: bool,
    /// In the order to create them.
    pub items: Vec<Planned>,
}

/// Blocks what can't be created: a model with fields missing, and whatever needs it.
fn block(items: &mut [Planned]) {
    items.sort_by(|a, b| a.asset.cmp(&b.asset));
    let mut stuck: BTreeMap<Asset, String> = BTreeMap::new();
    for i in items.iter_mut().filter(|i| i.state != "same") {
        if i.why.is_none() && !i.missing.is_empty() {
            i.why = Some("The other org doesn't have all the Data Cloud fields it uses.".into());
        }
        // What's there already has all it needs, in some version.
        if i.why.is_none() && !i.exists {
            let label = i.needs.iter().find_map(|n| stuck.get(n));
            i.why = label.map(|l| format!("It needs {l}, which can't be deployed."));
        }
        if i.why.is_some() {
            i.state = "blocked";
            if !i.exists {
                stuck.insert(i.asset.clone(), i.label.clone());
            }
        }
    }
}

/// Both orgs, once it's sure they are two.
async fn sides(state: &AppState, from: &str, to: &str) -> R<(Side, Side)> {
    let s = get_sf(state).await?;
    let (from, to) = (sf::check_target(from)?, sf::check_target(to)?);
    let (a, b) = (
        org_class(state, &s, &from).await.map_err(in_org(&from))?,
        org_class(state, &s, &to).await.map_err(in_org(&to))?,
    );
    if from == to || (a.org_id.is_some() && a.org_id == b.org_id) {
        return Err(invalid("Both connections are the same org. Pick another."));
    }
    let one = async |target: &str| Side::new(&s, target).await.map_err(in_org(target));
    let (mut from, mut to) = tokio::try_join!(one(&from), one(&to))?;
    level(&mut from, &mut to);
    Ok((from, to))
}

pub(crate) async fn check(state: &AppState, input: CheckInput) -> R<Plan> {
    let workspace = check_name(&input.workspace)?;
    if input.items.is_empty() || input.items.len() > MAX_ITEMS {
        return Err(invalid(format!("Pick 1 to {MAX_ITEMS} assets to deploy.")));
    }
    for i in &input.items {
        check_name(&i.name)?;
        if i.kind == Kind::Workspace {
            return Err(invalid("Pick assets, not a workspace."));
        }
    }
    let (from, to) = sides(state, &input.from, &input.to).await?;
    // Also says so when the other org has no Tableau Next.
    let workspace_exists = read_workspaces(&to.newest())
        .await?
        .iter()
        .any(|w| text(w, "name").eq_ignore_ascii_case(&workspace));

    let picked: BTreeSet<Asset> = input.items.into_iter().collect();
    let mut seen = picked.clone();
    let mut wave: Vec<Asset> = picked.iter().cloned().collect();
    let mut items: Vec<Planned> = Vec::new();
    let mut models: Vec<(usize, Value)> = Vec::new();
    while !wave.is_empty() {
        let found = each(wave, |a| {
            let (from, to) = (from.clone(), to.clone());
            async move {
                let ((body, newer), there) = tokio::try_join!(from.read(&a), to.read(&a))?;
                let body = body.ok_or_else(|| gone(&a))?;
                let mut left = left_out(a.kind, &body);
                if from.api != from.own && !newer {
                    let own = from.newest().needed(&a).await?;
                    left = left_out(a.kind, &own)
                        .into_iter()
                        .chain(lost_to_version(a.kind, &own, &body))
                        .reduce(|a, b| format!("{a} {b}"));
                }
                Ok((body, newer, left, there, a))
            }
        })
        .await?;
        wave = Vec::new();
        for (body, newer, left, (there, newer_there), asset) in found {
            let needs = needs(asset.kind, &body);
            for n in &needs {
                check_name(&n.name)?;
                if seen.insert(n.clone()) {
                    wave.push(n.clone());
                }
            }
            let changes = there.as_ref().and_then(|t| changes(asset.kind, &body, t));
            let state = match (&there, &changes) {
                (None, _) => "new",
                // Read at two versions, so being alike says little.
                (Some(_), None) if newer => "changed",
                (Some(_), Some(_)) => "changed",
                (Some(_), None) => "same",
            };
            let extends = state != "same" && body.get("baseModels").is_some_and(filled);
            items.push(Planned {
                label: unescape(text(&body, "label")),
                picked: picked.contains(&asset),
                state,
                exists: there.is_some(),
                changes,
                edited: edit(&body),
                edited_there: there.as_ref().and_then(edit),
                why: if newer {
                    Some("It needs a newer Salesforce release than the other org has.".into())
                } else {
                    extends.then(|| {
                        "It extends another model, which OreiOne can't deploy yet.".into()
                    })
                },
                needs,
                missing: Vec::new(),
                notes: if state == "same" {
                    Vec::new()
                } else {
                    notes(asset.kind, &body)
                }
                .into_iter()
                .chain(left)
                .chain((newer_there && state != "same").then(|| {
                    "The other org's version was made with a newer Salesforce release. Updating replaces it with an older one.".into()
                }))
                .collect(),
                asset: asset.clone(),
            });
            if state != "same" && asset.kind == Kind::Model {
                models.push((items.len() - 1, body));
            }
        }
    }

    // The Data Cloud objects of the models to send, each looked up once.
    let wanted: Vec<_> = models.iter().map(|(i, m)| (*i, data_objects(m))).collect();
    let objects: BTreeSet<(String, String)> =
        wanted.iter().flat_map(|(_, o)| o.keys().cloned()).collect();
    let known: BTreeMap<(String, String), Option<HashSet<String>>> = each(
        objects
            .into_iter()
            .filter_map(|k| object_path(&k.0, &k.1).map(|p| (k, p)))
            .collect(),
        |(k, p)| {
            let to = to.newest();
            async move { Ok((k, to.find(&p).await?.map(|b| object_fields(&b)))) }
        },
    )
    .await?
    .into_iter()
    .collect();
    for (i, objects) in wanted {
        for (key, fields) in objects {
            let gone = match known.get(&key) {
                None => continue,
                Some(None) => None,
                Some(Some(has)) => {
                    let gone: Vec<String> =
                        fields.into_iter().filter(|f| !has.contains(f)).collect();
                    if gone.is_empty() {
                        continue;
                    }
                    Some(gone)
                }
            };
            items[i].missing.push(Missing {
                object: key.1,
                fields: gone,
            });
        }
    }
    // Only where it matters who: a version that would be replaced.
    let (mut ours, mut theirs) = (Vec::new(), Vec::new());
    for i in items.iter_mut().filter(|i| i.state == "changed") {
        ours.extend(i.edited.as_mut());
        theirs.extend(i.edited_there.as_mut());
    }
    tokio::try_join!(name_people(&from, ours), name_people(&to, theirs))?;
    block(&mut items);
    Ok(Plan {
        workspace_exists,
        items,
    })
}

/// Says what moving would do. Only reads, from both orgs.
#[tauri::command]
pub async fn tableau_check(state: State<'_, AppState>, input: CheckInput) -> R<Plan> {
    cancellable(&state.tableau_cancel, check(&state, input)).await
}

#[tauri::command]
pub fn tableau_check_stop(state: State<'_, AppState>) -> R<()> {
    cancel(&state.tableau_cancel)
}

#[derive(Debug, Clone, Deserialize)]
pub struct CompareInput {
    pub from: String,
    pub to: String,
    pub asset: Asset,
}

async fn compare(state: &AppState, input: CompareInput) -> R<Vec<PartDiff>> {
    check_name(&input.asset.name)?;
    let (from, to) = sides(state, &input.from, &input.to).await?;
    let ((source, _), (there, _)) =
        tokio::try_join!(from.read(&input.asset), to.read(&input.asset))?;
    let source = source.ok_or_else(|| gone(&input.asset))?;
    Ok(part_diffs(input.asset.kind, &source, there.as_ref()))
}

/// Both orgs' versions of what differs in one asset. Only reads.
#[tauri::command]
pub async fn tableau_compare(state: State<'_, AppState>, input: CompareInput) -> R<Vec<PartDiff>> {
    compare(&state, input).await
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateInput {
    pub from: String,
    pub to: String,
    pub workspace: String,
    pub asset: Asset,
    /// Replace the other org's version. For the workspace: only ask about
    /// production, since its assets are all there.
    #[serde(default)]
    pub update: bool,
    #[serde(default)]
    pub confirmed: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Created {
    /// created, updated, or exists when it was there already and nothing was done.
    pub state: &'static str,
    /// Parts of it that Salesforce refused.
    pub problems: Vec<String>,
    /// The saved version it replaced, by its path in the backups folder.
    pub kept: Option<String>,
}

/// Marks a saved version with what it is and the org it's from, for Backups.
const MARK: &str = "mdivoSf";

fn marked(asset: &Asset, org_id: Option<&str>, body: &Value) -> Value {
    let mut out = body.clone();
    if let Some(o) = out.as_object_mut() {
        o.insert(MARK.into(), json!({ "kind": asset.kind, "org": org_id }));
    }
    out
}

/// Saves the org's version before it's replaced.
fn keep(to: Saved, target: &str, asset: &Asset, body: &Value) -> R<String> {
    let failed = |e: std::io::Error| {
        invalid(format!(
            "Couldn't save the org's version first, so nothing was changed: {e}"
        ))
    };
    let (folder, name) = (to.folder, &asset.name);
    let body = marked(asset, to.org_id, body);
    std::fs::create_dir_all(folder).map_err(failed)?;
    let time = chrono::Local::now().format("%Y-%m-%d %H.%M.%S");
    let file = download_file_name(&format!("{time} {name} {target}"), "json", 1);
    std::fs::write(folder.join(&file), format!("{body:#}")).map_err(failed)?;
    Ok(file)
}

/// The dashboard's widgets that Salesforce couldn't make sense of.
fn broken_widgets(dashboard: &Value) -> Vec<String> {
    let mut out = Vec::new();
    for (name, w) in widgets(dashboard) {
        let status = text(&w, "status");
        if !status.is_empty() && status != "Ok" {
            let label = Some(text(&w, "label")).filter(|l| !l.is_empty());
            out.push(format!(
                "{}: Salesforce says {status}.",
                label.unwrap_or(&name)
            ));
        }
    }
    out
}

/// `kept`: the folder for versions that get replaced.
pub(crate) async fn create(state: &AppState, input: CreateInput, kept: &Path) -> R<Created> {
    let workspace = check_name(&input.workspace)?;
    let asset = input.asset;
    check_name(&asset.name)?;
    if asset.kind == Kind::Workspace && asset.name != workspace {
        return Err(invalid("Pick the workspace again."));
    }
    let (from, to) = sides(state, &input.from, &input.to).await?;
    let org = org_class(state, &to.sf, &to.target).await?;
    if !org.allows(&to.target, input.confirmed.as_deref()) {
        let confirm = org.key(&to.target);
        return Err(SfError::Production { org, confirm });
    }
    let exists = || {
        Ok(Created {
            state: "exists",
            problems: Vec::new(),
            kept: None,
        })
    };
    if asset.kind == Kind::Workspace && input.update {
        return exists();
    }
    // Looked up again right before, so nothing is replaced without being asked to.
    // At its own version, so what's saved is all of it.
    let there = to.newest().asset(&asset).await?;
    let there = match (there, input.update) {
        (Some(_), false) => return exists(),
        (None, true) => {
            return Err(invalid(format!(
                "{} isn't in the other org anymore. Check again.",
                asset.name
            )))
        }
        (there, _) => there,
    };
    let source = match from.read(&asset).await? {
        (Some(_), true) => {
            return Err(invalid(format!(
                "{} needs a newer Salesforce release than the other org has.",
                asset.name
            )))
        }
        (source, _) => source.ok_or_else(|| gone(&asset))?,
    };
    let saved = Saved {
        folder: kept,
        org_id: org.org_id.as_deref(),
    };
    place(
        &to,
        &asset,
        &source,
        there.as_ref(),
        Home::Named(&workspace),
        saved,
    )
    .await
}

/// Where a new asset goes. A model needs the workspace's Id, which is looked up
/// when only the name is known.
#[derive(Clone, Copy)]
enum Home<'a> {
    Named(&'a str),
    /// A model's saved version knows it.
    Id(&'a str),
}

/// Where replaced versions go, and the org they came from.
#[derive(Clone, Copy)]
struct Saved<'a> {
    folder: &'a Path,
    org_id: Option<&'a str>,
}

/// Creates `source` in `to`, or replaces `there` with it after saving that.
async fn place(
    to: &Side,
    asset: &Asset,
    source: &Value,
    there: Option<&Value>,
    home: Home<'_>,
    saved: Saved<'_>,
) -> R<Created> {
    let (Home::Named(workspace) | Home::Id(workspace)) = home;
    let path = asset.kind.path();
    let own = to.newest();
    let mut later = Vec::new();
    let mut kept = None;
    // An updated asset stays in the workspace it's in.
    let body = match asset.kind {
        Kind::Workspace => pick(source, &["name", "label", "description"]).into(),
        Kind::Model => match there {
            Some(t) => whole_model(source, text(t, "workspaceId")),
            None => {
                let id = match home {
                    Home::Id(id) => id.to_owned(),
                    Home::Named(name) => {
                        let kind = Kind::Workspace;
                        let name = name.to_owned();
                        let w = own.asset(&Asset { kind, name }).await?.ok_or_else(|| {
                            invalid(format!("{} doesn't have the workspace yet.", to.target))
                        })?;
                        text(&w, "id").to_owned()
                    }
                };
                let (body, rest) = new_model(source, &id);
                later = rest;
                body
            }
        },
        Kind::Visualization => {
            let home = there.and_then(|t| t.get("workspace"));
            visualization_body(source, home.map_or(workspace, |w| text(w, "name")))
        }
        Kind::Dashboard => {
            let named: BTreeSet<String> = widgets(source)
                .values()
                .filter_map(|w| w.pointer("/parameters/metricOption"))
                .map(|m| check_name(text(m, "sdmApiName")))
                .collect::<R<_>>()?;
            let mut ids = BTreeMap::new();
            for name in named {
                let kind = Kind::Model;
                let model = Asset { kind, name };
                if let Some(found) = own.asset(&model).await? {
                    ids.insert(model.name, text(&found, "id").to_owned());
                }
            }
            let home = there.map(|t| text(t, "workspaceIdOrApiName"));
            dashboard_body(source, home.unwrap_or(workspace), &ids)
        }
    };
    let made = match there {
        None => to.write("POST", path, &body).await?,
        Some(t) => {
            let mut body = body;
            // Left out, it would keep the one it has.
            if body.get("description").is_none() && t.get("description").is_some_and(filled) {
                body["description"] = json!("");
            }
            kept = Some(keep(saved, &to.target, asset, t)?);
            // Models have no PATCH for their fields; the others have no PUT.
            let method = if asset.kind == Kind::Model {
                "PUT"
            } else {
                "PATCH"
            };
            to.write(method, &format!("{path}/{}", asset.name), &body)
                .await?
        }
    };
    let mut problems = Vec::new();
    for (part, body) in later {
        let at = format!("{path}/{}/{part}", asset.name);
        if let Err(e) = to.write("POST", &at, &body).await {
            problems.push(format!("{}: {e}", text(&body, "label")));
        }
    }
    if asset.kind == Kind::Dashboard {
        problems = broken_widgets(&made);
    }
    let state = if there.is_some() {
        "updated"
    } else {
        "created"
    };
    Ok(Created {
        state,
        problems,
        kept,
    })
}

/// Adds or updates one asset, or adds the workspace, in the other org. Production
/// asks first.
#[tauri::command]
pub async fn tableau_create(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateInput,
) -> R<Created> {
    create(&state, input, &kept(&app)?).await
}

fn kept(app: &AppHandle) -> R<PathBuf> {
    app.path()
        .download_dir()
        .map(|d| d.join(KEPT))
        .map_err(|e| invalid(format!("Couldn't find the Downloads folder: {e}")))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::settings::Settings;

    pub(super) const UAT: &str = "ann@acme.example.uat";
    pub(super) const DEV: &str = "ann@acme.example.dev";
    pub(super) const PROD: &str = "ann@acme.example";

    fn model() -> Value {
        let object = json!({
            "apiName": "Orders", "id": "1DO1", "dataObjectName": "Order_Home__dll", "dataObjectType": "Dlo",
            "semanticDimensionsUrl": "/x", "shouldIncludeAllFields": true,
            "semanticDimensions": [{"apiName": "Name_1", "dataObjectFieldName": "Name__c", "id": "1DO2"}],
            "semanticMeasurements": [{"apiName": "Total", "dataObjectFieldName": "Total__c", "createdBy": "005"}],
        });
        json!({
            "apiName": "Sales_Model", "label": "Sales &amp; Orders", "id": "2SM1", "workspaceId": "1Dy1",
            "createdBy": "005", "cacheKey": "/x", "dataspace": "default", "baseModels": [],
            "semanticDataObjects": [object],
            "semanticLogicalViews": [{"apiName": "Lv", "semanticDataObjects": [{
                "apiName": "Ledger", "logicalViewId": "1DO3", "dataObjectName": "ssot__Ledger__dlm", "dataObjectType": "Dmo",
                "semanticDimensions": [{"apiName": "Id_1", "dataObjectFieldName": "ssot__Id__c"}],
            }]}],
            "semanticCalculatedMeasurements": [
                {"apiName": "Won_clc", "expression": "SUM(IF [Lv].[Stage] = &amp;quot;Won&amp;quot; THEN 1 END)", "id": "1DO4"},
                {"apiName": "Lv_rowCount", "label": "Lv (count)", "expression": "count([Lv])", "isSystemDefinition": true},
            ],
            "semanticMetrics": [{"apiName": "Won_mtc", "label": "Won", "id": "1DO5", "isGoalEditingBlocked": false}],
        })
    }

    fn visualization() -> Value {
        json!({
            "name": "Won_Deals", "label": "Won Deals", "id": "1AK1", "url": "/x", "permissions": {"edit": true},
            "dataSource": {"id": "2SM1", "name": "Sales_Model", "type": "SemanticModel", "url": "/x"},
            "workspace": {"id": "1Dy1", "name": "Sales"}, "interactions": [], "sourceVersion": "68",
            "fields": {"F1": {"id": "1Hb1", "fieldName": "", "adHocCalc": {"expression": "IFNULL([Lv].[Name], &quot;&quot;)"}}},
            "visualSpecification": {"rows": ["F1"]},
            "view": {"id": "1", "isOriginal": true, "name": "v", "label": "v", "viewSpecification": {"filter": {"filters": []}}},
        })
    }

    fn dashboard() -> Value {
        json!({
            "name": "Sales_Dashboard", "label": "Sales", "id": "0Tr1", "url": "/x", "customViews": [], "workspaceIdOrApiName": "Sales",
            "layouts": [{"id": "0Wn1", "name": "default", "pages": [{"id": "0Wp1", "name": "p", "widgets": [{"id": "0Wd1", "name": "viz"}]}]}],
            "widgets": {
                "viz": {"id": "0Wd1", "type": "visualization", "status": "Ok", "source": {"id": "1AK1", "label": "Won", "name": "Won_Deals", "type": "Visualization"}},
                "kpi": {"id": "0Wd2", "type": "metric", "source": {"name": "Won_mtc"}, "parameters": {"metricOption": {"sdmApiName": "Sales_Model", "sdmId": "2SM1"}}},
                "ext": {"id": "0Wd3", "type": "extension", "source": {"id": "0Rb1", "name": "c:exportButton", "namespace": "c", "type": "LightningWebComponent"}},
            },
        })
    }

    pub(super) struct Pretend {
        pub(super) dir: PathBuf,
        pub(super) state: AppState,
    }

    impl Pretend {
        /// UAT has a dashboard; the others have only the Data Cloud objects.
        pub(super) fn new(name: &str, change: impl FnOnce(&mut Value)) -> Self {
            use std::os::unix::fs::PermissionsExt;
            let dir = std::env::temp_dir()
                .join(format!("mdivo-sf-tableau-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            let lake = json!({"dataLakeObjects": [{"dataLakeFieldInfoRepresentation": [{"name": "Name__c"}, {"name": "Total__c"}]}]});
            let data = json!({
                "ssot/data-lake-objects/Order_Home__dll": lake,
                "ssot/data-model-objects/ssot__Ledger__dlm": {"fields": [{"name": "ssot__Id__c"}]},
            });
            let mut orgs = json!({
                UAT: {"id": "00D000000000001AAA", "sandbox": true, "has": {
                    "tableau/workspaces/Sales": {"id": "1Dy1", "name": "Sales", "label": "Sales", "url": "/x"},
                    "tableau/workspaces/Sales/assets": {"workspaceAssets": [
                        {"assetType": "SemanticModel", "name": "Sales_Model", "label": "Sales"},
                        {"assetType": "AnalyticsVisualization", "name": "Won_Deals", "label": "Won"},
                        {"assetType": "AnalyticsDashboard", "name": "Sales_Dashboard", "label": "Sales"},
                    ]},
                    "ssot/semantic/models/Sales_Model": model(),
                    "tableau/visualizations/Won_Deals": visualization(),
                    "tableau/dashboards/Sales_Dashboard": dashboard(),
                }},
                DEV: {"id": "00D000000000002AAA", "sandbox": true, "has": data},
                PROD: {"id": "00D000000000003AAA", "sandbox": false, "has": data},
            });
            change(&mut orgs);
            std::fs::write(dir.join("orgs.json"), orgs.to_string()).unwrap();
            let script =
                Path::new(env!("CARGO_MANIFEST_DIR")).join("src/testdata/fake-tableau.mjs");
            let sf = dir.join("sf");
            let text = format!(
                "#!/bin/sh\nexec node '{}' '{}' \"$@\"\n",
                script.display(),
                dir.display()
            );
            std::fs::write(&sf, text).unwrap();
            std::fs::set_permissions(&sf, std::fs::Permissions::from_mode(0o755)).unwrap();
            let settings = Settings {
                sf_path: Some(sf.to_string_lossy().into_owned()),
                ..Settings::default()
            };
            let state = AppState::new(dir.join("app"), settings);
            Pretend { dir, state }
        }

        pub(super) fn has(&self, org: &str) -> Value {
            let text = std::fs::read_to_string(self.dir.join("orgs.json")).unwrap();
            serde_json::from_str::<Value>(&text).unwrap()[org]["has"].take()
        }

        async fn check(&self, to: &str) -> R<Plan> {
            let items = vec![Asset {
                kind: Kind::Dashboard,
                name: "Sales_Dashboard".into(),
            }];
            check(&self.state, input(to, items)).await
        }

        async fn create(&self, to: &str, asset: Asset, confirmed: Option<&str>) -> R<Created> {
            let input = CreateInput {
                from: UAT.into(),
                to: to.into(),
                workspace: "Sales".into(),
                asset,
                update: false,
                confirmed: confirmed.map(str::to_owned),
            };
            create(&self.state, input, &self.dir.join("kept")).await
        }
    }

    impl Drop for Pretend {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn input(to: &str, items: Vec<Asset>) -> CheckInput {
        CheckInput {
            from: UAT.into(),
            to: to.into(),
            workspace: "Sales".into(),
            items,
        }
    }

    fn sales() -> Asset {
        Asset {
            kind: Kind::Workspace,
            name: "Sales".into(),
        }
    }

    #[tokio::test]
    async fn a_dashboard_moves_with_all_it_needs() {
        let p = Pretend::new("moves", |_| {});
        let plan = p.check(DEV).await.unwrap();
        assert!(!plan.workspace_exists);
        let found: Vec<_> = plan
            .items
            .iter()
            .map(|i| (i.asset.name.as_str(), i.state, i.picked))
            .collect();
        assert_eq!(
            found,
            [
                ("Sales_Model", "new", false),
                ("Won_Deals", "new", false),
                ("Sales_Dashboard", "new", true)
            ]
        );
        assert_eq!(plan.items[0].label, "Sales & Orders");
        assert!(plan.items[2].notes[0].contains("c:exportButton"));

        p.create(DEV, sales(), None).await.unwrap();
        for i in &plan.items {
            let made = p.create(DEV, i.asset.clone(), None).await.unwrap();
            assert!(
                made.state == "created" && made.problems.is_empty(),
                "{made:?}"
            );
        }
        let has = p.has(DEV);
        let model = &has["ssot/semantic/models/Sales_Model"];
        assert_eq!(
            model["semanticCalculatedMeasurements"][0]["expression"],
            "SUM(IF [Lv].[Stage] = \"Won\" THEN 1 END)"
        );
        // The row count, added on its own once the model was there.
        let count = &model["semanticCalculatedMeasurements"][1];
        assert_eq!(count["isSystemDefinition"], true);
        assert_eq!(list(model, "semanticMetrics").len(), 1);
        let widgets = &has["tableau/dashboards/Sales_Dashboard"]["widgets"];
        assert_eq!(widgets["viz"]["source"], json!({"name": "Won_Deals"}));
        assert_eq!(
            widgets["ext"]["source"],
            json!({"name": "c:exportButton", "namespace": "c", "type": "LightningWebComponent"})
        );

        // A second time there's nothing to do, and nothing is written.
        let again = p.check(DEV).await.unwrap();
        assert!(again.workspace_exists);
        assert_eq!(again.items.len(), 3);
        let same = |i: &Planned| i.state == "same" && i.changes.is_none();
        assert!(again.items.iter().all(same), "{:?}", again.items);
        let made = p
            .create(DEV, plan.items[0].asset.clone(), None)
            .await
            .unwrap();
        assert_eq!(made.state, "exists");
        assert_eq!(p.has(DEV), has);
    }

    #[tokio::test]
    async fn an_update_replaces_what_changed_and_keeps_the_old_version() {
        // The other tests log here too, so this looks only for lines of its own.
        static LINES: std::sync::Mutex<Vec<Value>> = std::sync::Mutex::new(Vec::new());
        let _ = LOG.set(Box::new(|line| LINES.lock().unwrap().push(line)));
        let p = Pretend::new("updates", |_| {});
        p.create(DEV, sales(), None).await.unwrap();
        for i in p.check(DEV).await.unwrap().items {
            p.create(DEV, i.asset, None).await.unwrap();
        }
        // In the source: a formula and a widget changed. Only in the other org: a field.
        let file = p.dir.join("orgs.json");
        let mut orgs: Value =
            serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        let (m, d) = (
            "ssot/semantic/models/Sales_Model",
            "tableau/dashboards/Sales_Dashboard",
        );
        orgs[UAT]["has"][m]["semanticCalculatedMeasurements"][0]["expression"] = json!("SUM(2)");
        orgs[UAT]["has"][d]["widgets"]["new"] = json!({"id": "0Wd9", "type": "filter", "label": "Region", "source": {"name": "Sales_Model", "type": "SemanticModel"}});
        orgs[DEV]["has"][m]["semanticParameters"] = json!([{"apiName": "Theirs_prm"}]);
        let (ann, bob) = ("005000000000001AAA", "005000000000002AAA");
        orgs[UAT]["has"][m]["lastModifiedDate"] = json!("2026-12-01T10:00:00.000Z");
        orgs[UAT]["has"][m]["lastModifiedBy"] = json!(ann);
        orgs[DEV]["has"][m]["lastModifiedDate"] = json!("2026-12-02T10:00:00.000Z");
        orgs[DEV]["has"][m]["lastModifiedBy"] = json!(bob);
        orgs[DEV]["has"][format!("sobjects/User/{bob}?fields=Name")] = json!({"Name": "Bob"});
        std::fs::write(&file, orgs.to_string()).unwrap();
        let (model_id, old) = (orgs[DEV]["has"][m]["id"].clone(), p.has(DEV)[m].clone());

        let plan = p.check(DEV).await.unwrap();
        let found: Vec<_> = plan.items.iter().map(|i| i.state).collect();
        assert_eq!(found, ["changed", "same", "changed"]);
        // The other org says who; this one doesn't, and an Id is no name.
        let edited = |at: &str, by: Option<&str>| {
            Some(Edit {
                at: at.into(),
                by: by.map(str::to_owned),
            })
        };
        let first = &plan.items[0];
        assert_eq!(first.edited, edited("2026-12-01T10:00:00.000Z", None));
        let theirs = edited("2026-12-02T10:00:00.000Z", Some("Bob"));
        assert_eq!(first.edited_there, theirs);
        let c = plan.items[0].changes.clone().unwrap();
        assert_eq!(c.changed, ["Won_clc"]);
        assert_eq!(c.removed, ["Theirs_prm"]);
        assert_eq!(
            plan.items[2].changes.clone().unwrap().added,
            ["Region (new)"]
        );

        let of = |i: &Planned| CompareInput {
            from: UAT.into(),
            to: DEV.into(),
            asset: i.asset.clone(),
        };
        let d = compare(&p.state, of(&plan.items[0])).await.unwrap();
        let names: Vec<_> = d.iter().map(|x| x.name.as_str()).collect();
        assert_eq!(names, ["Theirs_prm", "Won_clc"]);
        assert!(d[0].after.is_none());
        assert_eq!(d[1].after.as_ref().unwrap()["expression"], "SUM(2)");
        assert!(compare(&p.state, of(&plan.items[1]))
            .await
            .unwrap()
            .is_empty());

        for i in [&plan.items[0], &plan.items[2]] {
            let input = CreateInput {
                from: UAT.into(),
                to: DEV.into(),
                workspace: "Sales".into(),
                asset: i.asset.clone(),
                update: true,
                confirmed: None,
            };
            let made = create(&p.state, input, &p.dir.join("kept")).await.unwrap();
            assert_eq!(made.state, "updated");
            assert!(made.problems.is_empty(), "{made:?}");
            assert!(p.dir.join("kept").join(made.kept.unwrap()).is_file());
        }
        // Each request logged that it started, then how it ended, under one id.
        let lines = LINES.lock().unwrap().clone();
        let put = lines
            .iter()
            .find(|l| l["method"] == "PUT" && l["path"] == m && l["org"] == DEV)
            .expect("the update is in the log");
        let states: Vec<_> = lines
            .iter()
            .filter(|l| l["id"] == put["id"])
            .map(|l| l["state"].as_str().unwrap())
            .collect();
        assert_eq!(states, ["running", "ok"]);
        let has = p.has(DEV);
        assert_eq!(has[m]["id"], model_id);
        assert!(has[m].get("semanticParameters").is_none());
        // Salesforce deletes the metrics and row counts an update leaves out.
        assert_eq!(list(&has[m], "semanticMetrics").len(), 1);
        assert_eq!(list(&has[m], "semanticCalculatedMeasurements").len(), 2);
        let again = p.check(DEV).await.unwrap();
        assert!(again.items.iter().all(|i| i.state == "same"), "{again:?}");

        let mut kept: Vec<PathBuf> = std::fs::read_dir(p.dir.join("kept"))
            .unwrap()
            .map(|f| f.unwrap().path())
            .filter(|f| f.to_string_lossy().contains("Sales_Model"))
            .collect();
        let text = std::fs::read_to_string(kept.pop().unwrap()).unwrap();
        let mut saved = serde_json::from_str::<Value>(&text).unwrap();
        let mark = saved.as_object_mut().unwrap().remove(MARK).unwrap();
        assert_eq!(mark, json!({"kind": "model", "org": "00D000000000002AAA"}));
        assert_eq!(saved, old);
    }

    #[tokio::test]
    async fn two_releases_compare_at_the_older_version_and_newer_assets_are_blocked() {
        // Names of their own: an org's version is remembered for the whole run.
        const OLD: &str = "ann@acme.example.old";
        const NEW: &str = "ann@acme.example.new";
        let viz = "tableau/visualizations/Won_Deals";
        let p = Pretend::new("releases", |orgs| {
            orgs[NEW] = orgs[UAT].clone();
            orgs[NEW]["version"] = json!("69.0");
            orgs[NEW]["since"] = json!({ viz: 69 });
            // An older version reads the model without it.
            orgs[NEW]["has"]["ssot/semantic/models/Sales_Model"]["semanticParameters"] =
                json!([{"apiName": "A_prm", "brandNew": 69}]);
            orgs[OLD] = orgs[DEV].clone();
            orgs[OLD]["version"] = json!("68.0");
        });
        let (from, to) = sides(&p.state, NEW, OLD).await.unwrap();
        assert_eq!(from.api, to.api);
        assert!(from.api.ends_with("v68.0") && from.own.ends_with("v69.0"));
        let mut i = input(OLD, vec![]);
        i.from = NEW.into();
        i.items = vec![Asset {
            kind: Kind::Dashboard,
            name: "Sales_Dashboard".into(),
        }];
        let plan = check(&p.state, i).await.unwrap();
        let found: Vec<_> = plan.items.iter().map(|i| i.state).collect();
        assert_eq!(found, ["new", "blocked", "blocked"]);
        let why = plan.items[1].why.as_deref().unwrap();
        assert!(why.contains("newer Salesforce release"), "{why}");
        let notes = &plan.items[0].notes;
        assert!(
            notes.iter().any(|n| n.ends_with("deployed: brandNew.")),
            "{notes:?}"
        );
        // Nor is it sent when asked for directly.
        let sent = CreateInput {
            from: NEW.into(),
            to: OLD.into(),
            workspace: "Sales".into(),
            asset: plan.items[1].asset.clone(),
            update: false,
            confirmed: None,
        };
        let r = create(&p.state, sent, &p.dir.join("kept")).await;
        assert!(matches!(r, Err(SfError::Invalid(_))), "{r:?}");
        assert!(p.has(OLD).get(viz).is_none());
    }

    #[test]
    fn settings_that_arent_sent_are_named() {
        let mut m = model();
        assert_eq!(left_out(Kind::Model, &m), None);
        assert_eq!(left_out(Kind::Visualization, &visualization()), None);
        assert_eq!(left_out(Kind::Dashboard, &dashboard()), None);
        m["tags"] = json!([]);
        m["isLocked"] = json!(false);
        m["shinyNewThing"] = json!({"on": true});
        let said = left_out(Kind::Model, &m).unwrap();
        assert!(said.contains("of it: shinyNewThing."), "{said}");
    }

    #[tokio::test]
    async fn missing_fields_block_the_model_and_what_needs_it() {
        let p = Pretend::new("missing", |orgs| {
            let has = &mut orgs[DEV]["has"];
            has["ssot/data-lake-objects/Order_Home__dll"] = json!({"dataLakeObjects": [{"dataLakeFieldInfoRepresentation": [{"name": "Name__c"}]}]});
            has.as_object_mut()
                .unwrap()
                .remove("ssot/data-model-objects/ssot__Ledger__dlm");
        });
        let plan = p.check(DEV).await.unwrap();
        assert!(plan.items.iter().all(|i| i.state == "blocked"));
        let missing = serde_json::to_value(&plan.items[0].missing).unwrap();
        assert_eq!(
            missing,
            json!([{"object": "Order_Home__dll", "fields": ["Total__c"]}, {"object": "ssot__Ledger__dlm", "fields": null}])
        );
        assert_eq!(
            plan.items[1].why.as_deref(),
            Some("It needs Sales & Orders, which can't be deployed.")
        );
    }

    #[tokio::test]
    async fn production_asks_and_the_same_org_is_refused() {
        let p = Pretend::new("asks", |_| {});
        let before = p.has(PROD);
        let r = p.create(PROD, sales(), None).await;
        assert!(matches!(r, Err(SfError::Production { .. })));
        assert_eq!(p.has(PROD), before);
        let id = Some("00D000000000003AAA");
        assert_eq!(p.create(PROD, sales(), id).await.unwrap().state, "created");
        assert!(matches!(p.check(UAT).await, Err(SfError::Invalid(_))));
        assert!(matches!(
            p.create(UAT, sales(), None).await,
            Err(SfError::Invalid(_))
        ));
    }

    #[tokio::test]
    async fn a_refused_part_is_reported_and_other_errors_arent_taken_for_missing() {
        let p = Pretend::new("parts", |orgs| orgs[DEV]["noMetrics"] = json!(true));
        p.create(DEV, sales(), None).await.unwrap();
        let model = Asset {
            kind: Kind::Model,
            name: "Sales_Model".into(),
        };
        let made = p.create(DEV, model, None).await.unwrap();
        assert_eq!(made.problems, ["Won: Metrics are off"]);
        assert!(!not_there(&SfError::Timeout));
        assert!(!not_there(&SfError::Command {
            message: "You don't have access.".into(),
            name: Some("INSUFFICIENT_ACCESS".into())
        }));
    }

    #[test]
    fn names_that_would_change_the_address_are_refused() {
        for bad in ["", "a/b", "../x", "a?b", "1a", "a b", "a%2Fb"] {
            assert!(check_name(bad).is_err(), "{bad}");
        }
        assert!(check_name("TPLA_DB_1").is_ok());
    }

    /// Only reads, from two real orgs: checks a whole workspace, and that nothing
    /// that would be sent still has an Id or an escaped formula in it.
    ///
    /// ```text
    /// MDIVO_SF_FROM=<sandbox> MDIVO_SF_TO=<sandbox> MDIVO_SF_WORKSPACE=<name> \
    ///   cargo test --lib tableau -- --ignored --nocapture
    /// ```
    #[tokio::test]
    #[ignore]
    async fn checks_a_real_workspace() {
        let var = |k: &str| std::env::var(k).unwrap();
        let state = AppState::new(
            std::env::temp_dir().join("mdivo-sf-tableau-real"),
            Settings::default(),
        );
        let (from, to, workspace) = (
            var("MDIVO_SF_FROM"),
            var("MDIVO_SF_TO"),
            var("MDIVO_SF_WORKSPACE"),
        );
        let s = get_sf(&state).await.unwrap();
        let side = Side::new(&s, &from).await.unwrap();
        let all = workspace_assets(&side, &workspace).await.unwrap();
        let items: Vec<Asset> = serde_json::from_value(Value::Array(assets_of(&all))).unwrap();
        let input = CheckInput {
            from,
            to,
            workspace: workspace.clone(),
            items: items.clone(),
        };
        let plan = check(&state, input).await.unwrap();
        println!("workspace there: {}", plan.workspace_exists);
        for i in &plan.items {
            println!(
                "{:?} {} {} {:?} {:?}",
                i.asset.kind, i.asset.name, i.state, i.why, i.changes
            );
            for m in &i.missing {
                println!("    {} {:?}", m.object, m.fields);
            }
        }
        let bodies = each(items, |a| {
            let (side, workspace) = (side.clone(), workspace.clone());
            async move {
                let source = side.needed(&a).await?;
                Ok(match a.kind {
                    Kind::Model => {
                        let (body, later) = new_model(&source, "WORKSPACE");
                        json!([body, later.into_iter().map(|l| l.1).collect::<Vec<_>>()])
                    }
                    Kind::Visualization => visualization_body(&source, &workspace),
                    _ => dashboard_body(&source, &workspace, &BTreeMap::new()),
                }
                .to_string())
            }
        })
        .await
        .unwrap();
        for b in &bodies {
            for bad in [
                "&quot;",
                "&amp;",
                "\"id\":",
                "\"url\":",
                "Url\":",
                "\"createdBy\":",
            ] {
                assert!(!b.contains(bad), "{bad} in {}", &b[..200]);
            }
        }
        println!("{} bodies are clean", bodies.len());
    }
}
