//! The commands behind the Release page: compare two orgs, move what's picked
//! from one to the other, and undo it.
//!
//! Rules this module keeps:
//! - Comparing only reads. Both orgs' copies live in a private temporary folder.
//! - Nothing is deployed over a change the person hasn't seen: the target's
//!   version of every picked component is read again right before, and the release
//!   stops when it isn't the one that was compared.
//! - That fresh copy is saved before anything is sent, so undo has what was there.
//! - What couldn't be read is never taken for missing: a component counts as new
//!   only when the target's own list doesn't have it.
//! - Production asks first, for a release and for an undo (see `guard`).

mod ids;
pub mod pipeline;
pub mod rename;

use crate::backup_meta::{merge_into, parts, project};
use crate::commands::{args, cancel, cancellable, get_sf, join_err, org_class, AppState, R};
use crate::deploy::{
    self, check_items, deploy_flags, is_binary, manifest_xml, mdapi_root, not_found, read_capped,
    read_side, rel_to, retrieve_messages, same_content, tag_texts, walk, DeployInput, Item,
    WorkDir,
};
use crate::sf::{self, Ran, Sf, SfError};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{AppHandle, State};
use tokio::task::JoinSet;

/// Components in one retrieve (it returns at most 10,000 files).
const PART: usize = 5000;
const LIST: Duration = Duration::from_secs(5 * 60);
const RETRIEVE: Duration = Duration::from_secs(35 * 60);
/// `sf` processes listing one org at a time.
const AT_ONCE: usize = 3;
const MOST_TYPES: usize = 60;
const RECORD: &str = "release.json";

/// Types a retrieve only returns in part: what they say about the components
/// retrieved with them. Comparing or releasing one would mislead.
const PARTIAL: &[&str] = &["Profile", "Translations", "CustomObjectTranslation"];

/// Types the Metadata API can't delete, or not without steps in Setup first.
const CANT_REMOVE: &[(&str, &str)] = &[
    (
        "Flow",
        "Salesforce won’t delete a flow that’s active. Deactivate it in Setup.",
    ),
    (
        "RecordType",
        "Salesforce only deletes record types in Setup.",
    ),
];

/// One file for the whole org or object: a deploy adds and changes entries in
/// it but never takes any out.
const MERGED: &[&str] = &[
    "CustomLabels",
    "Workflow",
    "SharingRules",
    "AssignmentRules",
    "AutoResponseRules",
    "EscalationRules",
    "MatchingRules",
    "Settings",
    "StandardValueSet",
];

fn bad(m: impl Into<String>) -> SfError {
    SfError::Invalid(m.into())
}

/// A component: its type and full name.
type Key = (String, String);
/// Each component's files, relative to the project they're in.
type Files = BTreeMap<Key, Vec<String>>;

/// One org's copy of some components: a small project of its own.
#[derive(Debug, Default)]
struct OrgCopy {
    root: PathBuf,
    files: Files,
    /// Components Salesforce said it doesn't have.
    missing: BTreeSet<Key>,
    notes: Vec<String>,
}

#[derive(Default)]
pub struct ReleaseState {
    /// The last comparison of each page (`Compared::page`), and of each org for `drift`.
    compares: Vec<Compared>,
    next: u32,
    /// What each side of the comparison is doing now.
    progress: BTreeMap<&'static str, String>,
}

impl ReleaseState {
    /// Deletes every comparison's files, when the app quits.
    pub fn forget_all(&mut self) {
        self.compares.clear();
    }
}

struct Compared {
    id: u32,
    /// `release`, `pipeline`, `drift`, `align`, `request` or `time`.
    page: &'static str,
    /// The branch that's one of the two sides, on the Pipeline page.
    branch: Option<pipeline::Side>,
    /// Holds both copies until the next comparison.
    _work: WorkDir,
    source_org: String,
    target_org: String,
    version: String,
    source: OrgCopy,
    target: OrgCopy,
    states: BTreeMap<Key, &'static str>,
    /// The last check sent for this comparison, to release it without its tests.
    checked: Option<(String, BTreeSet<Key>)>,
}

fn keys(items: &[Item]) -> BTreeSet<Key> {
    items
        .iter()
        .flat_map(|i| i.members.iter().map(|m| (i.kind.clone(), m.clone())))
        .collect()
}

fn items_of<'a>(list: impl IntoIterator<Item = &'a Key>) -> Vec<Item> {
    let mut by: BTreeMap<&str, Vec<String>> = BTreeMap::new();
    for (k, n) in list {
        by.entry(k).or_default().push(n.clone());
    }
    by.into_iter()
        .map(|(k, members)| Item {
            kind: k.to_owned(),
            members,
        })
        .collect()
}

/// Checked items with real names: no `*`, and at least one.
fn picked_keys(items: &[Item]) -> R<BTreeSet<Key>> {
    if items.iter().all(|i| i.members.is_empty()) {
        return Ok(BTreeSet::new());
    }
    let k = keys(&check_items(items)?);
    if k.iter().any(|(_, n)| n == "*") {
        return Err(bad("Pick each component by name."));
    }
    Ok(k)
}

// ---------------------------------------------------------------------------
// Reading an org
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Default)]
struct Seen {
    modified: Option<String>,
    by: Option<String>,
}

/// Whether a listed component is the org's own: not from a package, not made by
/// Data Cloud, and not a standard object nobody could deploy as a whole.
fn own(kind: &str, m: &Value) -> bool {
    let name = m["name"].as_str().unwrap_or("");
    let object = name.split('.').next().unwrap_or("");
    // shortcut: an org with its own namespace shows nothing of it here, when someone releases from a packaging org.
    m["namespace"].as_str().is_none()
        && !matches!(
            m["managed"].as_str(),
            Some("installed" | "installedEditable")
        )
        && !["__dlm", "__dll", "__dlo"]
            .iter()
            .any(|x| object.ends_with(x))
        && (kind != "CustomObject" || name.contains("__"))
}

/// The org's own components of these types, a few types at a time.
async fn list_org(
    cli: &Sf,
    target: &str,
    types: &[String],
    on: &(dyn Fn(String) + Sync),
) -> R<(BTreeMap<Key, Seen>, Vec<String>)> {
    let mut out = BTreeMap::new();
    let mut unread = Vec::new();
    let mut waiting = types.iter().cloned();
    let mut running = JoinSet::new();
    let mut done = 0;
    loop {
        while running.len() < AT_ONCE {
            let Some(k) = waiting.next() else { break };
            let (cli, t) = (cli.clone(), target.to_owned());
            running.spawn(async move {
                let r = deploy::list_members(&cli, &t, &k).await;
                (k, r)
            });
        }
        let Some(r) = running.join_next().await else {
            break;
        };
        let (kind, r) = r.map_err(join_err)?;
        match r {
            Ok(r) => {
                for m in r.result.as_array().into_iter().flatten() {
                    if !own(&kind, m) {
                        continue;
                    }
                    let text = |k: &str| m[k].as_str().map(str::to_owned);
                    if let Some(name) = text("name") {
                        out.insert(
                            (kind.clone(), name),
                            Seen {
                                modified: text("modified"),
                                by: text("modifiedBy"),
                            },
                        );
                    }
                }
            }
            // A type this org doesn't know. Anything else (no connection, an
            // expired sign-in) stops the comparison.
            Err(SfError::Command { message, .. })
                if message.contains("INVALID_TYPE")
                    || message.contains("Unknown type name")
                    || message.contains("is not a valid metadata type") =>
            {
                unread.push(kind)
            }
            Err(e) => return Err(e),
        }
        done += 1;
        on(format!("Listing: {done} of {} types", types.len()));
    }
    Ok((out, unread))
}

/// Retrieves components into the project `root` and says which files are whose.
async fn copy_org(
    cli: &Sf,
    root: &Path,
    target: &str,
    items: &[Item],
    version: &str,
    on: &(dyn Fn(String) + Sync),
) -> R<OrgCopy> {
    std::fs::create_dir_all(root)?;
    let root = &sf::real_path(root)?;
    project(root, version)?;
    let mut copy = OrgCopy {
        root: root.clone(),
        ..Default::default()
    };
    if items.is_empty() {
        return Ok(copy);
    }
    let all = parts(items, PART);
    let md = root.join("md");
    for (i, part) in all.iter().enumerate() {
        on(if all.len() == 1 {
            "Reading the components".to_owned()
        } else {
            format!("Reading the components: part {} of {}", i + 1, all.len())
        });
        let manifest = root.join("part.xml");
        std::fs::write(&manifest, manifest_xml(part, Some(version)))?;
        let one = root.join(format!("md-{i}"));
        let a = args(&[
            "project",
            "retrieve",
            "start",
            "--manifest",
            &manifest.to_string_lossy(),
            "--target-metadata-dir",
            &one.to_string_lossy(),
            "--unzip",
            "--target-org",
            target,
            "--wait",
            "30",
            "--json",
        ]);
        let raw = cli.run_raw_in(&a, root, RETRIEVE).await?;
        let result = raw.json.as_ref().and_then(|j| j.get("result"));
        // A retrieve that failed brings nothing back: that must not read as an
        // org without these components.
        let status = result.and_then(|r| r["status"].as_str());
        if !matches!(status, Some("Succeeded" | "SucceededPartial")) {
            return Err(raw.error());
        }
        for m in result.map(retrieve_messages).unwrap_or_default() {
            match not_found(&m) {
                Some(k) => {
                    copy.missing.insert(k);
                }
                None => copy.notes.push(m),
            }
        }
        if let Some(src) = mdapi_root(&one) {
            merge_into(&src, &md, true)?;
        }
        let _ = std::fs::remove_dir_all(&one);
        let _ = std::fs::remove_file(&manifest);
    }
    if md.is_dir() && !walk(&md, false).is_empty() {
        on("Sorting the files".into());
        // sf wants the package.xml the merge leaves out.
        std::fs::write(md.join("package.xml"), manifest_xml(items, Some(version)))?;
        let (tags, _) = deploy::to_source(cli, root, &md, &root.join("force-app")).await?;
        copy.files = index(root, &tags);
    }
    let _ = std::fs::remove_dir_all(&md);
    Ok(copy)
}

/// Each component's files: a file's own tag, or that of the nearest folder with one.
fn index(root: &Path, tags: &[(PathBuf, String, String)]) -> Files {
    let by: HashMap<&Path, Key> = tags
        .iter()
        // package.xml names a folder under what's in it: a ReportFolder is a Report.
        .map(|(p, k, n)| {
            let kind = match k.as_str() {
                "ReportFolder" | "DashboardFolder" => k.trim_end_matches("Folder"),
                _ => k,
            };
            (p.as_path(), (kind.to_owned(), n.clone()))
        })
        .collect();
    let mut out = Files::new();
    for f in walk(&root.join("force-app"), false) {
        let Some(key) = f.ancestors().find_map(|a| by.get(a)) else {
            continue;
        };
        if let Some(rel) = rel_to(root, &f) {
            out.entry(key.clone()).or_default().push(rel);
        }
    }
    out
}

fn same_file(a: &Path, b: &Path) -> bool {
    matches!((read_capped(a), read_capped(b)), (Some(p), Some(q)) if same_content(&p, &q))
}

/// Whether a component is the same in two copies: the same files, each with the
/// same contents.
fn same(a: &OrgCopy, b: &OrgCopy, key: &Key) -> bool {
    match (a.files.get(key), b.files.get(key)) {
        (None, None) => true,
        (Some(x), Some(y)) => {
            x == y
                && x.iter()
                    .all(|f| same_file(&a.root.join(f), &b.root.join(f)))
        }
        _ => false,
    }
}

/// `new`, `changed`, `same` or `targetOnly` for each component, and the ones an
/// org lists but didn't send, which are left out.
fn compare_copies(
    source: &OrgCopy,
    target: &OrgCopy,
    in_source: &BTreeMap<Key, Seen>,
    in_target: &BTreeMap<Key, Seen>,
) -> (BTreeMap<Key, &'static str>, Vec<Key>) {
    let mut states = BTreeMap::new();
    let mut unread = Vec::new();
    let all: BTreeSet<&Key> = source
        .files
        .keys()
        .chain(target.files.keys())
        .chain(in_source.keys())
        .chain(in_target.keys())
        .collect();
    for k in all {
        let state = match (source.files.contains_key(k), target.files.contains_key(k)) {
            (true, true) if same(source, target, k) => "same",
            (true, true) => "changed",
            (true, false) if !in_target.contains_key(k) => "new",
            (false, true) if !in_source.contains_key(k) => "targetOnly",
            _ => {
                unread.push(k.clone());
                continue;
            }
        };
        states.insert(k.clone(), state);
    }
    (states, unread)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CompareInput {
    pub source: String,
    pub target: String,
    pub types: Vec<String>,
}

/// The lower of the two orgs' API versions: both understand it.
async fn shared_version(cli: &Sf, a: &str, b: &str) -> String {
    let (x, y) = tokio::join!(
        crate::orginfo::data_api(cli, a),
        crate::orginfo::data_api(cli, b)
    );
    let n = |s: &str| s.rsplit('v').next().unwrap_or("").to_owned();
    let (x, y) = (n(&x), n(&y));
    if x.parse::<f32>().unwrap_or(0.0) <= y.parse::<f32>().unwrap_or(0.0) {
        x
    } else {
        y
    }
}

/// One side of a comparison: what it lists, its copy, and the types it couldn't list.
type Read = (BTreeMap<Key, Seen>, OrgCopy, Vec<String>);

fn say(state: &AppState, side: &'static str, text: String) {
    if let Ok(mut s) = state.release.lock() {
        s.progress.insert(side, text);
    }
}

fn wanted_types(types: &[String]) -> R<Vec<String>> {
    let mut types = types
        .iter()
        .map(|t| deploy::check_type(t))
        .collect::<R<Vec<_>>>()?;
    types.sort();
    types.dedup();
    if types.is_empty() || types.len() > MOST_TYPES {
        return Err(bad("Pick what to compare."));
    }
    if let Some(t) = types.iter().find(|t| PARTIAL.contains(&t.as_str())) {
        return Err(bad(format!(
            "{t} can't be compared: Salesforce only sends part of it."
        )));
    }
    Ok(types)
}

async fn read_org(
    state: &AppState,
    cli: &Sf,
    side: &'static str,
    target: &str,
    types: &[String],
    version: &str,
    root: &Path,
) -> R<Read> {
    let on = |text: String| say(state, side, text);
    on(format!("Listing: 0 of {} types", types.len()));
    let (mut listed, unread) = list_org(cli, target, types, &on).await?;
    let items = items_of(listed.keys());
    let mut copy = copy_org(cli, root, target, &items, version, &on).await?;
    // An object brings parts nobody asked to compare, like its list views.
    copy.files.retain(|(k, _), _| types.contains(k));
    // An org without labels lists its labels file all the same, and sends it empty.
    listed.retain(|k, _| k.0 != "CustomLabels" || copy.files.contains_key(k));
    on("Done".into());
    Ok((listed, copy, unread))
}

/// Says which of the two orgs an error is about.
pub(crate) fn in_org(org: &str) -> impl Fn(SfError) -> SfError + '_ {
    move |e| SfError::InOrg {
        org: org.to_owned(),
        error: Box::new(e),
    }
}

pub(crate) async fn compare(state: &AppState, input: CompareInput) -> R<Value> {
    let from = sf::check_target(&input.source)?;
    let to = sf::check_target(&input.target)?;
    if from == to {
        return Err(bad("Pick two different orgs."));
    }
    let types = wanted_types(&input.types)?;
    let cli = get_sf(state).await?;
    let work = WorkDir::new("release")?;
    // The two orgs under two names could still be one.
    let (a, b) = tokio::join!(org_class(state, &cli, &from), org_class(state, &cli, &to));
    let (a, b) = (a?, b?);
    if a.org_id.is_some() && a.org_id == b.org_id {
        return Err(bad("Those two connections are the same org."));
    }
    let version = shared_version(&cli, &from, &to).await;
    state.release.lock().map_err(join_err)?.progress.clear();
    let (at_source, at_target) = (work.path().join("source"), work.path().join("target"));
    let job = async {
        tokio::try_join!(
            async {
                read_org(state, &cli, "source", &from, &types, &version, &at_source)
                    .await
                    .map_err(in_org(&from))
            },
            async {
                read_org(state, &cli, "target", &to, &types, &version, &at_target)
                    .await
                    .map_err(in_org(&to))
            }
        )
    };
    let (source, target) = cancellable(&state.release_cancel, job).await?;
    let sides = Sides {
        page: "release",
        branch: None,
        work,
        source_org: from,
        target_org: to,
        version,
        production: b.production,
    };
    keep(state, sides, source, target).await
}

/// What a comparison is of.
struct Sides {
    page: &'static str,
    branch: Option<pipeline::Side>,
    work: WorkDir,
    source_org: String,
    target_org: String,
    version: String,
    production: bool,
}

/// Compares the two copies, keeps them for what comes next and lists the result.
async fn keep(state: &AppState, sides: Sides, source: Read, target: Read) -> R<Value> {
    let (in_source, source, no_source) = source;
    let (in_target, target, no_target) = target;
    // A type only one org could list would look all new, or all gone.
    let skipped: BTreeSet<String> = no_source.into_iter().chain(no_target).collect();
    let (source, target, states, unread) =
        tauri::async_runtime::spawn_blocking(move || -> (OrgCopy, OrgCopy, _, _) {
            let (states, unread) = compare_copies(&source, &target, &in_source, &in_target);
            let rows = states
                .into_iter()
                .filter(|((k, _), _)| !skipped.contains(k))
                .map(|(k, s)| {
                    let seen = |m: &BTreeMap<Key, Seen>| m.get(&k).cloned().unwrap_or_default();
                    (k.clone(), (s, seen(&in_source), seen(&in_target)))
                })
                .collect::<BTreeMap<_, _>>();
            (source, target, rows, (unread, skipped))
        })
        .await
        .map_err(join_err)?;
    let (unread, skipped) = unread;

    let rows: Vec<Value> = states
        .iter()
        .map(|(k, (s, a, b))| {
            let mut files: BTreeSet<&String> = BTreeSet::new();
            files.extend(source.files.get(k).into_iter().flatten());
            files.extend(target.files.get(k).into_iter().flatten());
            // Of a bundle, only the files that differ are worth a look.
            if *s == "changed" {
                files.retain(|f| !same_file(&source.root.join(f), &target.root.join(f)));
            }
            json!({
                "type": k.0, "name": k.1, "state": s, "files": files,
                "modified": a.modified, "modifiedBy": a.by,
                "targetModified": b.modified, "targetModifiedBy": b.by,
            })
        })
        .collect();
    let mut notes: Vec<String> = source.notes.iter().chain(&target.notes).cloned().collect();
    notes.truncate(50);
    let mut st = state.release.lock().map_err(join_err)?;
    st.next += 1;
    let id = st.next;
    // Org Drift checks one org after the other, and shows the lines of each.
    st.compares.retain(|c| {
        c.page != sides.page
            || (matches!(c.page, "drift" | "align") && c.source_org != sides.source_org)
    });
    st.compares.push(Compared {
        id,
        page: sides.page,
        branch: sides.branch,
        _work: sides.work,
        source_org: sides.source_org,
        target_org: sides.target_org,
        version: sides.version,
        source,
        target,
        states: states.into_iter().map(|(k, v)| (k, v.0)).collect(),
        checked: None,
    });
    Ok(json!({
        "id": id,
        "items": rows,
        "unread": unread.iter().map(|(t, n)| json!({ "type": t, "name": n })).collect::<Vec<_>>(),
        "skipped": skipped,
        "notes": notes,
        "production": sides.production,
    }))
}

#[tauri::command]
pub async fn release_compare(state: State<'_, AppState>, input: CompareInput) -> R<Ran> {
    let started = Instant::now();
    let line = |t: &str| {
        sf::display_command(
            "sf",
            &args(&[
                "project",
                "retrieve",
                "start",
                "--manifest",
                "package.xml",
                "--target-metadata-dir",
                "copy",
                "--unzip",
                "--target-org",
                t,
                "--json",
            ]),
        )
    };
    let command = format!("{}\n{}", line(&input.source), line(&input.target));
    let result = compare(&state, input).await?;
    Ok(Ran {
        command,
        ms: started.elapsed().as_millis() as u64,
        result,
    })
}

#[tauri::command(async)]
pub fn release_progress(state: State<'_, AppState>) -> R<BTreeMap<&'static str, String>> {
    Ok(state.release.lock().map_err(join_err)?.progress.clone())
}

#[tauri::command]
pub fn release_cancel(state: State<'_, AppState>) -> R<()> {
    cancel(&state.release_cancel)
}

/// Forgets a comparison and removes both copies.
#[tauri::command]
pub fn release_close(state: State<'_, AppState>, id: u32) -> R<()> {
    let mut st = state.release.lock().map_err(join_err)?;
    st.compares.retain(|c| c.id != id);
    Ok(())
}

// ---------------------------------------------------------------------------
// Reading what's picked: what it needs, which tests cover it, what to watch
// ---------------------------------------------------------------------------

/// `needle` in `text` as a whole word, `-` counting as part of a word.
fn has_word(text: &str, needle: &str) -> bool {
    let part = |c: char| c.is_alphanumeric() || c == '_' || c == '-';
    text.match_indices(needle).any(|(i, _)| {
        !text[..i].chars().next_back().is_some_and(part)
            && !text[i + needle.len()..].chars().next().is_some_and(part)
    })
}

/// brokerCard → broker-card, as a component's tag is written.
fn kebab(name: &str) -> String {
    let mut out = String::new();
    for c in name.chars() {
        if c.is_ascii_uppercase() {
            out.push('-');
        }
        out.push(c.to_ascii_lowercase());
    }
    out
}

/// A component's text to look for names in, lowercase.
struct Text {
    key: Key,
    /// The object it belongs to, for a field, layout or rule, lowercase.
    object: Option<String>,
    text: String,
    words: HashSet<String>,
}

fn object_of((kind, name): &Key) -> Option<String> {
    let cut = if kind == "Layout" { '-' } else { '.' };
    // Labels and flows can have dots in no other meaning; a path has no object.
    name.split_once(cut)
        .map(|(o, _)| o.to_ascii_lowercase())
        .filter(|_| !matches!(kind.as_str(), "CustomMetadata" | "Report" | "Dashboard"))
}

fn read_text(copy: &OrgCopy, key: &Key) -> Text {
    let mut text = String::new();
    for f in copy.files.get(key).into_iter().flatten() {
        if let Some(b) = read_capped(&copy.root.join(f)).filter(|b| !is_binary(b)) {
            text.push_str(&String::from_utf8_lossy(&b));
            text.push('\n');
        }
    }
    let text = text.to_lowercase();
    let words = text
        .split(|c: char| !(c.is_alphanumeric() || c == '_'))
        .filter(|w| w.len() > 2)
        .map(str::to_owned)
        .collect();
    Text {
        key: key.clone(),
        object: object_of(key),
        text,
        words,
    }
}

/// Whether a component's text uses another component. It reads names, so it can
/// name one too many (a comment) or miss one put together in code.
fn uses(t: &Text, (kind, name): &Key) -> bool {
    let n = name.to_lowercase();
    match kind.as_str() {
        "LightningComponentBundle" | "AuraDefinitionBundle" => {
            t.text.contains(&format!(">{n}<"))
                || has_word(&t.text, &format!("c/{n}"))
                || has_word(&t.text, &format!("c:{n}"))
                || has_word(&t.text, &format!("c-{}", kebab(name)))
        }
        "Report" | "Dashboard" => {
            // The folder it's in, or a report a dashboard shows.
            t.key.0 == *kind && t.key.1.to_lowercase().starts_with(&format!("{n}/"))
                || t.text.contains(&format!(">{n}<"))
        }
        "CustomObject" => t.object.as_deref() == Some(n.as_str()) || t.words.contains(&n),
        "CustomField" => {
            let Some((object, field)) = n.split_once('.') else {
                return false;
            };
            t.words.contains(field)
                && (t.object.as_deref() == Some(object) || t.words.contains(object))
        }
        "RecordType" | "ValidationRule" | "ListView" | "Layout" | "CompactLayout" | "FieldSet"
        | "WebLink" => t.text.contains(&format!(">{n}<")),
        // Words shorter than this, or with spaces, say nothing on their own.
        _ if n.len() > 3 && n.chars().all(|c| c.is_alphanumeric() || c == '_') => {
            t.words.contains(&n)
        }
        _ => t.text.contains(&format!(">{n}<")),
    }
}

fn tag<'a>(text: &'a str, name: &str) -> Option<&'a str> {
    tag_texts(text, name).first().map(|s| s.trim())
}

/// What to know before releasing one component, from what its files say.
fn cautions(key: &Key, source: &str, target: Option<&str>) -> Vec<String> {
    let mut out = Vec::new();
    if source.contains(".sandbox.") {
        out.push("It has a sandbox address in it.".into());
    }
    if key.0 == "CustomField" {
        let on = |t: &str| tag(t, "required") == Some("true");
        match target {
            Some(t) => {
                if let (Some(a), Some(b)) = (tag(t, "type"), tag(source, "type")) {
                    if a != b {
                        out.push(format!(
                            "Its type changes from {a} to {b}. Salesforce may refuse, or lose data."
                        ));
                    }
                }
                let len = |t: &str| tag(t, "length").and_then(|l| l.parse::<u32>().ok());
                if let (Some(a), Some(b)) = (len(t), len(source)) {
                    if b < a {
                        out.push(format!("It gets shorter: from {a} to {b} characters."));
                    }
                }
                if on(source) && !on(t) {
                    out.push("It becomes required.".into());
                }
            }
            None if on(source) => out.push(
                "It’s a new required field: anything that saves records without it fails.".into(),
            ),
            None => {}
        }
    }
    if key.0 == "CustomObject" {
        if let Some(t) = target {
            if let (Some(a), Some(b)) = (tag(t, "sharingModel"), tag(source, "sharingModel")) {
                if a != b {
                    out.push(format!(
                        "Who sees its records changes: sharing goes from {a} to {b}."
                    ));
                }
            }
        }
    }
    out
}

fn raw_text(copy: &OrgCopy, key: &Key) -> Option<String> {
    let files = copy.files.get(key)?;
    let mut s = String::new();
    for f in files {
        if let Some(b) = read_capped(&copy.root.join(f)).filter(|b| !is_binary(b)) {
            s.push_str(&String::from_utf8_lossy(&b));
        }
    }
    Some(s)
}

fn key_json(k: &Key) -> Value {
    json!({ "type": k.0, "name": k.1 })
}

/// What the picked components need that the target doesn't have, the tests that
/// name them, what still uses the ones to delete, and cautions.
fn scan(c: &Compared, picks: &BTreeSet<Key>, deletes: &BTreeSet<Key>) -> Value {
    let new: Vec<&Key> = c
        .states
        .iter()
        .filter(|(k, s)| **s == "new" && !picks.contains(*k))
        .map(|(k, _)| k)
        .collect();
    let mut needs: BTreeMap<&Key, Key> = BTreeMap::new();
    let mut queue: Vec<Key> = picks.iter().cloned().collect();
    // What a needed component needs is needed too.
    while let Some(k) = queue.pop() {
        let t = read_text(&c.source, &k);
        for n in &new {
            if !needs.contains_key(*n) && uses(&t, n) {
                needs.insert(n, k.clone());
                queue.push((*n).clone());
            }
        }
    }

    let code: Vec<&Key> = picks
        .iter()
        .filter(|(k, _)| k == "ApexClass" || k == "ApexTrigger")
        .collect();
    let mut tests: Vec<&str> = Vec::new();
    if !code.is_empty() {
        for (k, s) in &c.states {
            // Only tests the target has, or gets with this release.
            if k.0 != "ApexClass" || *s == "targetOnly" || (*s == "new" && !picks.contains(k)) {
                continue;
            }
            let t = read_text(&c.source, k);
            if t.text.contains("@istest") && code.iter().any(|x| *x == k || uses(&t, x)) {
                tests.push(&k.1);
            }
        }
    }

    let mut still_used = Vec::new();
    if !deletes.is_empty() {
        for k in c.target.files.keys().filter(|k| !deletes.contains(*k)) {
            // A picked component is judged by the version that's going there.
            let t = read_text(
                if picks.contains(k) {
                    &c.source
                } else {
                    &c.target
                },
                k,
            );
            for d in deletes.iter().filter(|d| uses(&t, d)) {
                still_used.push(json!({ "item": key_json(d), "by": key_json(&t.key) }));
            }
        }
    }

    let mut warn = Vec::new();
    for k in picks {
        let source = raw_text(&c.source, k).unwrap_or_default();
        let target = raw_text(&c.target, k);
        for text in cautions(k, &source, target.as_deref()) {
            warn.push(json!({ "item": key_json(k), "text": text }));
        }
        if let Some((text, ids)) = ids::warning(&k.0, &source, target.as_deref()) {
            warn.push(json!({ "item": key_json(k), "text": text, "ids": ids }));
        }
    }
    json!({
        "needs": needs.iter().map(|(n, by)| json!({ "item": key_json(n), "by": key_json(by) })).collect::<Vec<_>>(),
        "tests": tests,
        "stillUsed": still_used,
        "cautions": warn,
    })
}

fn current(st: &ReleaseState, id: u32) -> R<&Compared> {
    st.compares
        .iter()
        .find(|c| c.id == id)
        .ok_or_else(|| bad("Compare again: this comparison is gone."))
}

#[tauri::command(async)]
pub fn release_scan(
    state: State<'_, AppState>,
    id: u32,
    items: Vec<Item>,
    deletes: Vec<Item>,
) -> R<Value> {
    let (picks, deletes) = (picked_keys(&items)?, picked_keys(&deletes)?);
    let st = state.release.lock().map_err(join_err)?;
    Ok(scan(current(&st, id)?, &picks, &deletes))
}

/// A file path as the comparison or the release lists it, never outside its folder.
fn safe_rel(p: &str) -> R<&Path> {
    let path = Path::new(p);
    if !p.is_empty() && path.components().all(|c| matches!(c, Component::Normal(_))) {
        Ok(path)
    } else {
        Err(bad("That isn't a file of this comparison."))
    }
}

/// Both sides of one file as text: of the comparison `id`, or of a past
/// release (what was there before, and what was sent).
#[tauri::command(async)]
pub fn release_file(
    state: State<'_, AppState>,
    id: Option<u32>,
    release: Option<String>,
    path: String,
) -> R<Value> {
    let rel = safe_rel(&path)?;
    let (new, old) = match (id, release) {
        (Some(id), None) => {
            let st = state.release.lock().map_err(join_err)?;
            let c = current(&st, id)?;
            (c.source.root.join(rel), c.target.root.join(rel))
        }
        (None, Some(r)) => {
            let dir = folder(&state.dir, &r)?;
            (dir.join("sent").join(rel), dir.join("before").join(rel))
        }
        _ => return Err(bad("Say which comparison or release.")),
    };
    let (new, old) = (
        Some(new).filter(|p| p.is_file()),
        Some(old).filter(|p| p.is_file()),
    );
    if [&new, &old]
        .into_iter()
        .flatten()
        .any(|p| read_capped(p).is_some_and(|b| is_binary(&b)))
    {
        return Ok(json!({ "binary": true, "tooLarge": false, "project": null, "org": null }));
    }
    let (a, big1) = read_side(new.as_ref())?;
    let (b, big2) = read_side(old.as_ref())?;
    Ok(json!({ "binary": false, "tooLarge": big1 || big2, "project": a, "org": b }))
}

// ---------------------------------------------------------------------------
// Releases on this Mac
// ---------------------------------------------------------------------------

/// One component of a release, with its files in `sent` and in `before`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    #[serde(rename = "type")]
    kind: String,
    name: String,
    /// `add`, `change` or `delete`.
    action: String,
    sent: Vec<String>,
    before: Vec<String>,
}

impl Entry {
    fn key(&self) -> Key {
        (self.kind.clone(), self.name.clone())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    pub id: String,
    pub name: String,
    pub notes: String,
    pub source: String,
    pub target: String,
    pub version: String,
    /// When it was sent, in milliseconds since 1970.
    pub created: i64,
    pub deploy_id: Option<String>,
    /// Salesforce's status, or `Unknown` when sf didn't say whether it started.
    pub status: String,
    /// The release this one undoes.
    pub undoes: Option<String>,
    /// The undo that took this one back.
    pub undone_by: Option<String>,
    pub items: Vec<Entry>,
}

pub(crate) const FINISHED: &[&str] = &[
    "Succeeded",
    "SucceededPartial",
    "Failed",
    "Canceled",
    "FinalizingFailed",
];

fn folder(dir: &Path, id: &str) -> R<PathBuf> {
    let ok = id.len() <= 20
        && id
            .strip_prefix('r')
            .is_some_and(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()));
    if ok {
        Ok(dir.join("releases").join(id))
    } else {
        Err(bad("That isn't a release."))
    }
}

fn load(dir: &Path, id: &str) -> R<Release> {
    let text = std::fs::read_to_string(folder(dir, id)?.join(RECORD))
        .map_err(|_| bad("That release isn't on this Mac any more."))?;
    serde_json::from_str(&text).map_err(|_| bad("That release's record can't be read."))
}

fn save(dir: &Path, r: &Release) -> R<()> {
    let d = folder(dir, &r.id)?;
    let tmp = d.join(format!("{RECORD}.tmp"));
    std::fs::write(&tmp, serde_json::to_vec_pretty(r).map_err(join_err)?)?;
    std::fs::rename(&tmp, d.join(RECORD))?;
    Ok(())
}

pub(crate) fn list(dir: &Path) -> Vec<Release> {
    let mut out: Vec<Release> = std::fs::read_dir(dir.join("releases"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| load(dir, &e.file_name().to_string_lossy()).ok())
        .collect();
    out.sort_by_key(|r| std::cmp::Reverse(r.created));
    out
}

#[tauri::command(async)]
pub fn release_list(state: State<'_, AppState>) -> R<Vec<Release>> {
    Ok(list(&state.dir))
}

#[tauri::command]
pub fn release_reveal(state: State<'_, AppState>, id: String) -> R<()> {
    let d = folder(&state.dir, &id)?;
    tauri_plugin_opener::reveal_item_in_dir(&d)
        .map_err(|e| bad(format!("Couldn't show the folder: {e}")))
}

/// Forgets a release, after the page asked: its record and its copy of what was
/// there before, so it can't be undone any more. The orgs aren't touched.
#[tauri::command(async)]
pub fn release_delete(state: State<'_, AppState>, id: String) -> R<()> {
    let r = load(&state.dir, &id)?;
    if !FINISHED.contains(&r.status.as_str()) && r.status != "Unknown" {
        return Err(bad("That release is still running."));
    }
    std::fs::remove_dir_all(folder(&state.dir, &id)?)?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Releasing
// ---------------------------------------------------------------------------

/// What to send, and where from.
struct Plan<'a> {
    from: &'a OrgCopy,
    picks: BTreeSet<Key>,
    deletes: BTreeSet<Key>,
    target: String,
    version: String,
}

/// How to send it.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Options {
    #[serde(default)]
    pub test_level: Option<String>,
    #[serde(default)]
    pub tests: Vec<String>,
    #[serde(default)]
    pub check_only: bool,
    #[serde(default)]
    pub ignore_warnings: bool,
    #[serde(default)]
    pub confirmed: Option<String>,
}

/// Copies files between two projects, folders made as needed.
fn copy_files(from: &Path, to: &Path, files: &[String]) -> R<()> {
    for f in files {
        let rel = safe_rel(f)?;
        let dest = to.join(rel);
        if let Some(p) = dest.parent() {
            std::fs::create_dir_all(p)?;
        }
        std::fs::copy(from.join(rel), dest)?;
    }
    Ok(())
}

/// Writes a project that holds only what's picked (sf sends everything it finds
/// of a named object, so the rest can't be there), with both manifests.
fn stage(dir: &Path, p: &Plan<'_>) -> R<()> {
    std::fs::create_dir_all(dir)?;
    project(dir, &p.version)?;
    for k in &p.picks {
        let files = p
            .from
            .files
            .get(k)
            .ok_or_else(|| bad(format!("{} isn't in this comparison any more.", k.1)))?;
        copy_files(&p.from.root, dir, files)?;
    }
    std::fs::write(
        dir.join("package.xml"),
        manifest_xml(&items_of(&p.picks), Some(&p.version)),
    )?;
    if !p.deletes.is_empty() {
        std::fs::write(
            dir.join("destructiveChanges.xml"),
            manifest_xml(&items_of(&p.deletes), None),
        )?;
    }
    Ok(())
}

/// Sends a staged project. Returns the deploy's ID and its status.
async fn send(cli: &Sf, dir: &Path, p: &Plan<'_>, o: &Options) -> R<(String, String)> {
    let mut a = args(&[
        "project",
        "deploy",
        "start",
        "--manifest",
        &dir.join("package.xml").to_string_lossy(),
    ]);
    if !p.deletes.is_empty() {
        a.push("--post-destructive-changes".into());
        a.push(
            dir.join("destructiveChanges.xml")
                .to_string_lossy()
                .into_owned(),
        );
    }
    a.extend(deploy_flags(
        &DeployInput {
            project: String::new(),
            target: p.target.clone(),
            items: vec![],
            version: None,
            test_level: o.test_level.clone(),
            tests: o.tests.clone(),
            check_only: o.check_only,
            ignore_warnings: o.ignore_warnings,
            // This module compares with the org itself, right before sending.
            ignore_conflicts: true,
            confirmed: None,
            fingerprint: None,
        },
        &p.target,
    )?);
    let raw = cli.run_raw_in(&a, dir, LIST).await?;
    started(&raw)
}

fn started(raw: &sf::RawRun) -> R<(String, String)> {
    if !raw.ok {
        return Err(raw.error());
    }
    let r = raw.json.as_ref().and_then(|j| j.get("result"));
    let text = |k: &str| r.and_then(|r| r[k].as_str()).map(str::to_owned);
    Ok((
        text("id").ok_or_else(|| bad("Salesforce didn't say whether the release started. Look at the org's Deployment Status."))?,
        text("status").unwrap_or_else(|| "Queued".into()),
    ))
}

fn names<'a>(list: impl IntoIterator<Item = &'a Key>) -> String {
    let all: Vec<&str> = list.into_iter().map(|k| k.1.as_str()).collect();
    let more = all.len().saturating_sub(5);
    let mut s = all[..all.len() - more].join(", ");
    if more > 0 {
        s.push_str(&format!(" and {more} more"));
    }
    s
}

fn decoded(name: &str) -> String {
    // As package.xml writes a layout's name: %28 for (, and so on.
    let b = name.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%')
            .then(|| name.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(c) => {
                out.push(c);
                i += 3;
            }
            None => {
                out.push(b[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Components with no files in a fresh copy that Salesforce didn't say are
/// missing: it isn't known what's there, so nothing may be sent over them.
fn unknown<'a>(copy: &OrgCopy, wanted: &'a BTreeSet<Key>) -> Vec<&'a Key> {
    let missing: HashSet<(&str, String)> = copy
        .missing
        .iter()
        .map(|(k, n)| (k.as_str(), decoded(n)))
        .collect();
    wanted
        .iter()
        .filter(|k| {
            // An empty labels file comes without a word; a deploy only adds to it.
            k.0 != "CustomLabels"
                && !copy.files.contains_key(*k)
                && !missing.contains(&(k.0.as_str(), decoded(&k.1)))
        })
        .collect()
}

/// Reads the target's own version of these components now.
async fn fresh(
    cli: &Sf,
    dir: &Path,
    target: &str,
    wanted: &BTreeSet<Key>,
    version: &str,
) -> R<OrgCopy> {
    let items = items_of(wanted);
    let mut copy = copy_org(cli, dir, target, &items, version, &|_| {}).await?;
    copy.files.retain(|k, _| wanted.contains(k));
    let lost = unknown(&copy, wanted);
    if !lost.is_empty() {
        return Err(bad(format!(
            "Salesforce didn't say what's in the org for {}, so nothing was sent. {}",
            names(lost),
            copy.notes.join(" ")
        )));
    }
    Ok(copy)
}

/// Saves the target's version, sends the plan and records it. The record is
/// written before anything is sent, so whatever happens next can be undone.
async fn launch(
    state: &AppState,
    cli: &Sf,
    plan: &Plan<'_>,
    before: &OrgCopy,
    mut rec: Release,
    options: &Options,
    quick: Option<String>,
) -> R<Release> {
    let dir = folder(&state.dir, &rec.id)?;
    let root = state.dir.join("releases");
    std::fs::create_dir_all(&root)?;
    #[cfg(unix)]
    std::fs::set_permissions(&root, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
    let prepare = || -> R<()> {
        // Fails when it's there already, rather than mixing two releases.
        std::fs::create_dir(&dir)?;
        stage(&dir.join("sent"), plan)?;
        std::fs::create_dir_all(dir.join("before"))?;
        for (k, files) in &before.files {
            debug_assert!(plan.picks.contains(k) || plan.deletes.contains(k));
            copy_files(&before.root, &dir.join("before"), files)?;
        }
        Ok(())
    };
    prepare().inspect_err(|_| {
        let _ = std::fs::remove_dir_all(&dir);
    })?;
    let entry = |k: &Key, action: &str| Entry {
        kind: k.0.clone(),
        name: k.1.clone(),
        action: action.to_owned(),
        sent: if action == "delete" {
            vec![]
        } else {
            plan.from.files.get(k).cloned().unwrap_or_default()
        },
        before: before.files.get(k).cloned().unwrap_or_default(),
    };
    rec.items = plan
        .picks
        .iter()
        .map(|k| {
            let there = before.files.contains_key(k);
            entry(k, if there { "change" } else { "add" })
        })
        .chain(plan.deletes.iter().map(|k| entry(k, "delete")))
        .collect();
    rec.status = "Unknown".into();
    save(&state.dir, &rec)?;
    let sent = match quick {
        Some(id) => {
            let a = args(&[
                "project",
                "deploy",
                "quick",
                "--job-id",
                &id,
                "--target-org",
                &plan.target,
                "--async",
                "--json",
            ]);
            match cli.run_raw(&a, LIST).await {
                Ok(raw) => started(&raw),
                Err(e) => Err(e),
            }
        }
        None => send(cli, &dir.join("sent"), plan, options).await,
    };
    match sent {
        Ok((id, status)) => {
            rec.deploy_id = Some(id);
            // Settling reads how it ended, so a finished one still notifies.
            rec.status = if FINISHED.contains(&status.as_str()) {
                "InProgress".into()
            } else {
                status
            };
            save(&state.dir, &rec)?;
            Ok(rec)
        }
        Err(e) => {
            // sf said no: nothing was sent. After a timeout it may have been.
            if matches!(e, SfError::Command { .. }) {
                let _ = std::fs::remove_dir_all(&dir);
            }
            Err(e)
        }
    }
}

pub(crate) async fn guard(
    state: &AppState,
    cli: &Sf,
    target: &str,
    confirmed: Option<&str>,
) -> R<()> {
    let org = org_class(state, cli, target).await?;
    if org.allows(target, confirmed) {
        return Ok(());
    }
    let confirm = org.key(target);
    Err(SfError::Production { org, confirm })
}

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn new_record(name: &str, notes: &str, source: &str, target: &str, version: &str) -> Release {
    let cut = |s: &str, n: usize| s.trim().chars().take(n).collect::<String>();
    let at = now();
    Release {
        id: format!("r{at}"),
        name: cut(name, 120),
        notes: cut(notes, 4000),
        source: source.to_owned(),
        target: target.to_owned(),
        version: version.to_owned(),
        created: at,
        deploy_id: None,
        status: "Unknown".into(),
        undoes: None,
        undone_by: None,
        items: vec![],
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StartInput {
    pub id: u32,
    pub items: Vec<Item>,
    #[serde(default)]
    pub deletes: Vec<Item>,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub notes: String,
    /// The passed check to release without running its tests again.
    #[serde(default)]
    pub quick: Option<String>,
    pub options: Options,
}

/// Checks the picks, or releases them. Answers with the deploy to follow, and
/// for a release its record.
pub(crate) async fn start(state: &AppState, input: StartInput) -> R<Value> {
    let (picks, deletes) = (picked_keys(&input.items)?, picked_keys(&input.deletes)?);
    if picks.is_empty() && deletes.is_empty() {
        return Err(bad("Pick at least one component."));
    }
    let cli = get_sf(state).await?;
    // Taken out while it's used, so a long run doesn't hold the lock. It goes
    // back below, unless a newer comparison took its place.
    let mut c = take(state, input.id)?;
    let r = start_with(state, &cli, &mut c, picks, deletes, &input).await;
    put_back(state, c)?;
    r
}

fn take(state: &AppState, id: u32) -> R<Compared> {
    let mut st = state.release.lock().map_err(join_err)?;
    current(&st, id)?;
    let at = st.compares.iter().position(|c| c.id == id);
    Ok(st.compares.remove(at.expect("checked above")))
}

fn put_back(state: &AppState, c: Compared) -> R<()> {
    let mut st = state.release.lock().map_err(join_err)?;
    if !st.compares.iter().any(|x| x.page == c.page) {
        st.compares.push(c);
    }
    Ok(())
}

async fn start_with(
    state: &AppState,
    cli: &Sf,
    c: &mut Compared,
    picks: BTreeSet<Key>,
    deletes: BTreeSet<Key>,
    input: &StartInput,
) -> R<Value> {
    if c.branch.as_ref().is_some_and(|b| b.save) {
        return Err(bad("This comparison saves to a branch, not to an org."));
    }
    if c.page == "request" && !input.options.check_only {
        return Err(bad(
            "A request can only be checked. Merge it first, then deploy its branch.",
        ));
    }
    if let Some(k) = picks
        .iter()
        .find(|k| !matches!(c.states.get(*k), Some(&("new" | "changed"))))
    {
        return Err(bad(format!("{} has nothing to release.", k.1)));
    }
    if let Some(k) = deletes
        .iter()
        .find(|k| c.states.get(*k) != Some(&"targetOnly"))
    {
        return Err(bad(format!(
            "{} can't be deleted: it's in the source org.",
            k.1
        )));
    }
    let what: BTreeSet<Key> = picks.union(&deletes).cloned().collect();
    let plan = Plan {
        from: &c.source,
        picks,
        deletes,
        target: c.target_org.clone(),
        version: c.version.clone(),
    };
    if input.options.check_only {
        let work = WorkDir::new("check")?;
        stage(work.path(), &plan)?;
        let (id, status) = send(cli, work.path(), &plan, &input.options).await?;
        c.checked = Some((id.clone(), what));
        return Ok(json!({ "deployId": id, "status": status, "release": null }));
    }
    let quick = match &input.quick {
        None => None,
        Some(q) => match &c.checked {
            Some((id, checked)) if id == q && *checked == what => Some(id.clone()),
            _ => {
                return Err(bad(
                    "What's picked changed since that check. Check it again.",
                ))
            }
        },
    };
    guard(
        state,
        cli,
        &c.target_org,
        input.options.confirmed.as_deref(),
    )
    .await?;
    let work = WorkDir::new("before")?;
    let before = fresh(
        cli,
        &work.path().join("p"),
        &c.target_org,
        &what,
        &c.version,
    )
    .await?;
    let moved: Vec<&Key> = what
        .iter()
        .filter(|k| !same(&before, &c.target, k))
        .collect();
    if !moved.is_empty() {
        return Err(bad(format!(
            "Someone changed {} in the target org since you compared. Nothing was released. Compare again to see it.",
            names(moved)
        )));
    }
    let rec = new_record(
        &input.name,
        &input.notes,
        &c.source_org,
        &c.target_org,
        &c.version,
    );
    let rec = launch(state, cli, &plan, &before, rec, &input.options, quick).await?;
    Ok(json!({ "deployId": rec.deploy_id, "status": rec.status, "release": rec }))
}

#[tauri::command]
pub async fn release_start(state: State<'_, AppState>, input: StartInput) -> R<Value> {
    start(&state, input).await
}

/// Reads how a release ended, once it has, and keeps it in its record.
pub(crate) async fn settle(state: &AppState, id: &str) -> R<(Release, bool)> {
    let mut r = load(&state.dir, id)?;
    let Some(deploy_id) = r.deploy_id.clone() else {
        return Ok((r, false));
    };
    if FINISHED.contains(&r.status.as_str()) {
        return Ok((r, false));
    }
    let cli = get_sf(state).await?;
    let info = deploy::status_of(&cli, &r.target, &deploy_id, false)
        .await?
        .result;
    let status = info["status"].as_str().unwrap_or("").to_owned();
    if status.is_empty() {
        return Ok((r, false));
    }
    let ended = FINISHED.contains(&status.as_str());
    r.status = status;
    save(&state.dir, &r)?;
    if r.status == "Succeeded" {
        if let Some(first) = &r.undoes {
            if let Ok(mut f) = load(&state.dir, first) {
                f.undone_by = Some(r.id.clone());
                save(&state.dir, &f)?;
            }
        }
    }
    Ok((r, ended))
}

#[tauri::command]
pub async fn release_settle(app: AppHandle, state: State<'_, AppState>, id: String) -> R<Release> {
    let (r, ended) = settle(&state, &id).await?;
    if ended {
        let what = if r.undoes.is_some() {
            "undo"
        } else {
            "release"
        };
        let title = match r.status.as_str() {
            "Succeeded" => format!("The {what} is done"),
            "Canceled" => format!("The {what} was cancelled"),
            _ => format!("The {what} failed"),
        };
        // Only a courtesy: the page shows the same.
        crate::backup::notify(
            &app,
            "release",
            None,
            matches!(r.status.as_str(), "Succeeded" | "Canceled"),
            &title,
            &r.name,
        );
    }
    Ok(r)
}

// ---------------------------------------------------------------------------
// Looking back, and undoing
// ---------------------------------------------------------------------------

/// A release and what the target has of it now.
struct Look {
    rec: Release,
    sent: OrgCopy,
    now: OrgCopy,
    _work: WorkDir,
    /// Components that aren't as the release left them.
    differs: Vec<(Key, &'static str)>,
}

async fn look(state: &AppState, cli: &Sf, id: &str) -> R<Look> {
    let rec = load(&state.dir, id)?;
    if rec.status != "Succeeded" {
        return Err(bad(
            "Only a release that succeeded can be checked or undone.",
        ));
    }
    let dir = folder(&state.dir, id)?;
    let sent = OrgCopy {
        root: dir.join("sent"),
        files: rec
            .items
            .iter()
            .filter(|e| e.action != "delete")
            .map(|e| (e.key(), e.sent.clone()))
            .collect(),
        ..Default::default()
    };
    let wanted: BTreeSet<Key> = rec.items.iter().map(Entry::key).collect();
    let work = WorkDir::new("look")?;
    let now = fresh(
        cli,
        &work.path().join("p"),
        &rec.target,
        &wanted,
        &rec.version,
    )
    .await?;
    let differs = wanted
        .iter()
        .filter(|k| !same(&sent, &now, k))
        .map(|k| {
            let state = match (sent.files.contains_key(k), now.files.contains_key(k)) {
                (true, false) => "gone",
                (false, true) => "back",
                _ => "changed",
            };
            (k.clone(), state)
        })
        .collect();
    Ok(Look {
        rec,
        sent,
        now,
        _work: work,
        differs,
    })
}

/// What an undo does: components to put back as they were, ones to delete, and
/// ones it has to leave, with why.
fn undo_plan(rec: &Release, now: &Files) -> (BTreeSet<Key>, BTreeSet<Key>, Vec<(Key, String)>) {
    let (mut back, mut remove, mut leave) = (BTreeSet::new(), BTreeSet::new(), Vec::new());
    for e in &rec.items {
        let k = e.key();
        if e.action != "add" {
            back.insert(k);
        } else if let Some((_, why)) = CANT_REMOVE.iter().find(|(t, _)| *t == e.kind) {
            leave.push((k, (*why).to_owned()));
        } else if MERGED.contains(&e.kind.as_str()) {
            leave.push((k, "Its entries have to be deleted in Setup.".into()));
        } else if now.contains_key(&k) {
            remove.insert(k);
        }
    }
    (back, remove, leave)
}

pub(crate) async fn look_at(state: &AppState, id: &str) -> R<Value> {
    let cli = get_sf(state).await?;
    let l = look(state, &cli, id).await?;
    let (back, remove, leave) = undo_plan(&l.rec, &l.now.files);
    let list = |s: &BTreeSet<Key>| s.iter().map(key_json).collect::<Vec<_>>();
    let partly: Vec<Value> = back
        .iter()
        .filter(|k| MERGED.contains(&k.0.as_str()))
        .map(key_json)
        .collect();
    Ok(json!({
        "differs": l.differs.iter().map(|(k, s)| json!({ "type": k.0, "name": k.1, "state": s })).collect::<Vec<_>>(),
        "restore": list(&back),
        "remove": list(&remove),
        "leave": leave.iter().map(|(k, why)| json!({ "type": k.0, "name": k.1, "why": why })).collect::<Vec<_>>(),
        "partly": partly,
    }))
}

/// Reads the target again: whether it's as the release left it, and what an
/// undo would do.
#[tauri::command]
pub async fn release_look(state: State<'_, AppState>, id: String) -> R<Value> {
    cancellable(&state.release_cancel, look_at(&state, &id)).await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UndoInput {
    pub id: String,
    /// Undo even over changes made since the release.
    #[serde(default)]
    pub overwrite: bool,
    #[serde(default)]
    pub confirmed: Option<String>,
}

/// Puts the target back as it was before a release. An undo is a release of its
/// own, so it can be undone too.
pub(crate) async fn undo(state: &AppState, input: UndoInput) -> R<Value> {
    let cli = get_sf(state).await?;
    let first = load(&state.dir, &input.id)?;
    if first.undone_by.is_some() {
        return Err(bad("That release was already undone."));
    }
    guard(state, &cli, &first.target, input.confirmed.as_deref()).await?;
    let l = look(state, &cli, &input.id).await?;
    if !l.differs.is_empty() && !input.overwrite {
        return Err(bad(format!(
            "{} changed in the org since this release, so nothing was undone.",
            names(l.differs.iter().map(|(k, _)| k))
        )));
    }
    let (picks, deletes, _) = undo_plan(&l.rec, &l.now.files);
    if picks.is_empty() && deletes.is_empty() {
        return Err(bad("Nothing in this release can be undone from here."));
    }
    let old = OrgCopy {
        root: folder(&state.dir, &input.id)?.join("before"),
        files: l
            .rec
            .items
            .iter()
            .filter(|e| !e.before.is_empty())
            .map(|e| (e.key(), e.before.clone()))
            .collect(),
        ..Default::default()
    };
    debug_assert!(l.sent.root.ends_with("sent"));
    let plan = Plan {
        from: &old,
        picks,
        deletes,
        target: l.rec.target.clone(),
        version: l.rec.version.clone(),
    };
    let before = OrgCopy {
        root: l.now.root.clone(),
        files: l
            .now
            .files
            .iter()
            .filter(|(k, _)| plan.picks.contains(*k) || plan.deletes.contains(*k))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect(),
        ..Default::default()
    };
    let mut rec = new_record(
        &format!("Undo: {}", l.rec.name),
        "",
        &l.rec.source,
        &l.rec.target,
        &l.rec.version,
    );
    rec.undoes = Some(l.rec.id.clone());
    let rec = launch(state, &cli, &plan, &before, rec, &Options::default(), None).await?;
    Ok(json!({ "deployId": rec.deploy_id, "status": rec.status, "release": rec }))
}

#[tauri::command]
pub async fn release_undo(state: State<'_, AppState>, input: UndoInput) -> R<Value> {
    undo(&state, input).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(k: &str, n: &str) -> Key {
        (k.into(), n.into())
    }

    fn text(kind: &str, name: &str, body: &str) -> Text {
        let dir = WorkDir::new("test").unwrap();
        dir.write("f", body).unwrap();
        let k = key(kind, name);
        let copy = OrgCopy {
            root: dir.path().to_path_buf(),
            files: Files::from([(k.clone(), vec!["f".to_owned()])]),
            ..Default::default()
        };
        read_text(&copy, &k)
    }

    #[test]
    fn finds_what_a_component_uses() {
        let html = text(
            "LightningComponentBundle",
            "list",
            "<c-broker-card></c-broker-card>",
        );
        assert!(uses(&html, &key("LightningComponentBundle", "brokerCard")));
        assert!(!uses(&html, &key("LightningComponentBundle", "broker")));
        let apex = text(
            "ApexClass",
            "Points",
            "Integer n = [SELECT Tier__c FROM Member__c].size(); PointsRules.run();",
        );
        assert!(uses(&apex, &key("ApexClass", "PointsRules")));
        assert!(!uses(&apex, &key("ApexClass", "Rules")));
        assert!(uses(&apex, &key("CustomField", "Member__c.Tier__c")));
        // The same field name on an object it doesn't mention.
        assert!(!uses(&apex, &key("CustomField", "Partner__c.Tier__c")));
        let field = text(
            "CustomField",
            "Member__c.Level__c",
            "<formula>Tier__c</formula>",
        );
        assert!(uses(&field, &key("CustomField", "Member__c.Tier__c")));
        assert!(uses(&field, &key("CustomObject", "Member__c")));
        let report = text("Report", "Sales/EMEA", "");
        assert!(uses(&report, &key("Report", "Sales")));
        assert!(!uses(&report, &key("Report", "Sal")));
        let layout = text(
            "Layout",
            "Member__c-Member Layout",
            "<field>Tier__c</field>",
        );
        assert!(uses(&layout, &key("CustomField", "Member__c.Tier__c")));
    }

    #[test]
    fn warns_about_risky_fields() {
        let k = key("CustomField", "A__c.B__c");
        let old = "<type>Text</type><length>80</length><required>false</required>";
        let new = "<type>Text</type><length>40</length><required>true</required>";
        let w = cautions(&k, new, Some(old));
        assert_eq!(w.len(), 2, "{w:?}");
        assert!(cautions(&k, old, Some(old)).is_empty());
        assert!(cautions(&k, "<type>Number</type>", Some(old))[0].contains("from Text to Number"));
        assert_eq!(cautions(&k, new, None).len(), 1);
        let site = key("RemoteSiteSetting", "S");
        assert_eq!(
            cautions(
                &site,
                "<url>https://x--uat.sandbox.my.salesforce.com</url>",
                None
            )
            .len(),
            1
        );
    }

    #[test]
    fn what_could_not_be_read_is_not_new() {
        let dir = WorkDir::new("test").unwrap();
        dir.write("a", "1").unwrap();
        let k = key("ApexClass", "A");
        let listed = BTreeMap::from([(k.clone(), Seen::default())]);
        let source = OrgCopy {
            root: dir.path().to_path_buf(),
            files: Files::from([(k.clone(), vec!["a".to_owned()])]),
            ..Default::default()
        };
        let empty = OrgCopy::default();
        let (states, unread) = compare_copies(&source, &empty, &listed, &listed);
        assert!(states.is_empty());
        assert_eq!(unread, vec![k.clone()]);
        let (states, _) = compare_copies(&source, &empty, &listed, &BTreeMap::new());
        assert_eq!(states[&k], "new");
        let (states, _) = compare_copies(&empty, &source, &BTreeMap::new(), &listed);
        assert_eq!(states[&k], "targetOnly");
    }

    #[test]
    fn needs_to_hear_that_a_component_is_missing() {
        let wanted = BTreeSet::from([key("Layout", "A-A %28x%29"), key("ApexClass", "B")]);
        let copy = OrgCopy {
            missing: BTreeSet::from([key("Layout", "A-A (x)")]),
            ..Default::default()
        };
        assert_eq!(unknown(&copy, &wanted), vec![&key("ApexClass", "B")]);
    }

    #[test]
    fn keeps_only_the_orgs_own_components() {
        let m = |name: &str, ns: Option<&str>| json!({ "name": name, "namespace": ns, "managed": "unmanaged" });
        assert!(own("ApexClass", &m("A", None)));
        assert!(!own("ApexClass", &m("x__A", Some("x"))));
        assert!(!own("CustomField", &m("Points__dlm.X__c", None)));
        assert!(!own("CustomObject", &m("Account", None)));
        assert!(own("CustomObject", &m("Tier__c", None)));
    }

    #[test]
    fn refuses_paths_and_ids_that_lead_elsewhere() {
        for p in ["", "/etc/passwd", "../x", "a/../../x"] {
            assert!(safe_rel(p).is_err(), "{p}");
        }
        assert!(safe_rel("force-app/main/default/classes/A.cls").is_ok());
        let d = Path::new("/tmp");
        for id in ["", "r", "../r1", "r1/..", "x12"] {
            assert!(folder(d, id).is_err(), "{id}");
        }
        assert!(folder(d, "r1700000000000").is_ok());
    }
}
