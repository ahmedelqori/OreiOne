//! Components that two unmerged branches both change, before the merge finds
//! out. A branch counts with its own commits: those no stage has yet. Only reads.

use super::track::{keys_in, TrackInput};
use super::*;
use std::collections::{HashMap, HashSet};

/// Branches nobody touched for this long are left out.
const RECENT_DAYS: i64 = 90;
const MOST_BRANCHES: usize = 300;
// shortcut: checks the first 100 pairs with git; the rest say it wasn't checked, when a team has that many overlaps.
const MOST_PAIRS: usize = 100;
const AT_ONCE: usize = 6;

/// One branch's own work on one component.
struct Work {
    branch: usize,
    /// Author and subject, which a cherry-picked commit keeps.
    commits: BTreeSet<(String, String)>,
    paths: BTreeSet<String>,
    /// The newest of them.
    last: Value,
}

/// A branch's name without its folder and the org it's for: `feature/rate-uat` and
/// `rate` are the same work.
pub(super) fn stem(name: &str, stages: &[String]) -> String {
    let mut s = name.rsplit('/').next().unwrap_or(name).to_ascii_lowercase();
    let orgs = ["dev", "sit", "uat", "preprod", "prod"].map(String::from);
    let ends: Vec<String> = orgs
        .iter()
        .chain(stages)
        .flat_map(|e| ["-", "_"].map(|sep| format!("{sep}{}", e.to_ascii_lowercase())))
        .collect();
    while let Some(end) = ends.iter().find(|e| s.len() > e.len() && s.ends_with(*e)) {
        s.truncate(s.len() - end.len());
    }
    s
}

/// Runs `job` for each, a few at a time, and gives the answers in order.
async fn each<T, F>(n: usize, job: impl Fn(usize) -> F) -> R<Vec<T>>
where
    T: Send + 'static,
    F: std::future::Future<Output = T> + Send + 'static,
{
    let mut out: Vec<Option<T>> = (0..n).map(|_| None).collect();
    let mut running = JoinSet::new();
    let mut next = 0;
    loop {
        while next < n && running.len() < AT_ONCE {
            let (i, f) = (next, job(next));
            running.spawn(async move { (i, f.await) });
            next += 1;
        }
        let Some(done) = running.join_next().await else {
            return Ok(out.into_iter().flatten().collect());
        };
        let (i, v) = done.map_err(join_err)?;
        out[i] = Some(v);
    }
}

/// The files git can't merge by itself, or None when it couldn't be tried.
pub(super) async fn clashing(dir: PathBuf, a: String, b: String) -> Option<HashSet<String>> {
    let x = args(&[
        "-c",
        "core.quotePath=false",
        &format!("--git-dir={}", dir.display()),
        "merge-tree",
        "--write-tree",
        "--name-only",
        "--no-messages",
        &a,
        &b,
    ]);
    let path = search_path();
    // It ends with an error both when files clash and when it can't run; only the first prints a tree.
    let out = sf::exec_with(Path::new("git"), &x, None, None, Some(path), &[], QUICK)
        .await
        .ok()?;
    let mut lines = out.stdout.lines();
    let tree = lines.next()?;
    let is_tree = tree.len() >= 40 && tree.bytes().all(|c| c.is_ascii_hexdigit());
    is_tree.then(|| lines.filter(|l| !l.is_empty()).map(str::to_owned).collect())
}

pub(crate) async fn conflicts(state: &AppState, input: TrackInput) -> R<Value> {
    if input.stages.len() > 12 || input.tasks.len() > 5000 {
        return Err(bad("That’s too much to look up at once."));
    }
    let (dir, _) = repo(state, &input.url).await?;
    let mut not_stages = vec!["--not".to_owned()];
    for s in &input.stages {
        not_stages.extend(tip(&dir, &check_branch(s)?).await);
    }
    if not_stages.len() == 1 {
        return Ok(json!([]));
    }
    let since = chrono::Utc::now() - chrono::Duration::days(RECENT_DAYS);
    let when = |b: &Value| {
        chrono::DateTime::parse_from_rfc3339(b["at"].as_str().unwrap_or(""))
            .map(|d| d.timestamp())
            .unwrap_or(0)
    };
    let mut list = branches(&dir).await?;
    list.retain(|b| {
        !input.stages.iter().any(|s| b["name"] == s.as_str()) && when(b) > since.timestamp()
    });
    list.sort_by_key(|b| std::cmp::Reverse(when(b)));
    list.truncate(MOST_BRANCHES);

    // The tasks each branch is for. Two branches of one task don't conflict.
    let tasks: Vec<HashSet<String>> = list
        .iter()
        .map(|b| {
            let name = b["name"].as_str().unwrap_or("");
            let linked = input
                .tasks
                .iter()
                .filter(|w| w.branches.iter().any(|x| x == name))
                .map(|w| w.key.to_ascii_uppercase());
            keys_in(name)
                .into_iter()
                .chain(linked)
                .chain([stem(name, &input.stages)])
                .collect()
        })
        .collect();

    let logs = each(list.len(), |i| {
        let mut a = args(&[
            "log",
            "--no-merges",
            "--max-count=500",
            "--name-only",
            "--format=%x01%an%x02%cI%x02%s",
            list[i]["sha"].as_str().unwrap_or(""),
        ]);
        a.extend(not_stages.iter().cloned());
        let dir = dir.clone();
        async move {
            let a: Vec<&str> = a.iter().map(String::as_str).collect();
            plain(&dir, &a).await
        }
    })
    .await?;

    let mut touched: HashMap<Key, Vec<Work>> = HashMap::new();
    for (i, (b, log)) in list.iter().zip(logs).enumerate() {
        let log = log?;
        let mut mine: HashMap<Key, Work> = HashMap::new();
        for c in log.split('\u{1}').skip(1) {
            let mut lines = c.lines();
            let p: Vec<&str> = lines.next().unwrap_or("").splitn(3, '\u{2}').collect();
            let [by, at, subject] = p[..] else { continue };
            for path in lines.filter(|l| !l.is_empty() && !stray(l)) {
                let Some((key, _)) = component_of(path) else {
                    continue;
                };
                let w = mine.entry(key).or_insert_with(|| Work {
                    branch: i,
                    commits: BTreeSet::new(),
                    paths: BTreeSet::new(),
                    last: json!({ "name": b["name"], "by": by, "at": at, "subject": subject }),
                });
                w.commits.insert((by.to_owned(), subject.to_owned()));
                w.paths.insert(path.to_owned());
            }
        }
        for (key, w) in mine {
            touched.entry(key).or_default().push(w);
        }
    }

    let mut found: Vec<(Key, Vec<Work>)> = Vec::new();
    for (key, all) in touched {
        // The newest first. One that holds nothing of its own is built on the other, or a copy of it.
        let inside = |i: usize| {
            let w = &all[i].commits;
            all.iter().enumerate().any(|(j, o)| {
                i != j && w.is_subset(&o.commits) && (w.len() < o.commits.len() || j < i)
            })
        };
        let own: Vec<bool> = (0..all.len()).map(|i| !inside(i)).collect();
        let mut kept: Vec<Work> = Vec::new();
        for (w, own) in all.into_iter().zip(own) {
            let mine = &tasks[w.branch];
            if own && kept.iter().all(|k| tasks[k.branch].is_disjoint(mine)) {
                kept.push(w);
            }
        }
        if kept.len() > 1 {
            found.push((key, kept));
        }
    }
    found.sort_by(|a, b| a.0.cmp(&b.0));

    let pairs_of = |w: &[Work]| -> Vec<(usize, usize)> {
        let all = w.iter().enumerate();
        all.flat_map(|(n, x)| w[n + 1..].iter().map(|y| (x.branch, y.branch)))
            .collect()
    };
    let mut pairs: Vec<(usize, usize)> = found.iter().flat_map(|(_, w)| pairs_of(w)).collect();
    pairs.sort_unstable();
    pairs.dedup();
    pairs.truncate(MOST_PAIRS);
    let sha = |i: usize| list[i]["sha"].as_str().unwrap_or("").to_owned();
    let tried = each(pairs.len(), |i| {
        clashing(dir.clone(), sha(pairs[i].0), sha(pairs[i].1))
    })
    .await?;
    let merged: HashMap<_, _> = pairs.into_iter().zip(tried).collect();

    let mut out: Vec<Value> = Vec::new();
    for ((kind, name), kept) in &found {
        let paths: BTreeSet<&String> = kept.iter().flat_map(|w| &w.paths).collect();
        let tries: Vec<_> = pairs_of(kept)
            .iter()
            .map(|p| merged.get(p).and_then(Option::as_ref))
            .collect();
        let hit = |f: &HashSet<String>| paths.iter().any(|p| f.contains(*p));
        let clash = if tries.iter().flatten().any(|f| hit(f)) {
            Some(true)
        } else {
            tries.iter().all(Option::is_some).then_some(false)
        };
        out.push(json!({
            "type": kind,
            "name": name,
            "clash": clash,
            "branches": kept.iter().map(|w| &w.last).collect::<Vec<_>>(),
        }));
    }
    // Those that can't merge first; the rest keep the order of their names.
    out.sort_by_key(|v| match v["clash"].as_bool() {
        Some(true) => 0,
        None => 1,
        Some(false) => 2,
    });
    Ok(json!(out))
}

#[tauri::command]
pub async fn pipeline_conflicts(state: State<'_, AppState>, input: TrackInput) -> R<Value> {
    conflicts(&state, input).await
}
