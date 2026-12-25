//! The Drawings page: Excalidraw drawings, kept in the `drawings` folder of the
//! app's config folder. Each is an ordinary `.excalidraw` file, and `index.json`
//! has their names, dates and tasks. They go nowhere else.

use crate::commands::{join_err, AppState, R};
use crate::sf::SfError;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::State;

/// Largest drawing with its pictures, in bytes.
const MAX_DRAWING: usize = 64 * 1024 * 1024;
const MAX_DRAWINGS: usize = 1000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Drawing {
    /// Made here, never by the window: "d" and 16 hex digits.
    pub id: String,
    pub name: String,
    /// The number of the task it belongs to.
    #[serde(default)]
    pub task: Option<u32>,
    /// Milliseconds since 1970.
    pub created: i64,
    pub updated: i64,
}

/// Changes go one at a time.
static CHANGE: Mutex<()> = Mutex::new(());

fn invalid(text: impl Into<String>) -> SfError {
    SfError::Invalid(text.into())
}
fn gone() -> SfError {
    invalid("That drawing isn’t there any more.")
}

fn load(dir: &Path) -> R<Vec<Drawing>> {
    let file = dir.join("index.json");
    match std::fs::read(&file) {
        // Never replaced by an empty list: the drawings are still in the folder.
        Ok(t) => serde_json::from_slice(&t).map_err(|e| {
            let at = file.display();
            invalid(format!(
                "The list of drawings is damaged, so nothing was changed. It’s at {at} ({e})."
            ))
        }),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(invalid(format!("Couldn’t read your drawings: {e}"))),
    }
}

fn write(file: &Path, bytes: &[u8]) -> R<()> {
    let tmp = file.with_extension("tmp");
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(tmp, file)?;
    Ok(())
}
fn store(dir: &Path, all: &[Drawing]) -> R<()> {
    write(
        &dir.join("index.json"),
        &serde_json::to_vec_pretty(all).map_err(join_err)?,
    )
}

/// The file of a drawing on the list, so an id can't lead anywhere else.
fn file_of(dir: &Path, all: &[Drawing], id: &str) -> R<PathBuf> {
    let d = all.iter().find(|d| d.id == id).ok_or_else(gone)?;
    Ok(dir.join(format!("{}.excalidraw", d.id)))
}

fn check_content(text: &str) -> R<()> {
    #[derive(Deserialize)]
    struct Scene {
        r#type: String,
        #[serde(rename = "elements")]
        _elements: Vec<serde::de::IgnoredAny>,
    }
    if text.len() > MAX_DRAWING {
        return Err(invalid(
            "That drawing is too big. Use smaller pictures in it.",
        ));
    }
    match serde_json::from_str::<Scene>(text) {
        Ok(s) if s.r#type == "excalidraw" => Ok(()),
        _ => Err(invalid("That isn’t an Excalidraw drawing.")),
    }
}

fn save(
    dir: &Path,
    id: Option<&str>,
    name: &str,
    task: Option<u32>,
    content: Option<&str>,
) -> R<Drawing> {
    let _one = CHANGE.lock().map_err(join_err)?;
    let mut all = load(dir)?;
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() || name.chars().count() > 120 {
        return Err(invalid("Give the drawing a name of up to 120 characters."));
    }
    content.map(check_content).transpose()?;
    let now = chrono::Utc::now().timestamp_millis();
    let i = match id {
        Some(id) => all.iter().position(|d| d.id == id).ok_or_else(gone)?,
        None => {
            if content.is_none() || all.len() >= MAX_DRAWINGS {
                return Err(invalid(
                    "There’s no room for another drawing. Delete an old one first.",
                ));
            }
            let mut b = [0u8; 8];
            getrandom::fill(&mut b).map_err(join_err)?;
            let id = format!(
                "d{}",
                b.iter().map(|b| format!("{b:02x}")).collect::<String>()
            );
            all.push(Drawing {
                id,
                name: String::new(),
                task: None,
                created: now,
                updated: now,
            });
            all.len() - 1
        }
    };
    (all[i].name, all[i].task, all[i].updated) = (name, task, now);
    std::fs::create_dir_all(dir)?;
    if let Some(text) = content {
        write(&file_of(dir, &all, &all[i].id)?, text.as_bytes())?;
    }
    store(dir, &all)?;
    Ok(all.swap_remove(i))
}

fn delete(dir: &Path, id: &str) -> R<()> {
    let _one = CHANGE.lock().map_err(join_err)?;
    let mut all = load(dir)?;
    let file = file_of(dir, &all, id)?;
    all.retain(|d| d.id != id);
    store(dir, &all)?;
    match std::fs::remove_file(file) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

fn folder(state: &AppState) -> PathBuf {
    state.dir.join("drawings")
}

#[tauri::command]
pub async fn drawings_list(state: State<'_, AppState>) -> R<Vec<Drawing>> {
    load(&folder(&state))
}

#[tauri::command]
pub async fn drawings_open(state: State<'_, AppState>, id: String) -> R<String> {
    let dir = folder(&state);
    let file = file_of(&dir, &load(&dir)?, &id)?;
    std::fs::read_to_string(file).map_err(|e| invalid(format!("Couldn’t read that drawing: {e}")))
}

/// Saves a new drawing, or what's given of one there already. Without `content`
/// only its name and task change.
#[tauri::command]
pub async fn drawings_save(
    state: State<'_, AppState>,
    id: Option<String>,
    name: String,
    task: Option<u32>,
    content: Option<String>,
) -> R<Drawing> {
    save(
        &folder(&state),
        id.as_deref(),
        &name,
        task,
        content.as_deref(),
    )
}

#[tauri::command]
pub async fn drawings_delete(state: State<'_, AppState>, id: String) -> R<()> {
    delete(&folder(&state), &id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::deploy::WorkDir;

    const EMPTY: &str = r#"{"type":"excalidraw","version":2,"elements":[]}"#;

    #[test]
    fn keeps_drawings_and_only_those() {
        let w = WorkDir::new("drawings").unwrap();
        let dir = w.path().join("drawings");
        assert_eq!(load(&dir).unwrap(), []);
        let a = save(&dir, None, " Data \n flow ", None, Some(EMPTY)).unwrap();
        assert_eq!(a.name, "Data flow");
        let file = file_of(&dir, &load(&dir).unwrap(), &a.id).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), EMPTY);
        // A new name leaves the drawing itself alone.
        save(&dir, Some(&a.id), "Flow", Some(7), None).unwrap();
        assert_eq!(
            (
                load(&dir).unwrap()[0].task,
                std::fs::read_to_string(&file).unwrap().as_str()
            ),
            (Some(7), EMPTY)
        );
        for bad in [
            "",
            "{}",
            r#"{"type":"excalidrawlib","elements":[]}"#,
            r#"{"type":"excalidraw"}"#,
        ] {
            assert!(
                save(&dir, Some(&a.id), "Flow", None, Some(bad)).is_err(),
                "{bad}"
            );
        }
        assert!(save(&dir, Some("../../settings"), "x", None, Some(EMPTY)).is_err());
        assert!(delete(&dir, "../index").is_err());
        assert!(save(&dir, None, " ", None, Some(EMPTY)).is_err());
        delete(&dir, &a.id).unwrap();
        assert!(!file.exists() && load(&dir).unwrap().is_empty());
        std::fs::write(dir.join("index.json"), "{oops").unwrap();
        assert!(save(&dir, None, "b", None, Some(EMPTY)).is_err());
        assert_eq!(
            std::fs::read_to_string(dir.join("index.json")).unwrap(),
            "{oops"
        );
    }
}
