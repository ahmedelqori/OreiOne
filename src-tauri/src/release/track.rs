//! What git knows about the tasks on the Tasks page: each one's branches,
//! commits and merge requests, and which stages (the orgs' branches) have the
//! work. Found by the task's key in branch names and commit messages, and by
//! the branches linked by hand. Only reads.

use super::*;
use std::collections::{HashMap, HashSet};

/// How far back it looks for commits.
// shortcut: the last 20,000 commits of all branches; older work shows nothing, when a repository grows that big.
const COMMITS: &str = "--max-count=20000";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TrackInput {
    pub url: String,
    pub fresh: bool,
    /// The orgs' branches, first to last.
    pub stages: Vec<String>,
    pub tasks: Vec<Wanted>,
}

#[derive(Debug, Deserialize)]
pub struct Wanted {
    pub key: String,
    pub branches: Vec<String>,
}

struct Commit {
    sha: String,
    parents: Vec<String>,
    at: String,
    by: String,
    subject: String,
    body: String,
}

/// The keys in a text, in capitals: "feature/lsad-10-fix" has LSAD-10.
pub(super) fn keys_in(text: &str) -> Vec<String> {
    let b = text.as_bytes();
    let mut out: Vec<String> = Vec::new();
    for (i, _) in text.match_indices('-') {
        let letters = b[..i]
            .iter()
            .rev()
            .take_while(|c| c.is_ascii_alphanumeric())
            .count();
        let digits = b[i + 1..].iter().take_while(|c| c.is_ascii_digit()).count();
        let after = b.get(i + 1 + digits);
        if letters == 0
            || digits == 0
            || !b[i - letters].is_ascii_alphabetic()
            || after.is_some_and(u8::is_ascii_alphabetic)
        {
            continue;
        }
        let key = text[i - letters..i + 1 + digits].to_ascii_uppercase();
        if !out.contains(&key) {
            out.push(key);
        }
    }
    out
}

/// "See merge request team/app!12" and "Merge pull request #12 from…".
pub(super) fn request_in(subject: &str, body: &str) -> Option<u64> {
    let after = |text: &str, mark: &str, sign: char| {
        let rest = text.split_once(mark)?.1;
        let n = rest.split_once(sign)?.1;
        n[..n.bytes().take_while(u8::is_ascii_digit).count()]
            .parse()
            .ok()
    };
    after(body, "See merge request ", '!').or_else(|| after(subject, "Merge pull request ", '#'))
}

pub(crate) async fn track(state: &AppState, input: TrackInput) -> R<Value> {
    if input.stages.len() > 12 || input.tasks.len() > 5000 {
        return Err(bad("That’s too much to look up at once."));
    }
    let (dir, web) = repo(state, &input.url).await?;
    let requests_file = dir.join("mdivo-requests");
    if input.fresh {
        fetch(&dir).await?;
        // Both keep each request's newest commit as a ref anyone who can read may list.
        let a = [
            "ls-remote",
            "origin",
            "refs/merge-requests/*/head",
            "refs/pull/*/head",
        ];
        if let Ok(list) = git(&dir, &a, With::default(), NET).await {
            std::fs::write(&requests_file, list)?;
        }
    }
    let mut requests: HashMap<String, Vec<u64>> = HashMap::new();
    for l in std::fs::read_to_string(&requests_file)
        .unwrap_or_default()
        .lines()
    {
        let Some((sha, name)) = l.split_once('\t') else {
            continue;
        };
        if let Some(n) = name.rsplit('/').nth(1).and_then(|n| n.parse().ok()) {
            requests.entry(sha.to_owned()).or_default().push(n);
        }
    }

    let mut stages: Vec<HashSet<String>> = Vec::new();
    let mut not_stages = vec!["--not".to_owned()];
    for s in &input.stages {
        let sha = tip(&dir, &check_branch(s)?).await;
        stages.push(match sha {
            Some(sha) => {
                let all = plain(&dir, &["rev-list", &sha]).await?;
                not_stages.push(sha);
                all.lines().map(str::to_owned).collect()
            }
            None => HashSet::new(),
        });
    }

    let format = "--format=%x01%H%x02%P%x02%cI%x02%an%x02%s%x02%b";
    let log = plain(&dir, &["log", "--remotes=origin", COMMITS, format]).await?;
    let commits: Vec<Commit> = log
        .split('\u{1}')
        .filter_map(|c| {
            let mut p = c.splitn(6, '\u{2}').map(str::to_owned);
            Some(Commit {
                sha: p.next()?,
                parents: p.next()?.split(' ').map(str::to_owned).collect(),
                at: p.next()?,
                by: p.next()?,
                subject: p.next()?,
                body: p.next()?,
            })
        })
        .collect();
    let by_sha: HashMap<&str, usize> = commits
        .iter()
        .enumerate()
        .map(|(i, c)| (c.sha.as_str(), i))
        .collect();
    // A cherry-picked or rebased commit has another id, but the same author and subject.
    let mut twins: HashMap<(&str, &str), Vec<usize>> = HashMap::new();
    let mut by_key: HashMap<String, Vec<usize>> = HashMap::new();
    let mut merges = Vec::new();
    for (i, c) in commits.iter().enumerate() {
        if c.parents.len() > 1 {
            merges.push(i);
        } else {
            twins.entry((&c.by, &c.subject)).or_default().push(i);
            for k in keys_in(&format!("{}\n{}", c.subject, c.body)) {
                by_key.entry(k).or_default().push(i);
            }
        }
    }
    // What each merge brought in: "Merge branch 'x' into 'y'" is about x.
    let brought: Vec<(usize, &str)> = merges
        .iter()
        .map(|i| (*i, commits[*i].subject.split(" into ").next().unwrap_or("")))
        .collect();

    let mut list = branches(&dir).await?;
    list.retain(|b| !input.stages.iter().any(|s| b["name"] == s.as_str()));
    let mut out = serde_json::Map::new();
    for w in &input.tasks {
        let key = w.key.to_ascii_uppercase();
        let mine: Vec<&Value> = list
            .iter()
            .filter(|b| {
                let name = b["name"].as_str().unwrap_or("");
                w.branches.iter().any(|x| x == name) || keys_in(name).contains(&key)
            })
            .collect();
        let mut work: Vec<usize> = by_key.get(&key).cloned().unwrap_or_default();
        let mut numbers: BTreeMap<u64, bool> = BTreeMap::new();
        for (i, what) in &brought {
            let linked = w
                .branches
                .iter()
                .any(|b| what.contains(&format!("'{b}'")) || what.ends_with(&format!("/{b}")));
            if !linked && !keys_in(what).contains(&key) {
                continue;
            }
            if let Some(tip) = by_sha.get(commits[*i].parents[1].as_str()) {
                work.push(*tip);
            }
            if let Some(n) = request_in(&commits[*i].subject, &commits[*i].body) {
                numbers.insert(n, true);
            }
        }
        for b in &mine {
            let sha = b["sha"].as_str().unwrap_or("");
            // Its own commits: a branch nobody worked on yet has none, though every stage holds its tip.
            let mut a = vec!["rev-list", "--no-merges", "--max-count=200", sha];
            a.extend(not_stages.iter().map(String::as_str));
            let own = plain(&dir, &a).await?;
            work.extend(own.lines().filter_map(|s| by_sha.get(s)));
            for n in requests.get(sha).into_iter().flatten() {
                numbers
                    .entry(*n)
                    .or_insert_with(|| stages.iter().any(|s| s.contains(sha)));
            }
        }
        work.sort_unstable();
        work.dedup();
        for i in &work {
            for n in requests.get(&commits[*i].sha).into_iter().flatten() {
                numbers
                    .entry(*n)
                    .or_insert_with(|| stages.iter().any(|s| s.contains(&commits[*i].sha)));
            }
        }
        // Newest first, and one of each set of twins.
        let mut seen = HashSet::new();
        work.retain(|i| seen.insert((&commits[*i].by, &commits[*i].subject)));
        let reached = |i: &usize| -> Vec<bool> {
            let c = &commits[*i];
            let same = twins.get(&(c.by.as_str(), c.subject.as_str()));
            stages
                .iter()
                .map(|s| {
                    s.contains(&c.sha)
                        || same
                            .into_iter()
                            .flatten()
                            .any(|t| s.contains(&commits[*t].sha))
                })
                .collect()
        };
        let where_: Vec<Vec<bool>> = work.iter().map(reached).collect();
        let level: Vec<Option<&str>> = (0..stages.len())
            .map(|s| {
                let n = where_.iter().filter(|w| w[s]).count();
                (!work.is_empty()).then_some(match n {
                    0 => "none",
                    n if n == work.len() => "all",
                    _ => "some",
                })
            })
            .collect();
        if mine.is_empty() && work.is_empty() {
            continue;
        }
        let shown = work.iter().zip(&where_).take(30).map(|(i, w)| {
            let c = &commits[*i];
            json!({ "sha": c.sha, "at": c.at, "by": c.by, "subject": c.subject, "stages": w })
        });
        out.insert(
            w.key.clone(),
            json!({
                "branches": mine.iter().map(|b| &b["name"]).collect::<Vec<_>>(),
                "commits": shown.collect::<Vec<_>>(),
                "count": work.len(),
                "requests": numbers.iter().rev().map(|(n, merged)| json!({ "number": n, "merged": merged })).collect::<Vec<_>>(),
                "stages": level,
            }),
        );
    }
    let mut all = list;
    for b in &mut all {
        let keys = keys_in(b["name"].as_str().unwrap_or(""));
        b["keys"] = json!(keys);
    }
    Ok(json!({ "web": web, "stages": input.stages, "branches": all, "tasks": out }))
}

#[tauri::command]
pub async fn pipeline_track(state: State<'_, AppState>, input: TrackInput) -> R<Value> {
    track(&state, input).await
}
