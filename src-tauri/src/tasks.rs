//! The Tasks page: epics, stories, tasks, bugs and subtasks on a board with
//! sprints, as in Jira. It's the person's own, in `tasks.json` in the app's
//! config folder, and goes nowhere else. Nothing here runs sf or git: what git
//! knows about a task is in release/track.rs.

use crate::commands::{join_err, AppState, R};
use crate::sf::{check_target, SfError};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;
use tauri::State;

const KINDS: [&str; 5] = ["epic", "story", "task", "bug", "subtask"];
const PRIORITIES: [&str; 5] = ["highest", "high", "medium", "low", "lowest"];
const LINKS: [&str; 3] = ["blocks", "relates", "duplicates"];
const MAX_TASKS: usize = 5000;
/// Changes kept for one task, newest last.
const MAX_HISTORY: usize = 200;

// ---------------------------------------------------------------------------
// What the file holds
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    /// Its number. Never used twice.
    pub id: u32,
    #[serde(flatten)]
    pub what: Draft,
    /// Milliseconds since 1970.
    pub created: i64,
    pub updated: i64,
    /// When it reached the last column.
    #[serde(default)]
    pub done: Option<i64>,
    #[serde(default)]
    pub comments: Vec<Comment>,
    #[serde(default)]
    pub history: Vec<Entry>,
}

fn kind_task() -> String {
    "task".into()
}

/// What the person fills in.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub title: String,
    #[serde(default = "kind_task")]
    pub kind: String,
    /// Its key elsewhere, like LSAD-10. None: the board's prefix and its number.
    #[serde(default)]
    pub key: Option<String>,
    #[serde(default)]
    pub notes: String,
    /// The id of its column.
    pub status: String,
    pub priority: String,
    /// Like "2026-12-31".
    pub due: Option<String>,
    /// The username of the org it's for.
    pub org: Option<String>,
    #[serde(default)]
    pub assignee: String,
    #[serde(default)]
    pub labels: Vec<String>,
    #[serde(default)]
    pub points: Option<f64>,
    /// A subtask's task, or the epic of anything else.
    #[serde(default)]
    pub parent: Option<u32>,
    #[serde(default)]
    pub sprint: Option<u32>,
    #[serde(default)]
    pub links: Vec<Link>,
    /// Branches linked by hand, for those without the key in their name.
    #[serde(default)]
    pub branches: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Link {
    /// One of LINKS, seen from this task: it blocks `to`.
    pub kind: String,
    pub to: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Comment {
    pub id: u32,
    pub at: i64,
    pub text: String,
}

/// One change: "Column", from "To do", to "Done".
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Entry {
    pub at: i64,
    pub field: String,
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Column {
    /// Empty for a new one.
    #[serde(default)]
    pub id: String,
    pub name: String,
    /// The most tasks it should hold. Only a warning.
    #[serde(default)]
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Sprint {
    pub id: u32,
    #[serde(flatten)]
    pub what: SprintDraft,
    /// "planned", "active" or "closed".
    pub state: String,
    /// How it ended, once it's closed.
    #[serde(default)]
    pub result: Option<Outcome>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SprintDraft {
    pub name: String,
    #[serde(default)]
    pub goal: String,
    pub start: Option<String>,
    pub end: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Outcome {
    pub at: i64,
    pub tasks: u32,
    pub tasks_done: u32,
    pub points: f64,
    pub points_done: f64,
}

/// `tasks` are in the board's order: each column shows its own from the top.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Board {
    /// The last number given to a task, and to a sprint, column or comment.
    last: u32,
    last_other: u32,
    prefix: String,
    /// The first is where work starts, the last is where it's done.
    columns: Vec<Column>,
    sprints: Vec<Sprint>,
    tasks: Vec<Task>,
}

impl Default for Board {
    fn default() -> Self {
        let column = |(id, name): (&str, &str)| Column {
            id: id.into(),
            name: name.into(),
            limit: None,
        };
        Board {
            last: 0,
            last_other: 0,
            prefix: "T".into(),
            columns: [
                ("todo", "To do"),
                ("doing", "In progress"),
                ("testing", "Testing"),
                ("done", "Done"),
            ]
            .map(column)
            .into(),
            sprints: vec![],
            tasks: vec![],
        }
    }
}

/// Everything the page can do.
#[derive(Debug, Deserialize)]
#[serde(tag = "do", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Change {
    Save {
        id: Option<u32>,
        draft: Box<Draft>,
    },
    /// To a column or a sprint (0: the backlog), before another task or at the end.
    Place {
        id: u32,
        status: Option<String>,
        sprint: Option<u32>,
        before: Option<u32>,
    },
    Delete {
        id: u32,
    },
    Comment {
        id: u32,
        text: String,
    },
    Uncomment {
        id: u32,
        comment: u32,
    },
    Settings {
        prefix: String,
        columns: Vec<Column>,
    },
    SprintSave {
        id: Option<u32>,
        draft: SprintDraft,
    },
    SprintStart {
        id: u32,
    },
    /// What isn't done goes to the sprint `to`, or to the backlog.
    SprintComplete {
        id: u32,
        to: Option<u32>,
    },
    SprintDelete {
        id: u32,
    },
    Import {
        items: Vec<Imported>,
    },
}

/// A row of a Jira export. One whose key is on the board is left out.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Imported {
    draft: Draft,
    parent_key: Option<String>,
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

fn invalid(text: impl Into<String>) -> SfError {
    SfError::Invalid(text.into())
}
fn gone() -> SfError {
    invalid("That task isn’t on the board any more.")
}
fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn one_line(text: &str, what: &str, max: usize) -> R<String> {
    let t = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if t.chars().count() > max {
        return Err(invalid(format!(
            "{what} can be up to {max} characters long."
        )));
    }
    Ok(t)
}
fn named(text: &str, what: &str, max: usize) -> R<String> {
    let t = one_line(text, what, max)?;
    if t.is_empty() {
        return Err(invalid(format!("{what} can’t be empty.")));
    }
    Ok(t)
}
fn long(text: &str, what: &str) -> R<()> {
    if text.chars().count() > 20_000 {
        return Err(invalid(format!(
            "{what} can be up to 20,000 characters long."
        )));
    }
    Ok(())
}
fn day(d: &Option<String>) -> R<()> {
    match d {
        Some(d) if d.len() != 10 || chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_err() => {
            Err(invalid("That isn’t a date."))
        }
        _ => Ok(()),
    }
}
fn check_prefix(p: &str) -> R<String> {
    let p = p.trim().to_ascii_uppercase();
    let ok = (1..=10).contains(&p.len())
        && p.starts_with(|c: char| c.is_ascii_uppercase())
        && p.chars().all(|c| c.is_ascii_alphanumeric());
    ok.then_some(p)
        .ok_or_else(|| invalid("A key starts with a letter and has up to 10 letters and digits."))
}
/// "lsad-10" to "LSAD-10".
fn check_key(k: &str) -> R<String> {
    let wrong = || invalid("A key looks like LSAD-10.");
    let (p, n) = k.trim().split_once('-').ok_or_else(wrong)?;
    let n: u32 = n.parse().map_err(|_| wrong())?;
    Ok(format!("{}-{n}", check_prefix(p).map_err(|_| wrong())?))
}

impl Board {
    fn at(&self, id: u32) -> R<usize> {
        self.tasks.iter().position(|t| t.id == id).ok_or_else(gone)
    }
    fn find(&self, id: u32) -> Option<&Task> {
        self.tasks.iter().find(|t| t.id == id)
    }
    fn key(&self, t: &Task) -> String {
        let own = || format!("{}-{}", self.prefix, t.id);
        t.what.key.clone().unwrap_or_else(own)
    }
    fn next_other(&mut self) -> u32 {
        self.last_other += 1;
        self.last_other
    }
    fn end(&self) -> &str {
        self.columns.last().map_or("done", |c| &c.id)
    }
    fn sprint(&mut self, id: u32) -> R<&mut Sprint> {
        self.sprints
            .iter_mut()
            .find(|s| s.id == id)
            .ok_or_else(|| invalid("That sprint isn’t there any more."))
    }

    fn check(&self, id: Option<u32>, mut d: Draft) -> R<Draft> {
        d.title = named(&d.title, "The title", 255)?;
        long(&d.notes, "The notes")?;
        d.assignee = one_line(&d.assignee, "The assignee", 80)?;
        if !KINDS.contains(&d.kind.as_str()) || !PRIORITIES.contains(&d.priority.as_str()) {
            return Err(invalid("Unknown type or priority."));
        }
        if !self.columns.iter().any(|c| c.id == d.status) {
            return Err(invalid("That column isn’t on the board any more."));
        }
        day(&d.due)?;
        if let Some(org) = &d.org {
            check_target(org)?;
        }
        if d.points.is_some_and(|p| !(0.0..=1000.0).contains(&p)) {
            return Err(invalid("Points go from 0 to 1000."));
        }
        let mut labels: Vec<String> = Vec::new();
        for l in &d.labels {
            let l = one_line(l, "A label", 40)?.replace(' ', "-");
            if !l.is_empty() && !labels.contains(&l) {
                labels.push(l);
            }
        }
        d.labels = labels;
        d.key = match d.key.as_deref().map(str::trim) {
            None | Some("") => None,
            Some(k) => {
                let k = check_key(k)?;
                if id.is_some_and(|i| k == format!("{}-{i}", self.prefix)) {
                    None
                } else if k.split('-').next() == Some(&self.prefix) {
                    return Err(invalid(format!(
                        "Keys with {} are given by the board itself.",
                        self.prefix
                    )));
                } else if self
                    .tasks
                    .iter()
                    .any(|t| Some(t.id) != id && t.what.key.as_ref() == Some(&k))
                {
                    return Err(invalid(format!("{k} is already on the board.")));
                } else {
                    Some(k)
                }
            }
        };
        if d.links.len() > 50 || d.branches.len() > 20 || d.branches.iter().any(|b| b.len() > 200) {
            return Err(invalid("That’s too many links for one task."));
        }
        if d.links.iter().any(|l| !LINKS.contains(&l.kind.as_str())) {
            return Err(invalid("Unknown kind of link."));
        }
        if d.kind == "subtask" {
            let parent = d.parent.and_then(|p| self.find(p));
            if !parent.is_some_and(|p| {
                Some(p.id) != id && !["epic", "subtask"].contains(&p.what.kind.as_str())
            }) {
                return Err(invalid(
                    "Pick the story, task or bug this subtask is part of.",
                ));
            }
        }
        Ok(d)
    }

    /// Puts right what a change left behind: a deleted parent, an epic in a
    /// sprint, a task in a column that's gone. Also what an edited file holds.
    fn tidy(&mut self) {
        if self.columns.len() < 2 {
            self.columns = Board::default().columns;
        }
        let kinds: HashMap<u32, String> = self
            .tasks
            .iter()
            .map(|t| (t.id, t.what.kind.clone()))
            .collect();
        let sprints: HashSet<u32> = self.sprints.iter().map(|s| s.id).collect();
        let columns: HashSet<String> = self.columns.iter().map(|c| c.id.clone()).collect();
        let (first, end) = (self.columns[0].id.clone(), self.end().to_owned());
        for t in &mut self.tasks {
            let (id, w) = (t.id, &mut t.what);
            let parent = w.parent.and_then(|p| kinds.get(&p)).map(String::as_str);
            let fits = match w.kind.as_str() {
                "epic" => false,
                "subtask" => matches!(parent, Some("story" | "task" | "bug")),
                _ => parent == Some("epic"),
            };
            if !fits {
                w.parent = None;
                if w.kind == "subtask" {
                    w.kind = "task".into();
                }
            }
            if w.kind == "epic" || w.sprint.is_some_and(|s| !sprints.contains(&s)) {
                w.sprint = None;
            }
            let mut seen = HashSet::new();
            w.links.retain(|l| {
                l.to != id && kinds.contains_key(&l.to) && seen.insert((l.kind.clone(), l.to))
            });
            if !columns.contains(&w.status) {
                w.status = first.clone();
            }
            if w.status != end {
                t.done = None;
            } else if t.done.is_none() {
                t.done = Some(now());
            }
        }
        // A subtask goes where its task goes.
        let of: HashMap<u32, Option<u32>> =
            self.tasks.iter().map(|t| (t.id, t.what.sprint)).collect();
        for t in self.tasks.iter_mut().filter(|t| t.what.kind == "subtask") {
            t.what.sprint = t.what.parent.and_then(|p| of.get(&p).copied().flatten());
        }
    }

    /// Notes in each task's history what changed since `old`.
    fn note(&mut self, old: &Board) {
        let shown = |b: &Board, t: &Task| -> Vec<(&'static str, String)> {
            let w = &t.what;
            let task = |id: &u32| b.find(*id).map_or("a deleted task".into(), |t| b.key(t));
            let column = b.columns.iter().find(|c| c.id == w.status);
            let sprint = b.sprints.iter().find(|s| Some(s.id) == w.sprint);
            vec![
                ("Title", w.title.clone()),
                ("Type", w.kind.clone()),
                ("Column", column.map_or(String::new(), |c| c.name.clone())),
                ("Priority", w.priority.clone()),
                ("Assignee", w.assignee.clone()),
                ("Due", w.due.clone().unwrap_or_default()),
                ("Org", w.org.clone().unwrap_or_default()),
                ("Points", w.points.map_or(String::new(), |p| p.to_string())),
                ("Labels", w.labels.join(", ")),
                ("Part of", w.parent.as_ref().map(task).unwrap_or_default()),
                (
                    "Sprint",
                    sprint.map_or(String::new(), |s| s.what.name.clone()),
                ),
                (
                    "Links",
                    w.links
                        .iter()
                        .map(|l| format!("{} {}", l.kind, task(&l.to)))
                        .collect::<Vec<_>>()
                        .join(", "),
                ),
                ("Branches", w.branches.join(", ")),
            ]
        };
        let was: HashMap<u32, &Task> = old.tasks.iter().map(|t| (t.id, t)).collect();
        let at = now();
        let mut entries = Vec::new();
        for (i, t) in self.tasks.iter().enumerate() {
            let Some(o) = was.get(&t.id) else { continue };
            let mut e: Vec<Entry> = shown(old, o)
                .into_iter()
                .zip(shown(self, t))
                // Renaming a column or a sprint isn't a change of the task.
                .filter(|((f, a), (_, b))| {
                    a != b
                        && !(*f == "Column" && o.what.status == t.what.status)
                        && !(*f == "Sprint" && o.what.sprint == t.what.sprint)
                        && !(*f == "Links" && o.what.links == t.what.links)
                        && !(*f == "Part of" && o.what.parent == t.what.parent)
                })
                .map(|((f, from), (_, to))| Entry {
                    at,
                    field: f.into(),
                    from,
                    to,
                })
                .collect();
            if o.what.notes != t.what.notes {
                e.push(Entry {
                    at,
                    field: "Notes".into(),
                    from: String::new(),
                    to: String::new(),
                });
            }
            if !e.is_empty() {
                entries.push((i, e));
            }
        }
        for (i, e) in entries {
            let t = &mut self.tasks[i];
            t.updated = at;
            t.history.extend(e);
            let over = t.history.len().saturating_sub(MAX_HISTORY);
            t.history.drain(..over);
        }
    }

    fn add(&mut self, what: Draft) -> R<u32> {
        if self.tasks.len() >= MAX_TASKS {
            return Err(invalid("The board is full. Delete some old tasks first."));
        }
        self.last = self
            .tasks
            .iter()
            .map(|t| t.id)
            .max()
            .unwrap_or(0)
            .max(self.last)
            + 1;
        let (id, at) = (self.last, now());
        let task = Task {
            id,
            what,
            created: at,
            updated: at,
            done: None,
            comments: vec![],
            history: vec![],
        };
        self.tasks.insert(0, task);
        Ok(id)
    }

    fn apply(&mut self, c: Change) -> R<()> {
        match c {
            // A new task goes on top of its column, and so does one that changes column.
            Change::Save { id, draft } => {
                let what = self.check(id, *draft)?;
                let Some(id) = id else {
                    self.add(what)?;
                    return Ok(());
                };
                let i = self.at(id)?;
                let moved = self.tasks[i].what.status != what.status;
                self.tasks[i].what = what;
                if moved {
                    let t = self.tasks.remove(i);
                    self.tasks.insert(0, t);
                }
            }
            Change::Place {
                id,
                status,
                sprint,
                before,
            } => {
                if let Some(s) = &status {
                    if !self.columns.iter().any(|c| c.id == *s) {
                        return Err(invalid("That column isn’t on the board any more."));
                    }
                }
                if let Some(s) = sprint.filter(|s| *s != 0) {
                    if self.sprint(s)?.state == "closed" {
                        return Err(invalid("That sprint is over."));
                    }
                }
                let i = self.at(id)?;
                let w = &mut self.tasks[i].what;
                if let Some(s) = status {
                    w.status = s;
                }
                if let Some(s) = sprint {
                    w.sprint = (s != 0).then_some(s);
                }
                if before != Some(id) {
                    let t = self.tasks.remove(i);
                    let at = before.and_then(|b| self.tasks.iter().position(|t| t.id == b));
                    self.tasks.insert(at.unwrap_or(self.tasks.len()), t);
                }
            }
            Change::Delete { id } => {
                let i = self.at(id)?;
                self.tasks.remove(i);
            }
            Change::Comment { id, text } => {
                let i = self.at(id)?;
                long(&text, "A comment")?;
                if text.trim().is_empty() {
                    return Err(invalid("Write something first."));
                }
                let c = Comment {
                    id: self.next_other(),
                    at: now(),
                    text: text.trim().into(),
                };
                self.tasks[i].updated = c.at;
                self.tasks[i].comments.push(c);
            }
            Change::Uncomment { id, comment } => {
                let i = self.at(id)?;
                self.tasks[i].comments.retain(|c| c.id != comment);
            }
            Change::Settings { prefix, columns } => {
                let prefix = check_prefix(&prefix)?;
                let used = |k: &String| k.split('-').next() == Some(&prefix);
                if prefix != self.prefix
                    && self
                        .tasks
                        .iter()
                        .any(|t| t.what.key.as_ref().is_some_and(used))
                {
                    return Err(invalid(format!("Some tasks already have their own {prefix} key, so the board can’t give those out.")));
                }
                if !(2..=10).contains(&columns.len()) {
                    return Err(invalid("A board has 2 to 10 columns."));
                }
                let mut next: Vec<Column> = Vec::new();
                for mut c in columns {
                    c.name = named(&c.name, "A column’s name", 30)?;
                    if next.iter().any(|n| {
                        n.name.to_lowercase() == c.name.to_lowercase()
                            || (!c.id.is_empty() && n.id == c.id)
                    }) {
                        return Err(invalid(format!("There are two columns named {}.", c.name)));
                    }
                    if !self.columns.iter().any(|o| o.id == c.id) {
                        c.id = format!("c{}", self.next_other());
                    }
                    c.limit = c.limit.filter(|l| *l > 0);
                    next.push(c);
                }
                (self.prefix, self.columns) = (prefix, next);
            }
            Change::SprintSave { id, mut draft } => {
                draft.name = named(&draft.name, "The sprint’s name", 60)?;
                long(&draft.goal, "The goal")?;
                day(&draft.start)?;
                day(&draft.end)?;
                if matches!((&draft.start, &draft.end), (Some(a), Some(b)) if a > b) {
                    return Err(invalid("The sprint ends before it starts."));
                }
                if let Some(id) = id {
                    self.sprint(id)?.what = draft;
                } else {
                    let id = self.next_other();
                    self.sprints.push(Sprint {
                        id,
                        what: draft,
                        state: "planned".into(),
                        result: None,
                    });
                }
            }
            Change::SprintStart { id } => {
                if let Some(s) = self.sprints.iter().find(|s| s.state == "active") {
                    return Err(invalid(format!(
                        "{} is still running. Complete it first.",
                        s.what.name
                    )));
                }
                let s = self.sprint(id)?;
                if s.state != "planned" {
                    return Err(invalid("That sprint is over."));
                }
                if s.what.start.is_none() || s.what.end.is_none() {
                    return Err(invalid("Give the sprint a first and a last day."));
                }
                s.state = "active".into();
            }
            Change::SprintComplete { id, to } => {
                if let Some(to) = to {
                    if to == id || self.sprint(to)?.state != "planned" {
                        return Err(invalid("Pick a sprint that hasn’t started."));
                    }
                }
                if self.sprint(id)?.state != "active" {
                    return Err(invalid("That sprint isn’t running."));
                }
                let end = self.end().to_owned();
                let mut r = Outcome {
                    at: now(),
                    ..Default::default()
                };
                // Subtasks count with their task, and follow it.
                for t in self
                    .tasks
                    .iter_mut()
                    .filter(|t| t.what.sprint == Some(id) && t.what.kind != "subtask")
                {
                    let points = t.what.points.unwrap_or(0.0);
                    r.tasks += 1;
                    r.points += points;
                    if t.what.status == end {
                        r.tasks_done += 1;
                        r.points_done += points;
                    } else {
                        t.what.sprint = to;
                    }
                }
                let s = self.sprint(id)?;
                (s.state, s.result) = ("closed".into(), Some(r));
            }
            Change::SprintDelete { id } => {
                if self.sprint(id)?.state != "planned" {
                    return Err(invalid("Only a sprint that hasn’t started can be deleted."));
                }
                self.sprints.retain(|s| s.id != id);
            }
            Change::Import { items } => {
                if items.len() > MAX_TASKS {
                    return Err(invalid("That file has too many tasks."));
                }
                let mut parents = Vec::new();
                // Each goes on top, so the first of the file goes last.
                for i in items.into_iter().rev() {
                    let mut d = i.draft;
                    let key = d.key.as_deref().map(check_key).transpose()?;
                    if key.is_some() && self.tasks.iter().any(|t| Some(self.key(t)) == key) {
                        continue;
                    }
                    // Its task may come later in the file.
                    let kind = std::mem::replace(&mut d.kind, "task".into());
                    d.parent = None;
                    let what = self.check(None, d).map_err(|e| {
                        invalid(format!("{}: {e}", key.unwrap_or_else(|| "A row".into())))
                    })?;
                    parents.push((self.add(what)?, kind, i.parent_key));
                }
                for (id, kind, key) in parents {
                    if !KINDS.contains(&kind.as_str()) {
                        return Err(invalid("Unknown type."));
                    }
                    let parent = key.and_then(|k| check_key(&k).ok());
                    let parent = parent
                        .and_then(|k| self.tasks.iter().find(|t| self.key(t) == k))
                        .map(|t| t.id);
                    let i = self.at(id)?;
                    (self.tasks[i].what.kind, self.tasks[i].what.parent) = (kind, parent);
                }
            }
        }
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

/// Changes go one at a time.
static CHANGE: Mutex<()> = Mutex::new(());

fn load(dir: &Path) -> R<Board> {
    let file = dir.join("tasks.json");
    let text = match std::fs::read(&file) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Board::default()),
        Err(e) => return Err(invalid(format!("Couldn’t read your tasks: {e}"))),
    };
    // Never replaced by an empty board: the person's tasks may still be saved from it.
    let mut b: Board = serde_json::from_slice(&text).map_err(|e| {
        invalid(format!(
            "Your tasks file is damaged, so nothing was changed. It’s at {} ({e}).",
            file.display()
        ))
    })?;
    b.tidy();
    Ok(b)
}

fn change(dir: &Path, c: Change) -> R<Board> {
    let _one = CHANGE.lock().map_err(join_err)?;
    let old = load(dir)?;
    let mut b = old.clone();
    b.apply(c)?;
    b.tidy();
    b.note(&old);
    std::fs::create_dir_all(dir)?;
    let tmp = dir.join("tasks.json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(&b).map_err(join_err)?)?;
    std::fs::rename(tmp, dir.join("tasks.json"))?;
    Ok(b)
}

/// The key and title of each of these tasks that's there, for a notification.
pub fn titles(dir: &Path, ids: &[u32]) -> R<Vec<(String, String)>> {
    let b = load(dir)?;
    let of = |t: &Task| (b.key(t), t.what.title.clone());
    Ok(b.tasks
        .iter()
        .filter(|t| ids.contains(&t.id))
        .map(of)
        .collect())
}

#[tauri::command]
pub fn tasks_board(state: State<'_, AppState>) -> R<Board> {
    load(&state.dir)
}

#[tauri::command]
pub fn tasks_change(state: State<'_, AppState>, change: Change) -> R<Board> {
    self::change(&state.dir, change)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::deploy::WorkDir;
    use serde_json::{json, Value};

    struct T(WorkDir);
    impl T {
        fn new() -> T {
            T(WorkDir::new("tasks").unwrap())
        }
        /// As the window sends it.
        fn go(&self, v: Value) -> R<Board> {
            change(self.0.path(), serde_json::from_value(v).unwrap())
        }
        fn add(&self, title: &str, more: Value) -> Board {
            self.go(json!({"do": "save", "id": null, "draft": draft(title, more)}))
                .unwrap()
        }
    }
    fn draft(title: &str, more: Value) -> Value {
        let mut d = json!({"title": title, "status": "todo", "priority": "medium", "due": null, "org": null});
        d.as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        d
    }
    fn ids(b: &Board) -> Vec<u32> {
        b.tasks.iter().map(|t| t.id).collect()
    }

    #[test]
    fn keeps_the_order_and_never_reuses_a_number() {
        let t = T::new();
        for x in ["a", "b", "c"] {
            t.add(x, json!({}));
        }
        let place = |id: u32, status: &str, before: Value| {
            t.go(json!({"do": "place", "id": id, "status": status, "before": before}))
                .unwrap()
        };
        assert_eq!(ids(&place(1, "todo", json!(3))), [1, 3, 2]);
        let b = place(1, "doing", Value::Null);
        assert_eq!(
            (ids(&b), b.tasks[2].what.status.as_str()),
            (vec![3, 2, 1], "doing")
        );
        // Dropped on itself: nothing is lost.
        assert_eq!(ids(&place(2, "done", json!(2))), [3, 2, 1]);
        t.go(json!({"do": "delete", "id": 3})).unwrap();
        let b = t.add("  d \n e ", json!({}));
        assert_eq!((b.tasks[0].id, b.tasks[0].what.title.as_str()), (4, "d e"));
        assert!(t
            .go(json!({"do": "save", "id": 99, "draft": draft("x", json!({}))}))
            .is_err());
    }

    #[test]
    fn reads_the_first_version_of_the_file() {
        let t = T::new();
        std::fs::write(
            t.0.path().join("tasks.json"),
            r#"{"last":7,"tasks":[{"id":7,"title":"Old","notes":"n","status":"done","priority":"high","due":null,"org":"a@x.com","created":1,"updated":2}]}"#,
        )
        .unwrap();
        let b = load(t.0.path()).unwrap();
        assert_eq!((b.columns.len(), b.key(&b.tasks[0])), (4, "T-7".into()));
        assert_eq!(
            (
                b.tasks[0].what.kind.as_str(),
                b.tasks[0].what.notes.as_str()
            ),
            ("task", "n")
        );
        assert_eq!(t.add("new", json!({})).tasks[0].id, 8);
    }

    #[test]
    fn refuses_what_the_board_cannot_show() {
        let t = T::new();
        t.add("epic", json!({"kind": "epic"}));
        t.add("keyed", json!({"key": "lsad-10"}));
        for (title, more) in [
            (" ", json!({})),
            ("a", json!({"status": "later"})),
            ("a", json!({"due": "2026-02-30"})),
            ("a", json!({"kind": "saga"})),
            ("a", json!({"points": -1})),
            ("a", json!({"key": "LSAD-10"})),
            ("a", json!({"key": "T-1"})),
            ("a", json!({"key": "10"})),
            ("a", json!({"kind": "subtask"})),
            ("a", json!({"kind": "subtask", "parent": 1})),
        ] {
            let d = draft(title, more.clone());
            assert!(
                t.go(json!({"do": "save", "id": null, "draft": d})).is_err(),
                "{title} {more}"
            );
        }
        assert_eq!(ids(&load(t.0.path()).unwrap()), [2, 1]);
    }

    #[test]
    fn keeps_families_and_history_straight() {
        let t = T::new();
        t.add("epic", json!({"kind": "epic"}));
        t.add(
            "story",
            json!({"kind": "story", "parent": 1, "labels": ["a b", "a b", ""]}),
        );
        let b = t.add("sub", json!({"kind": "subtask", "parent": 2, "links": [{"kind": "blocks", "to": 2}, {"kind": "blocks", "to": 3}]}));
        assert_eq!(b.find(2).unwrap().what.labels, ["a-b"]);
        assert_eq!(b.find(3).unwrap().what.links.len(), 1);
        let b = t
            .go(json!({"do": "place", "id": 2, "status": "done", "before": null}))
            .unwrap();
        let s = b.find(2).unwrap();
        assert!(s.done.is_some());
        assert_eq!(
            (
                s.history[0].field.as_str(),
                s.history[0].from.as_str(),
                s.history[0].to.as_str()
            ),
            ("Column", "To do", "Done")
        );
        t.go(json!({"do": "comment", "id": 2, "text": " ok "}))
            .unwrap();
        // The story goes: its subtask stays, as a task of its own.
        let b = t.go(json!({"do": "delete", "id": 2})).unwrap();
        let sub = &b.find(3).unwrap().what;
        assert_eq!(
            (sub.kind.as_str(), sub.parent, sub.links.len()),
            ("task", None, 0)
        );
    }

    #[test]
    fn runs_a_sprint() {
        let t = T::new();
        let days = json!({"name": "Sprint 1", "start": "2026-12-01", "end": "2026-12-14"});
        t.go(json!({"do": "sprintSave", "id": null, "draft": days}))
            .unwrap();
        let b = t.go(json!({"do": "sprintSave", "id": null, "draft": {"name": "Sprint 2", "start": null, "end": null}})).unwrap();
        let (one, two) = (b.sprints[0].id, b.sprints[1].id);
        t.add(
            "done",
            json!({"sprint": one, "points": 3, "status": "done"}),
        );
        t.add("left", json!({"sprint": one, "points": 5}));
        t.add("part", json!({"kind": "subtask", "parent": 2}));
        assert!(t.go(json!({"do": "sprintStart", "id": two})).is_err());
        t.go(json!({"do": "sprintStart", "id": one})).unwrap();
        assert!(t.go(json!({"do": "sprintDelete", "id": one})).is_err());
        let b = t
            .go(json!({"do": "sprintComplete", "id": one, "to": two}))
            .unwrap();
        let r = b.sprints[0].result.clone().unwrap();
        assert_eq!(
            (r.tasks, r.tasks_done, r.points, r.points_done),
            (2, 1, 8.0, 3.0)
        );
        let of = |id| b.find(id).unwrap().what.sprint;
        assert_eq!((of(1), of(2), of(3)), (Some(one), Some(two), Some(two)));
        assert!(t
            .go(json!({"do": "place", "id": 2, "sprint": one, "before": null}))
            .is_err());
        let b = t
            .go(json!({"do": "place", "id": 2, "sprint": 0, "before": null}))
            .unwrap();
        assert_eq!(b.find(3).unwrap().what.sprint, None);
    }

    #[test]
    fn changes_columns_without_losing_tasks() {
        let t = T::new();
        t.add("a", json!({"status": "testing"}));
        t.add("b", json!({"status": "done", "key": "LS-1"}));
        let set = |prefix: &str, c: Value| {
            t.go(json!({"do": "settings", "prefix": prefix, "columns": c}))
        };
        let b = set("adcb", json!([{"id": "todo", "name": "Open"}, {"id": "", "name": "Review", "limit": 2}, {"id": "done", "name": "Done"}])).unwrap();
        assert_eq!(
            (b.prefix.as_str(), b.find(1).unwrap().what.status.as_str()),
            ("ADCB", "todo")
        );
        assert!(b.columns[1].id.starts_with('c'));
        assert!(b.find(2).unwrap().done.is_some());
        assert!(set(
            "LS",
            json!([{"id": "todo", "name": "a"}, {"id": "done", "name": "b"}])
        )
        .is_err());
        assert!(set("T", json!([{"id": "todo", "name": "a"}])).is_err());
        assert!(set(
            "T",
            json!([{"id": "todo", "name": "a"}, {"id": "done", "name": "A"}])
        )
        .is_err());
    }

    #[test]
    fn imports_jira_rows_once() {
        let t = T::new();
        let rows = json!([
            {"draft": draft("Sub", json!({"key": "LS-3", "kind": "subtask"})), "parentKey": "LS-2"},
            {"draft": draft("Story", json!({"key": "LS-2", "kind": "story"})), "parentKey": "LS-1"},
            {"draft": draft("Epic", json!({"key": "LS-1", "kind": "epic"})), "parentKey": null},
        ]);
        let b = t.go(json!({"do": "import", "items": rows})).unwrap();
        let titles: Vec<_> = b.tasks.iter().map(|t| t.what.title.as_str()).collect();
        assert_eq!(titles, ["Sub", "Story", "Epic"]);
        assert_eq!(b.tasks[0].what.parent, Some(b.tasks[1].id));
        assert_eq!(b.tasks[1].what.parent, Some(b.tasks[2].id));
        assert_eq!(
            t.go(json!({"do": "import", "items": rows}))
                .unwrap()
                .tasks
                .len(),
            3
        );
    }

    #[test]
    fn a_damaged_file_is_left_alone() {
        let t = T::new();
        let file = t.0.path().join("tasks.json");
        std::fs::write(&file, "{oops").unwrap();
        assert!(t.go(json!({"do": "delete", "id": 1})).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{oops");
    }
}
