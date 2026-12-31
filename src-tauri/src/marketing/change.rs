//! What can change something in Marketing Cloud, behind one gate: `may_change`.
//!
//! An account can only be changed after the person switched that on for it, and it's off
//! for every new sign-in. Each change then needs their yes to a question that names the
//! account and its business unit. Only a `Change` can send a request that changes
//! something, and only the gate makes one. Each command builds its own request from
//! checked values and does one thing: the window never sends a path.

use super::*;

/// What a yes says: the account and the business unit its question named.
fn yes_for(sign: &SignIn) -> R<String> {
    let mid = sign.mid.ok_or_else(|| {
        invalid(format!(
            "OreiOne doesn't know which business unit {} is, so it can't change anything there. Switch changes on again, with its MID.",
            sign.name
        ))
    })?;
    Ok(format!("{} {mid}", sign.name))
}

/// A sign-in that may change things. Each command asks for its own.
pub(super) struct Change(Door);

/// The one way to change something: the account has changes switched on, and `yes` is the
/// answer to a question about this account in this business unit.
pub(super) fn may_change(account: &str, yes: &str) -> R<Change> {
    allowed(Door::open(account)?, yes)
}

pub(super) fn allowed(door: Door, yes: &str) -> R<Change> {
    let sign = &door.sign;
    if !sign.changes {
        return Err(invalid(format!(
            "OreiOne may not change anything in {}. Switch on “This app may change things in this account” first.",
            sign.name
        )));
    }
    if yes != yes_for(sign)? {
        return Err(invalid(format!(
            "Nothing was changed: that yes wasn't for {} in the business unit it works in now. Look again, then answer the question once more.",
            sign.name
        )));
    }
    Ok(Change(door))
}

impl Change {
    /// The same sign-in, to look things up.
    pub(super) fn door(&self) -> &Door {
        &self.0
    }

    /// Sends a request that changes something, once. `None` means that no answer came: it
    /// may have been done or not. Look up what became of it, and never send it again
    /// without knowing.
    pub(super) async fn send(&self, area: Area, request: Request) -> R<Option<Reply>> {
        let door = &self.0;
        let mut now = door.session(None).await?;
        let mut got = match ask(&door.rest, &now.token, request.clone()).await {
            Err(SfError::Network { .. }) => return Ok(None),
            got => got?,
        };
        // A token that's over is refused before anything is done, so this one can go again.
        if got.status == 401 {
            now = door.session(Some(&now)).await?;
            got = match ask(&door.rest, &now.token, request).await {
                Err(SfError::Network { .. }) => return Ok(None),
                got => got?,
            };
        }
        match got.status {
            0..=299 => Ok(Some(got)),
            // Something on the way gave up waiting. Marketing Cloud may still have done it.
            408 | 502..=504 => Ok(None),
            status => {
                let got = got.json();
                let mut why = why(&got).to_string();
                if status >= 500 {
                    why += " It may have been done all the same: look before you try again.";
                }
                Err(door.refused(area, &now, status, &why))
            }
        }
    }
}

/// What SOAP says became of one thing.
#[derive(Debug, PartialEq)]
pub(super) struct Told {
    /// What came back about the thing itself, as XML.
    pub(super) result: String,
}

impl Change {
    /// The same as `send`, for what only SOAP can do. `action` is `Create`, `Update`,
    /// `Delete` or `Perform`, and `inside` the whole request, built from checked values.
    /// `None` means that no answer came.
    pub(super) async fn soap(&self, area: Area, action: &str, inside: &str) -> R<Option<Told>> {
        let door = &self.0;
        let request = |token: &str| {
            Request {
            method: "POST".into(),
            path: "/Service.asmx".into(),
            headers: vec![
                ("Content-Type".into(), "text/xml; charset=utf-8".into()),
                ("SOAPAction".into(), action.into()),
            ],
            body: Some(format!(
                "<?xml version=\"1.0\" encoding=\"utf-8\"?><s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"><s:Header><fueloauth xmlns=\"http://exacttarget.com\">{}</fueloauth></s:Header><s:Body>{inside}</s:Body></s:Envelope>",
                escape_xml(token)
            ).into_bytes()),
        }
        };
        let mut now = door.session(None).await?;
        let mut again = true;
        loop {
            let got = match ask(&door.soap, "", request(&now.token)).await {
                Err(SfError::Network { .. }) => return Ok(None),
                got => got?,
            };
            if matches!(got.status, 408 | 502..=504) {
                return Ok(None);
            }
            let xml = String::from_utf8_lossy(&got.body).into_owned();
            match told(&xml) {
                Ok(t) if got.status < 300 => return Ok(Some(t)),
                // A token that's over is refused before anything is done. Any other fault
                // may have come halfway, so that one isn't sent again.
                Err((true, _)) if again => {
                    again = false;
                    now = door.session(Some(&now)).await?;
                }
                Err((_, why)) => return Err(door.refused(area, &now, got.status, &why)),
                Ok(_) => return Err(door.refused(area, &now, got.status, "")),
            }
        }
    }
}

/// What a changing request came to. An error says whether it was the token, and why.
fn told(xml: &str) -> Result<Told, (bool, String)> {
    let body = child(xml, "Envelope")
        .and_then(|e| child(e, "Body"))
        .ok_or_else(|| (false, "The answer isn't one OreiOne can read. It may have been done all the same: look before you try again.".to_owned()))?;
    if let Some(fault) = child(body, "Fault") {
        let why = unescape_xml(child(fault, "faultstring").unwrap_or(""));
        let token = [
            "token expired",
            "login failed",
            "invalid token",
            "security token",
        ]
        .iter()
        .any(|t| why.to_ascii_lowercase().contains(t));
        return Err((token, why));
    }
    let all = children(body);
    let answer = children(all.first().map_or("", |(_, v)| v));
    let results = answer
        .iter()
        .find(|(n, _)| *n == "Results")
        .map_or("", |(_, v)| v);
    // A Perform puts each thing in a Result of its own.
    let result = child(results, "Result").unwrap_or(results);
    let of = |name: &str| unescape_xml(child(result, name).unwrap_or("").trim());
    let overall = answer
        .iter()
        .find(|(n, _)| *n == "OverallStatus")
        .map_or("", |(_, v)| v.trim());
    if of("StatusCode") == "OK" {
        return Ok(Told {
            result: result.to_owned(),
        });
    }
    let why = [of("StatusMessage"), unescape_xml(overall)]
        .into_iter()
        .find(|s| !s.is_empty())
        .unwrap_or_default();
    Err((false, why))
}

/// Switches changes on or off for an account. On needs the number of its business unit,
/// because every question names it, and a sign-in there that works.
#[tauri::command]
pub async fn marketing_allow_changes(account: String, on: bool, mid: String) -> R<Vec<Account>> {
    let door = switched(Door::open(&account)?.sign, on, &mid)?;
    if on {
        door.sign_in().await?;
    }
    let sign = door.sign;
    let mut all = keychain::read()?;
    match all
        .iter_mut()
        .find(|s| s.name == sign.name && s.id == sign.id)
    {
        Some(s) => *s = sign,
        None => return Err(invalid("That sign-in isn't there anymore.")),
    }
    keychain::write(&all)?;
    Ok(all.iter().map(Account::from).collect())
}

fn switched(mut sign: SignIn, on: bool, mid: &str) -> R<Door> {
    if on && sign.mid.is_none() {
        sign.mid = check_mid(mid)?;
        if sign.mid.is_none() {
            return Err(invalid(
                "Type the business unit's MID: every question before a change names it. It's in Marketing Cloud's Setup, under Business Units.",
            ));
        }
    }
    sign.changes = on;
    Ok(Door::new(sign))
}

#[cfg(test)]
pub(super) mod tests {
    use super::super::tests::{message, token, Pretend, ALL};
    use super::*;

    const WRITE_JOURNEY: Area = Area {
        what: "journeys",
        scope: "journeys_write",
        tick: "Journeys",
    };

    fn sign(p: &Pretend, changes: bool, mid: Option<u64>) -> Door {
        let mut door = p.door.clone();
        door.sign.changes = changes;
        door.sign.mid = mid;
        door
    }
    /// The gate, open for the pretend Marketing Cloud. The tests of the changes use it too.
    pub(in super::super) fn change(p: &Pretend) -> Change {
        allowed(sign(p, true, Some(510001234)), "Acme 510001234").unwrap()
    }
    fn body(text: &str) -> Request {
        post(
            "/interaction/v1/interactions".into(),
            &json!({ "name": text }),
        )
    }
    fn writes(p: &Pretend) -> usize {
        p.seen().iter().filter(|r| !r.contains("/v2/token")).count()
    }

    #[test]
    fn nothing_changes_until_it_was_switched_on_and_answered_yes() {
        let p = Pretend::new(|_, _| (500, String::new()));
        let mid = Some(510001234);
        let no = |changes, mid, yes: &str| {
            message(allowed(sign(&p, changes, mid), yes).err().expect(yes))
        };
        assert!(no(false, mid, "Acme 510001234").contains("Switch on"));
        // Without a yes, or with one to another business unit or account.
        for yes in ["", "yes", "Acme", "Acme 510009999", "Acme Outlet 510001234"] {
            assert!(no(true, mid, yes).contains("Nothing was changed"), "{yes}");
        }
        // A business unit without a number can't be named in a question.
        assert!(no(true, None, "Acme ").contains("which business unit"));
        assert!(allowed(sign(&p, true, mid), "Acme 510001234").is_ok());
        assert!(p.seen().is_empty());
    }

    #[test]
    fn a_sign_in_starts_without_changes() {
        // As kept by a version of OreiOne that only read.
        let old: SignIn = serde_json::from_str(
            r#"{"name":"Acme","subdomain":"mc-acme","id":"i","secret":"s","mid":510001234}"#,
        )
        .unwrap();
        assert!(!old.changes);
        assert_eq!(
            serde_json::to_value(Account::from(&old)).unwrap(),
            json!({ "name": "Acme", "subdomain": "mc-acme", "mid": 510001234, "changes": false })
        );
    }

    #[test]
    fn switching_on_needs_the_business_units_number() {
        let p = Pretend::new(|_, _| (500, String::new()));
        let of = |mid| sign(&p, false, mid).sign;
        assert!(switched(of(None), true, " ").is_err());
        assert!(switched(of(None), true, "retail").is_err());
        let on = switched(of(None), true, "510007777").unwrap().sign;
        assert!(on.changes && on.mid == Some(510007777));
        // The number it was signed in with stays.
        let on = switched(of(Some(1)), true, "2").unwrap().sign;
        assert!(on.changes && on.mid == Some(1));
        let off = switched(on, false, "").unwrap().sign;
        assert!(!off.changes && off.mid == Some(1));
    }

    #[tokio::test]
    async fn a_change_is_sent_once_when_no_answer_comes() {
        // Status 0: the pretend Marketing Cloud hangs up without an answer.
        for status in [0, 408, 502, 503, 504] {
            let p = Pretend::new(move |r, _| {
                if r.contains("/v2/token") {
                    token("t", ALL)
                } else {
                    (status, String::new())
                }
            });
            let got = change(&p).send(WRITE_JOURNEY, body("x")).await.unwrap();
            assert!(got.is_none(), "{status}");
            assert_eq!(writes(&p), 1, "{status}");
        }
    }

    #[tokio::test]
    async fn a_token_that_is_over_is_the_only_reason_to_send_again() {
        let p = Pretend::new(|r, nth| {
            if r.contains("/v2/token") {
                return token(if nth == 0 { "old" } else { "new" }, ALL);
            }
            if r.contains("Bearer old") {
                return (401, r#"{"message":"Not Authorized"}"#.into());
            }
            (200, r#"{"version":5}"#.into())
        });
        let got = change(&p).send(WRITE_JOURNEY, body("x")).await.unwrap();
        assert_eq!(got.unwrap().json()["version"], 5);
        assert_eq!(writes(&p), 2);
    }

    #[tokio::test]
    async fn says_which_box_to_tick_to_change_something() {
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                token("t0ken", "journeys_read")
            } else {
                (403, r#"{"message":"Insufficient Privileges"}"#.into())
            }
        });
        let why = message(
            change(&p)
                .send(WRITE_JOURNEY, body("x"))
                .await
                .err()
                .unwrap(),
        );
        assert!(why.contains("may not change journeys"), "{why}");
        assert!(why.contains("tick Write under Journeys"), "{why}");
        assert_eq!(writes(&p), 1);
        // What Marketing Cloud says about a refusal is passed on.
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                token("t0ken", "journeys_write")
            } else {
                (
                    400,
                    r#"{"message":"Another user recently modified this journey","errorcode":30000}"#
                        .into(),
                )
            }
        });
        let why = message(
            change(&p)
                .send(WRITE_JOURNEY, body("x"))
                .await
                .err()
                .unwrap(),
        );
        assert!(why.contains("Another user recently modified"), "{why}");
        assert!(!why.contains("all the same"), "{why}");
        assert_eq!(writes(&p), 1);
        // It broke halfway: nobody knows whether it was done.
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                token("t0ken", "journeys_write")
            } else {
                (500, r#"{"message":"An unexpected error occurred."}"#.into())
            }
        });
        let why = message(
            change(&p)
                .send(WRITE_JOURNEY, body("x"))
                .await
                .err()
                .unwrap(),
        );
        assert!(
            why.contains("unexpected error occurred. It may have been done"),
            "{why}"
        );
        assert_eq!(writes(&p), 1);
    }

    pub(in super::super) fn soap_said(inside: &str) -> (u16, String) {
        (200, format!("<?xml version=\"1.0\"?><soap:Envelope xmlns:soap=\"x\"><soap:Body>{inside}</soap:Body></soap:Envelope>"))
    }
    const TABLES: Area = Area {
        what: "data extensions",
        scope: "data_extensions_write",
        tick: "Data Extensions",
    };

    #[tokio::test]
    async fn soap_changes_keep_to_the_same_rules() {
        // No answer: once, and nobody knows.
        for status in [0, 408, 502, 503, 504] {
            let p = Pretend::new(move |r, _| {
                if r.contains("/v2/token") {
                    token("t", ALL)
                } else {
                    (status, String::new())
                }
            });
            let got = change(&p).soap(TABLES, "Create", "<x/>").await.unwrap();
            assert!(got.is_none() && writes(&p) == 1, "{status}");
        }
        // A token that's over goes again, once.
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                return token("t", ALL);
            }
            (
                500,
                soap_said("<soap:Fault><faultstring>Token Expired</faultstring></soap:Fault>").1,
            )
        });
        assert!(change(&p).soap(TABLES, "Create", "<x/>").await.is_err());
        assert_eq!(writes(&p), 2);
        // Any other fault doesn't.
        let p = Pretend::new(|r, _| {
            if r.contains("/v2/token") {
                return token("t0ken", ALL);
            }
            (
                500,
                soap_said(
                    "<soap:Fault><faultstring>Object reference not set</faultstring></soap:Fault>",
                )
                .1,
            )
        });
        let why = message(change(&p).soap(TABLES, "Create", "<x/>").await.unwrap_err());
        assert!(why.contains("Object reference") && writes(&p) == 1, "{why}");
    }

    #[test]
    fn reads_what_soap_says_became_of_it() {
        let made = |s: &str| told(&soap_said(s).1);
        let ok = made("<CreateResponse><Results><StatusCode>OK</StatusCode><StatusMessage>Data Extension created.</StatusMessage></Results><OverallStatus>OK</OverallStatus></CreateResponse>");
        assert!(ok.unwrap().result.contains("created"));
        let no = made("<CreateResponse><Results><StatusCode>Error</StatusCode><StatusMessage>Name isn&apos;t free</StatusMessage></Results><OverallStatus>Error</OverallStatus></CreateResponse>");
        assert_eq!(no.unwrap_err(), (false, "Name isn't free".into()));
        let ran = made("<PerformResponseMsg><Results><Result><StatusCode>OK</StatusCode><Task><ID>a1</ID></Task></Result></Results><OverallStatus>OK</OverallStatus></PerformResponseMsg>");
        assert!(ran.unwrap().result.contains("<ID>a1</ID>"));
        assert!(!told("<html>busy</html>").unwrap_err().0);
    }
}
