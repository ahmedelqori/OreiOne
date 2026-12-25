//! Activation: the app does nothing until its owner gave this computer a key.
//!
//! The app shows a code made from this computer's Id and a random number. The
//! owner signs that code with a private key only they have; the signature is
//! the activation key. The app checks it with the public half, without a server.
//! So a key works on one computer, for one code. The random number goes with the
//! activation: when that's gone, there's a new code, and the old key is used up.
//!
//! A key can hold the last day it works, which is signed with the code. After that
//! day the app closes itself again, with a new code. Days are "2027-01-31", so they
//! compare as text.
//!
//! `lib.rs` asks `allows` before every command, so no page can go around it. It
//! can't stop someone who changes the program itself.

use crate::commands::{join_err, R};
use crate::sf::SfError;
use base64::engine::general_purpose::{STANDARD as B64, URL_SAFE_NO_PAD as B64_URL};
use base64::Engine;
use ring::digest::{digest, SHA256};
use ring::signature::{Ed25519KeyPair, KeyPair, UnparsedPublicKey, ED25519};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::State;
use zeroize::Zeroizing;

/// What the window may call before the app is activated.
const BEFORE: &[&str] = &["activation", "activate", "settings_get", "window_buttons"];
/// Letters and digits that aren't mistaken for each other.
const LETTERS: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const OWNER: &str = "activation-owner.key";

fn invalid(text: impl Into<String>) -> SfError {
    SfError::Invalid(text.into())
}

/// What `activation.json` holds.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Saved {
    random: String,
    key: Option<String>,
    /// The latest day the app ran with a key that ends, so setting the clock back doesn't help.
    /// shortcut: someone can edit this file, only a server's clock would be safe from that.
    seen: String,
    /// The last day of the key before, once that's over.
    expired: Option<String>,
}

/// A key the owner gave out.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Issued {
    name: String,
    code: String,
    key: String,
    /// When, in RFC 3339.
    at: String,
    /// The last day it works. None: it doesn't end.
    #[serde(default)]
    expires: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Status {
    active: bool,
    /// What to send the owner, while it isn't active.
    code: Option<String>,
    /// Whether this computer can make keys.
    owner: bool,
    /// The last day the key works, if it ends.
    expires: Option<String>,
    /// The last day of the key before, when that's why it isn't active.
    expired: Option<String>,
}

/// How long the app is open for.
#[derive(Clone)]
enum Open {
    No,
    Always,
    Until(String),
}

pub struct Activation {
    dir: PathBuf,
    device: String,
    public: Vec<u8>,
    open: Mutex<Open>,
    today: fn() -> String,
}

impl Activation {
    pub fn load(dir: &Path) -> Self {
        let public = B64.decode(include_str!("activation.pub").trim());
        Self::new(dir, device_id(), public.unwrap_or_default(), today)
    }

    fn new(dir: &Path, device: String, public: Vec<u8>, today: fn() -> String) -> Self {
        let it = Activation {
            dir: dir.to_owned(),
            device,
            public,
            open: Mutex::new(Open::No),
            today,
        };
        let saved = it.saved();
        let key = saved.key.clone().unwrap_or_default();
        let open = if it.owner().is_some() {
            Open::Always
        } else {
            it.check(&it.code(&saved.random), &key)
        };
        if let Ok(mut now) = it.open.lock() {
            *now = open;
        }
        it.note_day();
        it
    }

    /// Keeps the latest day, at each start and while the window asks if it's still active.
    fn note_day(&self) {
        let (day, mut saved) = ((self.today)(), self.saved());
        if matches!(self.open(), Open::Until(_)) && day > saved.seen {
            saved.seen = day;
            // Not being able to save it is no reason to stay closed.
            let _ = write(&self.file(), &saved);
        }
    }

    fn open(&self) -> Open {
        self.open.lock().map_or(Open::No, |o| o.clone())
    }

    pub fn active(&self) -> bool {
        match self.open() {
            Open::No => false,
            Open::Always => true,
            Open::Until(last) => !self.over(&last),
        }
    }

    fn over(&self, last: &str) -> bool {
        (self.today)().as_str() > last || self.saved().seen.as_str() > last
    }

    pub fn allows(&self, command: &str) -> bool {
        self.active() || BEFORE.contains(&command)
    }

    fn file(&self) -> PathBuf {
        self.dir.join("activation.json")
    }

    fn saved(&self) -> Saved {
        read(&self.file())
    }

    fn code(&self, random: &str) -> String {
        let said = format!("mdivo-sf code\n{}\n{random}", self.device);
        let mut bytes = digest(&SHA256, said.as_bytes()).as_ref()[..9].to_vec();
        bytes.push(check_byte(&bytes));
        letters(&bytes)
    }

    /// What a key opens, whether or not its last day is over.
    fn check(&self, code: &str, key: &str) -> Open {
        let (last, signature) = match key.split_once('.') {
            Some((last, signature)) => (Some(last), signature),
            None => (None, key),
        };
        // Without an Id, every such computer would have the same one.
        let right = !self.device.is_empty()
            && B64_URL.decode(signature).is_ok_and(|signature| {
                let public = UnparsedPublicKey::new(&ED25519, &self.public);
                let said = signed(code, last);
                public.verify(said.as_bytes(), &signature).is_ok()
            });
        match last {
            _ if !right => Open::No,
            None => Open::Always,
            Some(last) => Open::Until(last.to_owned()),
        }
    }

    /// The owner's private key, when it's on this computer and is the right one.
    fn owner(&self) -> Option<Ed25519KeyPair> {
        let text = Zeroizing::new(std::fs::read_to_string(self.dir.join(OWNER)).ok()?);
        let der = Zeroizing::new(B64.decode(text.trim()).ok()?);
        let pair = Ed25519KeyPair::from_pkcs8_maybe_unchecked(&der).ok()?;
        (pair.public_key().as_ref() == self.public).then_some(pair)
    }

    fn status(&self) -> R<Status> {
        self.note_day();
        let active = self.active();
        let (mut code, mut expired) = (None, None);
        if !active {
            if self.device.is_empty() {
                return Err(invalid(
                    "mdivo-sf couldn't read this computer's ID, so it can't be activated here.",
                ));
            }
            let mut saved = self.saved();
            // The key's last day is over: it's used up, so the next one needs a new code.
            if let Open::Until(last) = self.open() {
                saved = Saved {
                    expired: Some(last),
                    ..Saved::default()
                };
                *self.open.lock().map_err(join_err)? = Open::No;
            }
            expired = saved.expired.clone();
            if saved.random.is_empty() {
                let mut random = [0u8; 16];
                getrandom::fill(&mut random).map_err(join_err)?;
                saved.random = B64.encode(random);
                write(&self.file(), &saved)?;
            }
            code = Some(grouped(&self.code(&saved.random)));
        }
        Ok(Status {
            active,
            code,
            owner: self.owner().is_some(),
            expires: match self.open() {
                Open::Until(last) => Some(last),
                _ => None,
            },
            expired,
        })
    }

    fn activate(&self, key: &str) -> R<Status> {
        let key: String = key.split_whitespace().collect();
        let mut saved = self.saved();
        let open = if saved.random.is_empty() {
            Open::No
        } else {
            self.check(&self.code(&saved.random), &key)
        };
        let day = (self.today)();
        match &open {
            Open::No => return Err(invalid("This key isn't for this code. A key works once, on the computer whose code it was made for. Send the code above to get a new one.")),
            Open::Until(last) if day > *last => return Err(invalid("This key has expired. Send the code above to get a new one.")),
            _ => {}
        }
        saved = Saved {
            random: saved.random,
            key: Some(key),
            seen: day,
            expired: None,
        };
        write(&self.file(), &saved)?;
        *self.open.lock().map_err(join_err)? = open;
        self.status()
    }

    fn issued(&self) -> Vec<Issued> {
        read(&self.dir.join("activation-issued.json"))
    }

    fn issue(&self, name: &str, code: &str, expires: Option<&str>) -> R<Vec<Issued>> {
        let pair = self
            .owner()
            .ok_or_else(|| invalid("Only the owner of mdivo-sf can make keys."))?;
        let name: String = name.trim().chars().take(80).collect();
        if name.is_empty() {
            return Err(invalid("Say who the key is for."));
        }
        let code = read_code(code)
            .ok_or_else(|| invalid("That isn't a whole code. Copy it again from their screen."))?;
        if let Some(last) = expires {
            let real = chrono::NaiveDate::parse_from_str(last, DAY);
            if !real.is_ok_and(|d| d.format(DAY).to_string() == last) {
                return Err(invalid("Choose the day it expires."));
            }
            if last < (self.today)().as_str() {
                return Err(invalid("That day is over. Choose a later one."));
            }
        }
        let signature = B64_URL.encode(pair.sign(signed(&code, expires).as_bytes()));
        let key = match expires {
            Some(last) => format!("{last}.{signature}"),
            None => signature,
        };
        // A second key for a code takes the place of the first: only one of them can be used.
        let mut all = self.issued();
        all.retain(|i| i.code != grouped(&code));
        all.insert(
            0,
            Issued {
                name,
                code: grouped(&code),
                key,
                at: chrono::Utc::now().to_rfc3339(),
                expires: expires.map(str::to_owned),
            },
        );
        write(&self.dir.join("activation-issued.json"), &all)?;
        Ok(all)
    }
}

/// What the owner signs. It says what it's for, so it can't be taken for anything else.
fn signed(code: &str, last: Option<&str>) -> String {
    match last {
        None => format!("mdivo-sf activation 1\n{code}"),
        Some(last) => format!("mdivo-sf activation 2\n{code}\n{last}"),
    }
}

const DAY: &str = "%Y-%m-%d";

fn today() -> String {
    chrono::Local::now().format(DAY).to_string()
}

/// Tells a mistyped code from a right one.
fn check_byte(bytes: &[u8]) -> u8 {
    digest(&SHA256, bytes).as_ref()[0]
}

/// Ten bytes as sixteen letters.
fn letters(bytes: &[u8]) -> String {
    let n = bytes.iter().fold(0u128, |n, b| n << 8 | u128::from(*b));
    (0..16)
        .rev()
        .map(|i| char::from(LETTERS[(n >> (i * 5)) as usize & 31]))
        .collect()
}

fn grouped(code: &str) -> String {
    let all: Vec<char> = code.chars().collect();
    let parts: Vec<String> = all.chunks(4).map(|c| c.iter().collect()).collect();
    parts.join("-")
}

/// The code someone typed or pasted, or None when it isn't one.
fn read_code(text: &str) -> Option<String> {
    let code: String = text
        .to_uppercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .map(|c| match c {
            'O' => '0',
            'I' | 'L' => '1',
            c => c,
        })
        .collect();
    if code.chars().count() != 16 {
        return None;
    }
    let n = code.bytes().try_fold(0u128, |n, b| {
        let at = LETTERS.iter().position(|l| *l == b)?;
        Some(n << 5 | at as u128)
    })?;
    let bytes = &n.to_be_bytes()[6..];
    (check_byte(&bytes[..9]) == bytes[9]).then_some(code)
}

fn read<T: Default + serde::de::DeserializeOwned>(file: &Path) -> T {
    std::fs::read(file)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

/// In one step, readable only by this user.
fn write<T: Serialize>(file: &Path, what: &T) -> R<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = file.with_extension("json.tmp");
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let text = serde_json::to_vec_pretty(what).map_err(join_err)?;
    std::io::Write::write_all(&mut options.open(&tmp)?, &text)?;
    std::fs::rename(tmp, file)?;
    Ok(())
}

/// The computer's own Id, which outlives reinstalling the app. Empty when it can't be read.
#[cfg(target_os = "macos")]
fn device_id() -> String {
    let out = std::process::Command::new("/usr/sbin/ioreg")
        .args(["-rd1", "-c", "IOPlatformExpertDevice"])
        .output();
    let text = out.map(|o| String::from_utf8_lossy(&o.stdout).into_owned());
    text.unwrap_or_default()
        .lines()
        .find(|l| l.contains("\"IOPlatformUUID\""))
        .and_then(|l| l.split('"').nth(3))
        .unwrap_or_default()
        .to_owned()
}

#[cfg(windows)]
fn device_id() -> String {
    use std::os::windows::process::CommandExt;
    const NO_WINDOW: u32 = 0x0800_0000;
    let out = std::process::Command::new("reg.exe")
        .args([
            "query",
            r"HKLM\SOFTWARE\Microsoft\Cryptography",
            "/v",
            "MachineGuid",
        ])
        .creation_flags(NO_WINDOW)
        .output();
    let text = out.map(|o| String::from_utf8_lossy(&o.stdout).into_owned());
    text.unwrap_or_default()
        .lines()
        .find(|l| l.contains("MachineGuid"))
        .and_then(|l| l.split_whitespace().last())
        .unwrap_or_default()
        .to_owned()
}

#[cfg(not(any(target_os = "macos", windows)))]
fn device_id() -> String {
    let id = std::fs::read_to_string("/etc/machine-id").unwrap_or_default();
    id.trim().to_owned()
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn activation(it: State<'_, Activation>) -> R<Status> {
    it.status()
}

#[tauri::command]
pub fn activate(it: State<'_, Activation>, key: String) -> R<Status> {
    it.activate(&key)
}

/// The keys given out, newest first. Empty for anyone but the owner.
#[tauri::command]
pub fn activation_issued(it: State<'_, Activation>) -> Vec<Issued> {
    it.issued()
}

/// Makes a key for someone's code. Only works with the owner's private key.
#[tauri::command]
pub fn activation_issue(
    it: State<'_, Activation>,
    name: String,
    code: String,
    expires: Option<String>,
) -> R<Vec<Issued>> {
    it.issue(&name, &code, expires.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);
    impl Folder {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir()
                .join(format!("mdivo-sf-activation-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Folder(dir)
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// An owner's folder, and the public half of the key in it.
    fn owner(name: &str) -> (Folder, Vec<u8>) {
        let der = Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new()).unwrap();
        let pair = Ed25519KeyPair::from_pkcs8(der.as_ref()).unwrap();
        let folder = Folder::new(name);
        std::fs::write(folder.0.join(OWNER), B64.encode(der.as_ref())).unwrap();
        (folder, pair.public_key().as_ref().to_vec())
    }

    fn app(folder: &Folder, device: &str, public: &[u8]) -> Activation {
        on(folder, device, public, || "2027-01-10".into())
    }

    fn on(folder: &Folder, device: &str, public: &[u8], today: fn() -> String) -> Activation {
        Activation::new(&folder.0, device.into(), public.to_vec(), today)
    }

    #[test]
    fn a_key_opens_one_computer_once() {
        let (o, public) = owner("owner");
        let boss = app(&o, "boss", &public);
        // The owner needs no key.
        assert!(boss.active() && boss.status().unwrap().owner);

        let (a, b) = (Folder::new("a"), Folder::new("b"));
        let (one, two) = (app(&a, "one", &public), app(&b, "two", &public));
        let code = one.status().unwrap().code.unwrap();
        assert_ne!(code, two.status().unwrap().code.unwrap());
        assert!(!one.allows("orgs_list") && one.allows("activate"));

        let typed = format!(" {} ", code.to_lowercase().replace('-', " "));
        let key = boss.issue("Ann", &typed, None).unwrap()[0].key.clone();
        assert!(two.activate(&key).is_err() && !two.active());
        assert!(one.activate("nonsense").is_err() && !one.active());
        assert!(one.activate(&format!("{key}\n")).unwrap().active);
        assert!(one.allows("orgs_list"));
        assert!(app(&a, "one", &public).active(), "after a restart");

        // The whole settings folder on another computer opens nothing.
        assert!(!app(&a, "two", &public).active());
        // Nor does the used key, once the activation is gone.
        std::fs::remove_file(a.0.join("activation.json")).unwrap();
        let again = app(&a, "one", &public);
        assert_ne!(again.status().unwrap().code.unwrap(), code);
        assert!(again.activate(&key).is_err() && !again.active());
    }

    #[test]
    fn only_the_owners_key_makes_keys() {
        let (o, public) = owner("real");
        let (fake, _) = owner("fake");
        let boss = app(&o, "boss", &public);
        let a = Folder::new("c");
        let one = app(&a, "one", &public);
        let code = one.status().unwrap().code.unwrap();
        assert!(one.issue("Me", &code, None).is_err());
        let other = app(&fake, "x", &public);
        assert!(!other.active() && other.issue("Me", &code, None).is_err());

        let first = code.chars().next().unwrap();
        let typo = code.replacen(first, if first == '2' { "3" } else { "2" }, 1);
        assert!(boss.issue("Ann", &typo, None).is_err());
        assert!(boss.issue(" ", &code, None).is_err());
        assert_eq!(boss.issue("Ann", &code, None).unwrap().len(), 1);
        let again = boss.issue("Bob", &code, Some("2027-02-01")).unwrap();
        assert!(again.len() == 1 && again[0].name == "Bob", "one key a code");
        for bad in ["", "2027-02-30", "2027-2-1", "2027-01-09"] {
            assert!(boss.issue("Ann", &code, Some(bad)).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_key_stops_after_its_last_day() {
        let (o, public) = owner("ends");
        let boss = app(&o, "boss", &public);
        let a = Folder::new("e");
        let one = app(&a, "one", &public);
        let code = one.status().unwrap().code.unwrap();
        let key = boss.issue("Ann", &code, Some("2027-01-31")).unwrap()[0]
            .key
            .clone();

        // The day is signed, so it can't be changed or taken off.
        assert!(one
            .activate(&key.replace("2027-01-31", "2099-01-31"))
            .is_err());
        assert!(one.activate(key.split_once('.').unwrap().1).is_err());
        let late = on(&a, "one", &public, || "2027-02-01".into());
        assert!(late.activate(&key).is_err(), "never used, and over");

        let now = one.activate(&key).unwrap();
        assert_eq!(now.expires.as_deref(), Some("2027-01-31"));
        assert!(on(&a, "one", &public, || "2027-01-31".into()).active());

        // Over while it's open, and at the next start, also with the clock set back.
        let late = on(&a, "one", &public, || "2027-02-01".into());
        assert!(!late.allows("orgs_list"));
        assert!(!app(&a, "one", &public).active());
        let ended = late.status().unwrap();
        assert_eq!(ended.expired.as_deref(), Some("2027-01-31"));
        assert_ne!(ended.code.as_ref(), Some(&code));
        assert!(late.activate(&key).is_err() && !app(&a, "one", &public).active());
        let next = boss.issue("Ann", &ended.code.unwrap(), None).unwrap();
        assert!(
            app(&a, "one", &public)
                .activate(&next[0].key)
                .unwrap()
                .active
        );
    }

    #[test]
    fn a_computer_without_an_id_cant_be_activated() {
        let (_o, public) = owner("noid");
        let a = Folder::new("d");
        assert!(app(&a, "", &public).status().is_err());
    }

    #[test]
    fn this_build_has_a_public_key_and_this_computer_an_id() {
        let public = B64.decode(include_str!("activation.pub").trim()).unwrap();
        assert_eq!(public.len(), 32);
        assert!(!device_id().is_empty());
    }
}
