//! The commands behind the Pipeline page: each org has a branch in a GitHub or
//! GitLab repository. An org's metadata is saved to its branch, and a branch is
//! deployed to an org, through the same comparison the Release page makes.
//!
//! Rules this module keeps:
//! - It works in its own bare copy of the repository, in the app's folder. The
//!   person's own project folders are never touched.
//! - Commits are made without a working tree: only the picked components' files
//!   change, everything else in the branch stays as it is.
//! - It never forces a push. When someone pushed first, the save stops.
//! - It signs in with git's own saved credentials and never sees them. An address
//!   with a password or token in it is refused, so none gets stored.

use super::*;
use std::ffi::{OsStr, OsString};
use std::sync::OnceLock;

const NET: Duration = Duration::from_secs(15 * 60);
const QUICK: Duration = Duration::from_secs(2 * 60);
/// Rows of the board sent to the window.
const MOST_ROWS: usize = 5000;

/// The branch side of a comparison.
#[derive(Debug, Clone)]
pub(super) struct Side {
    git: PathBuf,
    name: String,
    /// Its newest commit when it was compared; None in an empty repository.
    sha: Option<String>,
    /// The org is saved to the branch, rather than the branch sent to the org.
    pub(super) save: bool,
}

// ---------------------------------------------------------------------------
// Git
// ---------------------------------------------------------------------------

/// The repository's address as git takes it, and its page on the web.
fn check_url(url: &str) -> R<(String, String)> {
    let url = url.trim().trim_end_matches('/');
    #[cfg(test)]
    if url.starts_with('/') {
        return Ok((url.into(), "https://git.example/team/app".into()));
    }
    let no = || {
        bad("Paste the repository’s address from GitHub or GitLab, like https://gitlab.com/team/project.git or git@github.com:team/project.git.")
    };
    if url.len() > 500 || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(no());
    }
    let (user, rest) = if let Some(r) = url.strip_prefix("https://") {
        let (user, rest) = r.split_once('@').unwrap_or(("", r));
        (user, rest.to_owned())
    } else if let Some(r) = url.strip_prefix("ssh://") {
        let (user, rest) = r.split_once('@').unwrap_or(("", r));
        (user, rest.to_owned())
    } else {
        let (user, rest) = url.split_once('@').ok_or_else(no)?;
        (user, rest.replacen(':', "/", 1))
    };
    if user.contains(':') || (url.starts_with("https://") && user.len() > 20) {
        return Err(bad("Take the password or token out of the address. Git signs in with what your Mac already has saved."));
    }
    let (host, path) = rest.split_once('/').ok_or_else(no)?;
    // The web page has no use for an SSH port.
    let web_host = if url.starts_with("https://") {
        host
    } else {
        host.split(':').next().unwrap_or(host)
    };
    let path = path.trim_end_matches(".git");
    let ok = |s: &str, extra: &str| {
        !s.is_empty()
            && !s.starts_with('-')
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
    };
    let user_ok = user.is_empty() || ok(user, "._-");
    if !user_ok || !ok(host, ".-:") || !ok(path, "._-/~") || path.contains("..") {
        return Err(no());
    }
    Ok((url.into(), format!("https://{web_host}/{path}")))
}

/// The site behind a name from the person's own SSH settings (`Host work` with
/// `HostName gitlab.com`), from what `ssh -G` prints.
fn site_of(printed: &str) -> Option<&str> {
    let host = printed.lines().find_map(|l| l.strip_prefix("hostname "))?;
    let ok = host.contains('.')
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".-".contains(c));
    ok.then_some(host)
}

/// The repository's web page, when its SSH address uses such a name.
async fn real_web(url: &str, web: String) -> String {
    let Some((host, path)) = web
        .strip_prefix("https://")
        .and_then(|w| w.split_once('/'))
        .filter(|(h, _)| !url.starts_with("https://") && !h.contains('.'))
    else {
        return web;
    };
    let path_var = search_path();
    let out = sf::exec_with(
        Path::new("ssh"),
        &args(&["-G", host]),
        None,
        None,
        Some(path_var),
        &[],
        Duration::from_secs(10),
    )
    .await;
    match out.as_ref().ok().and_then(|o| site_of(&o.stdout)) {
        Some(site) => format!("https://{site}/{path}"),
        None => web,
    }
}

fn check_branch(name: &str) -> R<String> {
    let n = name.trim();
    let ok = !n.is_empty()
        && n.len() <= 200
        && n.chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-/".contains(c))
        && !n.contains("..")
        && n.split('/').all(|p| {
            !p.is_empty()
                && !p.starts_with(['.', '-'])
                && !p.ends_with('.')
                && !p.ends_with(".lock")
        });
    if ok && n != "HEAD" {
        Ok(n.into())
    } else {
        Err(bad(format!(
            "“{n}” can't be a branch name. Use letters, numbers, dashes and slashes."
        )))
    }
}

/// What git's message means, in words that say what to do.
pub(crate) fn explain(stderr: &str) -> SfError {
    let has = |list: &[&str]| list.iter().any(|x| stderr.contains(x));
    bad(
        if has(&[
            "[rejected]",
            "non-fast-forward",
            "fetch first",
            "cannot lock ref",
        ]) {
            "Someone pushed to this branch since you compared. Nothing was saved. Compare again to see it.".to_owned()
        } else if has(&[
            "protected branch",
            "hook declined",
            "GH006",
            "GH013",
            "not allowed to push",
        ]) {
            "The repository doesn’t let you push to this branch. Save to a new branch and open a merge request instead.".to_owned()
        } else if has(&["(publickey"]) {
            "The site didn’t accept your SSH key. If ~/.ssh/config has its own name for it (a Host line), use that name in the address, like git@my-gitlab:team/project.git. Otherwise add your key to your GitHub or GitLab account.".to_owned()
        } else if has(&[
            "Authentication failed",
            "could not read Username",
            "Permission denied",
            "terminal prompts disabled",
            "HTTP Basic: Access denied",
            "Host key verification failed",
        ]) {
            "Git couldn’t sign in to the repository. Clone it once in Terminal, so your Mac saves the sign-in, then try again.".to_owned()
        } else if has(&[
            "not found",
            "does not appear to be a git repository",
            "does not exist",
        ]) {
            "That repository wasn’t found. Check the address, and that your account can open it."
                .to_owned()
        } else if has(&[
            "Could not resolve host",
            "unable to access",
            "Connection timed out",
            "Connection refused",
            "Operation timed out",
        ]) {
            "The repository can’t be reached. Check your internet or VPN, then try again."
                .to_owned()
        } else if has(&[
            "Please tell me who you are",
            "empty ident name",
            "unable to auto-detect email",
        ]) {
            "Git doesn’t know your name yet. Run git config --global user.name and user.email in Terminal, then try again.".to_owned()
        } else {
            let line = stderr
                .lines()
                .map(|l| {
                    l.trim()
                        .trim_start_matches("fatal: ")
                        .trim_start_matches("error: ")
                })
                .find(|l| !l.is_empty() && !l.starts_with("hint:") && !l.starts_with("warning:"))
                .unwrap_or("it stopped without a message.");
            format!("Git: {line}")
        },
    )
}

#[derive(Clone, Copy, Default)]
struct With<'a> {
    stdin: Option<&'a str>,
    index: Option<&'a Path>,
    tree: Option<&'a Path>,
}

/// Read once: it starts a login shell, which takes longer than most git commands.
pub(crate) fn search_path() -> &'static OsString {
    static PATH: OnceLock<OsString> = OnceLock::new();
    PATH.get_or_init(sf::search_path)
}

async fn git(dir: &Path, a: &[&str], with: With<'_>, limit: Duration) -> R<String> {
    let mut all = args(&["-c", "core.symlinks=false", "-c", "core.quotePath=false"]);
    all.push(format!("--git-dir={}", dir.display()));
    if let Some(t) = with.tree {
        all.push(format!("--work-tree={}", t.display()));
    }
    all.extend(args(a));
    let mut env: Vec<(&str, &OsStr)> = vec![
        ("GIT_TERMINAL_PROMPT", OsStr::new("0")),
        ("LC_ALL", OsStr::new("C.UTF-8")),
    ];
    if let Some(i) = with.index {
        env.push(("GIT_INDEX_FILE", i.as_os_str()));
    }
    let path = search_path();
    let out = sf::exec_with(
        Path::new("git"),
        &all,
        with.stdin,
        with.tree,
        Some(path),
        &env,
        limit,
    )
    .await
    .map_err(|e| match e {
        SfError::Io(e) if e.kind() == std::io::ErrorKind::NotFound => {
            bad("Git isn’t installed. Run xcode-select --install in Terminal, then try again.")
        }
        e => e,
    })?;
    if out.status_ok {
        Ok(out.stdout)
    } else {
        Err(explain(&out.stderr))
    }
}

async fn plain(dir: &Path, a: &[&str]) -> R<String> {
    git(dir, a, With::default(), QUICK).await
}

/// The app's own copy of the repository, made on first use.
async fn repo(state: &AppState, url: &str) -> R<(PathBuf, String)> {
    let (url, web) = check_url(url)?;
    let web = real_web(&url, web).await;
    let name: String = web
        .trim_start_matches("https://")
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || ".-".contains(c) {
                c
            } else {
                '_'
            }
        })
        .take(150)
        .collect();
    #[cfg(test)]
    let name = format!("{name}{}", url.replace('/', "_"));
    let root = state.dir.join("pipeline");
    std::fs::create_dir_all(&root)?;
    #[cfg(unix)]
    std::fs::set_permissions(&root, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
    let dir = root.join(format!("{name}.git"));
    // Two reads at once would both write git's settings file, and git refuses the second.
    static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _one = ONE.lock().await;
    if !dir.join("HEAD").is_file() {
        plain(&dir, &["init", "--bare", "--quiet"]).await?;
    }
    plain(&dir, &["config", "remote.origin.url", &url]).await?;
    plain(
        &dir,
        &[
            "config",
            "remote.origin.fetch",
            "+refs/heads/*:refs/remotes/origin/*",
        ],
    )
    .await?;
    Ok((dir, web))
}

async fn fetch(dir: &Path) -> R<()> {
    let a = ["fetch", "--prune", "--no-tags", "--quiet", "origin"];
    git(dir, &a, With::default(), NET).await?;
    Ok(())
}

/// A branch's newest commit, as last fetched.
async fn tip(dir: &Path, branch: &str) -> Option<String> {
    let r = format!("refs/remotes/origin/{branch}^{{commit}}");
    let sha = plain(dir, &["rev-parse", "--verify", "--quiet", &r])
        .await
        .ok()?;
    Some(sha.trim().to_owned()).filter(|s| !s.is_empty())
}

async fn must_tip(dir: &Path, branch: &str) -> R<String> {
    tip(dir, branch).await.ok_or_else(|| {
        bad(format!(
            "The repository has no branch {branch} any more. Pick another one."
        ))
    })
}

async fn branches(dir: &Path) -> R<Vec<Value>> {
    let f = "--format=%(refname:lstrip=3)%00%(objectname)%00%(committerdate:iso-strict)%00%(authorname)%00%(subject)";
    let out = plain(dir, &["for-each-ref", f, "refs/remotes/origin"]).await?;
    Ok(out
        .lines()
        .filter_map(|l| {
            let p: Vec<&str> = l.split('\0').collect();
            (p.len() == 5 && p[0] != "HEAD").then(
                || json!({ "name": p[0], "sha": p[1], "at": p[2], "by": p[3], "subject": p[4] }),
            )
        })
        .collect())
}

// ---------------------------------------------------------------------------
// Whose file is it
// ---------------------------------------------------------------------------

/// The folder each type lives in, and how its files end before `-meta.xml`. No
/// ending: a folder for each component.
const FOLDERS: &[(&str, &str, &str)] = &[
    ("classes", "ApexClass", "cls"),
    ("triggers", "ApexTrigger", "trigger"),
    ("pages", "ApexPage", "page"),
    ("components", "ApexComponent", "component"),
    ("lwc", "LightningComponentBundle", ""),
    ("aura", "AuraDefinitionBundle", ""),
    ("flexipages", "FlexiPage", "flexipage"),
    (
        "messageChannels",
        "LightningMessageChannel",
        "messageChannel",
    ),
    ("staticresources", "StaticResource", ""),
    ("flows", "Flow", "flow"),
    ("workflows", "Workflow", "workflow"),
    ("objects", "CustomObject", "object"),
    ("globalValueSets", "GlobalValueSet", "globalValueSet"),
    ("layouts", "Layout", "layout"),
    ("tabs", "CustomTab", "tab"),
    ("applications", "CustomApplication", "app"),
    ("quickActions", "QuickAction", "quickAction"),
    ("permissionsets", "PermissionSet", "permissionset"),
    (
        "permissionsetgroups",
        "PermissionSetGroup",
        "permissionsetgroup",
    ),
    ("customPermissions", "CustomPermission", "customPermission"),
    ("queues", "Queue", "queue"),
    ("groups", "Group", "group"),
    ("roles", "Role", "role"),
    ("sharingRules", "SharingRules", "sharingRules"),
    ("customMetadata", "CustomMetadata", "md"),
    ("labels", "CustomLabels", "labels"),
    ("namedCredentials", "NamedCredential", "namedCredential"),
    (
        "externalCredentials",
        "ExternalCredential",
        "externalCredential",
    ),
    ("remoteSiteSettings", "RemoteSiteSetting", "remoteSite"),
    ("cspTrustedSites", "CspTrustedSite", "cspTrustedSite"),
    ("reports", "Report", "report"),
    ("dashboards", "Dashboard", "dashboard"),
    ("reportTypes", "ReportType", "reportType"),
];

/// The parts of an object, each in a folder of its own.
const PARTS: &[(&str, &str, &str)] = &[
    ("fields", "CustomField", "field"),
    ("validationRules", "ValidationRule", "validationRule"),
    ("recordTypes", "RecordType", "recordType"),
    ("listViews", "ListView", "listView"),
    ("compactLayouts", "CompactLayout", "compactLayout"),
    ("fieldSets", "FieldSet", "fieldSet"),
    ("webLinks", "WebLink", "webLink"),
];

/// Kinds the project may keep in a folder of any name.
const APEX: &[&str] = &["ApexClass", "ApexTrigger", "ApexPage", "ApexComponent"];

/// Files next to components that never go to an org.
fn stray(path: &str) -> bool {
    path.split('/')
        .any(|p| p.starts_with('.') || p == "__tests__" || p == "__mocks__" || p == "node_modules")
        || path.ends_with("/jsconfig.json")
        || path.ends_with("/tsconfig.json")
}

/// Which component a source file belongs to, and which of its files it is
/// (`cls-meta.xml`, or its path in a bundle), wherever the project keeps it.
fn component_of(path: &str) -> Option<(Key, String)> {
    let p: Vec<&str> = path.split('/').collect();
    let named = |file: &str, end: &str| {
        let bare = file.strip_suffix("-meta.xml").unwrap_or(file);
        let name = bare.strip_suffix(end)?.strip_suffix('.')?;
        Some((decoded(name), file[name.len() + 1..].to_owned()))
    };
    (0..p.len().saturating_sub(1))
        .find_map(|i| {
            let (folder, kind, end) = FOLDERS.iter().find(|f| f.0 == p[i])?;
            let rest = &p[i + 1..];
            let file = rest[rest.len() - 1];
            let key = |k: &str, n: String| (k.to_owned(), n);
            match *folder {
                "lwc" | "aura" => {
                    (rest.len() > 1).then(|| (key(kind, rest[0].to_owned()), rest[1..].join("/")))
                }
                "staticresources" => {
                    let name = rest[0].split('.').next()?.to_owned();
                    let tail = rest.join("/")[name.len()..].to_owned();
                    Some((key(kind, name), tail))
                }
                "objects" if rest.len() == 3 => {
                    let (_, part, end) = PARTS.iter().find(|x| x.0 == rest[1])?;
                    let (name, tail) = named(file, end)?;
                    Some((key(part, format!("{}.{name}", rest[0])), tail))
                }
                "reports" | "dashboards" => {
                    let (name, tail) = named(file, end)?;
                    let mut at: Vec<&str> = rest[..rest.len() - 1].to_vec();
                    at.push(&name);
                    Some((key(kind, at.join("/")), tail))
                }
                _ => named(file, end).map(|(n, tail)| (key(kind, n), tail)),
            }
        })
        // Salesforce takes Apex from any folder: its ending says what it is.
        .or_else(|| {
            let file = p.last()?;
            FOLDERS
                .iter()
                .filter(|f| APEX.contains(&f.1))
                .find_map(|(_, kind, end)| {
                    named(file, end).map(|(n, tail)| (((*kind).to_owned(), n), tail))
                })
        })
}

/// Whether an org's own list would have it: not a standard object as a whole,
/// and nothing of an installed package (`ns__Name__c`).
fn ours((kind, name): &Key) -> bool {
    let last = name.rsplit(['.', '/']).next().unwrap_or(name);
    let bare = last.rsplit_once("__").map_or(last, |(a, b)| {
        if b.len() <= 5 && b.chars().all(|c| c.is_ascii_lowercase()) {
            a
        } else {
            last
        }
    });
    let packaged = matches!(
        kind.as_str(),
        "ApexClass"
            | "ApexTrigger"
            | "ApexPage"
            | "ApexComponent"
            | "CustomObject"
            | "CustomField"
            | "Flow"
    ) && bare.contains("__");
    !packaged && (kind != "CustomObject" || name.contains("__"))
}

/// A branch's files and where its project keeps metadata.
struct Layout {
    /// Path and content hash of every file in the package folders.
    files: Vec<(String, String)>,
    /// The default package folder.
    main: String,
}

async fn layout(dir: &Path, sha: &str) -> R<Layout> {
    let out = plain(dir, &["ls-tree", "-r", "-z", "--full-tree", sha]).await?;
    let all: Vec<(String, String)> = out
        .split('\0')
        .filter_map(|l| {
            let (meta, path) = l.split_once('\t')?;
            let mut m = meta.split(' ');
            let (mode, kind, blob) = (m.next()?, m.next()?, m.next()?);
            // Neither submodules nor links.
            (kind == "blob" && mode != "120000").then(|| (path.to_owned(), blob.to_owned()))
        })
        .collect();
    let config = all
        .iter()
        .map(|f| f.0.as_str())
        .filter(|p| *p == "sfdx-project.json" || p.ends_with("/sfdx-project.json"))
        .min_by_key(|p| p.len());
    let Some(config) = config else {
        if all.is_empty() || !all.iter().any(|f| component_of(&f.0).is_some()) {
            // A new repository, with a README at most.
            return Ok(Layout {
                files: vec![],
                main: "force-app".into(),
            });
        }
        return Err(bad(
            "This branch has no sfdx-project.json, so it isn’t clear where its metadata is.",
        ));
    };
    let text = plain(dir, &["show", &format!("{sha}:{config}")]).await?;
    let v: Value = serde_json::from_str(&text)
        .map_err(|_| bad("The branch’s sfdx-project.json can’t be read: it isn’t valid JSON."))?;
    let base = config.strip_suffix("sfdx-project.json").unwrap_or("");
    let mut main = None;
    let mut dirs = Vec::new();
    for d in v["packageDirectories"].as_array().into_iter().flatten() {
        let Some(p) = d["path"].as_str() else {
            continue;
        };
        let p = p.trim_start_matches("./").trim_end_matches('/');
        if p.is_empty() || safe_rel(p).is_err() {
            continue;
        }
        let p = format!("{base}{p}");
        if main.is_none() || d["default"].as_bool() == Some(true) {
            main = Some(p.clone());
        }
        dirs.push(format!("{p}/"));
    }
    let main = main.ok_or_else(|| {
        bad("The branch’s sfdx-project.json names no package folder, so it isn’t clear where its metadata is.")
    })?;
    let files = all
        .into_iter()
        .filter(|(p, _)| dirs.iter().any(|d| p.starts_with(d.as_str())) && !stray(p))
        .collect();
    Ok(Layout { files, main })
}

/// Finds where the branch keeps a component's file, or where a new one goes.
struct Places<'a> {
    known: HashMap<(Key, String), &'a str>,
    paths: Vec<&'a str>,
    main: &'a str,
}

impl<'a> Places<'a> {
    fn new(l: &'a Layout) -> Self {
        let mut known = HashMap::new();
        for (p, _) in &l.files {
            if let Some(k) = component_of(p) {
                known.entry(k).or_insert(p.as_str());
            }
        }
        Places {
            known,
            paths: l.files.iter().map(|f| f.0.as_str()).collect(),
            main: &l.main,
        }
    }

    /// `rel` as an org's copy has it: `force-app/main/default/classes/A.cls`.
    fn of(&self, rel: &str) -> String {
        let sub = rel.strip_prefix("force-app/main/default/").unwrap_or(rel);
        if let Some(p) = component_of(rel).and_then(|k| self.known.get(&k)) {
            return (*p).to_owned();
        }
        if let Some(p) = self.paths.iter().find(|p| p.ends_with(&format!("/{sub}"))) {
            return (*p).to_owned();
        }
        // Next to the rest of its bundle or object, else where most of its type is.
        let mut parts = sub.split('/');
        let folder = parts.next().unwrap_or(sub);
        let owner = parts.next().filter(|_| sub.matches('/').count() > 1);
        let near = owner.and_then(|o| {
            let at = format!("/{folder}/{o}/");
            self.paths.iter().find_map(|p| p.find(&at).map(|i| &p[..i]))
        });
        let most = || {
            let at = format!("/{folder}/");
            let mut n: BTreeMap<&str, usize> = BTreeMap::new();
            for p in &self.paths {
                if let Some(i) = p.find(&at) {
                    *n.entry(&p[..i]).or_default() += 1;
                }
            }
            n.into_iter()
                .max_by_key(|(root, n)| (root.starts_with(self.main), *n))
                .map(|(root, _)| root)
        };
        match near.or_else(most) {
            Some(root) => format!("{root}/{sub}"),
            None => format!("{}/main/default/{sub}", self.main),
        }
    }
}

// ---------------------------------------------------------------------------
// The repository and the board
// ---------------------------------------------------------------------------

/// Opens the repository, after reading what's new in it when `fresh`.
pub(crate) async fn open(state: &AppState, url: &str, fresh: bool) -> R<Value> {
    let (dir, web) = repo(state, url).await?;
    if fresh {
        fetch(&dir).await?;
        // Which branch new ones start from. Not every server says.
        let _ = plain(&dir, &["remote", "set-head", "origin", "--auto"]).await;
    }
    let head = plain(
        &dir,
        &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
    )
    .await
    .ok()
    .and_then(|s| {
        s.trim()
            .strip_prefix("refs/remotes/origin/")
            .map(str::to_owned)
    });
    Ok(json!({ "web": web, "main": head, "branches": branches(&dir).await? }))
}

#[tauri::command]
pub async fn pipeline_open(state: State<'_, AppState>, url: String, fresh: bool) -> R<Value> {
    open(&state, &url, fresh).await
}

/// The address a project folder pushes to, to fill in the page.
#[tauri::command]
pub async fn pipeline_remote(project: String) -> R<Option<String>> {
    let p = PathBuf::from(&project);
    if !p.is_absolute() || !p.is_dir() {
        return Ok(None);
    }
    let path = search_path();
    let a = args(&["remote", "get-url", "origin"]);
    let out = sf::exec_in(Path::new("git"), &a, None, Some(&p), Some(path), QUICK).await;
    let url = out
        .ok()
        .filter(|o| o.status_ok)
        .map(|o| o.stdout.trim().to_owned());
    // One with a token in it isn't passed on.
    Ok(url.filter(|u| check_url(u).is_ok()))
}

/// Makes a branch in the repository, starting where `from` is.
pub(crate) async fn branch(state: &AppState, url: &str, name: &str, from: &str) -> R<()> {
    let (name, from) = (check_branch(name)?, check_branch(from)?);
    let (dir, _) = repo(state, url).await?;
    fetch(&dir).await?;
    if tip(&dir, &name).await.is_some() {
        return Err(bad(format!("The repository already has a branch {name}.")));
    }
    let sha = must_tip(&dir, &from).await?;
    push(&dir, &sha, &name).await
}

#[tauri::command]
pub async fn pipeline_branch(
    state: State<'_, AppState>,
    url: String,
    name: String,
    from: String,
) -> R<()> {
    branch(&state, &url, &name, &from).await
}

async fn push(dir: &Path, sha: &str, name: &str) -> R<()> {
    let to = format!("{sha}:refs/heads/{name}");
    git(dir, &["push", "origin", &to], With::default(), NET).await?;
    Ok(())
}

/// How the branches differ, component by component, and the commits waiting
/// between each and the next. Reads only what was fetched, no org.
pub(crate) async fn board(state: &AppState, url: &str, names: &[String]) -> R<Value> {
    board_of(state, url, names, false).await
}

/// `dated`: with each component's newest version, which reads the branches' history.
async fn board_of(state: &AppState, url: &str, names: &[String], dated: bool) -> R<Value> {
    if names.is_empty() || names.len() > 12 {
        return Err(bad("Pick a branch for each org."));
    }
    let names = names
        .iter()
        .map(|n| check_branch(n))
        .collect::<R<Vec<_>>>()?;
    let (dir, _) = repo(state, url).await?;
    let mut tips = Vec::new();
    for n in &names {
        tips.push(tip(&dir, n).await);
    }
    let mut steps = Vec::new();
    for w in tips.windows(2) {
        let n = match (&w[0], &w[1]) {
            (Some(a), Some(b)) => {
                let range = format!("{b}...{a}");
                let out = plain(&dir, &["rev-list", "--left-right", "--count", &range]).await?;
                let n: Vec<u64> = out
                    .split_whitespace()
                    .filter_map(|x| x.parse().ok())
                    .collect();
                json!({ "ahead": n.get(1), "behind": n.first() })
            }
            _ => json!({ "ahead": null, "behind": null }),
        };
        steps.push(n);
    }
    let mut all: BTreeMap<Key, Vec<BTreeMap<String, String>>> = BTreeMap::new();
    let mut problems = Vec::new();
    for (i, t) in tips.iter().enumerate() {
        let Some(sha) = t else { continue };
        let l = match layout(&dir, sha).await {
            Ok(l) => l,
            Err(e) => {
                problems.push(format!("{}: {e}", names[i]));
                continue;
            }
        };
        for (p, blob) in l.files {
            if let Some((k, tail)) = component_of(&p) {
                all.entry(k)
                    .or_insert_with(|| vec![BTreeMap::new(); names.len()])[i]
                    .insert(tail, blob);
            }
        }
    }
    let total = all.len();
    let mut rows = Vec::new();
    for ((kind, name), v) in &all {
        if v.windows(2).all(|w| w[0] == w[1]) {
            continue;
        }
        // A number for each version of it, in the order the branches have them.
        let mut seen: Vec<&BTreeMap<String, String>> = Vec::new();
        let versions: Vec<Option<usize>> = v
            .iter()
            .map(|f| {
                (!f.is_empty()).then(|| {
                    seen.iter().position(|s| *s == f).unwrap_or_else(|| {
                        seen.push(f);
                        seen.len() - 1
                    })
                })
            })
            .collect();
        rows.push(json!({ "type": kind, "name": name, "versions": versions }));
    }
    let differ = rows.len();
    rows.truncate(MOST_ROWS);
    if dated {
        changes::date_rows(&dir, &tips, &all, &mut rows).await?;
    }
    Ok(
        json!({ "steps": steps, "rows": rows, "differ": differ, "total": total, "problems": problems, "tips": tips }),
    )
}

#[tauri::command]
pub async fn pipeline_board(
    state: State<'_, AppState>,
    url: String,
    branches: Vec<String>,
) -> R<Value> {
    board(&state, &url, &branches).await
}

// ---------------------------------------------------------------------------
// An org against its branch
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BranchInput {
    pub url: String,
    pub branch: String,
    pub org: String,
    pub types: Vec<String>,
    /// From the org to the branch; otherwise from the branch to the org.
    pub save: bool,
    /// For the Org Drift page, so it doesn't replace the comparison open on Pipeline.
    #[serde(default)]
    pub drift: bool,
    /// The same for Pipeline's own Alignment.
    #[serde(default)]
    pub align: bool,
}

/// When each component last changed on the branch itself, and who brought it
/// there: for merged work that's the merge, not the first commit elsewhere.
// shortcut: looks at the branch's last 2,000 commits; what's older has no date, when a branch moves faster than that.
async fn dates(dir: &Path, sha: &str) -> R<BTreeMap<Key, Seen>> {
    let a = [
        "log",
        "--first-parent",
        "-m",
        "--no-renames",
        "--name-only",
        "--max-count=2000",
        "--format=%x01%cI%x02%an",
        sha,
    ];
    let out = plain(dir, &a).await?;
    let mut seen = BTreeMap::new();
    let mut now = Seen::default();
    for l in out.lines() {
        if let Some((at, by)) = l.strip_prefix('\u{1}').and_then(|l| l.split_once('\u{2}')) {
            now = Seen {
                modified: Some(at.to_owned()),
                by: Some(by.to_owned()),
            };
        } else if let Some((key, _)) = component_of(l) {
            seen.entry(key).or_insert_with(|| now.clone());
        }
    }
    Ok(seen)
}

/// The branch's copy of these types, laid out exactly as an org's: its files go
/// through sf's Metadata API format and back, as a retrieve does.
async fn read_branch(
    cli: &Sf,
    dir: &Path,
    sha: Option<&str>,
    types: &[String],
    version: &str,
    work: &Path,
    on: &(dyn Fn(String) + Sync),
) -> R<Read> {
    read_part(cli, dir, sha, types, version, work, on, None).await
}

/// `read_branch` for some components only, when `only` names them.
#[allow(clippy::too_many_arguments)]
async fn read_part(
    cli: &Sf,
    dir: &Path,
    sha: Option<&str>,
    types: &[String],
    version: &str,
    work: &Path,
    on: &(dyn Fn(String) + Sync),
    only: Option<&BTreeSet<Key>>,
) -> R<Read> {
    let root = work.join("branch");
    project(&root, version)?;
    let root = sf::real_path(&root)?;
    let mut copy = OrgCopy {
        root: root.clone(),
        ..Default::default()
    };
    let nothing = |copy| Ok((BTreeMap::new(), copy, vec![]));
    let Some(sha) = sha else { return nothing(copy) };
    on("Reading the branch".into());
    let l = layout(dir, sha).await?;
    let object_parts = types.iter().any(|t| PARTS.iter().any(|p| p.1 == t));
    let list: String = l
        .files
        .iter()
        .filter(|(p, _)| {
            component_of(p).is_some_and(|(key, _)| {
                let object = key.0 == "CustomObject" && object_parts;
                (object || types.contains(&key.0))
                    // An object's own file goes along with its parts.
                    && only.is_none_or(|o| object || o.contains(&key))
            })
        })
        .map(|(p, _)| format!("{p}\0"))
        .collect();
    if list.is_empty() {
        return nothing(copy);
    }
    let raw = work.join("raw");
    project(&raw, version)?;
    let raw = sf::real_path(&raw)?;
    let (tree, index_file) = (raw.join("force-app"), work.join("index"));
    let with = With {
        stdin: None,
        index: Some(&index_file),
        tree: Some(&tree),
    };
    git(dir, &["read-tree", sha], with, QUICK).await?;
    let out = ["checkout-index", "--force", "-z", "--stdin"];
    git(
        dir,
        &out,
        With {
            stdin: Some(&list),
            ..with
        },
        QUICK,
    )
    .await?;
    on("Sorting the files".into());
    let md = root.join("md");
    let a = args(&[
        "project",
        "convert",
        "source",
        "--root-dir",
        "force-app",
        "--output-dir",
        &md.to_string_lossy(),
        "--json",
    ]);
    let r = cli.run_raw_in(&a, &raw, LIST).await?;
    if !r.ok {
        return Err(r.error());
    }
    let (tags, _) = deploy::to_source(cli, &root, &md, &root.join("force-app")).await?;
    copy.files = index(&root, &tags);
    copy.files
        .retain(|k, _| types.contains(&k.0) && ours(k) && only.is_none_or(|o| o.contains(k)));
    let _ = std::fs::remove_dir_all(&md);
    let _ = std::fs::remove_dir_all(&raw);
    let mut seen = dates(dir, sha).await?;
    on("Done".into());
    let listed = copy
        .files
        .keys()
        .map(|k| (k.clone(), seen.remove(k).unwrap_or_default()))
        .collect();
    Ok((listed, copy, vec![]))
}

pub(crate) async fn compare_branch(state: &AppState, input: BranchInput) -> R<Value> {
    let org = sf::check_target(&input.org)?;
    let name = check_branch(&input.branch)?;
    let types = wanted_types(&input.types)?;
    let cli = get_sf(state).await?;
    state.release.lock().map_err(join_err)?.progress.clear();
    let (on_branch, on_org) = if input.save {
        ("target", "source")
    } else {
        ("source", "target")
    };
    let work = WorkDir::new("pipeline")?;
    let job = async {
        say(state, on_branch, "Fetching the repository".into());
        let (dir, _) = repo(state, &input.url).await?;
        fetch(&dir).await?;
        let sha = tip(&dir, &name).await;
        if sha.is_none() && !branches(&dir).await?.is_empty() {
            must_tip(&dir, &name).await?;
        }
        let class = org_class(state, &cli, &org).await?;
        let v = crate::orginfo::data_api(&cli, &org).await;
        let version = v.rsplit('v').next().unwrap_or("").to_owned();
        let at = work.path().join("org");
        let on = |text: String| say(state, on_branch, text);
        let (from_org, from_branch) = tokio::try_join!(
            read_org(state, &cli, on_org, &org, &types, &version, &at),
            read_branch(
                &cli,
                &dir,
                sha.as_deref(),
                &types,
                &version,
                work.path(),
                &on
            )
        )?;
        Ok((dir, sha, class, version, from_org, from_branch))
    };
    let (dir, sha, class, version, mut from_org, from_branch) =
        cancellable(&state.release_cancel, job).await?;
    // What a type the org can't list has in the branch would look new, or gone.
    from_org.2.sort();
    let label = format!("{name} branch");
    let side = Side {
        git: dir,
        name,
        sha,
        save: input.save,
    };
    let (source_org, target_org) = if input.save {
        (org, label)
    } else {
        (label, org)
    };
    let sides = Sides {
        page: if input.align {
            "align"
        } else if input.drift {
            "drift"
        } else {
            "pipeline"
        },
        branch: Some(side),
        work,
        source_org,
        target_org,
        version,
        production: class.production,
    };
    if input.save {
        keep(state, sides, from_org, from_branch).await
    } else {
        keep(state, sides, from_branch, from_org).await
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TimeInput {
    pub org: String,
    pub types: Vec<String>,
    /// A branch as it was at a time (RFC 3339).
    pub branch: Option<Past>,
    /// Or a backup's folder or zip.
    pub backup: Option<String>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Past {
    pub url: String,
    pub branch: String,
    pub at: String,
}

/// The branch's newest commit at a time.
async fn commit_at(dir: &Path, tip: &str, at: &str) -> R<Option<String>> {
    let at = chrono::DateTime::parse_from_rfc3339(at)
        .map_err(|_| bad("That isn't a date."))?
        .timestamp();
    let before = format!("--before={at}");
    let sha = plain(dir, &["rev-list", "-1", "--first-parent", &before, tip]).await?;
    Ok(Some(sha.trim().to_owned()).filter(|s| !s.is_empty()))
}

/// An org's components as a backup has them.
async fn read_backup(
    cli: &Sf,
    path: &str,
    types: &[String],
    version: &str,
    work: &Path,
) -> R<Read> {
    let (path, _) = crate::backup_plan::backup_dir(path)?;
    let root = work.join("backup");
    project(&root, version)?;
    let root = sf::real_path(&root)?;
    let out = work.join("unpacked");
    let md = tauri::async_runtime::spawn_blocking(move || {
        crate::backup_zip::metadata_folder(&path, &out)
    })
    .await
    .map_err(join_err)??
    .ok_or_else(|| bad("That backup has no metadata. Pick one that does."))?;
    let (tags, _) = deploy::to_source(cli, &root, &md, &root.join("force-app")).await?;
    let mut copy = OrgCopy {
        files: index(&root, &tags),
        root,
        ..Default::default()
    };
    copy.files.retain(|k, _| types.contains(&k.0) && ours(k));
    let listed = copy
        .files
        .keys()
        .map(|k| (k.clone(), Seen::default()))
        .collect();
    Ok((listed, copy, vec![]))
}

/// How an org was, from its branch or a backup, against how it is now. What's
/// picked goes back through the Release page's own check, deploy and undo.
pub(crate) async fn compare_past(state: &AppState, input: TimeInput) -> R<Value> {
    let org = sf::check_target(&input.org)?;
    let types = wanted_types(&input.types)?;
    let cli = get_sf(state).await?;
    state.release.lock().map_err(join_err)?.progress.clear();
    let work = WorkDir::new("time")?;
    let job = async {
        let class = org_class(state, &cli, &org).await?;
        let v = crate::orginfo::data_api(&cli, &org).await;
        let version = v.rsplit('v').next().unwrap_or("").to_owned();
        let at = work.path().join("org");
        let then = async {
            match (&input.branch, &input.backup) {
                (Some(b), None) => {
                    let name = check_branch(&b.branch)?;
                    let (dir, _) = repo(state, &b.url).await?;
                    fetch(&dir).await?;
                    let tip = must_tip(&dir, &name).await?;
                    let sha = commit_at(&dir, &tip, &b.at).await?.ok_or_else(|| {
                        bad(format!(
                            "The branch {name} has nothing from before that date."
                        ))
                    })?;
                    let on = |_: String| {};
                    read_branch(&cli, &dir, Some(&sha), &types, &version, work.path(), &on).await
                }
                (None, Some(path)) => read_backup(&cli, path, &types, &version, work.path()).await,
                _ => Err(bad("Pick a branch or a backup.")),
            }
        };
        let (then, now) = tokio::try_join!(
            then,
            read_org(state, &cli, "target", &org, &types, &version, &at)
        )?;
        Ok((class, version, then, now))
    };
    let (class, version, then, now) = cancellable(&state.release_cancel, job).await?;
    let sides = Sides {
        page: "time",
        branch: None,
        work,
        source_org: "An earlier version".into(),
        target_org: org,
        version,
        production: class.production,
    };
    keep(state, sides, then, now).await
}

#[tauri::command]
pub async fn time_compare(state: State<'_, AppState>, input: TimeInput) -> R<Value> {
    compare_past(&state, input).await
}

#[tauri::command]
pub async fn pipeline_compare(state: State<'_, AppState>, input: BranchInput) -> R<Ran> {
    let started = Instant::now();
    let command = sf::display_command(
        "sf",
        &args(&[
            "project",
            "retrieve",
            "start",
            "--manifest",
            "package.xml",
            "--target-org",
            &input.org,
            "--json",
        ]),
    );
    let result = compare_branch(&state, input).await?;
    Ok(Ran {
        command,
        ms: started.elapsed().as_millis() as u64,
        result,
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveInput {
    pub id: u32,
    pub items: Vec<Item>,
    #[serde(default)]
    pub deletes: Vec<Item>,
    pub message: String,
    /// A new branch to save to, for a merge request, instead of the org's own.
    #[serde(default)]
    pub to: Option<String>,
}

/// Commits the picked components to the branch, and pushes it.
pub(crate) async fn save(state: &AppState, input: SaveInput) -> R<Value> {
    let (picks, deletes) = (picked_keys(&input.items)?, picked_keys(&input.deletes)?);
    if picks.is_empty() && deletes.is_empty() {
        return Err(bad("Pick at least one component."));
    }
    let message = input.message.trim();
    if message.is_empty() || message.len() > 5000 {
        return Err(bad("Say what this saves, in a few words."));
    }
    let c = take(state, input.id)?;
    let r = commit(&c, &picks, &deletes, message, input.to.as_deref()).await;
    put_back(state, c)?;
    r
}

async fn commit(
    c: &Compared,
    picks: &BTreeSet<Key>,
    deletes: &BTreeSet<Key>,
    message: &str,
    to: Option<&str>,
) -> R<Value> {
    let Some(b) = c.branch.as_ref().filter(|b| b.save) else {
        return Err(bad("This comparison isn’t from an org to a branch."));
    };
    let wrong = picks
        .iter()
        .find(|k| !matches!(c.states.get(*k), Some(&("new" | "changed"))))
        .or_else(|| {
            deletes
                .iter()
                .find(|k| c.states.get(*k) != Some(&"targetOnly"))
        });
    if let Some(k) = wrong {
        return Err(bad(format!("{} has nothing to save.", k.1)));
    }
    let to = match to {
        None => b.name.clone(),
        Some(n) => {
            let n = check_branch(n)?;
            fetch(&b.git).await?;
            if tip(&b.git, &n).await.is_some() {
                return Err(bad(format!(
                    "The repository already has a branch {n}. Pick another name."
                )));
            }
            n
        }
    };
    let l = match &b.sha {
        Some(sha) => layout(&b.git, sha).await?,
        None => Layout {
            files: vec![],
            main: "force-app".into(),
        },
    };
    let places = Places::new(&l);
    let work = WorkDir::new("commit")?;
    let tree = work.path().join("tree");
    std::fs::create_dir_all(&tree)?;
    let mut add = BTreeSet::new();
    let mut remove = BTreeSet::new();
    for k in picks {
        let files = c.source.files.get(k).map(Vec::as_slice).unwrap_or_default();
        for f in files {
            let dest = places.of(f);
            let at = tree.join(safe_rel(&dest)?);
            if let Some(p) = at.parent() {
                std::fs::create_dir_all(p)?;
            }
            std::fs::copy(c.source.root.join(safe_rel(f)?), at)?;
            add.insert(dest);
        }
        // Files the component had in the branch and doesn't have in the org.
        let had = c.target.files.get(k).into_iter().flatten();
        remove.extend(had.filter(|f| !files.contains(f)).map(|f| places.of(f)));
    }
    for k in deletes {
        remove.extend(
            c.target
                .files
                .get(k)
                .into_iter()
                .flatten()
                .map(|f| places.of(f)),
        );
    }
    let new_project = l.files.is_empty()
        && match &b.sha {
            None => true,
            Some(sha) => plain(
                &b.git,
                &["cat-file", "-e", &format!("{sha}:sfdx-project.json")],
            )
            .await
            .is_err(),
        };
    if new_project {
        let v = json!({ "packageDirectories": [{ "path": "force-app", "default": true }], "sourceApiVersion": c.version });
        std::fs::write(tree.join("sfdx-project.json"), format!("{v:#}\n"))?;
        add.insert("sfdx-project.json".into());
    }
    let remove: BTreeSet<_> = remove.difference(&add).cloned().collect();
    let list = |s: &BTreeSet<String>| s.iter().map(|p| format!("{p}\0")).collect::<String>();
    let index_file = work.path().join("index");
    let with = With {
        stdin: None,
        index: Some(&index_file),
        tree: Some(&tree),
    };
    if let Some(sha) = &b.sha {
        git(&b.git, &["read-tree", sha], with, QUICK).await?;
    }
    let (added, removed) = (list(&add), list(&remove));
    for (what, paths) in [("--force-remove", &removed), ("--add", &added)] {
        if !paths.is_empty() {
            let a = ["update-index", what, "-z", "--stdin"];
            git(
                &b.git,
                &a,
                With {
                    stdin: Some(paths),
                    ..with
                },
                QUICK,
            )
            .await?;
        }
    }
    let new_tree = git(&b.git, &["write-tree"], with, QUICK).await?;
    let new_tree = new_tree.trim();
    if let Some(sha) = &b.sha {
        let old = plain(&b.git, &["rev-parse", &format!("{sha}^{{tree}}")]).await?;
        if old.trim() == new_tree {
            return Err(bad("The branch already has exactly this. Nothing to save."));
        }
    }
    let mut a = vec!["commit-tree", new_tree, "-F", "-"];
    if let Some(sha) = &b.sha {
        a.extend(["-p", sha]);
    }
    let done = git(
        &b.git,
        &a,
        With {
            stdin: Some(message),
            ..Default::default()
        },
        QUICK,
    )
    .await?;
    let done = done.trim();
    push(&b.git, done, &to).await?;
    Ok(json!({ "sha": done, "branch": to, "files": add.len() + remove.len() }))
}

#[tauri::command]
pub async fn pipeline_save(state: State<'_, AppState>, input: SaveInput) -> R<Value> {
    save(&state, input).await
}

#[path = "changes.rs"]
pub mod changes;
#[path = "conflicts.rs"]
pub mod conflicts;
#[path = "requests.rs"]
pub mod requests;
#[path = "track.rs"]
pub mod track;

#[cfg(test)]
#[path = "pipeline_test.rs"]
mod tests;
