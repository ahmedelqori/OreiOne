//! The Terminal page: the person's own shell, in a pseudo-terminal, one for each tab.
//!
//! This is the one place where the app runs whatever is typed. The production lock
//! can't see inside a shell, so a tab only opens for an org the lock lets through,
//! and a production org is never made sf's default in one.

use crate::commands::{get_sf, join_err, AppState, R};
use crate::sf::{self, SfError};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Condvar, Mutex};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

const MOST: usize = 12;
/// Output the window hasn't drawn yet. Past this the shell waits, so a runaway
/// command can't fill the memory.
const UNDRAWN: usize = 1 << 20;

/// `(bytes not drawn yet, closed)`.
#[derive(Default)]
struct Flow(Mutex<(usize, bool)>, Condvar);

impl Flow {
    fn change(&self, f: impl FnOnce(&mut (usize, bool))) {
        if let Ok(mut now) = self.0.lock() {
            f(&mut now);
            self.1.notify_all();
        }
    }

    /// Waits until there's room for more. False once the tab is closed.
    fn room(&self) -> bool {
        self.0
            .lock()
            .and_then(|now| {
                self.1
                    .wait_while(now, |(n, closed)| *n > UNDRAWN && !*closed)
            })
            .is_ok_and(|now| !now.1)
    }
}

struct Term {
    typed: Sender<Vec<u8>>,
    master: Box<dyn MasterPty + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    pid: Option<u32>,
    flow: Arc<Flow>,
}

impl Term {
    /// Whether something else than the shell itself has the terminal.
    fn busy(&self) -> bool {
        #[cfg(unix)]
        return match (self.master.process_group_leader(), self.pid) {
            (Some(front), Some(shell)) => front > 0 && front as u32 != shell,
            _ => false,
        };
        #[cfg(not(unix))]
        false
    }
}

impl Drop for Term {
    fn drop(&mut self) {
        self.flow.change(|f| f.1 = true);
        let _ = self.killer.kill();
    }
}

#[derive(Default)]
pub struct Terminals(Mutex<(u32, HashMap<u32, Term>)>);

fn bad(e: impl std::fmt::Display) -> SfError {
    SfError::Invalid(format!("The terminal didn't open: {e}"))
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols: cols.clamp(2, 1000),
        rows: rows.clamp(1, 1000),
        ..Default::default()
    }
}

/// Starts `cmd`. `say` gets what it prints, and nothing at all once when it ends;
/// it answers false when nobody listens any more.
fn start(
    cmd: CommandBuilder,
    at: PtySize,
    say: impl Fn(Vec<u8>) -> bool + Send + 'static,
) -> R<Term> {
    let pair = native_pty_system().openpty(at).map_err(bad)?;
    let mut child = pair.slave.spawn_command(cmd).map_err(bad)?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(bad)?;
    let mut writer = pair.master.take_writer().map_err(bad)?;
    let (typed, keys) = channel::<Vec<u8>>();
    // A program that doesn't read holds a write up, so it has a thread of its own.
    std::thread::spawn(move || {
        for k in keys {
            if writer.write_all(&k).and_then(|()| writer.flush()).is_err() {
                break;
            }
        }
    });
    let flow = Arc::new(Flow::default());
    let (killer, pid) = (child.clone_killer(), child.process_id());
    let mine = flow.clone();
    std::thread::spawn(move || {
        let mut buf = vec![0; 32 * 1024];
        while mine.room() {
            match reader.read(&mut buf) {
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    mine.change(|f| f.0 += n);
                    if !say(buf[..n].to_vec()) {
                        let _ = child.kill();
                        break;
                    }
                }
            }
        }
        // With the last hold on the terminal gone, the system hangs up on what still runs in it.
        drop(reader);
        let _ = child.wait();
        say(Vec::new());
    });
    Ok(Term {
        typed,
        master: pair.master,
        killer,
        pid,
        flow,
    })
}

/// The person's login shell, in `cwd` or their home folder.
fn shell(
    cwd: Option<&Path>,
    target: Option<&str>,
    path: Option<std::ffi::OsString>,
) -> CommandBuilder {
    let mut c = CommandBuilder::new_default_prog();
    if let Some(dir) = cwd.filter(|d| d.is_dir()) {
        c.cwd(dir);
    }
    c.env("TERM", "xterm-256color");
    c.env("COLORTERM", "truecolor");
    c.env("TERM_PROGRAM", "OreiOne");
    // An app opened from the Dock has no language set, and zsh then breaks accents.
    if c.get_env("LANG").is_none() && c.get_env("LC_ALL").is_none() {
        c.env("LANG", "en_US.UTF-8");
    }
    if let Some(p) = path {
        c.env("PATH", p);
    }
    match target {
        Some(t) => c.env("SF_TARGET_ORG", t),
        None => c.env_remove("SF_TARGET_ORG"),
    }
    c
}

/// Opens a shell. Answers its number, and whether `target` is sf's default org in it:
/// not when it's production, or when it couldn't be checked.
#[tauri::command]
pub async fn terminal_open(
    state: State<'_, AppState>,
    terms: State<'_, Terminals>,
    cols: u16,
    rows: u16,
    cwd: Option<PathBuf>,
    target: Option<String>,
    output: Channel<InvokeResponseBody>,
) -> R<(u32, bool)> {
    if terms.0.lock().map_err(join_err)?.1.len() >= MOST {
        return Err(SfError::Invalid(format!(
            "OreiOne keeps up to {MOST} terminals open. Close one first."
        )));
    }
    let target = target.as_deref().map(sf::check_target).transpose()?;
    // Without the Salesforce CLI it's still a terminal.
    let cli = get_sf(&state).await.ok();
    let mut default = None;
    if let (Some(t), Some(s)) = (target, &cli) {
        s.may_reach(&t).await?;
        let class = crate::commands::org_class(&state, s, &t).await;
        default = class.is_ok_and(|c| !c.production).then_some(t);
    }
    let cmd = shell(
        cwd.as_deref(),
        default.as_deref(),
        cli.and_then(|s| s.env_path.clone()),
    );
    let term = start(cmd, size(cols, rows), move |bytes| {
        output.send(InvokeResponseBody::Raw(bytes)).is_ok()
    })?;
    let mut all = terms.0.lock().map_err(join_err)?;
    all.0 += 1;
    let id = all.0;
    all.1.insert(id, term);
    Ok((id, default.is_some()))
}

#[tauri::command]
pub fn terminal_write(terms: State<'_, Terminals>, id: u32, data: String) -> R<()> {
    if let Some(t) = terms.0.lock().map_err(join_err)?.1.get(&id) {
        // The shell may have ended; the tab says so itself.
        let _ = t.typed.send(data.into_bytes());
    }
    Ok(())
}

/// The window drew this much of the output.
#[tauri::command]
pub fn terminal_drawn(terms: State<'_, Terminals>, id: u32, bytes: usize) -> R<()> {
    if let Some(t) = terms.0.lock().map_err(join_err)?.1.get(&id) {
        t.flow.change(|f| f.0 = f.0.saturating_sub(bytes));
    }
    Ok(())
}

#[tauri::command]
pub fn terminal_resize(terms: State<'_, Terminals>, id: u32, cols: u16, rows: u16) -> R<()> {
    if let Some(t) = terms.0.lock().map_err(join_err)?.1.get(&id) {
        let _ = t.master.resize(size(cols, rows));
    }
    Ok(())
}

/// Closes a tab's shell. False, and it stays, when a command still runs in it and
/// `force` isn't set.
#[tauri::command]
pub fn terminal_close(terms: State<'_, Terminals>, id: u32, force: bool) -> R<bool> {
    let mut all = terms.0.lock().map_err(join_err)?;
    if !force && all.1.get(&id).is_some_and(Term::busy) {
        return Ok(false);
    }
    let gone = all.1.remove(&id);
    drop(all);
    drop(gone);
    Ok(true)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    type Seen = Arc<Mutex<Vec<u8>>>;

    fn sh() -> (Term, Seen, Arc<Mutex<bool>>) {
        let (seen, ended) = (
            Arc::new(Mutex::new(Vec::new())),
            Arc::new(Mutex::new(false)),
        );
        let (s, e) = (seen.clone(), ended.clone());
        let mut c = shell(Some(Path::new("/")), Some("dev@acme.com"), None);
        c.env("SHELL", "/bin/sh");
        c.env("PS1", "$ ");
        let t = start(c, size(80, 24), move |b| {
            if b.is_empty() {
                *e.lock().unwrap() = true;
            }
            s.lock().unwrap().extend(b);
            true
        })
        .unwrap();
        (t, seen, ended)
    }

    fn until(what: &str, f: impl Fn() -> bool) {
        let from = Instant::now();
        while !f() {
            assert!(from.elapsed() < Duration::from_secs(10), "{what}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn has(seen: &Mutex<Vec<u8>>, text: &str) -> bool {
        String::from_utf8_lossy(&seen.lock().unwrap()).contains(text)
    }

    #[test]
    fn runs_what_is_typed_and_says_when_it_ends() {
        let (t, seen, ended) = sh();
        t.typed
            .send(b"echo \"<$SF_TARGET_ORG $(pwd) $(stty size)>\"\n".to_vec())
            .unwrap();
        until("prints", || has(&seen, "<dev@acme.com / 24 80>"));
        until("shell in front", || !t.busy());
        t.typed.send(b"sleep 30\n".to_vec()).unwrap();
        until("busy", || t.busy());
        t.typed.send(vec![3]).unwrap();
        until("not busy", || !t.busy());
        t.typed.send(b"exit\n".to_vec()).unwrap();
        until("ends", || *ended.lock().unwrap());
    }

    #[test]
    fn waits_for_the_window_and_stops_when_closed() {
        let (t, seen, ended) = sh();
        t.typed.send(b"yes\n".to_vec()).unwrap();
        let len = || seen.lock().unwrap().len();
        until("fills", || len() > UNDRAWN);
        std::thread::sleep(Duration::from_millis(300));
        let held = len();
        assert!(held < UNDRAWN * 2);
        t.flow.change(|f| f.0 = 0);
        until("goes on", || len() > held);
        drop(t);
        until("ends", || *ended.lock().unwrap());
    }
}
