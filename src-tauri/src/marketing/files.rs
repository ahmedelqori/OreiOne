//! The Journey Workshop's files: a Package Manager package or a journey's JSON that the
//! person opens, the fixed file next to it, and backups in a folder they pick. A file
//! that's there is never written over.

use super::{invalid, R};
use crate::commands::{download_file_name, join_err, AppState};
use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, State};

/// Packages with hundreds of messages are a few MB.
const MOST: u64 = 80 * 1024 * 1024;

#[derive(Debug, Serialize)]
pub struct Opened {
    path: String,
    name: String,
    content: String,
}

/// The system's file picker, for a JSON file. None when cancelled.
#[tauri::command]
pub async fn journey_file_pick(app: AppHandle, window: tauri::WebviewWindow) -> R<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let picking = rfd::AsyncFileDialog::new()
            .set_title("Choose a package or a journey’s JSON")
            .add_filter("JSON", &["json"])
            .set_parent(&window)
            .pick_file();
        std::thread::spawn(move || {
            let picked = tauri::async_runtime::block_on(picking);
            let _ = tx.send(picked.map(|h| h.path().to_path_buf()));
        });
    })
    .map_err(join_err)?;
    let picked = rx.await.map_err(join_err)?;
    Ok(picked.map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn journey_file_open(path: String) -> R<Opened> {
    tauri::async_runtime::spawn_blocking(move || open(Path::new(&path)))
        .await
        .map_err(join_err)?
}

fn check(path: &Path) -> R<()> {
    let json = path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("json"));
    if !path.is_absolute() || !json {
        return Err(invalid(
            "OreiOne opens a journey from a file that ends in .json.",
        ));
    }
    Ok(())
}

fn open(path: &Path) -> R<Opened> {
    check(path)?;
    let about = std::fs::metadata(path)?;
    if !about.is_file() {
        return Err(invalid("That isn't a file."));
    }
    if about.len() > MOST {
        return Err(invalid("That file is bigger than the 80 MB OreiOne opens."));
    }
    let content = String::from_utf8(std::fs::read(path)?)
        .map_err(|_| invalid("That file isn't UTF-8 text, so it isn't a package."))?;
    Ok(Opened {
        path: path.to_string_lossy().into_owned(),
        name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        content,
    })
}

/// Writes `<name>-fixed.json` next to the file it was made from. Gives its path.
#[tauri::command]
pub async fn journey_file_save(
    state: State<'_, AppState>,
    path: String,
    content: String,
) -> R<String> {
    let saved = tauri::async_runtime::spawn_blocking(move || {
        let from = PathBuf::from(path);
        check(&from)?;
        let stem = from.file_stem().unwrap_or_default().to_string_lossy();
        let folder = from.parent().unwrap_or(Path::new("/"));
        put_json(folder, &content, |n| match n {
            1 => format!("{stem}-fixed.json"),
            n => format!("{stem}-fixed ({n}).json"),
        })
    })
    .await
    .map_err(join_err)??;
    remember(&state, saved)
}

/// Writes a journey as it is now to the folder the person picked for backups. Gives its path.
#[tauri::command]
pub async fn journey_backup(
    state: State<'_, AppState>,
    folder: String,
    name: String,
    content: String,
) -> R<String> {
    let saved = tauri::async_runtime::spawn_blocking(move || {
        let folder = PathBuf::from(folder);
        if !folder.is_absolute() || !folder.is_dir() {
            return Err(invalid(
                "The folder for backups isn't there. Pick another one.",
            ));
        }
        put_json(&folder, &content, |n| download_file_name(&name, "json", n))
    })
    .await
    .map_err(join_err)??;
    remember(&state, saved)
}

pub(super) fn remember(state: &State<'_, AppState>, path: PathBuf) -> R<String> {
    let shown = path.to_string_lossy().into_owned();
    *state.last_saved.lock().map_err(join_err)? = Some(path);
    Ok(shown)
}

/// A file of JSON, checked first.
fn put_json(folder: &Path, content: &str, name: impl Fn(u32) -> String) -> R<PathBuf> {
    if serde_json::from_str::<serde::de::IgnoredAny>(content).is_err() {
        return Err(invalid("That isn't JSON, so it wasn't saved."));
    }
    put(folder, content, name)
}

/// A new file that only gets its name once all of it is there. Until then it ends in `.part`,
/// so that one that was cut off never looks whole, and it goes away when it isn't finished.
pub(super) struct Part {
    pub file: std::fs::File,
    part: PathBuf,
    path: PathBuf,
}

impl Part {
    /// `name` gives the first, second, … name to try. A file that's there is never written over.
    pub fn new(folder: &Path, name: impl Fn(u32) -> String) -> R<Part> {
        for n in 1..1000 {
            let name = name(n);
            let (path, part) = (folder.join(&name), folder.join(format!("{name}.part")));
            if path.exists() {
                continue;
            }
            match std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&part)
            {
                Ok(file) => return Ok(Part { file, part, path }),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e.into()),
            }
        }
        Err(invalid("Couldn't find a free name in that folder."))
    }

    /// Gives it its name, once the disk has all of it.
    pub fn finish(self) -> R<PathBuf> {
        self.file.sync_all()?;
        if self.path.exists() {
            return Err(invalid(
                "Another file got the same name meanwhile, so this one wasn't kept. Try again.",
            ));
        }
        std::fs::rename(&self.part, &self.path)?;
        Ok(self.path.clone())
    }
}

impl Drop for Part {
    fn drop(&mut self) {
        // Once it has its name, there's nothing left under this one.
        let _ = std::fs::remove_file(&self.part);
    }
}

/// Writes a new file and reads it back. `name` gives the first, second, … name to try.
pub(super) fn put(folder: &Path, content: &str, name: impl Fn(u32) -> String) -> R<PathBuf> {
    let mut to = Part::new(folder, name)?;
    to.file.write_all(content.as_bytes())?;
    to.file.sync_all()?;
    if std::fs::read(&to.part)? != content.as_bytes() {
        return Err(invalid(
            "The file on the disk isn't what was written. Check the disk before you go on.",
        ));
    }
    to.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_that_is_there_is_never_written_over() {
        let dir = std::env::temp_dir().join(format!("oreione-journey-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let source = dir.join("Welcome.json");
        std::fs::write(&source, r#"{"a":1}"#).unwrap();
        let name = |n: u32| match n {
            1 => "Welcome-fixed.json".to_string(),
            n => format!("Welcome-fixed ({n}).json"),
        };
        let one = put_json(&dir, r#"{"a":2}"#, name).unwrap();
        let two = put_json(&dir, r#"{"a":3}"#, name).unwrap();
        assert!(one.ends_with("Welcome-fixed.json") && two.ends_with("Welcome-fixed (2).json"));
        assert_eq!(open(&source).unwrap().content, r#"{"a":1}"#);
        assert_eq!(open(&one).unwrap().content, r#"{"a":2}"#);
        assert!(put_json(&dir, r#"{"a":"#, name).is_err());
        assert!(!dir.join("Welcome-fixed (3).json").exists());
        // One that isn't finished has no name of its own, and leaves nothing.
        let mut cut = Part::new(&dir, name).unwrap();
        cut.file.write_all(b"half").unwrap();
        assert!(dir.join("Welcome-fixed (3).json.part").exists());
        drop(cut);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 3);
        assert!(open(&dir.join("notes.txt")).is_err());
        assert!(open(Path::new("Welcome.json")).is_err());
        assert!(open(&dir).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
