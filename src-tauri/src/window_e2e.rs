//! Answers a plain browser with the app's real commands, so a page can be tried on
//! a real org instead of the sample ones: `ORG=<alias>` with
//! `.claude/skills/oreione-test/preview.mjs`. It's a test, so it's never in the app.
//! It only reads, only from the orgs it's given, and never from production.

use crate::commands::{self, AppState};
use crate::settings::Settings;
use crate::*;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets};
use tauri::test::{MockRuntime, INVOKE_KEY};
use tauri::{Manager, WebviewWindow};

/// Where `npm run dev` serves the window, at any port. Other pages get no answer.
const WINDOW: &str = "http://localhost:";
/// What the window may POST: these only read.
const READING_POSTS: [&str; 3] = ["/ssot/queryv2", "/ssot/query-sql", "/parameterizedsearch"];

/// The names of the orgs a request may not reach.
struct Orgs {
    others: HashSet<String>,
}

impl Orgs {
    /// Every name of every connection, from what `sf org list` says.
    fn of(list: &Value, wanted: &[String]) -> (Self, Vec<Value>) {
        let all: Vec<&Value> = list
            .as_object()
            .into_iter()
            .flat_map(|o| o.values())
            .filter_map(Value::as_array)
            .flatten()
            .collect();
        let names = |o: &Value| -> Vec<String> {
            ["alias", "username"]
                .iter()
                .filter_map(|k| o.get(*k).and_then(Value::as_str))
                .flat_map(|n| n.split(','))
                .map(|n| n.trim().to_lowercase())
                .filter(|n| !n.is_empty())
                .collect()
        };
        let (mine, not): (Vec<&Value>, Vec<&Value>) = all
            .into_iter()
            .partition(|o| names(o).iter().any(|n| wanted.contains(n)));
        let ours: HashSet<String> = mine.iter().flat_map(|o| names(o)).collect();
        let others = not.iter().flat_map(|o| names(o)).collect::<HashSet<_>>();
        let others = others.difference(&ours).cloned().collect();
        (Orgs { others }, mine.into_iter().cloned().collect())
    }

    /// Whether a request names another org, anywhere in it.
    fn strays(&self, v: &Value) -> bool {
        match v {
            Value::String(s) => self.others.contains(&s.trim().to_lowercase()),
            Value::Array(a) => a.iter().any(|x| self.strays(x)),
            Value::Object(o) => o.values().any(|x| self.strays(x)),
            _ => false,
        }
    }
}

/// Why a request isn't passed on. The list of commands below has no other that writes.
fn refused(orgs: &Orgs, command: &str, args: &Value) -> Option<&'static str> {
    if orgs.strays(args) {
        return Some("The test only reads the orgs it was given.");
    }
    if command == "graphql_query" {
        let changes = args.to_string().to_lowercase().contains("mutation");
        return changes.then_some("The test only reads.");
    }
    let input = &args["input"];
    let path = input["path"].as_str().unwrap_or("").to_lowercase();
    let reads = match input["method"].as_str().unwrap_or("") {
        "GET" | "HEAD" => !["executeanonymous", "/apexrest", "_httpmethod", "%"]
            .iter()
            .any(|w| path.split('?').next().unwrap_or("").contains(w)),
        "POST" => READING_POSTS.iter().any(|p| path.ends_with(p)),
        _ => false,
    };
    (command == "api_send" && !reads).then_some("The test only reads.")
}

fn answer(
    w: &WebviewWindow<MockRuntime>,
    orgs: &Orgs,
    ours: &[Value],
    cmd: &str,
    args: Value,
) -> Value {
    let no = |m: &str| json!({ "error": { "kind": "invalid", "message": m, "name": null } });
    if let Some(why) = refused(orgs, cmd, &args) {
        return no(why);
    }
    // The other orgs aren't even listed.
    if cmd == "org_list" {
        return json!({ "ok": { "command": "sf org list", "ms": 0, "result": { "nonScratchOrgs": ours, "scratchOrgs": [] } } });
    }
    let request = tauri::webview::InvokeRequest {
        cmd: cmd.into(),
        callback: tauri::ipc::CallbackFn(0),
        error: tauri::ipc::CallbackFn(1),
        url: "tauri://localhost".parse().unwrap(),
        body: tauri::ipc::InvokeBody::Json(args),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.into(),
    };
    match get_ipc_response(w, request) {
        Ok(b) => json!({ "ok": b.deserialize::<Value>().unwrap_or(Value::Null) }),
        // Tauri's own way to say a command isn't in the list below.
        Err(Value::String(m)) => no(&format!("Not in the test: {m}")),
        Err(e) => json!({ "error": e }),
    }
}

/// One request: `POST /<command>`, with its arguments as JSON.
fn serve(mut s: TcpStream, key: &str, ask: impl Fn(&str, Value) -> Value) -> Option<()> {
    let mut r = BufReader::new(s.try_clone().ok()?);
    let mut first = String::new();
    r.read_line(&mut first).ok()?;
    let (mut length, mut known, mut from) = (0, false, String::new());
    loop {
        let mut line = String::new();
        r.read_line(&mut line).ok()?;
        let Some((k, v)) = line.trim().split_once(": ") else {
            break;
        };
        match k.to_lowercase().as_str() {
            "content-length" => length = v.parse().ok()?,
            "x-key" => known = v == key,
            "origin" => from = v.into(),
            _ => {}
        }
    }
    let mut body = vec![0; length];
    r.read_exact(&mut body).ok()?;
    let command = first.split(' ').nth(1)?.trim_start_matches('/').to_owned();
    let asking = first.starts_with("OPTIONS");
    let stranger = !from.is_empty() && !from.starts_with(WINDOW);
    let (status, says) = if stranger || !known && !asking {
        ("403 Forbidden", String::new())
    } else if asking || command.is_empty() {
        ("200 OK", "{}".into())
    } else {
        let args = serde_json::from_slice(&body).unwrap_or(json!({}));
        ("200 OK", ask(&command, args).to_string())
    };
    write!(s, "HTTP/1.1 {status}\r\nAccess-Control-Allow-Origin: {from}\r\nAccess-Control-Allow-Headers: x-key\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{says}", says.len()).ok()
}

#[test]
#[ignore = "for preview.mjs: MDIVO_SF_E2E_ORG=<sandbox>[,<sandbox>] MDIVO_SF_E2E_DOOR=<file> cargo test --lib window_e2e -- --ignored --nocapture"]
fn answers_a_browser() {
    let wanted = std::env::var("MDIVO_SF_E2E_ORG").expect("set MDIVO_SF_E2E_ORG");
    let wanted: Vec<String> = wanted.split(',').map(|w| w.trim().to_lowercase()).collect();
    let home = PathBuf::from(std::env::var("HOME").unwrap());
    let real = home.join("Library/Application Support/com.mdivo.sf");
    let activation = activation::Activation::load(&real);
    assert!(
        activation.active(),
        "OreiOne isn't activated on this computer."
    );
    // Its own folder: the app's settings, backups and tasks stay as they are.
    let dir = std::env::temp_dir().join(format!("oreione-window-e2e-{}", std::process::id()));
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            commands::cli_info,
            commands::org_list,
            commands::data_query,
            commands::data_query_cancel,
            commands::sobject_list,
            commands::sobject_describe,
            commands::graphql_query,
            commands::graphql_cancel,
            commands::settings_get,
            devtools::logs_list,
            devtools::log_body,
            devtools::trace_list,
            devtools::users_find,
            devtools::code_find,
            devtools::test_classes,
            devtools::test_runs,
            devtools::test_result,
            devtools::coverage_list,
            devtools::coverage_detail,
            jobs::jobs_list,
            configs::config_files,
            loyalty::loyalty_read,
            loyalty::loyalty_processes,
            records::record_get,
            records::sobject_prefixes,
            orginfo::org_overview,
            orginfo::org_sandboxes,
            orginfo::org_limits,
            orginfo::org_licenses,
            orginfo::org_packages,
            orginfo::org_wallet,
            health::org_health,
            snippets::snippets_list,
            pools::pools_list,
            packages::package_list,
            sandboxes::sandbox_list,
            sandboxes::sandbox_templates,
            analyzer::analyzer_tools,
            backup::backup_objects,
            backup::backup_count,
            backup::backup_status,
            backup_plan::backup_plan_get,
            backup_plan::backup_history,
            restore::restore_status,
            orgcopy::copy_status,
            tableau::tableau_workspaces,
            tableau::tableau_assets,
            tableau::tableau_check,
            tableau::tableau_check_stop,
            tableau::tableau_compare,
            tableau::datacloud::datacloud_streams,
            tableau::datacloud::datacloud_object,
            tableau::datacloud::datacloud_rows,
            tableau::datacloud::datacloud_path,
            tableau::datacloud::datacloud_maps,
            tableau::datacloud::datacloud_processing,
            tableau::tools::tableau_read,
            tableau::tools::tableau_read_stop,
            tableau::tools::tableau_measure,
            tableau::tools::tableau_sql,
            tableau::tools::tableau_sql_stop,
            direct::api_send,
            cms::content_picture,
            cms::web_picture,
            mule::mule_signed_in,
            pardot::pardot_get,
            release::release_compare,
            release::release_progress,
            release::release_cancel,
            release::release_close,
            release::release_scan,
            release::release_file,
            release::release_list,
            release::rename::rename_read,
            release::pipeline::time_compare,
            release::pipeline::pipeline_open,
            release::pipeline::pipeline_board,
            release::pipeline::pipeline_compare,
            release::pipeline::track::pipeline_track,
            release::pipeline::conflicts::pipeline_conflicts,
            release::pipeline::changes::pipeline_align,
            release::pipeline::changes::pipeline_between,
            release::pipeline::changes::pipeline_component,
            release::pipeline::changes::request_changes,
            release::pipeline::changes::request_file,
            release::pipeline::changes::request_compare,
            release::pipeline::requests::request_ready,
            release::pipeline::requests::request_read,
            deploy::deploy_inventory,
            deploy::manifest_list,
            deploy::manifest_read,
            deploy::metadata_types,
            deploy::metadata_members,
            deploy::deploy_compare,
            deploy::deploy_compare_cancel,
            deploy::deploy_compare_close,
            deploy::deploy_compare_file,
            deploy::deploy_status,
            deploy::deploy_test_failures,
            deploy::deploy_history,
            uses::uses_read,
            uses::uses_reports,
            workspace::workspace_list,
            workspace::workspace_editors,
            workspace::workspace_look,
            wall::wall_read,
            wall::wall_history,
            users::users_search,
            users::users_counts,
            users::user_detail,
            users::permsets_list,
            drawings::drawings_list,
            migrations::migrations_list,
            migrations::migration_open,
            tasks::tasks_board,
            prod_lock::prod_lock,
            activation::activation,
        ])
        .build(mock_context(noop_assets()))
        .unwrap();
    app.manage(activation);
    app.manage(AppState::new(dir, Settings::default()));
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();

    let state = app.state::<AppState>();
    let (orgs, ours) = tauri::async_runtime::block_on(async {
        let list = commands::org_list(state.clone(), false).await.unwrap();
        let (orgs, ours) = Orgs::of(&list.result, &wanted);
        let s = commands::get_sf(&state).await.unwrap();
        for o in &ours {
            let name = o["username"].as_str().unwrap();
            let class = commands::org_class(&state, &s, name).await.unwrap();
            assert!(
                !class.production,
                "{name} is production, or couldn't be checked."
            );
        }
        (orgs, ours)
    });
    assert!(!ours.is_empty(), "No connection is called that.");
    state.settings.lock().unwrap().active_username =
        ours[0]["username"].as_str().map(str::to_owned);

    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let mut key = [0; 16];
    getrandom::fill(&mut key).unwrap();
    let key: String = key.iter().map(|b| format!("{b:02x}")).collect();
    let port = listener.local_addr().unwrap().port();
    let door = json!({ "port": port, "key": key, "orgs": wanted.join(",") });
    // The temporary folder is the person's own.
    let file = std::env::var("MDIVO_SF_E2E_DOOR").expect("set MDIVO_SF_E2E_DOOR to a file");
    std::fs::write(file, door.to_string()).unwrap();
    println!("ready");
    std::thread::scope(|scope| {
        for s in listener.incoming().flatten() {
            let (window, orgs, ours, key) = (window.clone(), &orgs, &ours, &key);
            scope.spawn(move || {
                serve(s, key, |cmd, args| answer(&window, orgs, ours, cmd, args));
            });
        }
    });
}

#[test]
fn passes_on_only_what_reads_the_given_orgs() {
    let list = json!({ "nonScratchOrgs": [
        { "alias": "dev", "username": "me@acme.dev" },
        { "alias": "prod", "username": "me@acme.com" },
    ] });
    let (orgs, ours) = Orgs::of(&list, &["dev".into()]);
    assert_eq!(ours.len(), 1);
    let ok = |cmd: &str, args: Value| refused(&orgs, cmd, &args).is_none();
    assert!(ok("data_query", json!({ "target": "me@acme.dev" })));
    assert!(!ok("data_query", json!({ "target": "PROD" })));
    let from_prod = json!({ "input": { "from": "dev", "to": ["me@acme.com"] } });
    assert!(!ok("tableau_check", from_prod));
    let send = |method: &str, path: &str| {
        let input = json!({ "method": method, "path": path });
        ok("api_send", json!({ "target": "dev", "input": input }))
    };
    assert!(send("GET", "/services/data/v68.0/query?q=SELECT%20Id"));
    assert!(send("POST", "/services/data/v68.0/ssot/queryv2"));
    assert!(!send("PATCH", "/services/data/v68.0/sobjects/Account/1"));
    assert!(!send("POST", "/services/data/v68.0/sobjects/Account"));
    assert!(!send("GET", "/services/apexrest/x"));
    let ask = |q: &str| ok("graphql_query", json!({ "target": "dev", "query": q }));
    assert!(ask(
        "query { uiapi { query { Account { edges { node { Id } } } } } }"
    ));
    assert!(!ask(
        "mutation { uiapi { AccountDelete(input: {}) { Id } } }"
    ));
    assert!(!send(
        "GET",
        "/services/data/v68.0/tooling/%65xecuteAnonymous"
    ));
}
