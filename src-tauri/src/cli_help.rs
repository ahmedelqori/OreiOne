//! Every command of the person's own sf, for the Commands page: the CLI's, those of
//! the plugins they added, and those sf downloads on first use.
//!
//! It asks `sf plugins --core`, not `sf commands`: that one runs the help texts as
//! templates, and one plugin with an odd text makes it fail for all of them.

use crate::commands::{args, get_sf, AppState, QUICK, R};
use crate::sf::{self, Ran, SfError};
use serde_json::{Map, Value};
use tauri::State;

const PLUGIN: &[&str] = &["name", "type", "version"];
const COMMAND: &[&str] = &[
    "id",
    "aliases",
    "summary",
    "title",
    "description",
    "examples",
    "state",
    "hidden",
    "deprecationOptions",
    "requiresProject",
    "pluginName",
    "pluginType",
];
const FLAG: &[&str] = &[
    "name",
    "char",
    "type",
    "summary",
    "description",
    "required",
    "multiple",
    "options",
    "default",
    "allowNo",
    "hidden",
    "deprecated",
    "helpGroup",
    "helpValue",
    "exclusive",
    "dependsOn",
];

fn keep(v: &Value, keys: &[&str]) -> Map<String, Value> {
    keys.iter()
        .filter_map(|k| Some(((*k).to_owned(), v.get(*k)?.clone())))
        .filter(|(_, v)| !v.is_null())
        .collect()
}

/// The plugins, each with its commands and their flags. sf's own answer is ten times
/// the size, and holds folder names of this computer.
fn slim(plugins: &[Value]) -> Value {
    let list = |v: Option<&Value>| -> Vec<Value> {
        match v {
            Some(Value::Object(all)) => all.values().map(|f| keep(f, FLAG).into()).collect(),
            _ => Vec::new(),
        }
    };
    plugins
        .iter()
        .map(|p| {
            let commands = p.get("commands").and_then(Value::as_array);
            let mut out = keep(p, PLUGIN);
            out.insert(
                "commands".into(),
                commands
                    .into_iter()
                    .flatten()
                    .map(|c| {
                        let mut out = keep(c, COMMAND);
                        out.insert("args".into(), list(c.get("args")).into());
                        out.insert("flags".into(), list(c.get("flags")).into());
                        Value::from(out)
                    })
                    .collect(),
            );
            Value::from(out)
        })
        .collect()
}

/// The list in what sf printed. Warnings can come before it.
fn plugins_in(stdout: &str) -> Option<Vec<Value>> {
    stdout
        .match_indices('[')
        .filter(|(i, _)| *i == 0 || stdout[..*i].ends_with('\n'))
        .find_map(|(i, _)| serde_json::from_str(stdout[i..].trim()).ok())
}

#[tauri::command]
pub async fn sf_commands(state: State<'_, AppState>) -> R<Ran> {
    let s = get_sf(&state).await?;
    let a = args(&["plugins", "--core", "--json"]);
    let out = sf::exec(&s.path, &a, None, s.env_path.as_ref(), QUICK).await?;
    let plugins = plugins_in(&out.stdout).ok_or_else(|| {
        let said = out.stderr.lines().map(str::trim).find(|l| !l.is_empty());
        SfError::Invalid(format!(
            "The Salesforce CLI didn’t list its commands. {}",
            said.unwrap_or("Update it and try again.")
        ))
    })?;
    Ok(Ran {
        command: sf::display_command("sf", &a),
        ms: out.ms,
        result: slim(&plugins),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_the_list_after_warnings_and_keeps_only_the_help() {
        let printed = " ›   Warning: [x] update available\n[\n {\"name\": \"p\", \"root\": \"/Users/me\", \"type\": \"core\", \"commands\": [{\"id\": \"org:list\", \"summary\": null, \"relativePath\": [\"a\"], \"flags\": {\"all\": {\"name\": \"all\", \"type\": \"boolean\", \"relationships\": []}}}]},\n {\"name\": \"later\", \"type\": \"jit\"}]\n";
        assert_eq!(
            slim(&plugins_in(printed).unwrap()),
            json!([
                {"name": "p", "type": "core", "commands": [{"id": "org:list", "args": [], "flags": [{"name": "all", "type": "boolean"}]}]},
                {"name": "later", "type": "jit", "commands": []}
            ])
        );
        assert!(plugins_in("{\"error\": {}}").is_none());
    }
}
