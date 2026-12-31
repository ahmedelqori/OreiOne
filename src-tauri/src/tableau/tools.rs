//! The Tableau Next page's other tabs: everything a workspace holds (Explore and
//! Check work from that), a measure's value (Numbers), Data Cloud SQL, and saved
//! versions (Backups). Changing a formula, duplicating, restoring and adding a
//! workspace write to one org, and ask first when it's production. What a formula
//! or a restore replaces is saved to Downloads first.

use super::*;
use crate::commands::join_err;

/// Rows of an SQL answer that go to the window.
const MAX_ROWS: usize = 10_000;
const MAX_SQL: usize = 100_000;
/// Times a running query is asked about, 10 seconds each.
const MAX_LOOKS: usize = 30;
/// Saved versions listed, newest first.
const MAX_SAVED: usize = 500;
const MAX_FILE: u64 = 50 * 1024 * 1024;

pub(super) async fn side(state: &AppState, target: &str) -> R<Side> {
    Side::new(&get_sf(state).await?, target).await
}

/// One org to write to, and its Id: production asks first.
async fn own(state: &AppState, target: &str, confirmed: Option<&str>) -> R<(Side, Option<String>)> {
    let side = side(state, target).await?;
    let org = org_class(state, &side.sf, &side.target).await?;
    if !org.allows(&side.target, confirmed) {
        let confirm = org.key(&side.target);
        return Err(SfError::Production { org, confirm });
    }
    Ok((side, org.org_id))
}

fn check_label(label: &str) -> R<String> {
    let label = label.trim();
    if label.is_empty() || label.chars().count() > 80 {
        return Err(invalid("Give it a name of 1 to 80 characters."));
    }
    Ok(label.to_owned())
}

/// Where Salesforce shows an asset, from "dashboard/Name".
pub fn web_path(asset: &str) -> R<String> {
    let (kind, name) = asset.split_once('/').unwrap_or_default();
    let name = check_name(name)?;
    match kind {
        "workspace" => Ok(format!("tableau/workspace/{name}")),
        "model" => Ok(format!("tableau/sdm/{name}/edit")),
        "dashboard" | "visualization" => Ok(format!("tableau/{kind}/{name}/edit")),
        _ => Err(invalid("Pick an asset to open.")),
    }
}

// ---------------------------------------------------------------------------
// A whole workspace
// ---------------------------------------------------------------------------

/// An asset with all Salesforce says about it, or why it couldn't be read.
#[derive(Debug, Clone, Serialize)]
pub struct Whole {
    #[serde(flatten)]
    pub asset: Asset,
    pub label: String,
    pub body: Value,
    pub error: Option<String>,
}

/// Every asset of a workspace. One that can't be read doesn't stop the others.
async fn read_all(side: &Side, workspace: &str) -> R<Vec<Whole>> {
    let w = check_name(workspace)?;
    let listed = workspace_assets(side, &w).await?;
    let items: Vec<(Asset, String)> = assets_of(&listed)
        .into_iter()
        .map(|a| {
            let label = unescape(text(&a, "label"));
            Ok((serde_json::from_value(a).map_err(join_err)?, label))
        })
        .collect::<R<_>>()?;
    each(items, |(asset, label)| {
        let side = side.clone();
        async move {
            let read = match check_name(&asset.name) {
                Ok(_) => side.asset(&asset).await,
                Err(e) => Err(e),
            };
            let (body, error) = match read {
                Ok(Some(b)) => (b, None),
                Ok(None) => (
                    Value::Null,
                    Some("Salesforce lists it but can't find it.".into()),
                ),
                Err(e @ (SfError::Command { .. } | SfError::Timeout | SfError::Invalid(_))) => {
                    (Value::Null, Some(e.to_string()))
                }
                // Signed out, stopped, locked: the others would fail the same way.
                Err(e) => return Err(e),
            };
            Ok(Whole {
                asset,
                label,
                body,
                error,
            })
        }
    })
    .await
}

#[tauri::command]
pub async fn tableau_read(
    state: State<'_, AppState>,
    target: String,
    workspace: String,
) -> R<Vec<Whole>> {
    cancellable(&state.tableau_read_cancel, async {
        read_all(&side(&state, &target).await?, &workspace).await
    })
    .await
}

#[tauri::command]
pub fn tableau_read_stop(state: State<'_, AppState>) -> R<()> {
    cancel(&state.tableau_read_cancel)
}

// ---------------------------------------------------------------------------
// Numbers and SQL. Both are POSTs that only read.
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
pub struct Param {
    pub name: String,
    pub value: String,
}

/// What went wrong with a formula, without the trace around it.
fn formula_error(message: &str) -> String {
    let m = message
        .split_once("Error Message:")
        .map_or(message, |(_, m)| m)
        .trim();
    match m.split_once('|') {
        Some((step, rest)) if step.chars().all(|c| c.is_ascii_uppercase() || c == '_') => {
            rest.trim().to_owned()
        }
        _ => m.to_owned(),
    }
}

/// The total of a model's calculated measure, over all of the model's rows.
async fn measure(side: &Side, model: &str, field: &str, params: &[Param]) -> R<Value> {
    let mut query = json!({
        "fields": [{ "expression": { "semanticField": { "name": check_name(field)? } }, "alias": "v" }],
    });
    if !params.is_empty() {
        let all = params
            .iter()
            .map(|p| Ok(json!({ "name": check_name(&p.name)?, "value": p.value })))
            .collect::<R<Vec<_>>>()?;
        query["parameters"] = json!(all);
    }
    let body = json!({ "semanticModelId": check_name(model)?, "structuredSemanticQuery": query });
    let sent = side.send("semantic-engine/gateway", Some(("POST", &body)));
    let got = sent.await.map_err(|e| match e {
        SfError::Command { message, name } => SfError::Command {
            message: formula_error(&message),
            name,
        },
        e => e,
    })?;
    got.pointer("/queryResults/queryData/rows/0/values/0")
        .cloned()
        .ok_or_else(|| invalid("Salesforce gave no value for it."))
}

#[tauri::command]
pub async fn tableau_measure(
    state: State<'_, AppState>,
    target: String,
    model: String,
    field: String,
    params: Vec<Param>,
) -> R<Value> {
    measure(&side(&state, &target).await?, &model, &field, &params).await
}

#[derive(Debug, Serialize)]
pub struct Rows {
    pub columns: Vec<String>,
    pub rows: Vec<Value>,
    /// How many the query found, when that's more than `rows` has.
    pub total: u64,
}

/// Data Cloud SQL without its last semicolon and the comments before it, when it's a query.
fn check_sql(sql: &str) -> R<&str> {
    let mut s = sql.trim().trim_end_matches(';').trim_end();
    while let Some(end) = [("--", "\n"), ("/*", "*/")]
        .iter()
        .find_map(|(open, close)| s.starts_with(open).then_some(*close))
    {
        s = s.split_once(end).map_or("", |(_, rest)| rest.trim_start());
    }
    if s.len() > MAX_SQL {
        return Err(invalid("That query is too long."));
    }
    let first = s.split(|c: char| !c.is_ascii_alphabetic()).next();
    match first.unwrap_or("").to_ascii_lowercase().as_str() {
        "select" | "with" => Ok(s),
        _ => Err(invalid("Start with SELECT or WITH. This page only reads.")),
    }
}

/// Whether an answer came before its rows: the query still runs, or it's over and
/// found rows that aren't in the answer.
fn waits_for_rows(got: &Value) -> bool {
    let status = &got["status"];
    match status["completionStatus"].as_str() {
        Some("Running" | "Unspecified") => true,
        _ => list(got, "data").is_empty() && status["rowCount"].as_u64().unwrap_or(0) > 0,
    }
}

/// `space`: the data space, or '' for the default one.
pub(super) async fn run_sql(side: &Side, sql: &str, space: &str) -> R<Rows> {
    let body = json!({ "sql": check_sql(sql)? });
    let space = encode(if space.is_empty() { "default" } else { space });
    let path = format!("ssot/query-sql?dataspace={space}");
    let mut got = side.send(&path, Some(("POST", &body))).await?;
    // A long query answers before it has rows. Its Id comes encoded already.
    let id = got.pointer("/status/queryId").and_then(Value::as_str);
    let id = id.unwrap_or("").to_owned();
    let running = |v: &Value| {
        matches!(
            v["completionStatus"].as_str(),
            Some("Running" | "Unspecified")
        )
    };
    if waits_for_rows(&got) && !id.is_empty() {
        let mut looks = 0;
        let status = loop {
            if !running(&got["status"]) {
                break got["status"].clone();
            }
            let path = format!("ssot/query-sql/{id}?dataspace={space}&waitTimeMs=10000");
            let status = side.send(&path, None).await?;
            if !running(&status) {
                break status;
            }
            looks += 1;
            if looks == MAX_LOOKS {
                return Err(invalid(
                    "Data Cloud is still running this query after 5 minutes. Try a smaller one.",
                ));
            }
        };
        if status["rowCount"].as_u64() != Some(0) {
            let path =
                format!("ssot/query-sql/{id}/rows?dataspace={space}&offset=0&rowLimit={MAX_ROWS}");
            let page = side.send(&path, None).await?;
            got["data"] = page["data"].clone();
            if list(&got, "metadata").is_empty() {
                got["metadata"] = page["metadata"].clone();
            }
        }
        got["status"] = status;
    }
    let columns = list(&got, "metadata")
        .iter()
        .map(|c| text(c, "name").to_owned())
        .collect();
    let mut rows = match got.get_mut("data").map(Value::take) {
        Some(Value::Array(a)) => a,
        _ => Vec::new(),
    };
    let found = got.pointer("/status/rowCount").and_then(Value::as_u64);
    let total = found.unwrap_or(0).max(rows.len() as u64);
    rows.truncate(MAX_ROWS);
    Ok(Rows {
        columns,
        rows,
        total,
    })
}

#[tauri::command]
pub async fn tableau_sql(state: State<'_, AppState>, target: String, sql: String) -> R<Rows> {
    check_sql(&sql)?;
    cancellable(&state.tableau_sql_cancel, async {
        run_sql(&side(&state, &target).await?, &sql, "").await
    })
    .await
}

#[tauri::command]
pub fn tableau_sql_stop(state: State<'_, AppState>) -> R<()> {
    cancel(&state.tableau_sql_cancel)
}

// ---------------------------------------------------------------------------
// Changing one org
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
pub struct FormulaInput {
    pub target: String,
    pub model: String,
    /// A measure, or else a dimension.
    pub measure: bool,
    pub field: String,
    /// The formula the person started from.
    pub was: String,
    pub formula: String,
    #[serde(default)]
    pub confirmed: Option<String>,
}

async fn formula(state: &AppState, input: FormulaInput, folder: &Path) -> R<()> {
    let asset = Asset {
        kind: Kind::Model,
        name: check_name(&input.model)?,
    };
    if input.formula.trim().is_empty() {
        return Err(invalid("Write a formula first."));
    }
    let part = if input.measure {
        "calculated-measurements"
    } else {
        "calculated-dimensions"
    };
    let model = format!("{}/{}", asset.kind.path(), asset.name);
    let path = format!("{model}/{part}/{}", check_name(&input.field)?);
    let (side, org) = own(state, &input.target, input.confirmed.as_deref()).await?;
    let gone = || invalid(format!("{} isn't in the org anymore.", input.field));
    let mut body = side.find(&path).await?.ok_or_else(gone)?;
    if body.get("isSystemDefinition") == Some(&Value::Bool(true)) {
        return Err(invalid(
            "Salesforce made this field, so it can't be changed.",
        ));
    }
    if unescape(text(&body, "expression")) != input.was {
        return Err(invalid(
            "Someone changed this formula since you opened it. Refresh, then try again.",
        ));
    }
    let whole = side.asset(&asset).await?.ok_or_else(gone)?;
    let saved = Saved {
        folder,
        org_id: org.as_deref(),
    };
    keep(saved, &side.target, &asset, &whole)?;
    strip(&mut body, MODEL_READ_ONLY);
    unescape_all(&mut body);
    body["expression"] = json!(input.formula);
    side.write("PUT", &path, &body).await?;
    Ok(())
}

/// Changes the formula of a model's calculated field.
#[tauri::command]
pub async fn tableau_formula(
    app: AppHandle,
    state: State<'_, AppState>,
    input: FormulaInput,
) -> R<()> {
    formula(&state, input, &kept(&app)?).await
}

#[derive(Debug, Clone, Deserialize)]
pub struct DuplicateInput {
    pub target: String,
    pub asset: Asset,
    pub name: String,
    pub label: String,
    #[serde(default)]
    pub confirmed: Option<String>,
}

async fn duplicate(state: &AppState, input: DuplicateInput, folder: &Path) -> R<Created> {
    let label = check_label(&input.label)?;
    check_name(&input.asset.name)?;
    let copy = Asset {
        kind: input.asset.kind,
        name: check_name(&input.name)?,
    };
    if copy.kind == Kind::Workspace {
        return Err(invalid("Pick an asset, not a workspace."));
    }
    let (side, org) = own(state, &input.target, input.confirmed.as_deref()).await?;
    let mut source = side.needed(&input.asset).await?;
    if copy.kind == Kind::Model && source.get("baseModels").is_some_and(filled) {
        return Err(invalid(
            "It extends another model, which OreiOne can't copy yet.",
        ));
    }
    if side.asset(&copy).await?.is_some() {
        return Err(invalid(format!("There's already one named {}.", copy.name)));
    }
    let name = if copy.kind == Kind::Model {
        "apiName"
    } else {
        "name"
    };
    source[name] = json!(copy.name);
    source["label"] = json!(label);
    // Salesforce names a visualization's view after it.
    if let Some(Value::Object(v)) = source.get_mut("view") {
        v.insert("name".into(), json!(format!("{}_default", copy.name)));
    }
    let home = home_of(copy.kind, &source).to_owned();
    let saved = Saved {
        folder,
        org_id: org.as_deref(),
    };
    place(&side, &copy, &source, None, Home::Id(&home), saved).await
}

/// The workspace a body says it's in: a model's Id, the others' name.
fn home_of(kind: Kind, body: &Value) -> &str {
    match kind {
        Kind::Model => text(body, "workspaceId"),
        Kind::Dashboard => text(body, "workspaceIdOrApiName"),
        _ => body.get("workspace").map_or("", |w| text(w, "name")),
    }
}

/// Copies an asset under another name, in the workspace it's in.
#[tauri::command]
pub async fn tableau_duplicate(
    app: AppHandle,
    state: State<'_, AppState>,
    input: DuplicateInput,
) -> R<Created> {
    duplicate(&state, input, &kept(&app)?).await
}

/// Adds an empty workspace.
#[tauri::command]
pub async fn tableau_add_workspace(
    state: State<'_, AppState>,
    target: String,
    name: String,
    label: String,
    confirmed: Option<String>,
) -> R<()> {
    let body = json!({ "name": check_name(&name)?, "label": check_label(&label)? });
    let (side, _) = own(&state, &target, confirmed.as_deref()).await?;
    side.write("POST", Kind::Workspace.path(), &body).await?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Saved versions
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct BackedUp {
    /// The folder's name, in the backups folder.
    pub folder: String,
    pub saved: usize,
    pub failed: Vec<String>,
}

async fn back_up(state: &AppState, target: &str, workspace: &str, folder: &Path) -> R<BackedUp> {
    let side = side(state, target).await?;
    let org = org_class(state, &side.sf, &side.target).await?;
    let (good, bad): (Vec<Whole>, Vec<Whole>) = read_all(&side, workspace)
        .await?
        .into_iter()
        .partition(|w| w.error.is_none());
    if good.is_empty() {
        return Err(invalid(match bad.first() {
            Some(b) => format!(
                "Nothing could be read. {}",
                b.error.as_deref().unwrap_or("")
            ),
            None => "This workspace is empty.".into(),
        }));
    }
    let failed = |e: std::io::Error| invalid(format!("Couldn't write the backup: {e}"));
    let time = chrono::Local::now().format("%Y-%m-%d %H.%M.%S");
    let name = download_file_name(&format!("{time} {workspace} {}", side.target), "json", 1);
    let name = name.trim_end_matches(".json").to_owned();
    let to = folder.join(&name);
    std::fs::create_dir_all(&to).map_err(failed)?;
    for w in &good {
        let kind = json!(w.asset.kind);
        let file = format!("{} {}.json", kind.as_str().unwrap_or(""), w.asset.name);
        let body = marked(&w.asset, org.org_id.as_deref(), &w.body);
        std::fs::write(to.join(file), format!("{body:#}")).map_err(failed)?;
    }
    Ok(BackedUp {
        folder: name,
        saved: good.len(),
        failed: bad
            .into_iter()
            .map(|b| format!("{}: {}", b.label, b.error.unwrap_or_default()))
            .collect(),
    })
}

/// Saves every asset of a workspace to a folder in Downloads.
#[tauri::command]
pub async fn tableau_back_up(
    app: AppHandle,
    state: State<'_, AppState>,
    target: String,
    workspace: String,
) -> R<BackedUp> {
    let folder = kept(&app)?;
    cancellable(
        &state.tableau_back_up_cancel,
        back_up(&state, &target, &workspace, &folder),
    )
    .await
}

#[tauri::command]
pub fn tableau_back_up_stop(state: State<'_, AppState>) -> R<()> {
    cancel(&state.tableau_back_up_cancel)
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SavedVersion {
    /// Its path in the backups folder.
    pub id: String,
    /// The workspace backup it's part of.
    pub set: Option<String>,
    /// Like 2026-12-25T10:00:00, in this computer's time.
    pub at: String,
    #[serde(flatten)]
    pub asset: Asset,
    pub label: String,
}

#[derive(Debug, Serialize)]
pub struct SavedVersions {
    pub items: Vec<SavedVersion>,
    /// Whether there are older ones that aren't listed.
    pub more: bool,
}

/// What an unmarked version is, by what only that kind has.
fn kind_of(body: &Value) -> Option<Kind> {
    [
        ("visualSpecification", Kind::Visualization),
        ("widgets", Kind::Dashboard),
        ("apiName", Kind::Model),
    ]
    .into_iter()
    .find(|(k, _)| body.get(k).is_some())
    .map(|(_, kind)| kind)
}

fn time_of(name: &str) -> Option<String> {
    let t = chrono::NaiveDateTime::parse_from_str(name.get(..19)?, "%Y-%m-%d %H.%M.%S").ok()?;
    Some(t.format("%Y-%m-%dT%H:%M:%S").to_string())
}

/// A saved version by its path in the backups folder, with what's in it, when it's
/// from this org. Versions from before they were marked go by the connection's name.
fn load(folder: &Path, id: &str, org_id: Option<&str>, target: &str) -> R<(SavedVersion, Value)> {
    let bad = || invalid("That isn't a saved version from this org.");
    let parts: Vec<&str> = id.split('/').collect();
    let plain = |p: &&str| !p.is_empty() && !p.starts_with('.') && !p.contains('\\');
    if parts.len() > 2 || !parts.iter().all(plain) || !id.ends_with(".json") {
        return Err(bad());
    }
    let path = folder.join(id);
    let info = std::fs::symlink_metadata(&path).map_err(|_| bad())?;
    if !info.is_file() || info.len() > MAX_FILE {
        return Err(bad());
    }
    let bytes = std::fs::read(&path).map_err(|_| bad())?;
    let body: Value = serde_json::from_slice(&bytes).map_err(|_| bad())?;
    let mark = body.get(MARK);
    let kind = match mark {
        Some(m) => serde_json::from_value(m["kind"].clone()).ok(),
        None => kind_of(&body),
    }
    .ok_or_else(bad)?;
    let name = text(
        &body,
        if kind == Kind::Model {
            "apiName"
        } else {
            "name"
        },
    );
    let asset = Asset {
        kind,
        name: check_name(name)?,
    };
    let at = time_of(parts[0]).ok_or_else(bad)?;
    let mine = match mark.and_then(|m| m["org"].as_str()) {
        Some(o) => Some(o) == org_id,
        None => {
            let time = parts[0].get(..19).unwrap_or("");
            download_file_name(&format!("{time} {name} {target}"), "json", 1) == parts[0]
        }
    };
    if !mine {
        return Err(bad());
    }
    let version = SavedVersion {
        id: id.to_owned(),
        set: (parts.len() == 2).then(|| parts[0].to_owned()),
        at,
        label: unescape(text(&body, "label")),
        asset,
    };
    Ok((version, body))
}

/// This org's saved versions, newest first. Files that aren't one are left out.
fn saved_versions(folder: &Path, org_id: Option<&str>, target: &str) -> SavedVersions {
    let names = |p: &Path| -> Vec<(String, bool)> {
        let mut out: Vec<_> = std::fs::read_dir(p)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| Some((e.file_name().into_string().ok()?, e.path().is_dir())))
            .collect();
        out.sort();
        out
    };
    let mut items = Vec::new();
    for (name, is_dir) in names(folder).into_iter().rev() {
        let ids = if is_dir {
            let inside = names(&folder.join(&name)).into_iter();
            inside.map(|(f, _)| format!("{name}/{f}")).collect()
        } else {
            vec![name]
        };
        for id in ids {
            if let Ok((v, _)) = load(folder, &id, org_id, target) {
                if items.len() == MAX_SAVED {
                    return SavedVersions { items, more: true };
                }
                items.push(v);
            }
        }
    }
    SavedVersions { items, more: false }
}

async fn class_of(state: &AppState, target: &str) -> R<(String, Option<String>)> {
    let target = sf::check_target(target)?;
    let s = get_sf(state).await?;
    let org = org_class(state, &s, &target).await?;
    Ok((target, org.org_id))
}

#[tauri::command]
pub async fn tableau_saved(
    app: AppHandle,
    state: State<'_, AppState>,
    target: String,
) -> R<SavedVersions> {
    let folder = kept(&app)?;
    let (target, org) = class_of(&state, &target).await?;
    tauri::async_runtime::spawn_blocking(move || saved_versions(&folder, org.as_deref(), &target))
        .await
        .map_err(join_err)
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Difference {
    /// Whether the org still has it.
    pub exists: bool,
    /// What restoring would change, or None when nothing differs.
    pub changes: Option<Changes>,
}

async fn difference(state: &AppState, target: &str, id: &str, folder: &Path) -> R<Difference> {
    let (target, org) = class_of(state, target).await?;
    let (v, body) = load(folder, id, org.as_deref(), &target)?;
    let now = side(state, &target).await?.asset(&v.asset).await?;
    Ok(Difference {
        exists: now.is_some(),
        changes: now.and_then(|n| changes(v.asset.kind, &body, &n)),
    })
}

/// Says what restoring a saved version would do. Only reads.
#[tauri::command]
pub async fn tableau_restore_check(
    app: AppHandle,
    state: State<'_, AppState>,
    target: String,
    id: String,
) -> R<Difference> {
    difference(&state, &target, &id, &kept(&app)?).await
}

async fn restore(
    state: &AppState,
    target: &str,
    id: &str,
    confirmed: Option<&str>,
    folder: &Path,
) -> R<Created> {
    let (side, org) = own(state, target, confirmed).await?;
    let (v, body) = load(folder, id, org.as_deref(), &side.target)?;
    let now = side.asset(&v.asset).await?;
    let home = home_of(v.asset.kind, &body);
    let saved = Saved {
        folder,
        org_id: org.as_deref(),
    };
    place(&side, &v.asset, &body, now.as_ref(), Home::Id(home), saved).await
}

/// Puts a saved version back in the org it came from. The version it replaces is
/// saved too.
#[tauri::command]
pub async fn tableau_restore(
    app: AppHandle,
    state: State<'_, AppState>,
    target: String,
    id: String,
    confirmed: Option<String>,
) -> R<Created> {
    restore(&state, &target, &id, confirmed.as_deref(), &kept(&app)?).await
}

/// Shows the folder with the saved versions.
#[tauri::command]
pub fn tableau_show_saved(app: AppHandle) -> R<()> {
    let folder = kept(&app)?;
    std::fs::create_dir_all(&folder)
        .map_err(|e| invalid(format!("Couldn't open the folder: {e}")))?;
    tauri_plugin_opener::reveal_item_in_dir(&folder)
        .map_err(|e| invalid(format!("Couldn't show the folder: {e}")))
}

#[cfg(all(test, unix))]
mod tests {
    use super::super::tests::{Pretend, DEV, PROD, UAT};
    use super::*;

    #[test]
    fn knows_when_rows_are_still_to_come() {
        let answer = |status: &str, rows: u64, data: Value| {
            waits_for_rows(
                &json!({ "data": data, "status": { "completionStatus": status, "rowCount": rows } }),
            )
        };
        assert!(answer("Running", 0, json!([])));
        assert!(answer("Unspecified", 0, json!([])));
        assert!(answer("ResultsProduced", 100, json!([])));
        assert!(!answer("ResultsProduced", 0, json!([])));
        assert!(!answer("Finished", 1, json!([[1]])));
        assert!(!waits_for_rows(&json!({ "data": [[1]] })));
    }

    const WON: &str = "SUM(IF [Lv].[Stage] = \"Won\" THEN 1 END)";

    fn model() -> Asset {
        Asset {
            kind: Kind::Model,
            name: "Sales_Model".into(),
        }
    }

    fn edit(target: &str, was: &str) -> FormulaInput {
        FormulaInput {
            target: target.into(),
            model: "Sales_Model".into(),
            measure: true,
            field: "Won_clc".into(),
            was: was.into(),
            formula: "SUM([Lv].[Total]) * 2".into(),
            confirmed: None,
        }
    }

    fn won(p: &Pretend) -> String {
        let m = &p.has(UAT)["ssot/semantic/models/Sales_Model"];
        text(&m["semanticCalculatedMeasurements"][0], "expression").to_owned()
    }

    #[tokio::test]
    async fn a_formula_changes_after_the_model_is_saved_and_can_be_restored() {
        let p = Pretend::new("formula", |_| {});
        let kept = p.dir.join("kept");
        // Someone else's change isn't written over.
        let r = formula(&p.state, edit(UAT, "SUM(1)"), &kept).await;
        assert!(matches!(r, Err(SfError::Invalid(_))));
        assert!(!kept.exists());

        formula(&p.state, edit(UAT, WON), &kept).await.unwrap();
        assert_eq!(won(&p), "SUM([Lv].[Total]) * 2");
        let list = saved_versions(&kept, Some("00D000000000001AAA"), UAT);
        assert_eq!((list.items.len(), list.more), (1, false));
        assert_eq!(list.items[0].asset, model());
        // Another org's list doesn't have it, and can't restore it.
        let other = saved_versions(&kept, Some("00D000000000002AAA"), DEV);
        assert!(other.items.is_empty());
        let id = &list.items[0].id;
        assert!(restore(&p.state, DEV, id, None, &kept).await.is_err());

        let d = difference(&p.state, UAT, id, &kept).await.unwrap();
        assert_eq!(d.changes.unwrap().changed, ["Won_clc"]);
        let made = restore(&p.state, UAT, id, None, &kept).await.unwrap();
        assert_eq!(made.state, "updated");
        assert_eq!(won(&p), WON);
    }

    #[tokio::test]
    async fn reads_a_workspace_with_more_than_one_page() {
        let p = Pretend::new("pages", |orgs| {
            let assets = (0..230)
                .map(|i| json!({"assetType": "MktDataLakeObject", "name": format!("Lake_{i}")}));
            let has = &mut orgs[UAT]["has"]["tableau/workspaces/Sales/assets"]["workspaceAssets"];
            let mut all: Vec<Value> = assets.collect();
            all.extend(has.as_array().unwrap().clone());
            *has = Value::Array(all);
        });
        let side = side(&p.state, UAT).await.unwrap();
        assert_eq!(read_all(&side, "Sales").await.unwrap().len(), 3);
        let all = workspace_assets(&side, "Sales").await.unwrap();
        assert_eq!(all["workspaceAssets"].as_array().unwrap().len(), 233);
    }

    #[tokio::test]
    async fn a_backed_up_workspace_restores_what_was_deleted() {
        let p = Pretend::new("backup", |_| {});
        let kept = p.dir.join("kept");
        let b = back_up(&p.state, UAT, "Sales", &kept).await.unwrap();
        assert_eq!((b.saved, b.failed.len()), (3, 0));
        let list = saved_versions(&kept, Some("00D000000000001AAA"), UAT).items;
        assert_eq!(list.len(), 3);
        assert!(list.iter().all(|v| v.set.as_ref() == Some(&b.folder)));

        let file = p.dir.join("orgs.json");
        let text = std::fs::read_to_string(&file).unwrap();
        let mut orgs: Value = serde_json::from_str(&text).unwrap();
        let has = orgs[UAT]["has"].as_object_mut().unwrap();
        has.remove("tableau/visualizations/Won_Deals").unwrap();
        std::fs::write(&file, orgs.to_string()).unwrap();
        let viz = list.iter().find(|v| v.asset.name == "Won_Deals").unwrap();
        let d = difference(&p.state, UAT, &viz.id, &kept).await.unwrap();
        assert!(!d.exists);
        let made = restore(&p.state, UAT, &viz.id, None, &kept).await.unwrap();
        assert_eq!(made.state, "created");
        assert_eq!(
            p.has(UAT)["tableau/visualizations/Won_Deals"]["workspace"],
            json!({"name": "Sales"})
        );
    }

    #[tokio::test]
    async fn duplicates_get_their_own_name_and_never_replace() {
        let p = Pretend::new("copies", |_| {});
        let kept = p.dir.join("kept");
        for (kind, from, to) in [
            (Kind::Model, "Sales_Model", "Sales_Model_2"),
            (Kind::Visualization, "Won_Deals", "Won_Deals_2"),
            (Kind::Dashboard, "Sales_Dashboard", "Sales_Dashboard_2"),
        ] {
            let input = DuplicateInput {
                target: UAT.into(),
                asset: Asset {
                    kind,
                    name: from.into(),
                },
                name: to.into(),
                label: "Copy".into(),
                confirmed: None,
            };
            let made = duplicate(&p.state, input.clone(), &kept).await.unwrap();
            assert_eq!((made.state, made.problems.len()), ("created", 0));
            assert!(duplicate(&p.state, input, &kept).await.is_err());
        }
        let has = p.has(UAT);
        let viz = &has["tableau/visualizations/Won_Deals_2"];
        assert_eq!(viz["view"]["name"], "Won_Deals_2_default");
        assert_eq!(viz["label"], "Copy");
        assert!(has.get("ssot/semantic/models/Sales_Model").is_some());
    }

    #[tokio::test]
    async fn production_asks_before_a_change() {
        let p = Pretend::new("tools-asks", |_| {});
        let r = formula(&p.state, edit(PROD, WON), &p.dir.join("kept")).await;
        assert!(matches!(r, Err(SfError::Production { .. })));
    }

    #[test]
    fn versions_from_before_the_mark_go_by_the_connections_name() {
        let dir = std::env::temp_dir().join(format!("mdivo-sf-saved-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let body = json!({"name": "Won", "label": "Won", "visualSpecification": {}});
        let file = "2026-12-24 17.55.32 Won acme-preprod.json";
        std::fs::write(dir.join(file), body.to_string()).unwrap();
        std::fs::write(dir.join("notes.json"), "{}").unwrap();
        let mine = saved_versions(&dir, None, "acme-preprod").items;
        assert_eq!(mine.len(), 1);
        assert_eq!(mine[0].at, "2026-12-24T17:55:32");
        assert_eq!(mine[0].asset.kind, Kind::Visualization);
        assert!(saved_versions(&dir, None, "preprod").items.is_empty());
        for bad in ["../x.json", "/etc/x.json", "a/b/c.json", ".x.json", file] {
            let r = load(&dir, bad, None, "other");
            assert!(r.is_err(), "{bad}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn only_queries_run_and_errors_are_short() {
        assert_eq!(check_sql(" select 1 ;\n").unwrap(), "select 1");
        assert!(check_sql("WITH a AS (SELECT 1) SELECT * FROM a").is_ok());
        assert_eq!(check_sql("-- all\n\n--\nSELECT 1").unwrap(), "SELECT 1");
        assert_eq!(
            check_sql("/* Members,\n by tier */ -- mine\nSELECT 1").unwrap(),
            "SELECT 1"
        );
        assert!(check_sql("/* SELECT 1 */ DROP TABLE a").is_err());
        for bad in ["", "DELETE FROM x", "selected", "-- hi", "-- a\nDROP x"] {
            assert!(check_sql(bad).is_err(), "{bad}");
        }
        let long = "An error occurred in Semantic Layer. TraceId: 64 Status: INVALID_ARGUMENT Error Message: QUERY_PREPARE|Failed to resolve semantic field X.  ";
        assert_eq!(formula_error(long), "Failed to resolve semantic field X.");
        assert_eq!(formula_error("No access"), "No access");
        assert_eq!(web_path("model/Sales").unwrap(), "tableau/sdm/Sales/edit");
        assert!(web_path("dashboard/../x").is_err() && web_path("user/X").is_err());
    }

    /// Only reads, from a real org: a whole workspace (saved to a file to try the
    /// page's checks on), one measure and one query.
    ///
    /// ```text
    /// MDIVO_SF_FROM=<sandbox> MDIVO_SF_WORKSPACE=<name> MDIVO_SF_OUT=<file> \
    ///   cargo test --lib tools::tests::reads_a_real -- --ignored --nocapture
    /// ```
    #[tokio::test]
    #[ignore]
    async fn reads_a_real_workspace() {
        let var = |k: &str| std::env::var(k).unwrap();
        let state = AppState::new(
            std::env::temp_dir().join("mdivo-sf-tableau-real"),
            Default::default(),
        );
        let side = side(&state, &var("MDIVO_SF_FROM")).await.unwrap();
        let all = read_all(&side, &var("MDIVO_SF_WORKSPACE")).await.unwrap();
        std::fs::write(var("MDIVO_SF_OUT"), json!(all).to_string()).unwrap();
        println!("{} assets", all.len());
        for w in all.iter().filter(|w| w.error.is_some()) {
            println!("{}: {:?}", w.asset.name, w.error);
        }
        let found = all.iter().find_map(|w| {
            let c = list(&w.body, "semanticCalculatedMeasurements").first()?;
            Some((w.asset.name.clone(), text(c, "apiName").to_owned()))
        });
        if let Some((m, f)) = found {
            println!("{m}.{f}: {:?}", measure(&side, &m, &f, &[]).await);
        }
        println!("{:?}", run_sql(&side, "SELECT 1 AS n;", "").await);
    }
}
