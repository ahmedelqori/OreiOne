//! What a merge or pull request changes, component by component; what the org
//! would say to it; what one branch has that another doesn't; and which version
//! of a component is the older one. All from the app's own copy of the
//! repository. Nothing here writes to the repository or to an org.

use super::conflicts::clashing;
use super::requests::Provider;
use super::track::request_in;
use super::*;

/// Commits looked at between two branches.
const MOST_COMMITS: usize = 3000;
/// How far back a branch's own history is read, when the branches share no start.
const HISTORY: usize = 5000;
/// Components whose text is read for record ids and tests.
const MOST_READ: usize = 200;
const MOST_SHOW: usize = 2_000_000;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Wanted {
    pub url: String,
    pub provider: Provider,
    /// Its number, or None for a branch that has no request yet.
    pub number: Option<u64>,
    pub from: String,
    pub to: String,
    /// The commit the site says is its newest.
    pub sha: Option<String>,
}

fn check_commit(sha: &str) -> R<&str> {
    let ok = (sha.len() == 40 || sha.len() == 64) && sha.bytes().all(|c| c.is_ascii_hexdigit());
    ok.then_some(sha).ok_or_else(|| bad("That isn’t a commit."))
}

async fn has_commit(dir: &Path, sha: &str) -> bool {
    let c = format!("{sha}^{{commit}}");
    plain(dir, &["cat-file", "-e", &c]).await.is_ok()
}

/// The request's newest commit and the newest of the branch it goes to.
async fn both_ends(state: &AppState, w: &Wanted) -> R<(PathBuf, String, String)> {
    let (dir, _) = repo(state, &w.url).await?;
    let to = check_branch(&w.to)?;
    fetch(&dir).await?;
    let base = must_tip(&dir, &to).await?;
    let head = match (&w.sha, w.number) {
        (Some(sha), Some(n)) => {
            let sha = check_commit(sha)?;
            if !has_commit(&dir, sha).await {
                // From a fork: the site keeps its commits under the request's own name.
                let at = match w.provider {
                    Provider::Github => format!("refs/pull/{n}/head"),
                    Provider::Gitlab => format!("refs/merge-requests/{n}/head"),
                };
                let spec = format!("+{at}:refs/requests/{n}");
                git(
                    &dir,
                    &["fetch", "--no-tags", "--quiet", "origin", &spec],
                    With::default(),
                    NET,
                )
                .await?;
            }
            if !has_commit(&dir, sha).await {
                return Err(bad("The request has new commits since this list was read. Refresh it, then try again."));
            }
            sha.to_owned()
        }
        _ => must_tip(&dir, &check_branch(&w.from)?).await?,
    };
    Ok((dir, head, base))
}

type Blobs = BTreeMap<Key, BTreeMap<String, String>>;

/// Path and content of each component's files.
fn by_component(l: &Layout) -> Blobs {
    let mut out = Blobs::new();
    for (p, blob) in &l.files {
        if let Some((k, _)) = component_of(p) {
            out.entry(k).or_default().insert(p.clone(), blob.clone());
        }
    }
    out
}

struct Change {
    state: &'static str,
    files: Vec<String>,
}

/// What differs between two commits, and the files that aren't a component's.
async fn changed(dir: &Path, base: &str, head: &str) -> R<(BTreeMap<Key, Change>, Vec<String>)> {
    let (old, new) = tokio::try_join!(layout(dir, base), layout(dir, head))?;
    let (old, new) = (by_component(&old), by_component(&new));
    let mut out = BTreeMap::new();
    let none = BTreeMap::new();
    let all: BTreeSet<&Key> = old.keys().chain(new.keys()).collect();
    for k in all {
        let (a, b) = (old.get(k).unwrap_or(&none), new.get(k).unwrap_or(&none));
        if a == b {
            continue;
        }
        let paths: BTreeSet<&String> = a.keys().chain(b.keys()).collect();
        let files = paths
            .into_iter()
            .filter(|p| a.get(*p) != b.get(*p))
            .cloned()
            .collect();
        let state = if a.is_empty() {
            "new"
        } else if b.is_empty() {
            "deleted"
        } else {
            "changed"
        };
        out.insert(k.clone(), Change { state, files });
    }
    let named = plain(
        dir,
        &["diff", "--name-only", "--no-renames", "-z", base, head],
    )
    .await?;
    let mine: HashSet<&str> = out
        .values()
        .flat_map(|c| c.files.iter().map(String::as_str))
        .collect();
    let other = named
        .split('\0')
        .filter(|p| !p.is_empty() && !mine.contains(p))
        .map(str::to_owned)
        .collect();
    Ok((out, other))
}

/// One file of a commit, or None when it isn't there.
async fn text_at(dir: &Path, sha: &str, path: &str) -> R<Option<(String, bool)>> {
    let at = format!("{sha}:{path}");
    let Ok(size) = plain(dir, &["cat-file", "-s", &at]).await else {
        return Ok(None);
    };
    if size.trim().parse::<usize>().unwrap_or(0) > MOST_SHOW {
        return Ok(Some((String::new(), true)));
    }
    Ok(Some((plain(dir, &["cat-file", "blob", &at]).await?, false)))
}

/// All of a component's changed files on one side, as one text.
async fn text_of(dir: &Path, sha: &str, files: &[String]) -> R<String> {
    let mut out = String::new();
    for f in files {
        if let Some((t, false)) = text_at(dir, sha, f).await? {
            if !t.contains('\0') {
                out.push_str(&t);
            }
        }
    }
    Ok(out)
}

/// Test classes that name what changes, from the request's own code.
async fn tests_for(dir: &Path, head: &str, all: &BTreeMap<Key, Change>) -> Vec<String> {
    let code: Vec<&String> = all
        .iter()
        .filter(|(k, c)| (k.0 == "ApexClass" || k.0 == "ApexTrigger") && c.state != "deleted")
        .map(|(k, _)| &k.1)
        .take(MOST_READ)
        .collect();
    if code.is_empty() {
        return vec![];
    }
    let grep = |words: Vec<String>| async move {
        let mut a = args(&["grep", "-l", "-i", "-w", "-F", "--full-name"]);
        for w in words {
            a.extend(["-e".to_owned(), w]);
        }
        a.extend([head.to_owned(), "--".into(), "*.cls".into()]);
        let a: Vec<&str> = a.iter().map(String::as_str).collect();
        // It ends with an error when nothing matches.
        let out = plain(dir, &a).await.unwrap_or_default();
        out.lines()
            .filter_map(|l| component_of(l.split_once(':')?.1))
            .map(|(k, _)| k.1)
            .collect::<BTreeSet<String>>()
    };
    let (tests, naming) = tokio::join!(
        grep(vec!["istest".into()]),
        grep(code.iter().map(|n| n.to_string()).collect())
    );
    tests.intersection(&naming).cloned().collect()
}

/// `path` lines of a log with a mark in front of each commit, as components.
fn touched<'a>(lines: impl Iterator<Item = &'a str>) -> BTreeSet<Key> {
    lines
        .filter(|l| !l.is_empty() && !stray(l))
        .filter_map(|l| component_of(l).map(|c| c.0))
        .collect()
}

const COMMIT: &str = "--format=%x01%H%x02%cI%x02%an%x02%P%x02%s%x02%b%x03";

fn commits_in(log: &str) -> Vec<(Value, BTreeSet<Key>)> {
    log.split('\u{1}')
        .filter_map(|c| {
            let (head, files) = c.split_once('\u{3}')?;
            let p: Vec<&str> = head.splitn(6, '\u{2}').collect();
            let [sha, at, by, parents, subject, body] = p[..] else {
                return None;
            };
            let body: String = body.trim().chars().take(1500).collect();
            let v = json!({
                "sha": sha, "at": at, "by": by, "subject": subject, "body": body,
                "merge": parents.contains(' '), "request": request_in(subject, &body),
            });
            Some((v, touched(files.lines())))
        })
        .collect()
}

fn refs(list: &BTreeSet<Key>) -> Vec<Value> {
    list.iter().map(key_json).collect()
}

/// What a request, or a branch without one, would bring to the branch it goes to.
pub(crate) async fn changes(state: &AppState, w: Wanted) -> R<Value> {
    let (dir, head, tip) = both_ends(state, &w).await?;
    let base = plain(&dir, &["merge-base", &tip, &head]).await;
    let base = base
        .ok()
        .map(|b| b.trim().to_owned())
        .filter(|b| !b.is_empty())
        .ok_or_else(|| {
            bad("The two branches have no commit in common, so they can’t be compared.")
        })?;
    let (all, other) = changed(&dir, &base, &head).await?;
    let range = format!("{tip}..{head}");
    let max = format!("--max-count={MOST_COMMITS}");
    let log = ["log", &max, COMMIT, &range];
    let clash = clashing(dir.clone(), tip.clone(), head.clone());
    let (log, clash, tests) = tokio::join!(plain(&dir, &log), clash, tests_for(&dir, &head, &all));
    let mut warn = Vec::new();
    for (k, c) in all
        .iter()
        .filter(|(_, c)| c.state != "deleted")
        .take(MOST_READ)
    {
        let (new, old) = tokio::try_join!(
            text_of(&dir, &head, &c.files),
            text_of(&dir, &base, &c.files)
        )?;
        if let Some((text, ids)) = ids::warning(&k.0, &new, Some(&old)) {
            warn.push(json!({ "item": key_json(k), "text": text, "ids": ids }));
        }
    }
    let commits: Vec<Value> = commits_in(&log?).into_iter().map(|c| c.0).collect();
    let mut clash: Option<Vec<String>> = clash.map(|c| c.into_iter().collect());
    if let Some(c) = &mut clash {
        c.sort();
    }
    Ok(json!({
        "base": base,
        "head": head,
        "items": all.iter().map(|(k, c)| json!({ "type": k.0, "name": k.1, "state": c.state, "files": c.files })).collect::<Vec<_>>(),
        "other": other,
        "commits": commits,
        "clash": clash,
        "ids": warn,
        "tests": tests,
    }))
}

#[tauri::command]
pub async fn request_changes(state: State<'_, AppState>, input: Wanted) -> R<Value> {
    changes(&state, input).await
}

/// Both sides of one file, for the same view the Release page shows.
pub(crate) async fn file(
    state: &AppState,
    url: &str,
    base: &str,
    head: &str,
    path: &str,
) -> R<Value> {
    let (base, head) = (check_commit(base)?, check_commit(head)?);
    safe_rel(path)?;
    let (dir, _) = repo(state, url).await?;
    let (old, new) = tokio::try_join!(text_at(&dir, base, path), text_at(&dir, head, path))?;
    let big = [&old, &new].into_iter().flatten().any(|x| x.1);
    let binary = [&old, &new]
        .into_iter()
        .flatten()
        .any(|x| x.0.contains('\0'));
    let side = |x: Option<(String, bool)>| x.filter(|_| !big && !binary).map(|x| x.0);
    Ok(json!({ "binary": binary, "tooLarge": big, "project": side(new), "org": side(old) }))
}

#[tauri::command]
pub async fn request_file(
    state: State<'_, AppState>,
    url: String,
    base: String,
    head: String,
    path: String,
) -> R<Value> {
    file(&state, &url, &base, &head, &path).await
}

// ---------------------------------------------------------------------------
// Would it deploy?
// ---------------------------------------------------------------------------

/// The branch as it would be after the merge, as a commit only this copy has.
async fn merged(dir: &Path, tip: &str, head: &str) -> R<String> {
    let out = git(
        dir,
        &["merge-tree", "--write-tree", "--no-messages", tip, head],
        With::default(),
        QUICK,
    )
    .await
    .map_err(|_| bad("Git can’t merge this by itself, so there’s nothing to check yet. Resolve the conflicts first."))?;
    let tree = check_commit(out.lines().next().unwrap_or("").trim())?.to_owned();
    // A name is needed, though nobody ever sees this commit.
    let a = [
        "-c",
        "user.name=OreiOne",
        "-c",
        "user.email=oreione@localhost",
        "commit-tree",
        &tree,
        "-p",
        tip,
        "-p",
        head,
        "-m",
        "Check a request",
    ];
    Ok(plain(dir, &a).await?.trim().to_owned())
}

/// The request's components as they'd be after the merge, against the org's own.
/// `release_start` can only check this comparison, never release it.
pub(crate) async fn compare_request(state: &AppState, w: Wanted, org: &str) -> R<Value> {
    let org = sf::check_target(org)?;
    let cli = get_sf(state).await?;
    state.release.lock().map_err(join_err)?.progress.clear();
    let work = WorkDir::new("request")?;
    let job = async {
        say(state, "source", "Fetching the repository".into());
        let (dir, head, tip) = both_ends(state, &w).await?;
        let sha = merged(&dir, &tip, &head).await?;
        let (all, other) = changed(&dir, &tip, &sha).await?;
        // A standard object as a whole, or something of a package: no org lists it.
        let (only, left): (BTreeSet<Key>, BTreeSet<Key>) = all.into_keys().partition(ours);
        if only.is_empty() {
            return Err(bad(
                "This changes nothing that OreiOne can check with an org.",
            ));
        }
        let types: Vec<String> = only
            .iter()
            .map(|k| k.0.clone())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect();
        let types = wanted_types(&types)?;
        let class = org_class(state, &cli, &org).await?;
        let v = crate::orginfo::data_api(&cli, &org).await;
        let version = v.rsplit('v').next().unwrap_or("").to_owned();
        let at = work.path().join("org");
        let on_org = |text: String| say(state, "target", text);
        let on_branch = |text: String| say(state, "source", text);
        let from_org = async {
            let (mut listed, unread) = list_org(&cli, &org, &types, &on_org).await?;
            // Without its namespace or its encoding a name can be spelled in two ways.
            listed.retain(|k, _| only.contains(k) || only.contains(&(k.0.clone(), decoded(&k.1))));
            let mut copy =
                copy_org(&cli, &at, &org, &items_of(listed.keys()), &version, &on_org).await?;
            copy.files.retain(|k, _| only.contains(k));
            on_org("Done".into());
            Ok((listed, copy, unread))
        };
        let from_branch = read_part(
            &cli,
            &dir,
            Some(&sha),
            &types,
            &version,
            work.path(),
            &on_branch,
            Some(&only),
        );
        let (from_org, from_branch) = tokio::try_join!(from_org, from_branch)?;
        Ok((class, version, from_org, from_branch, other, left))
    };
    let (class, version, from_org, from_branch, other, left) =
        cancellable(&state.release_cancel, job).await?;
    let what = match w.number {
        Some(n) => format!("{} {n}", w.provider.word()),
        None => format!("{} branch", w.from),
    };
    let sides = Sides {
        page: "request",
        branch: None,
        work,
        source_org: what,
        target_org: org,
        version,
        production: class.production,
    };
    let mut v = keep(state, sides, from_branch, from_org).await?;
    v["other"] = json!(other);
    v["left"] = json!(refs(&left));
    Ok(v)
}

#[tauri::command]
pub async fn request_compare(state: State<'_, AppState>, input: Wanted, org: String) -> R<Ran> {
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
            &org,
            "--json",
        ]),
    );
    let result = compare_request(&state, input, &org).await?;
    Ok(Ran {
        command,
        ms: started.elapsed().as_millis() as u64,
        result,
    })
}

// ---------------------------------------------------------------------------
// Between two branches
// ---------------------------------------------------------------------------

/// The commits `from` has and `to` doesn't, with the components each changes.
/// One that went over as a copy (a cherry-pick) is marked, not left out.
pub(crate) async fn between(state: &AppState, url: &str, from: &str, to: &str) -> R<Value> {
    let (from, to) = (check_branch(from)?, check_branch(to)?);
    let (dir, _) = repo(state, url).await?;
    let (a, b) = (must_tip(&dir, &from).await?, must_tip(&dir, &to).await?);
    let range = format!("{b}..{a}");
    let both = format!("{b}...{a}");
    let max = format!("--max-count={}", MOST_COMMITS + 1);
    let log = [
        "log",
        // A merge counts for what it brought to its own branch.
        "--diff-merges=first-parent",
        "--no-renames",
        "--name-only",
        &max,
        COMMIT,
        &range,
    ];
    let left = [
        "rev-list",
        "--cherry-pick",
        "--right-only",
        "--no-merges",
        &both,
    ];
    let (log, left) = tokio::join!(plain(&dir, &log), plain(&dir, &left));
    let left: Option<HashSet<String>> = left.ok().map(|l| l.lines().map(str::to_owned).collect());
    let mut all = commits_in(&log?);
    let cut = all.len() > MOST_COMMITS;
    all.truncate(MOST_COMMITS);
    let commits: Vec<Value> = all
        .into_iter()
        .map(|(mut v, items)| {
            let there = v["merge"] == false
                && left
                    .as_ref()
                    .is_some_and(|l| !l.contains(v["sha"].as_str().unwrap_or("")));
            v["there"] = json!(there);
            v["items"] = json!(refs(&items));
            v
        })
        .collect();
    Ok(json!({ "commits": commits, "cut": cut }))
}

#[tauri::command]
pub async fn pipeline_between(
    state: State<'_, AppState>,
    url: String,
    from: String,
    to: String,
) -> R<Value> {
    between(&state, &url, &from, &to).await
}

/// Every version of a component's file a branch has ever had since `start`, and
/// who changed the component last.
#[derive(Default)]
struct Past {
    had: HashSet<(Key, String, String)>,
    last: HashMap<Key, (String, String)>,
}

/// What a file that isn't there is called in git's raw lines.
fn nothing(blob: &str) -> bool {
    blob.bytes().all(|c| c == b'0')
}

fn past_in(log: &str) -> Past {
    let mut p = Past::default();
    let mut now = (String::new(), String::new());
    for l in log.lines() {
        if let Some((at, by)) = l.strip_prefix('\u{1}').and_then(|l| l.split_once('\u{2}')) {
            now = (at.to_owned(), by.to_owned());
            continue;
        }
        let Some((meta, path)) = l.strip_prefix(':').and_then(|l| l.split_once('\t')) else {
            continue;
        };
        let Some((key, tail)) = component_of(path) else {
            continue;
        };
        let m: Vec<&str> = meta.split(' ').collect();
        for blob in m.iter().skip(2).take(2) {
            let blob = if nothing(blob) { "" } else { blob };
            p.had.insert((key.clone(), tail.clone(), blob.to_owned()));
        }
        p.last.entry(key).or_insert_with(|| now.clone());
    }
    p
}

async fn past(dir: &Path, tip: &str, start: Option<&str>) -> R<Past> {
    let max = format!("--max-count={HISTORY}");
    let mut a = vec![
        "log",
        "--no-merges",
        "--no-renames",
        "--raw",
        "--no-abbrev",
        "--format=%x01%cI%x02%an",
        &max,
        tip,
    ];
    let not = start.map(|s| format!("^{s}"));
    a.extend(not.as_deref());
    Ok(past_in(&plain(dir, &a).await?))
}

type Files1 = BTreeMap<String, String>;

/// Whether `a` is a version the other branch had before it went on: every file
/// that differs is one its history knows.
fn older(key: &Key, a: &Files1, b: &Files1, b_had: &Past) -> bool {
    let tails: BTreeSet<&String> = a.keys().chain(b.keys()).collect();
    tails
        .into_iter()
        .filter(|t| a.get(*t) != b.get(*t))
        .all(|t| {
            let blob = a.get(t).cloned().unwrap_or_default();
            b_had.had.contains(&(key.clone(), t.clone(), blob))
        })
}

/// Which of a component's versions all the others come before, when git can tell.
fn newest(
    key: &Key,
    files: &[Files1],
    versions: &[Option<usize>],
    pasts: &[Past],
) -> Option<usize> {
    let count = versions.iter().flatten().max()? + 1;
    let of = |v: usize| (0..files.len()).filter(move |i| versions[*i] == Some(v));
    let before = |x: usize, y: usize| {
        of(y).any(|i| {
            of(x)
                .next()
                .is_some_and(|j| older(key, &files[j], &files[i], &pasts[i]))
        })
    };
    (0..count).find(|v| (0..count).all(|o| o == *v || (before(o, *v) && !before(*v, o))))
}

/// Fills in, for each row of the board, its newest version and who changed it last.
pub(super) async fn date_rows(
    dir: &Path,
    tips: &[Option<String>],
    all: &BTreeMap<Key, Vec<Files1>>,
    rows: &mut [Value],
) -> R<()> {
    let known: Vec<&str> = tips.iter().flatten().map(String::as_str).collect();
    let mut a = vec!["merge-base", "--octopus"];
    a.extend(&known);
    let start = plain(dir, &a).await.ok().map(|s| s.trim().to_owned());
    let start = start.filter(|s| !s.is_empty());
    let mut pasts = Vec::new();
    for t in tips {
        pasts.push(match t {
            Some(t) => past(dir, t, start.as_deref()).await?,
            None => Past::default(),
        });
    }
    for r in rows {
        let text = |k: &str| r[k].as_str().unwrap_or("").to_owned();
        let key = (text("type"), text("name"));
        let versions: Vec<Option<usize>> = r["versions"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|v| v.as_u64().map(|n| n as usize))
            .collect();
        let Some(files) = all.get(&key) else { continue };
        let last = pasts
            .iter()
            .filter_map(|p| p.last.get(&key))
            .max_by_key(|l| {
                chrono::DateTime::parse_from_rfc3339(&l.0).map_or(0, |d| d.timestamp())
            });
        r["newest"] = json!(newest(&key, files, &versions, &pasts));
        r["at"] = json!(last.map(|l| &l.0));
        r["by"] = json!(last.map(|l| &l.1));
    }
    Ok(())
}

#[tauri::command]
pub async fn pipeline_align(
    state: State<'_, AppState>,
    url: String,
    branches: Vec<String>,
) -> R<Value> {
    align(&state, &url, &branches).await
}

/// One component on two branches: the files that differ, for `request_file`.
pub(crate) async fn component(
    state: &AppState,
    url: &str,
    old: &str,
    new: &str,
    kind: &str,
    name: &str,
) -> R<Value> {
    let (dir, _) = repo(state, url).await?;
    let base = must_tip(&dir, &check_branch(old)?).await?;
    let head = must_tip(&dir, &check_branch(new)?).await?;
    let (all, _) = changed(&dir, &base, &head).await?;
    let c = all.get(&(kind.to_owned(), name.to_owned()));
    let (state, files) = c.map_or(("same", &[][..]), |c| (c.state, &c.files[..]));
    Ok(json!({ "base": base, "head": head, "state": state, "files": files }))
}

#[tauri::command]
pub async fn pipeline_component(
    state: State<'_, AppState>,
    url: String,
    old: String,
    new: String,
    kind: String,
    name: String,
) -> R<Value> {
    component(&state, &url, &old, &new, &kind, &name).await
}

/// The board with, for each component, which version is the newest one.
pub(crate) async fn align(state: &AppState, url: &str, branches: &[String]) -> R<Value> {
    board_of(state, url, branches, true).await
}

#[cfg(test)]
#[path = "changes_test.rs"]
mod tests;
