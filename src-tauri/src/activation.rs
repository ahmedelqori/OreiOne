//! Activation: the app does nothing until its owner gave this computer a key.
//!
//! The app shows a code made from this computer's Id and a random number. The
//! owner signs that code with a private key only they have; the signature is
//! the activation key. The app checks it with the public half, without a server.
//! So a key works on one computer, for one code. The random number goes with the
//! activation: when that's gone, there's a new code, and the old key is used up.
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
}

/// A key the owner gave out.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Issued {
    name: String,
    code: String,
    key: String,
    /// When, in RFC 3339.
    at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Status {
    active: bool,
    /// What to send the owner, while it isn't active.
    code: Option<String>,
    /// Whether this computer can make keys.
    owner: bool,
}

pub struct Activation {
    dir: PathBuf,
    device: String,
    public: Vec<u8>,
    active: Mutex<bool>,
}

impl Activation {
    pub fn load(dir: &Path) -> Self {
        let public = B64.decode(include_str!("activation.pub").trim());
        Self::new(dir, device_id(), public.unwrap_or_default())
    }

    fn new(dir: &Path, device: String, public: Vec<u8>) -> Self {
        let it = Activation {
            dir: dir.to_owned(),
            device,
            public,
            active: Mutex::new(false),
        };
        let saved = it.saved();
        let active = it.owner().is_some()
            || saved
                .key
                .is_some_and(|k| it.check(&it.code(&saved.random), &k));
        if let Ok(mut now) = it.active.lock() {
            *now = active;
        }
        it
    }

    pub fn active(&self) -> bool {
        self.active.lock().is_ok_and(|a| *a)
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

    fn check(&self, code: &str, key: &str) -> bool {
        // Without an Id, every such computer would have the same one.
        !self.device.is_empty()
            && B64_URL.decode(key).is_ok_and(|signature| {
                let public = UnparsedPublicKey::new(&ED25519, &self.public);
                public.verify(signed(code).as_bytes(), &signature).is_ok()
            })
    }

    /// The owner's private key, when it's on this computer and is the right one.
    fn owner(&self) -> Option<Ed25519KeyPair> {
        let text = Zeroizing::new(std::fs::read_to_string(self.dir.join(OWNER)).ok()?);
        let der = Zeroizing::new(B64.decode(text.trim()).ok()?);
        let pair = Ed25519KeyPair::from_pkcs8_maybe_unchecked(&der).ok()?;
        (pair.public_key().as_ref() == self.public).then_some(pair)
    }

    fn status(&self) -> R<Status> {
        let active = self.active();
        let mut code = None;
        if !active {
            if self.device.is_empty() {
                return Err(invalid(
                    "mdivo-sf couldn't read this computer's ID, so it can't be activated here.",
                ));
            }
            let mut saved = self.saved();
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
        })
    }

    fn activate(&self, key: &str) -> R<Status> {
        let key: String = key.split_whitespace().collect();
        let mut saved = self.saved();
        if saved.random.is_empty() || !self.check(&self.code(&saved.random), &key) {
            return Err(invalid("This key isn't for this code. A key works once, on the computer whose code it was made for. Send the code above to get a new one."));
        }
        saved.key = Some(key);
        write(&self.file(), &saved)?;
        *self.active.lock().map_err(join_err)? = true;
        self.status()
    }

    fn issued(&self) -> Vec<Issued> {
        read(&self.dir.join("activation-issued.json"))
    }

    fn issue(&self, name: &str, code: &str) -> R<Vec<Issued>> {
        let pair = self
            .owner()
            .ok_or_else(|| invalid("Only the owner of mdivo-sf can make keys."))?;
        let name: String = name.trim().chars().take(80).collect();
        if name.is_empty() {
            return Err(invalid("Say who the key is for."));
        }
        let code = read_code(code)
            .ok_or_else(|| invalid("That isn't a whole code. Copy it again from their screen."))?;
        let mut all = self.issued();
        if let Some(i) = all.iter().find(|i| i.code == grouped(&code)) {
            return Err(invalid(format!(
                "You made a key for this code already, for {}. It's in the list.",
                i.name
            )));
        }
        let key = B64_URL.encode(pair.sign(signed(&code).as_bytes()));
        all.insert(
            0,
            Issued {
                name,
                code: grouped(&code),
                key,
                at: chrono::Utc::now().to_rfc3339(),
            },
        );
        write(&self.dir.join("activation-issued.json"), &all)?;
        Ok(all)
    }
}

/// What the owner signs. It says what it's for, so it can't be taken for anything else.
fn signed(code: &str) -> String {
    format!("mdivo-sf activation 1\n{code}")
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
pub fn activation_issue(it: State<'_, Activation>, name: String, code: String) -> R<Vec<Issued>> {
    it.issue(&name, &code)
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
        Activation::new(&folder.0, device.into(), public.to_vec())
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
        let key = boss.issue("Ann", &typed).unwrap()[0].key.clone();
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
        assert!(one.issue("Me", &code).is_err());
        let other = app(&fake, "x", &public);
        assert!(!other.active() && other.issue("Me", &code).is_err());

        let first = code.chars().next().unwrap();
        let typo = code.replacen(first, if first == '2' { "3" } else { "2" }, 1);
        assert!(boss.issue("Ann", &typo).is_err());
        assert!(boss.issue(" ", &code).is_err());
        assert_eq!(boss.issue("Ann", &code).unwrap().len(), 1);
        assert!(boss.issue("Bob", &code).is_err(), "one key a code");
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
