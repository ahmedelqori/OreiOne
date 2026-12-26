mod access;
mod activation;
mod analyzer;
mod backup;
mod backup_meta;
mod backup_plan;
mod backup_zip;
mod batches;
mod chrome;
mod cli_help;
mod clipboard;
mod commands;
mod dataio;
mod deploy;
mod devtools;
mod direct;
mod drawings;
mod events;
mod guard;
mod health;
mod icon;
mod install;
mod jobs;
mod latest;
mod login_port;
mod loyalty;
mod mule;
mod net;
mod notices;
mod orgcopy;
#[cfg(test)]
mod orgcopy_e2e;
mod orgcopy_rules;
mod orginfo;
mod packages;
mod pools;
mod prod_lock;
mod records;
mod release;
#[cfg(test)]
mod release_e2e;
mod restore;
#[cfg(test)]
mod restore_e2e;
mod sandboxes;
mod settings;
mod sf;
mod snippets;
mod steps;
mod tableau;
mod tasks;
mod terminal;
mod transfer;
mod updates;
mod users;
mod uses;
mod wall;
mod xlsx;

use commands::AppState;
use settings::Settings;
use tauri::Manager;

pub fn run() {
    let commands: Box<dyn Fn(tauri::ipc::Invoke) -> bool + Send + Sync> =
        Box::new(tauri::generate_handler![
            commands::cli_info,
            cli_help::sf_commands,
            commands::cli_rescan,
            commands::cli_locate,
            commands::cli_latest,
            commands::cli_update,
            commands::cli_install,
            commands::org_list,
            commands::org_display,
            commands::org_open,
            commands::org_copy_link,
            access::org_share_access,
            commands::org_login_web,
            commands::org_login_cancel,
            commands::org_create_scratch,
            commands::org_create_scratch_cancel,
            commands::org_logout,
            commands::org_delete_scratch,
            commands::alias_set,
            commands::config_default,
            commands::data_query,
            commands::data_query_cancel,
            commands::sobject_list,
            commands::sobject_describe,
            commands::graphql_query,
            commands::graphql_cancel,
            commands::apex_run,
            commands::apex_cancel,
            commands::save_file,
            commands::save_png,
            commands::save_xlsx,
            commands::reveal_saved,
            commands::window_buttons,
            commands::connections_export,
            commands::connections_open,
            commands::connections_import,
            commands::connections_close,
            devtools::logs_list,
            devtools::log_body,
            devtools::logs_delete,
            devtools::trace_list,
            devtools::trace_start,
            devtools::trace_stop,
            devtools::users_find,
            devtools::trace_special,
            devtools::code_find,
            devtools::test_classes,
            devtools::test_run,
            devtools::test_progress,
            devtools::test_result,
            devtools::test_abort,
            devtools::test_runs,
            devtools::coverage_list,
            devtools::coverage_detail,
            jobs::jobs_list,
            updates::app_update_check,
            updates::app_update_install,
            updates::app_update_restart,
            terminal::terminal_open,
            terminal::terminal_write,
            terminal::terminal_drawn,
            terminal::terminal_resize,
            terminal::terminal_close,
            loyalty::loyalty_read,
            loyalty::loyalty_processes,
            jobs::jobs_abort,
            records::records_delete,
            records::records_delete_stop,
            records::record_get,
            records::record_update,
            records::sobject_prefixes,
            orginfo::org_overview,
            orginfo::org_sandboxes,
            orginfo::org_limits,
            orginfo::org_licenses,
            orginfo::org_packages,
            orginfo::org_wallet,
            health::org_health,
            snippets::snippets_list,
            snippets::snippets_save,
            snippets::snippets_rename,
            snippets::snippets_delete,
            pools::pools_list,
            pools::pool_save,
            pools::pool_delete,
            pools::pool_take,
            pools::pool_forget,
            pools::pool_create_org,
            pools::pool_fill_stop,
            pools::pool_delete_org,
            pools::expiry_notify,
            commands::pick_folder,
            packages::package_list,
            packages::package_versions,
            packages::package_builds,
            packages::package_build_report,
            packages::package_build,
            packages::package_promote,
            packages::package_create,
            packages::package_install,
            packages::package_install_report,
            packages::package_project,
            sandboxes::sandbox_list,
            sandboxes::sandbox_templates,
            sandboxes::sandbox_create,
            sandboxes::sandbox_refresh,
            sandboxes::sandbox_sign_in,
            sandboxes::sandbox_activate,
            sandboxes::sandbox_delete,
            sandboxes::sandbox_notify,
            analyzer::analyzer_tools,
            analyzer::analyzer_install,
            analyzer::project_inspect,
            analyzer::analyzer_run,
            analyzer::analyzer_cancel,
            analyzer::analyzer_rules,
            analyzer::analyzer_rules_cancel,
            analyzer::analyzer_source,
            analyzer::analyzer_open_file,
            analyzer::analyzer_open_report,
            dataio::data_file_pick,
            dataio::data_file_open,
            dataio::data_file_close,
            dataio::data_import_check,
            dataio::data_import_start,
            dataio::data_job,
            dataio::data_job_abort,
            dataio::data_import_results,
            dataio::data_results_save,
            dataio::data_export_start,
            dataio::data_export_finish,
            backup::backup_objects,
            backup::backup_count,
            backup::backup_start,
            backup::backup_status,
            backup::backup_stop,
            backup_plan::backup_plan_get,
            backup_plan::backup_plan_set,
            backup_plan::backup_history,
            backup_plan::backup_manifest,
            backup_plan::backup_reveal,
            backup_plan::backup_delete,
            restore::restore_source,
            restore::restore_compare,
            restore::restore_status,
            restore::restore_stop,
            restore::restore_clear,
            restore::restore_apply,
            restore::restore_reveal,
            orgcopy::copy_check,
            orgcopy::copy_status,
            orgcopy::copy_stop,
            orgcopy::copy_clear,
            orgcopy::copy_start,
            orgcopy::copy_reveal,
            tableau::tableau_workspaces,
            tableau::tableau_assets,
            tableau::tableau_check,
            tableau::tableau_check_stop,
            tableau::tableau_create,
            tableau::tableau_compare,
            tableau::tableau_release,
            tableau::datacloud::datacloud_streams,
            tableau::datacloud::datacloud_object,
            tableau::datacloud::datacloud_rows,
            tableau::datacloud::datacloud_path,
            tableau::datacloud::datacloud_maps,
            tableau::datacloud::datacloud_ingest,
            direct::api_send,
            events::events_open,
            events::events_close,
            mule::mule_signed_in,
            mule::mule_sign_in,
            mule::mule_sign_out,
            mule::mule_environments,
            mule::mule_apps,
            mule::mule_find,
            release::pipeline::time_compare,
            tableau::datacloud::datacloud_processing,
            tableau::tools::tableau_read,
            tableau::tools::tableau_read_stop,
            tableau::tools::tableau_measure,
            tableau::tools::tableau_sql,
            tableau::tools::tableau_sql_stop,
            tableau::tools::tableau_formula,
            tableau::tools::tableau_duplicate,
            tableau::tools::tableau_add_workspace,
            tableau::tools::tableau_back_up,
            tableau::tools::tableau_back_up_stop,
            tableau::tools::tableau_saved,
            tableau::tools::tableau_restore_check,
            tableau::tools::tableau_restore,
            tableau::tools::tableau_show_saved,
            deploy::deploy_inventory,
            deploy::deploy_ignore_file,
            deploy::deploy_source_read,
            deploy::deploy_source_save,
            deploy::manifest_list,
            deploy::manifest_read,
            deploy::manifest_save,
            deploy::metadata_types,
            deploy::metadata_members,
            deploy::deploy_compare,
            deploy::deploy_compare_cancel,
            deploy::deploy_compare_close,
            deploy::deploy_compare_file,
            deploy::deploy_start,
            deploy::deploy_status,
            deploy::deploy_test_failures,
            deploy::deploy_cancel,
            deploy::deploy_quick,
            deploy::deploy_history,
            deploy::retrieve_start,
            deploy::retrieve_cancel,
            steps::step_load,
            steps::step_publish,
            release::release_compare,
            release::release_progress,
            release::release_cancel,
            release::release_close,
            release::release_scan,
            release::release_file,
            release::release_start,
            release::release_list,
            release::release_settle,
            release::release_look,
            release::release_undo,
            release::release_reveal,
            release::release_delete,
            release::pipeline::pipeline_open,
            release::pipeline::pipeline_remote,
            release::pipeline::pipeline_branch,
            release::pipeline::pipeline_board,
            release::pipeline::pipeline_compare,
            release::pipeline::pipeline_save,
            release::pipeline::track::pipeline_track,
            release::pipeline::conflicts::pipeline_conflicts,
            uses::uses_read,
            uses::uses_reports,
            wall::wall_read,
            wall::wall_history,
            notices::notice,
            notices::sound_play,
            users::users_search,
            users::users_counts,
            users::user_detail,
            users::permsets_list,
            users::permsets_assign,
            users::permsets_remove,
            users::user_login_set,
            users::user_password_reset,
            users::user_open,
            drawings::drawings_list,
            drawings::drawings_open,
            drawings::drawings_save,
            drawings::drawings_delete,
            tasks::tasks_board,
            tasks::tasks_change,
            commands::settings_get,
            commands::settings_set,
            prod_lock::prod_lock,
            prod_lock::prod_unlock,
            prod_lock::prod_lock_now,
            prod_lock::prod_lock_touch,
            prod_lock::prod_lock_set,
            activation::activation,
            activation::activate,
            activation::activation_issued,
            activation::activation_issue,
        ]);
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // Used from Rust only (pools::expiry_notify); the window can't call it directly.
        .plugin(tauri_plugin_notification::init())
        // Used from Rust only (updates.rs), too.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let dir = app.path().app_config_dir()?;
            let settings = Settings::load(&dir);
            // The installed app carries the default icon, so only another choice needs applying.
            if settings.app_icon != icon::DEFAULT {
                icon::apply(app.handle(), &settings.app_icon);
            }
            app.manage(activation::Activation::load(&dir));
            app.manage(AppState::new(dir, settings));
            app.manage(terminal::Terminals::default());
            app.manage(updates::Found::default());
            tableau::log_to(app.handle().clone());
            // Scheduled backups run while the app is open.
            backup_plan::start_clock(app.handle().clone());
            Ok(())
        })
        .invoke_handler(move |invoke| {
            let it = invoke
                .message
                .webview_ref()
                .state::<activation::Activation>();
            if it.allows(invoke.message.command()) {
                return commands(invoke);
            }
            invoke
                .resolver
                .reject(sf::SfError::Invalid("Activate OreiOne first.".into()));
            true
        })
        .build(tauri::generate_context!())
        .expect("error while running OreiOne")
        .run(|app, event| {
            // The process ends without dropping its state, which would leave the
            // copies of the orgs' metadata behind.
            if matches!(event, tauri::RunEvent::Exit) {
                if let Ok(mut st) = app.state::<AppState>().release.lock() {
                    st.forget_all();
                }
            }
        });
}
