//! The production lock: while it's locked, no sf command reaches a production
//! org. Touch ID, a PIN or the Mac's password opens it for a while.
//!
//! `Sf` asks `Pass::allow` before every command, so no page can go around it.
//! It guards against mistakes and other people at an unlocked desk. It can't
//! stop someone who uses sf in Terminal: the sign-ins are the Salesforce CLI's.

use crate::commands::{join_err, AppState, R};
use crate::guard;
use crate::sf::{self, Sf, SfError};
use crate::transfer::{derive_key, EXPORT_COST};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, SystemTime};
use tauri::State;
use zeroize::Zeroizing;

/// How long it stays open without anyone using the app.
const OPEN_FOR: Duration = Duration::from_secs(15 * 60);
/// Wrong PINs before each next one has to wait.
const TRIES: u32 = 5;

/// What `prod-lock.json` holds. The PIN itself is never written.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Saved {
    on: bool,
    salt: Option<String>,
    key: Option<String>,
    /// Kept in the file, so restarting the app doesn't give new tries.
    wrong: u32,
    wait_until: Option<SystemTime>,
}

impl Default for Saved {
    fn default() -> Self {
        Saved {
            // The other tests run on pretend production orgs, without a lock.
            on: !cfg!(test),
            salt: None,
            key: None,
            wrong: 0,
            wait_until: None,
        }
    }
}

struct Now {
    saved: Saved,
    /// When someone last used the app while it was open. None: locked.
    /// The clock on the wall, because the other one stops while the Mac sleeps.
    used: Option<SystemTime>,
    /// Aliases and usernames that are no production org.
    safe: HashSet<String>,
}

pub struct ProdLock {
    file: PathBuf,
    now: Mutex<Now>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    on: bool,
    locked: bool,
    has_pin: bool,
    touch_id: bool,
    /// Whether the Mac can ask for its own password.
    mac: bool,
    left_ms: u64,
}

fn invalid(text: impl Into<String>) -> SfError {
    SfError::Invalid(text.into())
}

impl ProdLock {
    pub fn load(dir: &Path) -> Self {
        let file = dir.join("prod-lock.json");
        // A damaged file locks: it doesn't open.
        let saved = std::fs::read(&file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        ProdLock {
            file,
            now: Mutex::new(Now {
                saved,
                used: None,
                safe: HashSet::new(),
            }),
        }
    }
    fn now(&self) -> R<MutexGuard<'_, Now>> {
        self.now.lock().map_err(join_err)
    }
    fn save(&self, saved: &Saved) -> R<()> {
        if let Some(dir) = self.file.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = self.file.with_extension("json.tmp");
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let text = serde_json::to_vec(saved).map_err(join_err)?;
        std::io::Write::write_all(&mut options.open(&tmp)?, &text)?;
        std::fs::rename(tmp, &self.file)?;
        Ok(())
    }

    fn left(now: &Now) -> Duration {
        // A clock set back locks too.
        now.used
            .and_then(|t| SystemTime::now().duration_since(t).ok())
            .map_or(Duration::ZERO, |gone| OPEN_FOR.saturating_sub(gone))
    }
    fn locked(&self) -> R<bool> {
        let now = self.now()?;
        Ok(now.saved.on && Self::left(&now).is_zero())
    }
    fn open(&self) -> R<()> {
        self.now()?.used = Some(SystemTime::now());
        Ok(())
    }
    fn close(&self) -> R<()> {
        self.now()?.used = None;
        Ok(())
    }
    /// Someone used the app: an open lock stays open.
    fn touch(&self) -> R<()> {
        if !self.locked()? {
            self.open()?;
        }
        Ok(())
    }

    fn try_pin(&self, pin: &str) -> R<()> {
        // Held to the end, so tries can't run side by side.
        let mut now = self.now()?;
        let (Some(salt), Some(key)) = (&now.saved.salt, &now.saved.key) else {
            return Err(invalid("No PIN is set. Set one in Settings."));
        };
        if let Some(wait) = now
            .saved
            .wait_until
            .and_then(|t| t.duration_since(SystemTime::now()).ok())
        {
            // A clock that was set back can't lock the PIN for longer than this.
            let s = wait.as_secs().min(15 * 60) + 1;
            return Err(invalid(format!(
                "Too many wrong PINs. Try again in {}.",
                if s < 90 {
                    format!("{s} seconds")
                } else {
                    format!("{} minutes", s.div_ceil(60))
                }
            )));
        }
        let salt = B64.decode(salt).map_err(join_err)?;
        let good = B64.encode(*derive_key(pin, &salt, EXPORT_COST)?) == *key;
        if good {
            now.saved.wrong = 0;
            now.saved.wait_until = None;
            now.used = Some(SystemTime::now());
        } else {
            now.saved.wrong += 1;
            if now.saved.wrong >= TRIES {
                let s = 30u64 << (now.saved.wrong - TRIES).min(5);
                now.saved.wait_until = Some(SystemTime::now() + Duration::from_secs(s.min(900)));
            }
        }
        self.save(&now.saved)?;
        if good {
            Ok(())
        } else {
            Err(invalid("That PIN isn't right."))
        }
    }

    /// Sets a PIN, or removes it when it's empty.
    fn set_pin(&self, pin: &str) -> R<()> {
        let mut saved = self.now()?.saved.clone();
        if pin.is_empty() {
            (saved.salt, saved.key) = (None, None);
        } else {
            if !(4..=12).contains(&pin.len()) || !pin.bytes().all(|b| b.is_ascii_digit()) {
                return Err(invalid("A PIN has 4 to 12 digits."));
            }
            let mut salt = [0u8; 16];
            getrandom::fill(&mut salt).map_err(join_err)?;
            saved.key = Some(B64.encode(*derive_key(pin, &salt, EXPORT_COST)?));
            saved.salt = Some(B64.encode(salt));
        }
        (saved.wrong, saved.wait_until) = (0, None);
        self.save(&saved)?;
        self.now()?.saved = saved;
        Ok(())
    }
    fn set_on(&self, on: bool) -> R<()> {
        let mut now = self.now()?;
        let mut saved = now.saved.clone();
        saved.on = on;
        self.save(&saved)?;
        now.saved = saved;
        now.used = None;
        Ok(())
    }

    /// Learns from `sf org list` which connections are sandboxes and scratch
    /// orgs. The rest are asked what they are, once, when a command needs them.
    pub fn learn(&self, listed: &Value) {
        let Ok(mut now) = self.now() else { return };
        // An alias may name another org now.
        now.safe.clear();
        for o in listed
            .as_object()
            .into_iter()
            .flat_map(|m| m.values())
            .filter_map(Value::as_array)
            .flatten()
        {
            if !is_safe(o) {
                continue;
            }
            let one = [&o["username"], &o["alias"]];
            let many = o["aliases"].as_array().into_iter().flatten();
            now.safe.extend(
                one.into_iter()
                    .chain(many)
                    .filter_map(Value::as_str)
                    .map(Into::into),
            );
        }
    }

    fn status(&self) -> R<Status> {
        let now = self.now()?;
        let left = Self::left(&now);
        Ok(Status {
            on: now.saved.on,
            locked: now.saved.on && left.is_zero(),
            has_pin: now.saved.key.is_some(),
            touch_id: owner::can(owner::TOUCH_ID),
            mac: owner::can(owner::MAC),
            left_ms: left.as_millis() as u64,
        })
    }
}

/// Only Salesforce's own signs count, never the category the person picked.
fn is_safe(o: &Value) -> bool {
    let host = o["instanceUrl"]
        .as_str()
        .and_then(|u| u.strip_prefix("https://"))
        .and_then(|u| u.split('/').next())
        .unwrap_or("");
    o["isSandbox"] == true
        || o["isScratch"] == true
        || [".sandbox.my.salesforce.com", ".scratch.my.salesforce.com"]
            .iter()
            .any(|end| host.ends_with(end))
}

/// Commands that may run on a locked org: they read or change nothing in it.
/// A deploy that's under way can still be followed and stopped.
fn harmless(args: &[String]) -> bool {
    let word = |i: usize| args.get(i).map_or("", String::as_str);
    matches!((word(0), word(1)), ("org", "display" | "logout"))
        || (word(0) == "api"
            && (word(3) == "services/data" || word(3).contains("/metadata/deployRequest/0Af")))
        || args.iter().any(|a| a == guard::QUERY)
}

/// The orgs a command works on.
fn targets(args: &[String]) -> impl Iterator<Item = &str> {
    args.iter()
        .zip(args.iter().skip(1))
        .filter_map(|(flag, v)| {
            matches!(flag.as_str(), "--target-org" | "-o" | "--target-dev-hub")
                .then_some(v.as_str())
        })
}

/// One action's way through the lock. Once it got through it stays through, so
/// a release or a backup isn't stopped halfway when the lock closes.
#[derive(Clone)]
pub struct Pass {
    lock: Arc<ProdLock>,
    through: Arc<AtomicBool>,
}

impl std::fmt::Debug for Pass {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Pass({})", self.through.load(Ordering::SeqCst))
    }
}

impl Pass {
    /// `through`: for a scheduled backup, which the person allowed beforehand.
    pub fn new(lock: &Arc<ProdLock>, through: bool) -> Self {
        Pass {
            lock: lock.clone(),
            through: Arc::new(through.into()),
        }
    }

    pub async fn allow(&self, s: &Sf, args: &[String]) -> R<()> {
        if args[..args.len().min(2)]
            .iter()
            .any(|a| a == "alias" || a == "login")
        {
            // An alias may name another org after this.
            self.lock.now()?.safe.clear();
        }
        if self.through.load(Ordering::SeqCst) || harmless(args) {
            return Ok(());
        }
        let mut on = targets(args).peekable();
        if on.peek().is_none() {
            return Ok(());
        }
        if !self.lock.locked()? {
            self.through.store(true, Ordering::SeqCst);
            return Ok(());
        }
        for t in on {
            if self.lock.now()?.safe.contains(t) {
                continue;
            }
            let ask = [
                "data",
                "query",
                "--query",
                guard::QUERY,
                "--target-org",
                t,
                "--json",
            ];
            let ask: Vec<String> = ask.iter().map(|x| x.to_string()).collect();
            let limit = Duration::from_secs(60);
            let out = sf::exec(&s.path, &ask, None, s.env_path.as_ref(), limit).await;
            let answer = out.ok().and_then(|o| sf::parse_json(&o.stdout));
            // An org that can't be asked counts as production.
            if guard::classify(answer.as_ref().map_or(&Value::Null, |v| &v["result"])).production {
                return Err(SfError::Locked);
            }
            self.lock.now()?.safe.insert(t.to_owned());
        }
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Touch ID and the Mac's password
// ---------------------------------------------------------------------------

#[cfg(target_os = "macos")]
mod owner {
    use super::{invalid, Duration, R};
    use block2::{Block, RcBlock};
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::{AnyObject, Bool};
    use objc2::{class, msg_send};
    use objc2_foundation::NSString;

    #[link(name = "LocalAuthentication", kind = "framework")]
    extern "C" {}

    /// LAPolicyDeviceOwnerAuthenticationWithBiometrics.
    pub const TOUCH_ID: isize = 1;
    /// LAPolicyDeviceOwnerAuthentication: Touch ID or the Mac's password.
    pub const MAC: isize = 2;

    fn context() -> Retained<AnyObject> {
        // SAFETY: LAContext's plain `new`, which returns an object.
        unsafe { msg_send![class!(LAContext), new] }
    }

    pub fn can(policy: isize) -> bool {
        autoreleasepool(|_| {
            let none = std::ptr::null_mut::<*mut AnyObject>();
            // SAFETY: canEvaluatePolicy:error: takes an NSInteger and an optional NSError**.
            let ok: Bool =
                unsafe { msg_send![&*context(), canEvaluatePolicy: policy, error: none] };
            ok.as_bool()
        })
    }

    /// Shows macOS's own sheet and waits for it. `reason` follows "mdivo-sf is trying to".
    pub fn ask(policy: isize, reason: &str) -> R<()> {
        ask_with(context(), policy, reason)
    }

    fn ask_with(context: Retained<AnyObject>, policy: isize, reason: &str) -> R<()> {
        let (tx, rx) = std::sync::mpsc::channel::<Option<isize>>();
        let reply = RcBlock::new(move |ok: Bool, error: *mut AnyObject| {
            let code = if ok.as_bool() {
                None
            } else if error.is_null() {
                Some(0)
            } else {
                // SAFETY: a failed answer comes with an NSError.
                Some(unsafe { msg_send![error, code] })
            };
            let _ = tx.send(code);
        });
        let reply: &Block<dyn Fn(Bool, *mut AnyObject)> = &reply;
        let nothing = NSString::from_str("");
        let reason = NSString::from_str(reason);
        // SAFETY: LAContext's documented signatures. It copies the block, and
        // `context` lives until the answer is here.
        unsafe {
            if policy == TOUCH_ID {
                // No "Enter Password" button that would do nothing.
                let _: () = msg_send![&*context, setLocalizedFallbackTitle: &*nothing];
            }
            let _: () = msg_send![&*context, evaluatePolicy: policy, localizedReason: &*reason, reply: reply];
        }
        match rx.recv_timeout(Duration::from_secs(120)) {
            Ok(None) => Ok(()),
            // The person, the system or the app put the sheet away.
            Ok(Some(-2 | -4 | -9)) => Err(crate::sf::SfError::Cancelled),
            Ok(Some(-8)) => Err(invalid(
                "Touch ID is paused after too many tries. Use your PIN or your Mac's password.",
            )),
            Ok(Some(_)) => Err(invalid("macOS couldn't confirm it's you.")),
            Err(_) => {
                // SAFETY: a method without arguments; it closes the sheet.
                let _: () = unsafe { msg_send![&*context, invalidate] };
                Err(invalid("Nobody answered, so production stays locked."))
            }
        }
    }

    /// The real calls, with macOS told not to show anything: the answer is an
    /// error, and it arrives through the block.
    #[test]
    fn asks_macos_without_a_sheet() {
        for policy in [TOUCH_ID, MAC] {
            can(policy);
            let c = context();
            // SAFETY: a BOOL property of LAContext.
            let _: () = unsafe { msg_send![&*c, setInteractionNotAllowed: Bool::YES] };
            let e = ask_with(c, policy, "test mdivo-sf")
                .unwrap_err()
                .to_string();
            assert!(!e.contains("Nobody answered"), "{e}");
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod owner {
    pub const TOUCH_ID: isize = 1;
    pub const MAC: isize = 2;
    pub fn can(_: isize) -> bool {
        false
    }
    pub fn ask(_: isize, _: &str) -> super::R<()> {
        Err(super::invalid(
            "This computer has no Touch ID. Use your PIN.",
        ))
    }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(join_err)?
}

#[tauri::command]
pub fn prod_lock(state: State<'_, AppState>) -> R<Status> {
    state.prod_lock.status()
}

/// `how` is "touch", "mac" or "pin".
#[tauri::command]
pub async fn prod_unlock(
    state: State<'_, AppState>,
    how: String,
    pin: Option<String>,
) -> R<Status> {
    let lock = state.prod_lock.clone();
    let pin = Zeroizing::new(pin.unwrap_or_default());
    blocking(move || {
        let policy = match how.as_str() {
            "pin" => {
                lock.try_pin(&pin)?;
                return lock.status();
            }
            "touch" => owner::TOUCH_ID,
            "mac" => owner::MAC,
            _ => return Err(invalid("Unknown way to unlock.")),
        };
        owner::ask(policy, "unlock your production orgs")?;
        lock.open()?;
        lock.status()
    })
    .await
}

#[tauri::command]
pub fn prod_lock_now(state: State<'_, AppState>) -> R<Status> {
    state.prod_lock.close()?;
    state.prod_lock.status()
}

#[tauri::command]
pub fn prod_lock_touch(state: State<'_, AppState>) -> R<Status> {
    state.prod_lock.touch()?;
    state.prod_lock.status()
}

/// Turns the lock on or off, or changes the PIN ("" removes it). Everything but
/// turning it on needs the Mac's owner, whether or not it's open now.
#[tauri::command]
pub async fn prod_lock_set(
    state: State<'_, AppState>,
    on: Option<bool>,
    pin: Option<String>,
) -> R<Status> {
    let lock = state.prod_lock.clone();
    let pin = pin.map(Zeroizing::new);
    blocking(move || {
        if on != Some(true) || pin.is_some() {
            if owner::can(owner::MAC) {
                owner::ask(owner::MAC, "change the production lock")?;
            } else if lock.locked()? && lock.status()?.has_pin {
                return Err(invalid("Unlock production first."));
            }
        }
        if let Some(p) = &pin {
            lock.set_pin(p)?;
        }
        if let Some(on) = on {
            lock.set_on(on)?;
        }
        lock.status()
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::{args, get_sf};
    use crate::deploy::WorkDir;
    use serde_json::json;

    fn lock(dir: &WorkDir) -> Arc<ProdLock> {
        let l = ProdLock::load(dir.path());
        l.set_on(true).unwrap();
        Arc::new(l)
    }
    fn ago(l: &ProdLock, s: u64) {
        l.now().unwrap().used = Some(SystemTime::now() - Duration::from_secs(s));
    }

    #[test]
    fn a_pin_opens_it_for_a_while() {
        let dir = WorkDir::new("prod-lock").unwrap();
        let l = lock(&dir);
        assert!(l.locked().unwrap());
        assert!(l.try_pin("").is_err());
        for bad in ["123", "12a4", "1234567890123", "١٢٣٤"] {
            assert!(l.set_pin(bad).is_err(), "{bad}");
        }
        l.set_pin("2468").unwrap();
        assert!(l.try_pin("1357").is_err());
        assert!(l.locked().unwrap());
        l.try_pin("2468").unwrap();
        assert!(!l.locked().unwrap());
        // Using the app keeps it open; leaving it alone, or a clock set back, doesn't.
        ago(&l, 14 * 60);
        l.touch().unwrap();
        assert!(l.status().unwrap().left_ms > 14 * 60 * 1000);
        ago(&l, 16 * 60);
        l.touch().unwrap();
        assert!(l.locked().unwrap());
        l.now().unwrap().used = Some(SystemTime::now() + Duration::from_secs(3600));
        assert!(l.locked().unwrap());
        // It's locked again after a restart, and the PIN isn't in the file.
        l.open().unwrap();
        let again = ProdLock::load(dir.path());
        assert!(again.locked().unwrap());
        again.try_pin("2468").unwrap();
        let text = std::fs::read_to_string(&l.file).unwrap();
        assert!(!text.contains("2468"), "{text}");
        l.set_pin("").unwrap();
        assert!(!l.status().unwrap().has_pin);
    }

    #[test]
    fn wrong_pins_have_to_wait_even_after_a_restart() {
        let dir = WorkDir::new("prod-lock").unwrap();
        let l = lock(&dir);
        l.set_pin("2468").unwrap();
        for _ in 0..TRIES {
            assert!(l.try_pin("0000").is_err());
        }
        let l = ProdLock::load(dir.path());
        let e = l.try_pin("2468").unwrap_err().to_string();
        assert!(e.contains("Too many"), "{e}");
        l.now().unwrap().saved.wait_until = Some(SystemTime::now() - Duration::from_secs(1));
        l.try_pin("2468").unwrap();
        assert_eq!(l.now().unwrap().saved.wrong, 0);
    }

    #[test]
    fn a_damaged_file_does_not_open_it() {
        let dir = WorkDir::new("prod-lock").unwrap();
        std::fs::write(dir.path().join("prod-lock.json"), "{oops").unwrap();
        // `Saved::default` locks everywhere but in tests.
        assert_eq!(
            ProdLock::load(dir.path()).now().unwrap().saved.on,
            !cfg!(test)
        );
        assert!(ProdLock::load(dir.path()).now().unwrap().used.is_none());
    }

    #[test]
    fn knows_what_a_command_touches() {
        let a = args(&[
            "org",
            "create",
            "scratch",
            "--target-dev-hub",
            "hub",
            "--json",
        ]);
        assert_eq!(targets(&a).collect::<Vec<_>>(), ["hub"]);
        for (a, ok) in [
            (vec!["org", "display", "--target-org", "p"], true),
            (vec!["org", "list", "metadata", "--target-org", "p"], false),
            (vec!["org", "open", "--target-org", "p"], false),
            (
                vec!["org", "auth", "show-access-token", "--target-org", "p"],
                false,
            ),
            (
                vec![
                    "api",
                    "request",
                    "rest",
                    "services/data/v68.0/metadata/deployRequest/0Af1",
                ],
                true,
            ),
            (
                vec![
                    "api",
                    "request",
                    "rest",
                    "services/data/v68.0/metadata/deployRequest",
                ],
                false,
            ),
            (
                vec!["api", "request", "rest", "services/data/v68.0/query?q=x"],
                false,
            ),
        ] {
            assert_eq!(harmless(&args(&a)), ok, "{a:?}");
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn nothing_reaches_a_locked_production_org() {
        use std::os::unix::fs::PermissionsExt;
        let dir = WorkDir::new("prod-lock").unwrap();
        // Says "prod" and "hub" are production, "dev-ed" isn't, and notes every call.
        let sf = dir
            .write(
                "sf",
                r#"#!/bin/sh
echo "$*" >> "$(dirname "$0")/calls"
edition="Enterprise Edition"
case "$*" in *dev-ed*) edition="Developer Edition";; *gone*) exit 1;; esac
echo '{"status":0,"result":{"records":[{"Id":"00D5j00000A1cmEEAR","IsSandbox":false,"OrganizationType":"'"$edition"'","TrialExpirationDate":null}]}}'
"#,
            )
            .unwrap();
        std::fs::set_permissions(&sf, std::fs::Permissions::from_mode(0o700)).unwrap();
        let state = AppState::new(dir.path().join("app"), Default::default());
        *state.sf.lock().await = Some(Sf {
            path: sf,
            env_path: std::env::var_os("PATH"),
            pass: None,
        });
        let l = &state.prod_lock;
        l.set_on(true).unwrap();
        l.learn(&json!({
            "nonScratchOrgs": [
                {"username": "p@x.com", "alias": "prod", "instanceUrl": "https://x.my.salesforce.com"},
                {"username": "u@x.com", "alias": "uat", "instanceUrl": "https://x--uat.sandbox.my.salesforce.com"},
                {"username": "e@x.com", "alias": "evil", "instanceUrl": "https://x.sandbox.my.salesforce.com.evil.com"},
            ],
            "scratchOrgs": [{"username": "s@x.com", "alias": null, "isScratch": true}],
        }));
        let calls = || std::fs::read_to_string(dir.path().join("calls")).unwrap_or_default();
        let run = async |t: &str| {
            let s = get_sf(&state).await.unwrap();
            let a = args(&["project", "deploy", "start", "--target-org", t, "--json"]);
            s.run_raw(&a, Duration::from_secs(20)).await
        };
        for t in ["prod", "p@x.com", "evil", "gone"] {
            assert!(matches!(run(t).await, Err(SfError::Locked)), "{t}");
        }
        let s = get_sf(&state).await.unwrap();
        let hub = args(&["org", "create", "scratch", "--target-dev-hub", "hub"]);
        assert!(matches!(
            s.run(&hub, Duration::from_secs(20)).await,
            Err(SfError::Locked)
        ));
        // The only thing they were asked is what they are.
        assert!(calls()
            .lines()
            .all(|c| c.starts_with("data query --query SELECT Id, Name, IsSandbox")));
        for t in ["uat", "u@x.com", "s@x.com", "dev-ed"] {
            run(t).await.unwrap();
        }
        assert_eq!(calls().matches("deploy start").count(), 4);

        // What started while it was open goes on; what starts later doesn't.
        l.open().unwrap();
        let s = get_sf(&state).await.unwrap();
        let a = args(&[
            "project",
            "deploy",
            "start",
            "--target-org",
            "prod",
            "--json",
        ]);
        s.run_raw(&a, Duration::from_secs(20)).await.unwrap();
        l.close().unwrap();
        s.clone()
            .run_raw(&a, Duration::from_secs(20))
            .await
            .unwrap();
        assert!(matches!(run("prod").await, Err(SfError::Locked)));

        // An alias can move to another org.
        let s = get_sf(&state).await.unwrap();
        let _ = s
            .run(
                &args(&["alias", "set", "uat=p@x.com"]),
                Duration::from_secs(20),
            )
            .await;
        assert!(matches!(run("uat").await, Err(SfError::Locked)));

        l.set_on(false).unwrap();
        run("prod").await.unwrap();
    }
}
