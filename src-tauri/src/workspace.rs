//! The commands behind the VS Code Project page: listing an org's components
//! quickly, making a project folder for the ones that were picked, starting its
//! Git history, and opening it in an editor. The files themselves come with
//! `retrieve_start` (deploy.rs). Nothing here changes an org.
//!
//! Rules this module keeps:
//! - A new project only goes in a folder that isn't there yet, or is empty.
//!   Nothing is ever deleted.
//! - Editors come from a fixed list. The window sends a list's name, never a
//!   program, and paths are checked before an editor gets them.
//! - The person's Git settings are left as they are.

use crate::analyzer::check_workspace;
use crate::commands::{args, get_sf, join_err, org_class, AppState, QUICK, R};
use crate::deploy::{
    check_items, check_type, check_version, escape_xml, manifest_xml, members_of, project_rel_path,
    project_root, tag_texts, unescape_xml, Item,
};
use crate::release::pipeline::{explain, search_path};
use crate::sf::{self, SfError};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::State;

/// Salesforce takes up to three types in one listing.
const TYPES_AT_ONCE: usize = 3;
/// A first commit of a big project.
const COMMIT: Duration = Duration::from_secs(3 * 60);
/// Projects the page asks about at once.
const MOST_PROJECTS: usize = 50;

fn bad(m: impl Into<String>) -> SfError {
    SfError::Invalid(m.into())
}

// ---------------------------------------------------------------------------
// What the org holds
// ---------------------------------------------------------------------------

/// The question `listMetadata` answers.
pub(crate) fn ask(types: &[String], version: &str) -> String {
    let each: String = types
        .iter()
        .map(|k| format!("<queries><type>{}</type></queries>", escape_xml(k)))
        .collect();
    format!("<listMetadata xmlns=\"http://soap.sforce.com/2006/04/metadata\">{each}<asOfVersion>{version}</asOfVersion></listMetadata>")
}

/// The components of one type in a `listMetadata` answer.
pub(crate) fn listed_raw(xml: &str, kind: &str) -> Vec<Value> {
    tag_texts(xml, "result")
        .into_iter()
        .filter(|r| tag_texts(r, "type").first() == Some(&kind))
        .map(|r| {
            let mut m = Map::new();
            for k in [
                "id",
                "fullName",
                "lastModifiedDate",
                "lastModifiedByName",
                "namespacePrefix",
                "manageableState",
            ] {
                if let Some(v) = tag_texts(r, k).first() {
                    m.insert(k.into(), json!(unescape_xml(v)));
                }
            }
            Value::Object(m)
        })
        .collect()
}

/// The same, as `metadata_members` gives them and with each one's ID.
fn listed(xml: &str, kind: &str) -> Value {
    let raw = listed_raw(xml, kind);
    let ids: std::collections::HashMap<&str, &Value> = raw
        .iter()
        .filter_map(|m| Some((m["fullName"].as_str()?, m.get("id")?)))
        .collect();
    let mut out = members_of(&json!(raw));
    for m in &mut out {
        m["id"] = m["name"]
            .as_str()
            .and_then(|n| ids.get(n))
            .map_or(Value::Null, |id| (*id).clone());
    }
    Value::Array(out)
}

/// The org's components of up to three types, straight from the Metadata API:
/// an org has some 400 types, and an `sf` process for each takes minutes.
#[tauri::command]
pub async fn workspace_list(
    state: State<'_, AppState>,
    target: String,
    types: Vec<String>,
) -> R<Value> {
    let t = sf::check_target(&target)?;
    if types.is_empty() || types.len() > TYPES_AT_ONCE {
        return Err(bad("Ask about 1 to 3 types."));
    }
    let types = types.iter().map(|k| check_type(k)).collect::<R<Vec<_>>>()?;
    let s = get_sf(&state).await?;
    let api = crate::orginfo::data_api(&s, &t).await;
    let version = api.rsplit('v').next().unwrap_or_default();
    let read = async |types: &[String]| -> R<String> {
        let r = crate::direct::metadata(&s, &t, version, &ask(types, version)).await?;
        if r.cut {
            return Err(bad("The org has more of these than OreiOne can list."));
        }
        Ok(String::from_utf8_lossy(&r.body).into_owned())
    };
    let mut out = Vec::new();
    match read(&types).await {
        Ok(xml) => {
            for k in &types {
                out.push(json!({ "type": k, "members": listed(&xml, k) }));
            }
        }
        Err(e @ (SfError::Locked | SfError::NotFound)) => return Err(e),
        // One type Salesforce won't list fails the whole call: each on its own, then.
        Err(first) => {
            for k in &types {
                let one = if types.len() == 1 {
                    Err(bad(first.to_string()))
                } else {
                    read(std::slice::from_ref(k)).await
                };
                out.push(match one {
                    Ok(xml) => json!({ "type": k, "members": listed(&xml, k) }),
                    Err(e) => json!({ "type": k, "members": [], "error": e.to_string() }),
                });
            }
        }
    }
    Ok(Value::Array(out))
}

// ---------------------------------------------------------------------------
// Editors
// ---------------------------------------------------------------------------

struct Editor {
    id: &'static str,
    /// Its name, which on a Mac is its app's name too.
    name: &'static str,
    /// Where Windows installers put it, under the person's programs or all programs.
    windows: &'static str,
    /// What its links start with.
    scheme: &'static str,
}

/// VS Code and the editors built from it: they all read the `.vscode` folder.
const EDITORS: &[Editor] = &[
    Editor {
        id: "vscode",
        name: "Visual Studio Code",
        windows: "Microsoft VS Code\\Code.exe",
        scheme: "vscode",
    },
    Editor {
        id: "cursor",
        name: "Cursor",
        windows: "cursor\\Cursor.exe",
        scheme: "cursor",
    },
    Editor {
        id: "windsurf",
        name: "Windsurf",
        windows: "Windsurf\\Windsurf.exe",
        scheme: "windsurf",
    },
    Editor {
        id: "insiders",
        name: "Visual Studio Code - Insiders",
        windows: "Microsoft VS Code Insiders\\Code - Insiders.exe",
        scheme: "vscode-insiders",
    },
    Editor {
        id: "vscodium",
        name: "VSCodium",
        windows: "VSCodium\\VSCodium.exe",
        scheme: "vscodium",
    },
];

/// Where this editor is on this computer, or None when it isn't.
fn installed(e: &Editor) -> Option<PathBuf> {
    let places: Vec<PathBuf> = if cfg!(windows) {
        let under = |k: &str, sub: &str| std::env::var_os(k).map(|d| PathBuf::from(d).join(sub));
        [under("LOCALAPPDATA", "Programs"), under("ProgramFiles", "")]
            .into_iter()
            .flatten()
            .map(|d| d.join(e.windows))
            .collect()
    } else {
        let app = format!("{}.app", e.name);
        let own = std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Applications"));
        [Some(PathBuf::from("/Applications")), own]
            .into_iter()
            .flatten()
            .map(|d| d.join(&app))
            .collect()
    };
    places.into_iter().find(|p| p.exists())
}

/// The editors on this computer that can open a project.
#[tauri::command]
pub fn workspace_editors() -> Vec<Value> {
    EDITORS
        .iter()
        .filter(|e| installed(e).is_some())
        .map(|e| json!({ "id": e.id, "name": e.name }))
        .collect()
}

/// A link that opens a file at a line: `vscode://file/Users/dana/my%20app/a.cls:12`.
fn file_link(scheme: &str, file: &Path, line: Option<u32>) -> String {
    let mut path = String::new();
    for b in file.to_string_lossy().replace('\\', "/").bytes() {
        if b.is_ascii_alphanumeric() || b"/-_.~".contains(&b) {
            path.push(b as char);
        } else {
            path.push_str(&format!("%{b:02X}"));
        }
    }
    let line = line.map(|l| format!(":{l}")).unwrap_or_default();
    format!("{scheme}://file/{}{line}", path.trim_start_matches('/'))
}

/// Opens a project in an editor, or one of its files at a line.
#[tauri::command]
pub async fn workspace_open(
    project: String,
    editor: String,
    file: Option<String>,
    line: Option<u32>,
) -> R<()> {
    let root = project_root(&project)?;
    let e = EDITORS
        .iter()
        .find(|e| e.id == editor)
        .ok_or_else(|| bad("OreiOne can't open that editor."))?;
    let app = installed(e).ok_or_else(|| bad(format!("{} isn't on this computer.", e.name)))?;
    let file = match file {
        Some(f) => {
            let real = sf::real_path(&project_rel_path(&root, &f)?)
                .map_err(|_| bad("That file isn't in the project any more."))?;
            if !real.starts_with(&root) || !real.is_file() {
                return Err(bad("That isn't a file in the project."));
            }
            Some(real)
        }
        None => None,
    };
    let text = |p: &Path| p.to_string_lossy().into_owned();
    let (program, a) = if cfg!(windows) {
        let a = match &file {
            Some(f) => vec![
                text(&root),
                "--goto".into(),
                format!("{}:{}", text(f), line.unwrap_or(1)),
            ],
            None => vec![text(&root)],
        };
        (app, a)
    } else {
        let what = match &file {
            Some(f) => file_link(e.scheme, f, line),
            None => text(&root),
        };
        ("/usr/bin/open".into(), vec!["-a".into(), text(&app), what])
    };
    // Windows starts the editor itself, which goes on running; `open` ends at once.
    let mut child = std::process::Command::new(program).args(a).spawn()?;
    if cfg!(windows) {
        return Ok(());
    }
    let status = tauri::async_runtime::spawn_blocking(move || child.wait())
        .await
        .map_err(join_err)??;
    if status.success() {
        Ok(())
    } else {
        Err(bad(format!("{} didn't open.", e.name)))
    }
}

// ---------------------------------------------------------------------------
// The folder
// ---------------------------------------------------------------------------

/// A folder's name that every system takes.
fn check_name(n: &str) -> R<String> {
    let n = n.trim();
    let stem = n.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = ["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str())
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.ends_with(|c: char| c.is_ascii_digit()));
    let ok = !n.is_empty()
        && n.chars().count() <= 80
        && !n.starts_with(['.', '-'])
        && !n.ends_with('.')
        && !reserved
        && !n
            .chars()
            .any(|c| c.is_control() || "/\\:*?\"<>|".contains(c));
    if ok {
        Ok(n.to_owned())
    } else {
        Err(bad(
            "Give the project a name without / \\ : * ? \" < > | and without a dot at the start or the end.",
        ))
    }
}

/// Where the project goes: a folder that isn't there yet, or one with nothing in it.
fn free_folder(parent: &str, name: &str) -> R<PathBuf> {
    let dir = check_workspace(parent)?.join(check_name(name)?);
    match std::fs::symlink_metadata(&dir) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(dir),
        Err(e) => Err(e.into()),
        // .DS_Store: what Finder leaves in a folder somebody looked at.
        Ok(m)
            if m.is_dir()
                && std::fs::read_dir(&dir)?
                    .flatten()
                    .all(|e| e.file_name() == ".DS_Store") =>
        {
            Ok(dir)
        }
        Ok(_) => Err(bad(format!(
            "There's already something called “{name}” in that folder. Give the project another name."
        ))),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MakeInput {
    folder: String,
    name: String,
    /// The connection's username.
    target: String,
    /// What the person calls the org.
    org_name: String,
    items: Vec<Item>,
    version: Option<String>,
    /// Whether the folder's own default org is this one.
    connect: bool,
}

const GITIGNORE: &str = "# The Salesforce CLI's own files: which org this folder is connected to
.sf/
.sfdx/
.localdevserver/

node_modules/
.DS_Store
*.log
.env
";

const FORCEIGNORE: &str = "# What the Salesforce CLI leaves out, one pattern a line
package.xml
**/jsconfig.json
**/tsconfig.json
**/.eslintrc.json
**/__tests__/**
";

/// Three tasks for the editor's Run Task menu. None starts by itself. The org is
/// named in each, so they never follow the computer's default org. Production
/// gets no deploy task.
fn tasks(target: &str, org: &str, production: bool) -> Value {
    let task = |label: String, detail: &str, a: &[&str]| {
        let mut all = args(&["project"]);
        all.extend(args(a));
        all.extend(args(&[
            "--manifest",
            "manifest/package.xml",
            "--target-org",
            target,
        ]));
        // As a process, not in a shell: nothing in a name can be read as a command.
        let sf = |program: &str| json!({ "command": program, "args": all });
        let mut t = sf("sf");
        t["label"] = json!(label);
        t["detail"] = json!(detail);
        t["type"] = json!("process");
        // Windows can't start sf.cmd without cmd.exe.
        let mut windows = args(&["/d", "/c", "sf"]);
        windows.extend(all.iter().cloned());
        t["windows"] = json!({ "command": "cmd.exe", "args": windows });
        t["problemMatcher"] = json!([]);
        t["presentation"] = json!({ "reveal": "always", "panel": "dedicated", "clear": true });
        t
    };
    let mut list = vec![
        task(
            format!("Get the newest from {org}"),
            "Replaces the files here with the org's. Commit your edits first.",
            &["retrieve", "start"],
        ),
        task(
            format!("Check a deploy to {org}"),
            "Salesforce tries everything and keeps nothing.",
            &["deploy", "start", "--dry-run"],
        ),
    ];
    if !production {
        list.push(task(
            format!("Deploy to {org}"),
            "Changes the org.",
            &["deploy", "start"],
        ));
    }
    json!({ "version": "2.0.0", "tasks": list })
}

fn readme(i: &MakeInput, items: &[Item], day: &str, production: bool) -> String {
    let rows: String = items
        .iter()
        .map(|it| {
            let all = it.members.iter().any(|m| m == "*");
            let n = if all {
                "all".into()
            } else {
                it.members.len().to_string()
            };
            format!("| {} | {n} |\n", it.kind)
        })
        .collect();
    let deploy = if production {
        "There is no task to deploy: this org is production."
    } else {
        "The task that deploys changes the org."
    };
    format!(
        "# {}\n\nMade with OreiOne on {day}, from the Salesforce org **{}**.\n\n## What’s inside\n\n| Type | Components |\n| --- | --- |\n{rows}\nThe full list is in `manifest/package.xml`. The files are in `force-app`, as they were in the org that day.\n\n## In the editor\n\n**Terminal → Run Task** has what you need with that list and that org. {deploy}\n",
        i.name.trim(), i.org_name
    )
}

/// Makes the project's folder with everything but the org's files.
fn write_project(i: &MakeInput, production: bool, day: &str) -> R<PathBuf> {
    let items = check_items(&i.items)?;
    let version = i.version.as_deref().map(check_version).transpose()?;
    let dir = free_folder(&i.folder, &i.name)?;
    for d in ["force-app/main/default", "manifest", ".vscode"] {
        std::fs::create_dir_all(dir.join(d))?;
    }
    let mut project = json!({
        "packageDirectories": [{ "path": "force-app", "default": true }],
        "name": i.name.trim(),
        "sfdcLoginUrl": "https://login.salesforce.com",
    });
    if let Some(v) = &version {
        project["sourceApiVersion"] = json!(v);
    }
    let pretty = |v: &Value| format!("{}\n", serde_json::to_string_pretty(v).unwrap_or_default());
    let mut files = vec![
        ("sfdx-project.json", pretty(&project)),
        (
            "manifest/package.xml",
            manifest_xml(&items, version.as_deref()),
        ),
        (".gitignore", GITIGNORE.to_owned()),
        (".forceignore", FORCEIGNORE.to_owned()),
        (
            ".vscode/extensions.json",
            pretty(&json!({ "recommendations": ["salesforce.salesforcedx-vscode"] })),
        ),
        (
            ".vscode/tasks.json",
            pretty(&tasks(&i.target, &i.org_name, production)),
        ),
        ("README.md", readme(i, &items, day, production)),
    ];
    if i.connect {
        std::fs::create_dir_all(dir.join(".sf"))?;
        files.push((
            ".sf/config.json",
            pretty(&json!({ "target-org": i.target })),
        ));
    }
    for (name, text) in files {
        std::fs::write(dir.join(name), text)?;
    }
    Ok(sf::real_path(&dir)?)
}

/// Makes a new project for the picked components, without their files yet.
#[tauri::command]
pub async fn workspace_make(state: State<'_, AppState>, mut input: MakeInput) -> R<Value> {
    input.target = sf::check_target(&input.target)?;
    input.org_name = input
        .org_name
        .chars()
        .filter(|c| !c.is_control() && !"$`*|<>[]".contains(*c))
        .take(80)
        .collect();
    let s = get_sf(&state).await?;
    let production = org_class(&state, &s, &input.target).await?.production;
    let day = chrono::Local::now().format("%-d %B %Y").to_string();
    let path = write_project(&input, production, &day)?;
    Ok(json!({ "path": path.to_string_lossy(), "production": production }))
}

// ---------------------------------------------------------------------------
// Git
// ---------------------------------------------------------------------------

/// Runs git in a folder. The person's own settings count, but it never asks anything.
async fn git(dir: &Path, a: &[&str], limit: Duration) -> R<String> {
    let out = sf::exec_with(
        Path::new("git"),
        &args(a),
        None,
        Some(dir),
        Some(search_path()),
        &[
            ("GIT_TERMINAL_PROMPT", OsStr::new("0")),
            ("GIT_OPTIONAL_LOCKS", OsStr::new("0")),
            ("LC_ALL", OsStr::new("C.UTF-8")),
        ],
        limit,
    )
    .await
    .map_err(|e| match e {
        SfError::Io(e) if e.kind() == std::io::ErrorKind::NotFound => bad(NO_GIT),
        e => e,
    })?;
    if out.status_ok {
        Ok(out.stdout)
    } else {
        Err(explain(&out.stderr))
    }
}

const NO_GIT: &str = "Git isn’t installed. Run xcode-select --install in Terminal to get it.";

/// Without Apple's command line tools, /usr/bin/git is there but only opens a
/// window that offers to install them.
fn git_ready() -> bool {
    if !cfg!(target_os = "macos") {
        return true;
    }
    let first = std::env::split_paths(search_path())
        .map(|d| d.join("git"))
        .find(|p| p.is_file());
    first.as_deref() != Some(Path::new("/usr/bin/git"))
        || std::process::Command::new("/usr/bin/xcode-select")
            .arg("-p")
            .output()
            .is_ok_and(|o| o.status.success())
}

/// Starts the project's Git history with a first commit of what's there.
#[tauri::command]
pub async fn workspace_git(project: String, message: String) -> R<()> {
    let root = project_root(&project)?;
    let message: String = message
        .chars()
        .filter(|c| !c.is_control())
        .take(200)
        .collect();
    if message.trim().is_empty() {
        return Err(bad("The first commit needs a message."));
    }
    if !git_ready() {
        return Err(bad(NO_GIT));
    }
    if !root.join(".git").exists() {
        if git(&root, &["rev-parse", "--show-toplevel"], QUICK)
            .await
            .is_ok()
        {
            return Err(bad("This folder is already inside another Git repository, so its files belong to that one."));
        }
        git(&root, &["init", "--quiet"], QUICK).await?;
    }
    git(&root, &["add", "--all"], COMMIT).await?;
    // Unsigned: signing can ask for a password, and nobody would see the question.
    git(
        &root,
        &[
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--quiet",
            "-m",
            message.trim(),
        ],
        COMMIT,
    )
    .await?;
    Ok(())
}

/// Whether each project is still there, and how many of its files changed since
/// the last commit: null when Git can't say.
#[tauri::command]
pub async fn workspace_look(projects: Vec<String>) -> R<Vec<Value>> {
    let ready = git_ready();
    let mut out = Vec::new();
    for p in projects.iter().take(MOST_PROJECTS) {
        let Ok(root) = project_root(p) else {
            out.push(json!({ "path": p, "there": false, "edits": null }));
            continue;
        };
        let edits = if ready {
            let a = ["status", "--porcelain", "--untracked-files=all", "--", "."];
            let read = git(&root, &a, QUICK).await;
            read.ok().map(|t| t.lines().count())
        } else {
            None
        };
        out.push(json!({ "path": p, "there": true, "edits": edits }));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::deploy::WorkDir;

    fn input(folder: &Path, name: &str) -> MakeInput {
        MakeInput {
            folder: folder.to_string_lossy().into_owned(),
            name: name.into(),
            target: "dana@acme.example.uat".into(),
            org_name: "Acme UAT".into(),
            items: vec![Item {
                kind: "ApexClass".into(),
                members: vec!["InvoiceService".into()],
            }],
            version: Some("68.0".into()),
            connect: true,
        }
    }

    #[test]
    fn reads_a_listing_with_ids() {
        let xml = "<r><result><createdById>005</createdById><fullName>Acme &amp; Co</fullName><id>01p1</id><lastModifiedByName>Dana</lastModifiedByName><lastModifiedDate>2027-01-02T03:04:05.000Z</lastModifiedDate><manageableState>unmanaged</manageableState><type>Layout</type></result><result><fullName>Other</fullName><type>Flow</type></result></r>";
        assert_eq!(
            listed(xml, "Layout"),
            json!([{ "name": "Acme & Co", "id": "01p1", "modified": "2027-01-02T03:04:05.000Z", "modifiedBy": "Dana", "namespace": null, "managed": "unmanaged" }])
        );
        assert_eq!(listed(xml, "Flow")[0]["id"], Value::Null);
        assert_eq!(listed(xml, "ApexClass"), json!([]));
    }

    #[test]
    fn a_project_never_goes_over_something() {
        let w = WorkDir::new("workspace").unwrap();
        let dir = write_project(&input(w.path(), "loyalty"), false, "1 May 2027").unwrap();
        assert!(dir.join("force-app/main/default").is_dir());
        let read = |f: &str| std::fs::read_to_string(dir.join(f)).unwrap();
        assert!(read("manifest/package.xml").contains("<members>InvoiceService</members>"));
        assert_eq!(
            serde_json::from_str::<Value>(&read(".sf/config.json")).unwrap()["target-org"],
            "dana@acme.example.uat"
        );
        assert!(read(".gitignore").contains(".sf/"));
        assert!(read("README.md").contains("| ApexClass | 1 |"));
        // Again: it isn't empty now.
        assert!(write_project(&input(w.path(), "loyalty"), false, "").is_err());
        std::fs::write(w.path().join("file"), "x").unwrap();
        assert!(write_project(&input(w.path(), "file"), false, "").is_err());
        // An empty folder is fine, and without connecting there's no .sf.
        std::fs::create_dir(w.path().join("empty")).unwrap();
        let mut i = input(w.path(), "empty");
        i.connect = false;
        assert!(!write_project(&i, false, "").unwrap().join(".sf").exists());
    }

    #[test]
    fn names_stay_in_the_folder() {
        for n in [
            "", "..", ".hidden", "a/b", "a\\b", "c:", "-rf", "nul", "COM1.x", "end.", "a\nb",
        ] {
            assert!(check_name(n).is_err(), "{n:?}");
        }
        assert_eq!(check_name(" Fidélité 2 ").unwrap(), "Fidélité 2");
    }

    #[test]
    fn tasks_name_the_org_and_production_has_no_deploy() {
        let labels = |v: &Value| -> Vec<String> {
            let list = v["tasks"].as_array().unwrap();
            list.iter()
                .map(|t| t["label"].as_str().unwrap().to_owned())
                .collect()
        };
        let uat = tasks("me@acme.example", "Acme UAT", false);
        assert_eq!(labels(&uat).len(), 3);
        for t in uat["tasks"].as_array().unwrap() {
            assert!(t["args"]
                .as_array()
                .unwrap()
                .contains(&json!("me@acme.example")));
            assert_eq!(t["type"], "process");
            assert!(t.get("runOptions").is_none());
        }
        let prod = tasks("me@acme.example", "Acme", true);
        assert_eq!(
            labels(&prod),
            ["Get the newest from Acme", "Check a deploy to Acme"]
        );
        assert!(prod["tasks"][1]["args"]
            .as_array()
            .unwrap()
            .contains(&json!("--dry-run")));
    }

    #[test]
    fn links_to_a_line() {
        assert_eq!(
            file_link("vscode", Path::new("/Users/dana/my app/A&B.cls"), Some(12)),
            "vscode://file/Users/dana/my%20app/A%26B.cls:12"
        );
    }

    #[test]
    fn git_starts_once_and_counts_edits() {
        let w = WorkDir::new("workspace-git").unwrap();
        let dir = write_project(&input(w.path(), "loyalty"), false, "").unwrap();
        // This computer's tests may have no name in Git: this project gets one.
        let set = |a: &[&str]| {
            let o = std::process::Command::new("git")
                .args(a)
                .current_dir(&dir)
                .output();
            assert!(o.unwrap().status.success(), "{a:?}");
        };
        set(&["init", "-q"]);
        set(&["config", "user.name", "Dana"]);
        set(&["config", "user.email", "dana@acme.example"]);
        let p = dir.to_string_lossy().into_owned();
        tauri::async_runtime::block_on(async {
            workspace_git(p.clone(), "Start".into()).await.unwrap();
            let edits = |v: Vec<Value>| v[0]["edits"].clone();
            assert_eq!(edits(workspace_look(vec![p.clone()]).await.unwrap()), 0);
            std::fs::write(dir.join("README.md"), "mine").unwrap();
            assert_eq!(edits(workspace_look(vec![p.clone()]).await.unwrap()), 1);
            let gone = workspace_look(vec!["/nowhere/at/all".into()])
                .await
                .unwrap();
            assert_eq!(gone[0]["there"], false);
            // The connection to the org never goes in the history.
            let files = git(&dir, &["ls-files"], QUICK).await.unwrap();
            assert!(files.contains("manifest/package.xml") && !files.contains(".sf/"));
        });
    }
}
