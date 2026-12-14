pub mod bridge;
pub mod commands;
pub mod error;
pub mod notifications;
pub mod state;

use std::sync::Arc;

use subsslayer_core::keychain::KeychainManager;
use tauri::Manager;

use crate::bridge::start_pairing_bridge;
use crate::commands::unlock_vault_with_store;
use crate::notifications::{setup_system_tray, spawn_background_alert_checker};
use crate::state::{AppState, load_default_playbooks};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&app_data_dir)?;
            let db_path = app_data_dir.join("vault.db");

            let resource_dir = app.path().resource_dir().ok();
            let playbooks = load_default_playbooks(resource_dir.as_deref());

            let keychain = KeychainManager::system();
            let pairing_token = match keychain.get_or_create_pairing_token() {
                Ok(token) => token,
                Err(err) => {
                    eprintln!("Failed to initialize OS Keychain pairing token: {err}");
                    String::new()
                }
            };

            let state = AppState::new(db_path.clone(), playbooks, pairing_token);

            // Auto-unlock existing vault seamlessly via OS Keychain if vault.db already exists.
            if db_path.exists() {
                let _ = unlock_vault_with_store(&state, &keychain);
            }

            setup_system_tray(app.handle(), Arc::clone(&state))?;
            spawn_background_alert_checker(app.handle().clone(), Arc::clone(&state));

            let bridge_state = Arc::clone(&state);
            let app_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                if let Err(err) = start_pairing_bridge(bridge_state, Some(app_handle)).await {
                    eprintln!("Failed to start SubsSlayer local pairing bridge: {err}");
                }
            });

            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_vault_status,
            commands::complete_onboarding,
            commands::unlock_vault,
            commands::lock_vault,
            commands::list_sources,
            commands::set_base_currency,
            commands::inspect_csv_file_headers,
            commands::inspect_csv_bytes,
            commands::import_csv_transactions,
            commands::import_csv_bytes,
            commands::import_ofx_transactions,
            commands::import_ofx_bytes,
            commands::scan_local_email_file,
            commands::scan_local_email_bytes,
            commands::save_imap_source,
            commands::scan_imap_source,
            commands::list_subscriptions,
            commands::upsert_subscription,
            commands::slay_subscription,
            commands::delete_subscription,
            commands::get_dashboard_analytics,
            commands::list_playbooks,
            commands::get_playbook,
            commands::sync_playbooks_from_dir,
            commands::list_alert_rules,
            commands::upsert_alert_rule,
            commands::run_alert_check,
            commands::export_ics_calendar,
            commands::get_currency_rates,
            commands::set_manual_currency_rate,
            commands::update_currency_rates_online,
            commands::get_pairing_info,
            commands::regenerate_pairing_token,
            commands::export_vault_backup_json,
            commands::write_binary_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running SubsSlayer Tauri application");
}
