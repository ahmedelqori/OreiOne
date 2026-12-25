//! The Tasks page's board: the person's own tasks, in columns, as on a Jira
//! board. They live in `tasks.json` in the app's config folder and go nowhere
//! else. Nothing here runs sf.

use crate::commands::{join_err, AppState, R};
use crate::sf::{check_target, SfError};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;
use tauri::State;

const STATUSES: [&str; 4] = ["todo", "doing", "testing", "done"];
const PRIORITIES: [&str; 3] = ["high", "medium", "low"];
const MAX_TITLE: usize = 200;
const MAX_NOTES: usize = 20_000;
const MAX_TASKS: usize = 5000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    /// Its number on the board: T-1, T-2… Never used twice.
    pub id: u32,
    #[serde(flatten)]
    pub what: Draft,
    /// Milliseconds since 1970.
    pub created: i64,
    pub updated: i64,
}

/// What the person fills in.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub title: String,
    #[serde(default)]
    pub notes: String,
    pub status: String,
    pub priority: String,
    /// Like "2026-12-31".
    pub due: Option<String>,
    /// The username of the org it's for.
    pub org: Option<String>,
}

/// In the order of the board: each column shows its own from top to bottom.
#[derive(Debug, Default, Serialize, Deserialize)]
struct Board {
    /// The last number given out.
    last: u32,
    tasks: Vec<Task>,
}

/// Changes go one at a time.
static CHANGE: Mutex<()> = Mutex::new(());

fn invalid(text: impl Into<String>) -> SfError {
    SfError::Invalid(text.into())
}
fn gone() -> SfError {
    invalid("That task isn’t on the board any more.")
}

fn check(mut d: Draft) -> R<Draft> {
    d.title = d.title.split_whitespace().collect::<Vec<_>>().join(" ");
    if d.title.is_empty() {
        return Err(invalid("Give the task a title."));
    }
    if d.title.chars().count() > MAX_TITLE {
        return Err(invalid(
            "A title can be up to 200 characters long. Put the rest in the notes.",
        ));
    }
    if d.notes.chars().count() > MAX_NOTES {
        return Err(invalid("The notes can be up to 20,000 characters long."));
    }
    if !STATUSES.contains(&d.status.as_str()) || !PRIORITIES.contains(&d.priority.as_str()) {
        return Err(invalid("Unknown column or priority."));
    }
    if let Some(due) = &d.due {
        if due.len() != 10 || chrono::NaiveDate::parse_from_str(due, "%Y-%m-%d").is_err() {
            return Err(invalid("That due date isn’t a date."));
        }
    }
    if let Some(org) = &d.org {
        check_target(org)?;
    }
    Ok(d)
}

fn load(dir: &Path) -> R<Board> {
    let file = dir.join("tasks.json");
    let text = match std::fs::read(&file) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Board::default()),
        Err(e) => return Err(invalid(format!("Couldn’t read your tasks: {e}"))),
    };
    // Never replaced by an empty board: the person's tasks may still be saved from it.
    serde_json::from_slice(&text).map_err(|e| {
        invalid(format!(
            "Your tasks file is damaged, so nothing was changed. It’s at {} ({e}).",
            file.display()
        ))
    })
}

fn change(dir: &Path, f: impl FnOnce(&mut Board) -> R<()>) -> R<Vec<Task>> {
    let _one = CHANGE.lock().map_err(join_err)?;
    let mut b = load(dir)?;
    f(&mut b)?;
    std::fs::create_dir_all(dir)?;
    let tmp = dir.join("tasks.json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(&b).map_err(join_err)?)?;
    std::fs::rename(tmp, dir.join("tasks.json"))?;
    Ok(b.tasks)
}

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

impl Board {
    fn take(&mut self, id: u32) -> R<Task> {
        let i = self.tasks.iter().position(|t| t.id == id);
        Ok(self.tasks.remove(i.ok_or_else(gone)?))
    }

    /// A new task goes on top of its column, and so does one that changes column.
    fn save(&mut self, id: Option<u32>, d: Draft) -> R<()> {
        let what = check(d)?;
        let Some(id) = id else {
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
            let task = Task {
                id: self.last,
                what,
                created: now(),
                updated: now(),
            };
            self.tasks.insert(0, task);
            return Ok(());
        };
        let t = self
            .tasks
            .iter_mut()
            .find(|t| t.id == id)
            .ok_or_else(gone)?;
        let moved = t.what.status != what.status;
        (t.what, t.updated) = (what, now());
        if moved {
            let t = self.take(id)?;
            self.tasks.insert(0, t);
        }
        Ok(())
    }

    /// To a column, before another task or at its end.
    fn put(&mut self, id: u32, status: &str, before: Option<u32>) -> R<()> {
        if !STATUSES.contains(&status) {
            return Err(invalid("Unknown column."));
        }
        if before == Some(id) {
            return Ok(());
        }
        let mut t = self.take(id)?;
        if t.what.status != status {
            (t.what.status, t.updated) = (status.to_owned(), now());
        }
        let at = before.and_then(|b| self.tasks.iter().position(|t| t.id == b));
        self.tasks.insert(at.unwrap_or(self.tasks.len()), t);
        Ok(())
    }
}

#[tauri::command]
pub fn tasks_list(state: State<'_, AppState>) -> R<Vec<Task>> {
    Ok(load(&state.dir)?.tasks)
}

#[tauri::command]
pub fn tasks_save(state: State<'_, AppState>, id: Option<u32>, draft: Draft) -> R<Vec<Task>> {
    change(&state.dir, |b| b.save(id, draft))
}

#[tauri::command]
pub fn tasks_move(
    state: State<'_, AppState>,
    id: u32,
    status: String,
    before: Option<u32>,
) -> R<Vec<Task>> {
    change(&state.dir, |b| b.put(id, &status, before))
}

#[tauri::command]
pub fn tasks_delete(state: State<'_, AppState>, id: u32) -> R<Vec<Task>> {
    change(&state.dir, |b| b.take(id).map(|_| ()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::deploy::WorkDir;

    fn draft(title: &str, status: &str) -> Draft {
        Draft {
            title: title.into(),
            notes: String::new(),
            status: status.into(),
            priority: "medium".into(),
            due: Some("2026-12-31".into()),
            org: Some("a@x.com.uat".into()),
        }
    }
    fn ids(tasks: &[Task]) -> Vec<u32> {
        tasks.iter().map(|t| t.id).collect()
    }

    #[test]
    fn keeps_the_order_and_never_reuses_a_number() {
        let dir = WorkDir::new("tasks").unwrap();
        let d = dir.path();
        for t in ["a", "b", "c"] {
            change(d, |b| b.save(None, draft(t, "todo"))).unwrap();
        }
        assert_eq!(ids(&load(d).unwrap().tasks), [3, 2, 1]);
        assert_eq!(
            ids(&change(d, |b| b.put(1, "todo", Some(3))).unwrap()),
            [1, 3, 2]
        );
        let moved = change(d, |b| b.put(1, "doing", None)).unwrap();
        assert_eq!(ids(&moved), [3, 2, 1]);
        assert_eq!(moved[2].what.status, "doing");
        // Dropped on itself: nothing moves, nothing is lost.
        assert_eq!(
            ids(&change(d, |b| b.put(2, "done", Some(2))).unwrap()),
            [3, 2, 1]
        );
        change(d, |b| b.take(3).map(|_| ())).unwrap();
        let all = change(d, |b| b.save(None, draft("  d \n e ", "todo"))).unwrap();
        assert_eq!((all[0].id, all[0].what.title.as_str()), (4, "d e"));
        let all = change(d, |b| b.save(Some(1), draft("a2", "done"))).unwrap();
        assert_eq!(
            (ids(&all), all[0].what.title.as_str()),
            (vec![1, 4, 2], "a2")
        );
        assert!(change(d, |b| b.save(Some(99), draft("x", "todo"))).is_err());
    }

    #[test]
    fn refuses_what_the_board_cannot_show() {
        assert!(check(draft(" ", "todo")).is_err());
        assert!(check(draft(&"x".repeat(201), "todo")).is_err());
        assert!(check(draft("a", "later")).is_err());
        for due in ["2026-02-30", "tomorrow", "2026-1-1"] {
            let d = Draft {
                due: Some(due.into()),
                ..draft("a", "todo")
            };
            assert!(check(d).is_err(), "{due}");
        }
    }

    #[test]
    fn a_damaged_file_is_left_alone() {
        let dir = WorkDir::new("tasks").unwrap();
        let file = dir.path().join("tasks.json");
        std::fs::write(&file, "{oops").unwrap();
        assert!(change(dir.path(), |b| b.save(None, draft("a", "todo"))).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{oops");
    }
}
