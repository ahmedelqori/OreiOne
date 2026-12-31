//! The migrations planned on the page "Move to Marketing Cloud Next", kept in the
//! `migrations` folder of the app's config folder: one file each, the same file
//! people save to share. They go nowhere else.

use crate::commands::{AppState, R};
use crate::sf::SfError;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::State;

/// Largest migration, with the emails of the account it's about, in bytes.
const MAX_FILE: usize = 128 * 1024 * 1024;
const MAX_FILES: usize = 500;

/// What a file says first, without what's in it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Migration {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub updated_at: String,
}

/// A file that's there and can't be read is said, never hidden.
#[derive(Debug, Serialize, Default)]
pub struct Listed {
    migrations: Vec<Migration>,
    damaged: Vec<String>,
}

fn invalid(text: impl Into<String>) -> SfError {
    SfError::Invalid(text.into())
}

/// The window makes the ID: "m" and 8 to 32 hex digits, so it can't lead anywhere else.
fn file_of(dir: &Path, id: &str) -> R<PathBuf> {
    let hex = id.strip_prefix('m').unwrap_or("");
    let ok = (8..=32).contains(&hex.len())
        && hex
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    ok.then(|| dir.join(format!("{id}.json")))
        .ok_or_else(|| invalid("That isn’t a migration."))
}

fn read_head(text: &str) -> Option<Migration> {
    #[derive(Deserialize)]
    struct Head {
        app: String,
        #[serde(flatten)]
        about: Migration,
    }
    let h: Head = serde_json::from_str(text).ok()?;
    (h.app == "oreione-migration").then_some(h.about)
}

fn list(dir: &Path) -> R<Listed> {
    let mut out = Listed::default();
    let all = match std::fs::read_dir(dir) {
        Ok(all) => all,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(out),
        Err(e) => return Err(invalid(format!("Couldn’t read your migrations: {e}"))),
    };
    for f in all.flatten() {
        let path = f.path();
        if path.extension().is_none_or(|e| e != "json") {
            continue;
        }
        let name = f.file_name().to_string_lossy().into_owned();
        let head = std::fs::read_to_string(&path)
            .ok()
            .and_then(|t| read_head(&t))
            .filter(|h| name == format!("{}.json", h.id));
        match head {
            Some(h) => out.migrations.push(h),
            None => out.damaged.push(name),
        }
    }
    out.migrations
        .sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    out.damaged.sort();
    Ok(out)
}

fn save(dir: &Path, id: &str, content: &str) -> R<()> {
    let file = file_of(dir, id)?;
    if content.len() > MAX_FILE {
        return Err(invalid("That migration is too big to keep."));
    }
    if read_head(content).is_none_or(|h| h.id != id) {
        return Err(invalid("That isn’t a migration."));
    }
    std::fs::create_dir_all(dir)?;
    if !file.exists() && std::fs::read_dir(dir)?.count() >= MAX_FILES {
        return Err(invalid(
            "There’s no room for another migration. Delete an old one first.",
        ));
    }
    let tmp = file.with_extension("tmp");
    std::fs::write(&tmp, content)?;
    std::fs::rename(tmp, file)?;
    Ok(())
}

fn folder(state: &AppState) -> PathBuf {
    state.dir.join("migrations")
}

#[tauri::command]
pub async fn migrations_list(state: State<'_, AppState>) -> R<Listed> {
    list(&folder(&state))
}

#[tauri::command]
pub async fn migration_open(state: State<'_, AppState>, id: String) -> R<String> {
    std::fs::read_to_string(file_of(&folder(&state), &id)?)
        .map_err(|e| invalid(format!("Couldn’t read that migration: {e}")))
}

#[tauri::command]
pub async fn migration_save(state: State<'_, AppState>, id: String, content: String) -> R<()> {
    save(&folder(&state), &id, &content)
}

#[tauri::command]
pub async fn migration_delete(state: State<'_, AppState>, id: String) -> R<()> {
    match std::fs::remove_file(file_of(&folder(&state), &id)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::deploy::WorkDir;

    fn text(id: &str, name: &str, at: &str) -> String {
        format!(
            r#"{{"app":"oreione-migration","version":1,"id":"{id}","name":"{name}","updatedAt":"{at}","sources":[{{"assets":[]}}]}}"#
        )
    }

    #[test]
    fn keeps_migrations_and_only_those() {
        let w = WorkDir::new("migrations").unwrap();
        let dir = w.path().join("migrations");
        assert!(list(&dir).unwrap().migrations.is_empty());
        let (a, b) = ("m0123456789abcdef", "m00000000000000aa");
        save(&dir, a, &text(a, "Acme", "2026-12-01")).unwrap();
        save(&dir, b, &text(b, "Acme France", "2026-12-02")).unwrap();
        save(&dir, a, &text(a, "Acme group", "2026-12-03")).unwrap();
        let names = |l: Listed| l.migrations.into_iter().map(|m| m.name).collect::<Vec<_>>();
        assert_eq!(names(list(&dir).unwrap()), ["Acme group", "Acme France"]);
        // Someone else's file, another migration's, and a way out of the folder.
        assert!(save(&dir, a, r#"{"app":"other"}"#).is_err());
        assert!(save(&dir, a, &text(b, "x", "")).is_err());
        for bad in ["../settings", "m../../x", "m", "mABCDEF0123", ""] {
            assert!(file_of(&dir, bad).is_err(), "{bad}");
        }
        std::fs::write(dir.join("m00000000000000bb.json"), "{oops").unwrap();
        let l = list(&dir).unwrap();
        assert_eq!(l.damaged, ["m00000000000000bb.json"]);
        assert_eq!(l.migrations.len(), 2);
    }
}
