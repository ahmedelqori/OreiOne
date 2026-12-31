//! Record ids written into a component: an email template, a queue or a sender
//! in a flow or in code. It deploys fine and fails in the other org, which has no
//! record with that id. Nothing here reads or changes an org.

/// Same alphabet as `idSuffix` in src/lib/record-view.ts.
const SUFFIX: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ012345";
/// Ids named in one warning.
const NAMED: usize = 3;

/// What an id's first three characters say it is.
const KINDS: &[(&str, &str)] = &[
    ("001", "an account"),
    ("003", "a contact"),
    ("005", "a user"),
    ("00D", "the org’s own ID"),
    ("00E", "a role"),
    ("00G", "a queue or group"),
    ("00O", "a report"),
    ("00X", "an email template"),
    ("00e", "a profile"),
    ("00l", "a folder"),
    ("012", "a record type"),
    ("015", "a document"),
    ("01Z", "a dashboard"),
    ("069", "a file"),
    ("0D2", "an org-wide email address"),
    ("0PS", "a permission set"),
    ("0Xl", "a communication subscription"),
    ("0eB", "a communication subscription channel"),
    ("300", "a flow"),
    ("301", "a flow version"),
];

fn kind(id: &str) -> Option<&'static str> {
    KINDS.iter().find(|(p, _)| id.starts_with(p)).map(|k| k.1)
}

/// Not a placeholder like `000000000000000AAA` or `005000000000000AAA`, and with
/// a digit, as every real id has: a word never counts.
fn real(v: &str) -> bool {
    !v.starts_with("000")
        && v.bytes().all(|c| c.is_ascii_alphanumeric())
        && v.bytes().any(|c| c.is_ascii_digit())
        && v.get(3..15).is_some_and(|n| n.bytes().any(|c| c != b'0'))
}

/// An 18-character id whose last three match its first fifteen (`isCheckedId`).
fn checked(v: &str) -> bool {
    v.len() == 18
        && real(v)
        && v.as_bytes()[..15]
            .chunks(5)
            .zip(&v.as_bytes()[15..])
            .all(|(five, check)| {
                let n = (0..5).fold(0, |n, i| n | usize::from(five[i].is_ascii_uppercase()) << i);
                SUFFIX[n] == *check
            })
}

/// `text` without what's between `open` and `close`. One that never closes is
/// only text, like a piece of HTML in code: what follows still counts.
fn without(text: &str, open: &str, close: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some((before, after)) = rest.split_once(open) {
        let Some((_, next)) = after.split_once(close) else {
            break;
        };
        out.push_str(before);
        out.push(' ');
        rest = next;
    }
    out.push_str(rest);
    out
}

/// Code without its `//` and `/* */` comments; the ones inside quotes stay.
fn uncommented(code: &str) -> String {
    let mut out = String::new();
    let mut chars = code.chars().peekable();
    let mut quote = None;
    while let Some(c) = chars.next() {
        match (quote, c, chars.peek()) {
            (Some(_), '\\', _) => {
                out.push(c);
                out.extend(chars.next());
                continue;
            }
            (Some(q), _, _) if c == q || (c == '\n' && q != '`') => quote = None,
            (None, '\'' | '"' | '`', _) => quote = Some(c),
            (None, '/', Some('/')) => {
                while chars.next_if(|c| *c != '\n').is_some() {}
                continue;
            }
            (None, '/', Some('*')) => {
                chars.next();
                let mut last = ' ';
                for c in chars.by_ref() {
                    if last == '*' && c == '/' {
                        break;
                    }
                    last = c;
                }
                out.push(' ');
                continue;
            }
            _ => {}
        }
        out.push(c);
    }
    out
}

/// A test class's ids are made up, unless it reads the org's own records.
fn made_up(text: &str) -> bool {
    let t: String = text.to_ascii_lowercase().split_whitespace().collect();
    let test = t.find("@istest");
    test.is_some_and(|at| t.find("class").is_some_and(|c| at < c)) && !t.contains("seealldata=true")
}

/// The record ids in one component's files, each once, in the order written.
fn written(component: &str, text: &str) -> Vec<String> {
    let mut text = without(text, "<description>", "</description>");
    // Apex has no such comments, only strings that hold HTML.
    if !matches!(component, "ApexClass" | "ApexTrigger") {
        text = without(&text, "<!--", "-->");
    }
    if matches!(
        component,
        "ApexClass" | "ApexTrigger" | "LightningComponentBundle" | "AuraDefinitionBundle"
    ) {
        text = uncommented(&text);
    }
    if component == "ApexClass" && made_up(&text) {
        return Vec::new();
    }
    let mut out: Vec<(usize, &str)> = Vec::new();
    // Whole words only: 18 characters inside a longer name or hash don't count.
    let part = |c: char| c.is_alphanumeric() || c == '_' || c == '-';
    let mut at = 0;
    for word in text.split(|c| !part(c)) {
        // In an encoded link, %2F and the like run into the id.
        let code = match word.len().checked_sub(18) {
            Some(n) if n > 0 && text[..at].ends_with('%') => word
                .get(..n)
                .filter(|x| x.bytes().all(|c| c.is_ascii_hexdigit())),
            _ => None,
        };
        let from = code.map_or(0, str::len);
        if checked(&word[from..]) {
            out.push((at + from, &word[from..]));
        }
        at += word.len()
            + text[at + word.len()..]
                .chars()
                .next()
                .map_or(0, char::len_utf8);
    }
    // 15 characters count only as the whole value of an element that holds one,
    // and only for a kind known here: `PendingApproval` has 15 letters too.
    for (open, close) in [
        ("<stringValue>", "</stringValue>"),
        ("<value xsi:type=\"xsd:string\">", "</value>"),
        ("<value>", "</value>"),
    ] {
        for (i, _) in text.match_indices(open) {
            let from = i + open.len();
            let Some(v) = text[from..].split_once(close).map(|x| x.0) else {
                continue;
            };
            if v.len() == 15 && real(v) && kind(v).is_some() {
                out.push((from, v));
            }
        }
    }
    out.sort_unstable();
    let mut ids: Vec<String> = Vec::new();
    for (_, id) in out {
        if !ids.iter().any(|x| x[..15] == id[..15]) {
            ids.push(id.to_owned());
        }
    }
    ids
}

/// The warning for one component, and the ids it's about: those the target's
/// version doesn't already have.
pub fn warning(
    component: &str,
    source: &str,
    target: Option<&str>,
) -> Option<(String, Vec<String>)> {
    let mut ids = written(component, source);
    ids.retain(|id| !target.is_some_and(|t| t.contains(&id[..15])));
    if ids.is_empty() {
        return None;
    }
    let named: Vec<String> = ids
        .iter()
        .take(NAMED)
        .map(|id| format!("{}, {id}", kind(id).unwrap_or("a record")))
        .collect();
    let more = match ids.len().saturating_sub(NAMED) {
        0 => String::new(),
        n => format!(", and {n} more"),
    };
    let (has, those) = if ids.len() == 1 {
        ("an ID", "That record")
    } else {
        ("record IDs", "Those records")
    };
    Some((
        format!(
            "It has {has} written in it: {}{more}. {those} may not exist in the target.",
            named.join("; ")
        ),
        ids,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEMPLATE: &str = "00X5g000001AbCdEAK";

    fn flow(value: &str) -> String {
        format!("<Flow><actionCalls><inputParameters><name>emailTemplateId</name><value><stringValue>{value}</stringValue></value></inputParameters></actionCalls></Flow>")
    }

    #[test]
    fn checks_the_suffix_like_the_window_does() {
        assert!(checked("00130000004Ns1JAAS"));
        assert!(checked(TEMPLATE));
        assert!(!checked("00130000004Ns1JAAA"));
        assert!(!checked("00130000004Ns1J"));
        assert!(!checked("000000000000000AAA"));
        assert!(!checked("005000000000000AAA"));
        assert!(!checked("abcdefghijklmnoAAA"));
        assert!(!checked("é0130000004Ns1AAS"));
    }

    #[test]
    fn warns_about_an_id_the_target_does_not_have() {
        let (text, ids) = warning("Flow", &flow(TEMPLATE), Some(&flow("x"))).unwrap();
        assert_eq!(text, format!("It has an ID written in it: an email template, {TEMPLATE}. That record may not exist in the target."));
        assert_eq!(ids, [TEMPLATE]);
        assert!(warning("Flow", &flow(TEMPLATE), None).is_some());
        // Already there, in either length.
        assert!(warning("Flow", &flow(TEMPLATE), Some(&flow(&TEMPLATE[..15]))).is_none());
    }

    #[test]
    fn takes_15_characters_only_from_a_value() {
        assert_eq!(
            written("Flow", &flow("0055j000001AbCd")),
            ["0055j000001AbCd"]
        );
        let custom = "<value xsi:type=\"xsd:string\">00G5g000001AbCd</value>";
        assert_eq!(written("CustomMetadata", custom), ["00G5g000001AbCd"]);
        for x in ["PendingApproval", "000000000000000", "Version2Release"] {
            assert!(written("Flow", &flow(x)).is_empty(), "{x}");
        }
        assert!(written("Layout", "<masterLabel>00h5j000001AbCd</masterLabel>").is_empty());
        assert!(written("ApexClass", "String s = '0055j000001AbCd';").is_empty());
    }

    #[test]
    fn leaves_out_what_only_looks_like_one() {
        for text in [
            format!("x{TEMPLATE} {TEMPLATE}y my_{TEMPLATE} {TEMPLATE}__c a-{TEMPLATE}"),
            format!("<!-- {TEMPLATE} --><description>was {TEMPLATE}</description>"),
            "9f8a7b6c5d4e3f2a1b 000000000000000AAA".into(),
        ] {
            assert!(written("Flow", &text).is_empty(), "{text}");
        }
        let code =
            format!("// {TEMPLATE}\n/* old: {TEMPLATE} */\nString u = 'https://x.example'; ");
        assert!(written("ApexClass", &code).is_empty());
        let test = format!("@IsTest\nclass T {{ Id a = '{TEMPLATE}'; }}");
        assert!(written("ApexClass", &test).is_empty());
        let reads = test.replace("@IsTest", "@IsTest(SeeAllData = true)");
        assert_eq!(written("ApexClass", &reads), [TEMPLATE]);
    }

    #[test]
    fn finds_them_in_code_and_in_links() {
        let code = format!("String u = 'https://x.example/img?id={TEMPLATE}&v=1'; // note");
        assert_eq!(written("ApexClass", &code), [TEMPLATE]);
        assert_eq!(written("Flow", &format!("é “{TEMPLATE}”")), [TEMPLATE]);
    }

    #[test]
    fn finds_them_in_an_encoded_link_and_after_an_open_comment() {
        for link in ["%2F", "%252F", "x%3D"] {
            let text = flow(&format!("https://x.example/a?retURL={link}{TEMPLATE}%26b"));
            assert_eq!(written("Flow", &text), [TEMPLATE], "{link}");
        }
        assert!(written("Flow", &flow(&format!("%2Fxy{TEMPLATE}"))).is_empty());
        let code = format!("String a = '<!--'; Id b = '{TEMPLATE}'; String c = '-->';");
        assert_eq!(written("ApexClass", &code), [TEMPLATE]);
        let js = format!("const a = '<!--'; const b = '{TEMPLATE}';");
        assert_eq!(written("LightningComponentBundle", &js), [TEMPLATE]);
    }

    #[test]
    fn names_three_and_counts_the_rest() {
        let ids = [
            TEMPLATE,
            "00130000004Ns1JAAS",
            "0055j000001AbCd",
            "00G5g000001AbCd",
            "0D25g000000AbCd",
        ];
        let text: String = ids.iter().map(|i| flow(i)).collect();
        let (text, all) = warning("Flow", &text, None).unwrap();
        assert_eq!(all, ids);
        assert!(text.starts_with("It has record IDs written in it: an email template, 00X5g000001AbCdEAK; an account, "), "{text}");
        assert!(
            text.ends_with(
                "0055j000001AbCd, and 2 more. Those records may not exist in the target."
            ),
            "{text}"
        );
    }
}
