use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use jiff::Timestamp;
use subsslayer_core::alerts::{
    AlertScheduleOptions, default_mvp_alert_rules, schedule_alerts_for_subscriptions,
};
use subsslayer_core::domain::{AlertChannel, Subscription, SubscriptionStatus};
use subsslayer_core::storage::Database;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

use crate::error::AppResult;
use crate::state::AppState;

const TRAY_CHECK_INTERVAL_SECS: u64 = 1800;

/// Summary of an alert that became due and is ready for native desktop notification.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DueNotification {
    pub alert_id: String,
    pub subscription_id: String,
    pub title: String,
    pub body: String,
}

/// Initializes the system tray icon and menu (`Open`, `Check Trial Alerts`, `Quit`).
pub fn setup_system_tray(app: &AppHandle, state: Arc<AppState>) -> AppResult<()> {
    let open_item = MenuItem::with_id(app, "open", "Open SubsSlayer", true, None::<&str>)?;
    let check_item = MenuItem::with_id(
        app,
        "check_alerts",
        "Check Trial & Renewal Alerts",
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit SubsSlayer", true, None::<&str>)?;

    let menu = Menu::with_items(app, &[&open_item, &check_item, &quit_item])?;
    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))?;

    let tray_state = Arc::clone(&state);
    TrayIconBuilder::with_id("subsslayer-tray")
        .icon(icon)
        .tooltip("SubsSlayer — Local Subscription & Trial Guard")
        .menu(&menu)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "open" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
            "check_alerts" => {
                let handle = app.clone();
                let st = Arc::clone(&tray_state);
                tauri::async_runtime::spawn(async move {
                    let _ = run_alert_check_and_notify(&handle, &st);
                });
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
                && let Some(window) = tray.app_handle().get_webview_window("main")
            {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        })
        .build(app)?;

    Ok(())
}

/// Spawns a periodic background task checking for upcoming trial expirations and renewals.
pub fn spawn_background_alert_checker(app: AppHandle, state: Arc<AppState>) {
    tauri::async_runtime::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(TRAY_CHECK_INTERVAL_SECS));
        loop {
            ticker.tick().await;
            let _ = run_alert_check_and_notify(&app, &state);
        }
    });
}

/// Schedules any missing alerts in the unlocked vault, fetches due desktop alerts,
/// dispatches native OS notifications, and marks them dispatched.
pub fn run_alert_check_and_notify(app: &AppHandle, state: &AppState) -> AppResult<usize> {
    let now = Timestamp::now();
    let due = state.with_db(|db| prepare_due_notifications(db, now))?;
    if due.is_empty() {
        return Ok(0);
    }

    let mut sent = 0usize;
    for item in &due {
        let res = app
            .notification()
            .builder()
            .title(&item.title)
            .body(&item.body)
            .show();

        if res.is_ok() {
            let alert_id = item.alert_id.clone();
            let _ = state.with_db(|db| {
                db.mark_alert_dispatched(&alert_id, now)?;
                Ok(())
            });
            sent += 1;
        }
    }
    Ok(sent)
}

/// Pure database workflow: ensures default MVP rules exist if none are configured,
/// materializes missing alerts, and returns all due `DesktopNotification` payloads.
pub fn prepare_due_notifications(
    db: &mut Database,
    now: Timestamp,
) -> AppResult<Vec<DueNotification>> {
    let mut rules = db.list_alert_rules()?;
    if rules.is_empty() {
        rules = default_mvp_alert_rules()?;
        for rule in &rules {
            db.upsert_alert_rule(rule)?;
        }
    }

    let subs = db.list_subscriptions(Some(SubscriptionStatus::Active))?;
    let existing = db.list_all_alerts()?;
    let new_alerts = schedule_alerts_for_subscriptions(
        &subs,
        &rules,
        &existing,
        &AlertScheduleOptions::default(),
        now,
    )?;
    for alert in &new_alerts {
        db.insert_alert(alert)?;
    }

    let sub_map: HashMap<String, Subscription> =
        subs.into_iter().map(|s| (s.id.clone(), s)).collect();
    let pending = db.list_pending_alerts(now)?;

    let mut out = Vec::new();
    for alert in pending {
        if alert.channel != AlertChannel::DesktopNotification {
            continue;
        }
        let Some(sub) = sub_map.get(&alert.subscription_id) else {
            continue;
        };
        let (title, body) = format_notification_copy(sub);
        out.push(DueNotification {
            alert_id: alert.id,
            subscription_id: sub.id.clone(),
            title,
            body,
        });
    }

    Ok(out)
}

fn format_notification_copy(sub: &Subscription) -> (String, String) {
    if sub.is_trial
        && let Some(trial_end) = sub.trial_ends_at
    {
        return (
            format!("Free Trial Ending: {}", sub.display_name),
            format!("Trial ends on {trial_end}. Review cancellation steps in SubsSlayer."),
        );
    }
    if let Some(next_date) = sub.next_billing_date {
        return (
            format!("Upcoming Renewal: {}", sub.display_name),
            format!("Next charge scheduled on {next_date}."),
        );
    }
    (
        format!("Subscription Reminder: {}", sub.display_name),
        "Check your subscription status in SubsSlayer.".to_owned(),
    )
}
