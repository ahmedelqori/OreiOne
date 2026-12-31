//! What a mail domain's DNS says about sending from it: SPF, DMARC and the DKIM keys.
//! Asked with the computer's own `dig`, of the DNS server the computer always uses, for
//! domains an org or account sends from. macOS only: elsewhere every answer is "not known".

use crate::commands::{join_err, R};
use crate::sf::SfError;
use serde::Serialize;

#[derive(Serialize, Debug)]
pub struct MailRecords {
    domain: String,
    /// `None`: the question failed. An empty list: there's no such record.
    spf: Option<Vec<String>>,
    dmarc: Option<Vec<String>>,
    dkim: Vec<Dkim>,
}
#[derive(Serialize, Debug)]
pub struct Dkim {
    selector: String,
    found: Option<Vec<String>>,
}

/// A name DNS can be asked for, and nothing `dig` would read as an option.
fn check_name(name: &str) -> R<String> {
    let name = name.trim().trim_end_matches('.').to_ascii_lowercase();
    let label = |l: &str| {
        (1..=63).contains(&l.len())
            && !l.starts_with('-')
            && !l.ends_with('-')
            && l.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    };
    if name.len() <= 200 && name.split('.').all(label) {
        return Ok(name);
    }
    Err(SfError::Invalid(format!("“{name}” isn't a domain name.")))
}

#[tauri::command]
pub async fn mail_records(domain: String, selectors: Vec<String>) -> R<MailRecords> {
    let domain = check_name(&domain)?;
    if !domain.contains('.') {
        return Err(SfError::Invalid(format!("“{domain}” isn't a domain name.")));
    }
    let mut keys = Vec::new();
    for s in selectors.iter().take(3).filter(|s| !s.trim().is_empty()) {
        keys.push(check_name(s)?);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let only = |found: Option<Vec<String>>, start: &str| {
            found.map(|l| {
                l.into_iter()
                    .filter(|v| v.to_ascii_lowercase().starts_with(start))
                    .collect()
            })
        };
        MailRecords {
            spf: only(txt(&domain), "v=spf1"),
            dmarc: only(txt(&format!("_dmarc.{domain}")), "v=dmarc1"),
            dkim: keys
                .into_iter()
                .map(|selector| Dkim {
                    found: txt(&format!("{selector}._domainkey.{domain}")),
                    selector,
                })
                .collect(),
            domain,
        }
    })
    .await
    .map_err(join_err)
}

fn txt(name: &str) -> Option<Vec<String>> {
    let out = std::process::Command::new("/usr/bin/dig")
        // A person's own .digrc would change what's printed.
        .env_remove("HOME")
        .args([
            "+time=3",
            "+tries=2",
            "+noall",
            "+comments",
            "+answer",
            "-t",
            "TXT",
            "-q",
            name,
        ])
        .output()
        .ok()?;
    read_dig(&String::from_utf8_lossy(&out.stdout))
}

/// `None` unless the DNS server really answered: "no such name" is an answer, a timeout isn't.
fn read_dig(text: &str) -> Option<Vec<String>> {
    let status = text.split("status: ").nth(1)?.split(',').next()?;
    if !matches!(status, "NOERROR" | "NXDOMAIN") {
        return None;
    }
    let record = |line: &str| {
        let (_, value) = line.split_once("\tTXT\t")?;
        Some(pieces(value))
    };
    Some(
        text.lines()
            .filter(|l| !l.starts_with(';'))
            .filter_map(record)
            .collect(),
    )
}

/// `"a" "b"` is one value, `ab`: DNS cuts it at 255 letters.
fn pieces(value: &str) -> String {
    let (mut out, mut inside, mut signs) = (String::new(), false, value.chars());
    while let Some(c) = signs.next() {
        match c {
            '"' => inside = !inside,
            '\\' if inside => out.extend(signs.next()),
            c if inside => out.push(c),
            _ => {}
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asks_only_for_names() {
        assert_eq!(
            check_name(" Mail.Acme.example. ").unwrap(),
            "mail.acme.example"
        );
        assert!(check_name("s1._domainkey.acme.example").is_ok());
        for bad in [
            "",
            "-f/etc/passwd",
            "@8.8.8.8",
            "+trace",
            "a b",
            "acme..example",
            "a;b",
            "é.example",
        ] {
            assert!(check_name(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn reads_an_answer() {
        let head = |s: &str| {
            format!(";; Got answer:\n;; ->>HEADER<<- opcode: QUERY, status: {s}, id: 1\n;; flags: qr rd ra;\n\n")
        };
        let answer = format!("{};; ANSWER SECTION:\nacme.example.\t\t300\tIN\tTXT\t\"v=spf1 include:a.example \" \"-all\"\nacme.example.\t300\tIN\tTXT\t\"a \\\"b\\\"\"\ns.acme.example.\t300\tIN\tCNAME\tb.example.\n", head("NOERROR"));
        assert_eq!(
            read_dig(&answer).unwrap(),
            ["v=spf1 include:a.example -all", "a \"b\""]
        );
        assert_eq!(read_dig(&head("NXDOMAIN")).unwrap(), Vec::<String>::new());
        assert!(read_dig(&head("SERVFAIL")).is_none());
        assert!(read_dig(";; connection timed out; no servers could be reached").is_none());
    }
}
