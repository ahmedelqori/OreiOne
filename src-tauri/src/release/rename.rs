//! The commands behind the Rename a Field page: read the files that name a field,
//! send them back with another name, and rename the field itself.
//!
//! - What's sent is what the org has now with the new text in it. A file that isn't
//!   the one the person saw stops everything before anything is sent.
//! - Each deployment is a release: what was there before is kept, for its undo.
//! - The rename is Salesforce's own (`renameMetadata`): the field keeps its ID and data.

use super::*;
use crate::deploy::{
    check_version, package_dirs, project_root, unescape_xml, with_endings, Ignore,
};
use crate::direct;

/// Files of a project that can name a field.
const TEXT: &[&str] = &[
    "cls",
    "trigger",
    "apex",
    "js",
    "ts",
    "html",
    "page",
    "component",
    "cmp",
    "app",
    "evt",
    "design",
    "email",
    "xml",
    "json",
    "csv",
    "soql",
];
const TOO_BIG: usize = 60 * 1024 * 1024;

fn text_of(p: &Path) -> Option<String> {
    let bytes = read_capped(p).filter(|b| !is_binary(b))?;
    String::from_utf8(bytes).ok()
}

/// These components' files, as the org has them now. It only reads.
#[tauri::command]
pub async fn rename_read(state: State<'_, AppState>, target: String, items: Vec<Item>) -> R<Value> {
    let t = sf::check_target(&target)?;
    let wanted = picked_keys(&items)?;
    let cli = get_sf(&state).await?;
    let work = WorkDir::new("rename")?;
    let version = shared_version(&cli, &t, &t).await;
    let items = items_of(&wanted);
    // Not on Release's cancel switch: a new read there would end this one, and this one a comparison.
    let copy = copy_org(&cli, &work.path().join("p"), &t, &items, &version, &|_| {}).await?;
    let mut files = Vec::new();
    let mut size = 0;
    for (k, paths) in copy.files.iter().filter(|(k, _)| wanted.contains(k)) {
        for p in paths {
            let Some(text) = text_of(&copy.root.join(p)) else {
                continue;
            };
            size += text.len();
            if size > TOO_BIG {
                return Err(bad("These files are too big to read together."));
            }
            files.push(json!({ "type": k.0, "name": k.1, "path": p, "text": text }));
        }
    }
    let gone: Vec<Value> = wanted
        .iter()
        .filter(|k| !copy.files.contains_key(k))
        .map(key_json)
        .collect();
    Ok(json!({ "version": version, "files": files, "missing": gone, "notes": copy.notes }))
}

/// One file with its new text.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Edit {
    #[serde(rename = "type")]
    kind: String,
    name: String,
    path: String,
    text: String,
    /// The text the person saw. None: a field, or a flow's draft, that isn't in the org yet.
    base: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SendInput {
    pub target: String,
    pub version: String,
    pub name: String,
    #[serde(default)]
    pub edits: Vec<Edit>,
    /// The temporary field, once nothing uses it.
    #[serde(default)]
    pub remove: Option<String>,
    pub options: Options,
}

fn key_of(kind: &str, name: &str) -> R<Key> {
    let one = Item {
        kind: kind.to_owned(),
        members: vec![name.to_owned()],
    };
    picked_keys(&[one])?
        .pop_first()
        .ok_or_else(|| bad("Pick at least one component."))
}

/// Puts the edits over a copy of what the org has now.
fn edited(now: &OrgCopy, root: PathBuf, edits: &[Edit]) -> R<OrgCopy> {
    std::fs::create_dir_all(&root)?;
    let mut out = OrgCopy {
        root,
        ..Default::default()
    };
    let mut moved = BTreeSet::new();
    for e in edits {
        let k = key_of(&e.kind, &e.name)?;
        let rel = safe_rel(&e.path)?;
        let there = now.files.get(&k);
        if let (Some(files), false) = (there, out.files.contains_key(&k)) {
            copy_files(&now.root, &out.root, files)?;
            out.files.insert(k.clone(), files.clone());
        }
        match (&e.base, there.is_some_and(|f| f.contains(&e.path))) {
            (Some(base), true) => {
                if text_of(&now.root.join(rel)).as_ref() != Some(base) {
                    moved.insert(k.clone());
                }
            }
            (None, false)
                if matches!(e.kind.as_str(), "CustomField" | "Flow") && there.is_none() =>
            {
                let flow = e.kind == "Flow";
                let ending = if flow {
                    ".flow-meta.xml"
                } else {
                    ".field-meta.xml"
                };
                if !(rel.starts_with("force-app") && e.path.ends_with(ending)) {
                    return Err(bad(if flow {
                        "That isn't a flow's file."
                    } else {
                        "That isn't a field's file."
                    }));
                }
                // A new flow never starts running by being sent.
                if flow
                    && (e.text.matches("<status>").count() != 1
                        || !e.text.contains("<status>Draft</status>"))
                {
                    return Err(bad("A new flow is only sent as a draft."));
                }
                if let Some(p) = out.root.join(rel).parent() {
                    std::fs::create_dir_all(p)?;
                }
                out.files.entry(k).or_default().push(e.path.clone());
            }
            (None, true) | (None, false) => {
                return Err(bad(format!("{} is already in the org.", e.name)))
            }
            (Some(_), false) => {
                moved.insert(k);
                continue;
            }
        }
        std::fs::write(out.root.join(rel), &e.text)?;
    }
    if !moved.is_empty() {
        return Err(bad(format!(
            "Someone changed {} in the org since you looked, so nothing was sent. Look again to see it.",
            names(&moved)
        )));
    }
    Ok(out)
}

/// Checks the edits, or deploys them. Answers like `release_start`.
pub(crate) async fn send_edits(state: &AppState, input: SendInput) -> R<Value> {
    let t = sf::check_target(&input.target)?;
    let version = check_version(&input.version)?;
    let picks = input
        .edits
        .iter()
        .map(|e| key_of(&e.kind, &e.name))
        .collect::<R<BTreeSet<Key>>>()?;
    let deletes = input
        .remove
        .iter()
        .map(|n| key_of("CustomField", n))
        .collect::<R<BTreeSet<Key>>>()?;
    if picks.is_empty() && deletes.is_empty() {
        return Err(bad("Pick at least one component."));
    }
    let cli = get_sf(state).await?;
    let o = &input.options;
    if !o.check_only {
        guard(state, &cli, &t, o.confirmed.as_deref()).await?;
    }
    let work = WorkDir::new("rename")?;
    let what: BTreeSet<Key> = picks.union(&deletes).cloned().collect();
    let before = fresh(&cli, &work.path().join("now"), &t, &what, &version).await?;
    let from = edited(&before, work.path().join("new"), &input.edits)?;
    let plan = Plan {
        from: &from,
        picks,
        deletes,
        target: t.clone(),
        version: version.clone(),
    };
    if o.check_only {
        let dir = work.path().join("check");
        stage(&dir, &plan)?;
        let (id, status) = send(&cli, &dir, &plan, o).await?;
        return Ok(json!({ "deployId": id, "status": status, "release": null }));
    }
    let rec = new_record(&input.name, "", &t, &t, &version);
    let rec = launch(state, &cli, &plan, &before, rec, o, None).await?;
    Ok(json!({ "deployId": rec.deploy_id, "status": rec.status, "release": rec }))
}

#[tauri::command]
pub async fn rename_send(state: State<'_, AppState>, input: SendInput) -> R<Value> {
    send_edits(&state, input).await
}

/// A custom field's own name, without a package's.
fn check_custom(field: &str) -> R<&str> {
    let ok = field.strip_suffix("__c").is_some_and(|n| {
        !n.contains("__")
            && n.len() <= 40
            && !n.ends_with('_')
            && n.starts_with(|c: char| c.is_ascii_alphabetic())
            && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
    });
    if ok {
        Ok(field)
    } else {
        Err(bad(format!("\"{field}\" isn't a custom field's API name.")))
    }
}

/// What Salesforce answered to the rename. It refuses for Apex, one error for each
/// class or trigger, with a link to it: `<a href="/01p…">Name</a>`.
fn answered(xml: &str) -> Value {
    if tag(xml, "success") == Some("true") {
        return json!({ "renamed": true, "busy": false, "usedBy": [], "message": "" });
    }
    let (mut used, mut why) = (Vec::new(), Vec::new());
    for m in tag_texts(xml, "message")
        .into_iter()
        .chain(tag_texts(xml, "faultstring"))
    {
        let m = unescape_xml(m.trim());
        let link = m.split_once("<a href=\"/").and_then(|(_, r)| {
            let (id, rest) = r.split_once("\">")?;
            let kind = match id.get(..3)? {
                "01p" => "ApexClass",
                "01q" => "ApexTrigger",
                _ => return None,
            };
            Some(json!({ "type": kind, "name": rest.split_once("</a>")?.0 }))
        });
        match link {
            Some(l) => used.push(l),
            None => why.push(m),
        }
    }
    if used.is_empty() && why.is_empty() {
        why.push("Salesforce didn't rename the field, and didn't say why.".to_owned());
    }
    let message = why.join(" ");
    let busy = message.contains("admin operation already in progress");
    json!({ "renamed": false, "busy": busy, "usedBy": used, "message": message })
}

/// Renames a custom field in place, with the Metadata API's own call. It has no trial
/// run: when nothing is in the way, the field is renamed.
#[tauri::command]
pub async fn rename_field(
    state: State<'_, AppState>,
    target: String,
    object: String,
    field: String,
    next: String,
    confirmed: Option<String>,
) -> R<Value> {
    let t = sf::check_target(&target)?;
    let object = sf::check_api_name(&object)?;
    let (field, next) = (check_custom(&field)?, check_custom(&next)?);
    let cli = get_sf(&state).await?;
    guard(&state, &cli, &t, confirmed.as_deref()).await?;
    let version = shared_version(&cli, &t, &t).await;
    let ask = format!("<renameMetadata xmlns=\"http://soap.sforce.com/2006/04/metadata\"><type>CustomField</type><oldFullName>{object}.{field}</oldFullName><newFullName>{object}.{next}</newFullName></renameMetadata>");
    let xml = match direct::metadata(&cli, &t, &version, &ask).await {
        Ok(reply) => String::from_utf8_lossy(&reply.body).into_owned(),
        // Salesforce said no. Without a name nobody answered, so nobody knows.
        Err(SfError::Command {
            message,
            name: Some(_),
        }) => format!(
            "<faultstring>{}</faultstring>",
            crate::deploy::escape_xml(&message)
        ),
        Err(e) => return Err(e),
    };
    Ok(answered(&xml))
}

// ---------------------------------------------------------------------------
// The project folder
// ---------------------------------------------------------------------------

/// Whether a text has `name` as a whole word, followed by __c or __r.
fn mentions(text: &str, name: &str) -> bool {
    let word = |c: Option<char>| c.is_some_and(|c| c.is_alphanumeric() || c == '_');
    let (text, name) = (text.to_ascii_lowercase(), name.to_ascii_lowercase());
    ["__c", "__r", "__pc"].iter().any(|end| {
        let want = format!("{name}{end}");
        text.match_indices(&want).any(|(i, m)| {
            !word(text[..i].chars().next_back()) && !word(text[i + m.len()..].chars().next())
        })
    })
}

/// The project's files that have the field's name in them.
#[tauri::command(async)]
pub fn rename_project_read(project: String, field: String) -> R<Value> {
    let root = project_root(&project)?;
    let bare = check_custom(&field)?.trim_end_matches("__c").to_owned();
    let ignore = Ignore::load(&root);
    let (mut files, mut size) = (Vec::new(), 0);
    for dir in package_dirs(&root)? {
        for f in walk(&root.join(&dir), true) {
            let known = f
                .extension()
                .is_some_and(|x| TEXT.contains(&x.to_string_lossy().to_lowercase().as_str()));
            let Some(rel) = rel_to(&root, &f).filter(|r| known && !ignore.denies(r)) else {
                continue;
            };
            let Some(text) = text_of(&f).filter(|t| mentions(t, &bare)) else {
                continue;
            };
            size += text.len();
            if size > TOO_BIG {
                return Err(bad("These files are too big to read together."));
            }
            files.push(json!({ "path": rel, "text": text }));
        }
    }
    Ok(json!(files))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectEdit {
    path: String,
    text: String,
    base: String,
    /// The file's new name, when it's named after the field.
    #[serde(default)]
    to: Option<String>,
}

/// Writes the files the person saw. All are checked before the first is written.
#[tauri::command(async)]
pub fn rename_project_save(project: String, edits: Vec<ProjectEdit>) -> R<usize> {
    let root = project_root(&project)?;
    let dirs = package_dirs(&root)?;
    let mut todo = Vec::new();
    for e in &edits {
        let from = safe_rel(&e.path)?;
        let to = safe_rel(e.to.as_deref().unwrap_or(&e.path))?;
        let real = sf::real_path(&root.join(from))
            .map_err(|_| bad(format!("{} isn't there any more.", e.path)))?;
        let inside = dirs
            .iter()
            .any(|d| sf::real_path(&root.join(d)).is_ok_and(|d| real.starts_with(d)));
        if !inside || from.parent() != to.parent() || from.extension() != to.extension() {
            return Err(bad(format!(
                "{} isn't in the project's own folders.",
                e.path
            )));
        }
        if text_of(&real).as_ref() != Some(&e.base) {
            return Err(bad(format!(
                "{} changed since you looked, so nothing was written. Look again.",
                e.path
            )));
        }
        let new = root.join(to);
        if from != to && new.exists() {
            return Err(bad(format!("{} is already there.", to.display())));
        }
        todo.push((real, new, with_endings(&e.text, &e.base), from != to));
    }
    for (old, new, text, renamed) in &todo {
        // Written beside it first, so a failed write never leaves half a file.
        let dir = old
            .parent()
            .ok_or_else(|| bad("That file has no folder."))?;
        let tmp = dir.join(format!(".mdivo-sf-{}.tmp", std::process::id()));
        std::fs::write(&tmp, text)?;
        let to = if *renamed { new } else { old };
        std::fs::rename(&tmp, to).inspect_err(|_| {
            let _ = std::fs::remove_file(&tmp);
        })?;
        if *renamed {
            std::fs::remove_file(old)?;
        }
    }
    Ok(todo.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn edit(kind: &str, name: &str, path: &str, text: &str, base: Option<&str>) -> Edit {
        Edit {
            kind: kind.into(),
            name: name.into(),
            path: path.into(),
            text: text.into(),
            base: base.map(Into::into),
        }
    }

    #[test]
    fn sends_only_over_what_was_seen() {
        let work = WorkDir::new("rename-test").unwrap();
        let root = work.path().join("now");
        let path = "force-app/main/default/classes/A.cls";
        std::fs::create_dir_all(root.join(path).parent().unwrap()).unwrap();
        std::fs::write(root.join(path), "one").unwrap();
        let key = ("ApexClass".to_owned(), "A".to_owned());
        let now = OrgCopy {
            root,
            files: Files::from([(key.clone(), vec![path.to_owned()])]),
            ..Default::default()
        };
        let to = |n: &str| work.path().join(n);
        let field = "force-app/main/default/objects/X__c/fields/B__c.field-meta.xml";
        let good = [
            edit("ApexClass", "A", path, "two", Some("one")),
            edit("CustomField", "X__c.B__c", field, "<x/>", None),
        ];
        let out = edited(&now, to("a"), &good).unwrap();
        assert_eq!(std::fs::read_to_string(out.root.join(path)).unwrap(), "two");
        assert_eq!(out.files.len(), 2);
        let bad = |e: Edit, n: &str| edited(&now, to(n), &[e]).unwrap_err().to_string();
        assert!(bad(edit("ApexClass", "A", path, "two", Some("zero")), "b")
            .contains("Someone changed A"));
        assert!(bad(edit("ApexClass", "A", path, "two", None), "c").contains("already"));
        assert!(bad(
            edit("CustomField", "X__c.B__c", "../x.field-meta.xml", "", None),
            "d"
        )
        .contains("isn't a file"));
        assert!(
            bad(edit("CustomField", "X__c.B__c", "x.cls", "", None), "e").contains("isn't a field")
        );
        let flow = "force-app/main/default/flows/F.flow-meta.xml";
        let status = |s: &str| format!("<Flow><status>{s}</status></Flow>");
        assert!(edited(
            &now,
            to("f"),
            &[edit("Flow", "F", flow, &status("Draft"), None)]
        )
        .is_ok());
        assert!(bad(edit("Flow", "F", flow, &status("Active"), None), "g").contains("draft"));
        let both = status("Active") + "<!-- <status>Draft</status> -->";
        assert!(bad(edit("Flow", "F", flow, &both, None), "i").contains("draft"));
        assert!(bad(edit("Flow", "F", "x.xml", &status("Draft"), None), "h").contains("flow's"));
    }

    #[test]
    fn reads_what_salesforce_says_about_a_rename() {
        assert_eq!(
            answered("<result><success>true</success></result>")["renamed"],
            true
        );
        let no = "<errors><message>Cannot rename custom field referenced in Apex class or trigger: &lt;a href=&quot;/01p000000000001AAA&quot;&gt;Billing&lt;/a&gt;</message></errors><errors><message>Cannot rename: &lt;a href=&quot;/01q000000000001AAA&quot;&gt;OnPay&lt;/a&gt;</message></errors><success>false</success>";
        let a = answered(no);
        assert_eq!(
            a["usedBy"],
            json!([{ "type": "ApexClass", "name": "Billing" }, { "type": "ApexTrigger", "name": "OnPay" }])
        );
        assert_eq!((&a["renamed"], &a["message"]), (&json!(false), &json!("")));
        let wait = answered("<message>admin operation already in progress</message>");
        assert_eq!(
            (&wait["busy"], &wait["renamed"]),
            (&json!(true), &json!(false))
        );
        assert_eq!(
            answered("<faultstring>No access</faultstring>")["message"],
            "No access"
        );
        assert!(answered("")["message"]
            .as_str()
            .unwrap()
            .contains("didn't say why"));
        for n in ["Status__c", "A1_b__c"] {
            assert!(check_custom(n).is_ok(), "{n}");
        }
        for n in [
            "Status",
            "pkg__Status__c",
            "1a__c",
            "a___c",
            "a</m:type>__c",
        ] {
            assert!(check_custom(n).is_err(), "{n}");
        }
    }

    #[test]
    fn changes_a_project_only_as_it_was_seen() {
        let work = WorkDir::new("rename-project").unwrap();
        let dir = work.path().join("force-app/objects/X__c/fields");
        std::fs::create_dir_all(&dir).unwrap();
        work.write(
            "sfdx-project.json",
            r#"{"packageDirectories":[{"path":"force-app"}]}"#,
        )
        .unwrap();
        std::fs::write(
            dir.join("Old__c.field-meta.xml"),
            "<fullName>Old__c</fullName>\r\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("Very_Old__c.field-meta.xml"),
            "<fullName>Very_Old__c</fullName>",
        )
        .unwrap();
        let project = work.path().to_string_lossy().into_owned();
        let found = rename_project_read(project.clone(), "Old__c".into()).unwrap();
        assert_eq!(found.as_array().unwrap().len(), 1);
        let path = "force-app/objects/X__c/fields/Old__c.field-meta.xml";
        assert_eq!(found[0]["path"], path);
        let one = |base: &str, to: &str| {
            vec![ProjectEdit {
                path: path.into(),
                text: "<fullName>New__c</fullName>\n".into(),
                base: base.into(),
                to: Some(to.into()),
            }]
        };
        let base = "<fullName>Old__c</fullName>\r\n";
        let to = "force-app/objects/X__c/fields/New__c.field-meta.xml";
        assert!(rename_project_save(project.clone(), one("other", to)).is_err());
        assert!(rename_project_save(
            project.clone(),
            one(base, "force-app/New__c.field-meta.xml")
        )
        .is_err());
        assert!(rename_project_save(
            project.clone(),
            one(
                base,
                "force-app/objects/X__c/fields/Very_Old__c.field-meta.xml"
            )
        )
        .is_err());
        assert_eq!(rename_project_save(project, one(base, to)).unwrap(), 1);
        assert!(!dir.join("Old__c.field-meta.xml").exists());
        assert_eq!(
            std::fs::read_to_string(dir.join("New__c.field-meta.xml")).unwrap(),
            "<fullName>New__c</fullName>\r\n"
        );
    }
}
