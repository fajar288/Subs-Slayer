use std::sync::Arc;

use axum::http::StatusCode;
use jiff::{Timestamp, civil::date};
use subsslayer_core::domain::{BillingCycle, Currency, SubscriptionStatus};
use subsslayer_core::ingestion::CsvBankProfile;
use subsslayer_core::keychain::{InMemorySecretStore, KeychainManager};
use subsslayer_core::domain::SourceKind;
use subsslayer_core::storage::Database;
use subsslayer_desktop_lib::bridge::{TrackTrialRequest, start_pairing_bridge};
use subsslayer_desktop_lib::commands::{
    UpsertSubscriptionInput, complete_onboarding_with_store, compute_dashboard_analytics_core,
    decode_standard_base64, export_vault_backup_json_core, import_statement_bytes,
    parse_frankfurter_rates_json, regenerate_pairing_token_with_store, upsert_subscription_core,
};
use subsslayer_desktop_lib::notifications::prepare_due_notifications;
use subsslayer_desktop_lib::state::{AppState, SETTING_CURRENCY_RATES, load_default_playbooks};

#[tokio::test]
async fn pairing_bridge_enforces_token_and_tracks_trials_into_vault() {
    let tmp = tempfile::tempdir().unwrap();
    let db_path = tmp.path().join("bridge-test.db");
    let playbooks = load_default_playbooks(None);
    let state = AppState::new(db_path, playbooks, "secret-pairing-token-123".to_owned());

    let addr = start_pairing_bridge(Arc::clone(&state), None)
        .await
        .unwrap();
    let base_url = format!("http://{addr}");
    let client = reqwest::Client::new();

    // 1. Public health check shows vault locked
    let health: serde_json::Value = client
        .get(format!("{base_url}/health"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(health["vault_unlocked"], false);

    // 2. Unauthorized playbook read is rejected with 401
    let unauth_resp = client
        .get(format!("{base_url}/v1/playbooks"))
        .send()
        .await
        .unwrap();
    assert_eq!(unauth_resp.status(), StatusCode::UNAUTHORIZED);

    // 3. Authenticated trial track while vault is locked returns 423 Locked
    let payload = TrackTrialRequest {
        vendor_id: Some("adobe-creative-cloud".to_owned()),
        display_name: "Adobe Creative Cloud Trial".to_owned(),
        category: None,
        amount_minor: Some(5999),
        currency: Some("USD".to_owned()),
        billing_cycle: Some(BillingCycle::Monthly),
        trial_ends_at: date(2026, 12, 24),
        next_billing_date: None,
        checkout_url: Some("https://commerce.adobe.com/checkout".to_owned()),
        notes: None,
    };
    let locked_resp = client
        .post(format!("{base_url}/v1/trials/track"))
        .bearer_auth("secret-pairing-token-123")
        .json(&payload)
        .send()
        .await
        .unwrap();
    assert_eq!(locked_resp.status(), StatusCode::LOCKED);

    // 4. Unlock in-memory SQLCipher vault and retry -> 201 Created and persisted!
    {
        let db = Database::open_in_memory("test-vault-key").unwrap();
        *state.db.lock().unwrap() = Some(db);
    }

    let ok_resp = client
        .post(format!("{base_url}/v1/trials/track"))
        .bearer_auth("secret-pairing-token-123")
        .json(&payload)
        .send()
        .await
        .unwrap();
    assert_eq!(ok_resp.status(), StatusCode::CREATED);

    let subs = state
        .with_db(|db| Ok(db.list_subscriptions(Some(SubscriptionStatus::Active))?))
        .unwrap();
    assert_eq!(subs.len(), 1);
    assert_eq!(subs[0].category, "productivity");
    assert!(subs[0].is_trial);
    assert_eq!(subs[0].trial_ends_at, Some(date(2026, 12, 24)));
}

#[test]
fn prepares_due_trial_notifications_and_marks_dispatched() {
    let mut db = Database::open_in_memory("notif-test-key").unwrap();
    let now = date(2026, 12, 8)
        .at(10, 0, 0, 0)
        .to_zoned_datetime(jiff::tz::TimeZone::UTC)
        .unwrap()
        .timestamp();

    let sub = subsslayer_core::domain::Subscription::new(
        subsslayer_core::domain::NewSubscription {
            vendor_id: Some("adobe-creative-cloud".to_owned()),
            display_name: "Adobe CC".to_owned(),
            category: "productivity".to_owned(),
            price: subsslayer_core::domain::Money::new(5999, Currency::new("USD").unwrap()),
            billing_cycle: BillingCycle::Monthly,
            next_billing_date: Some(date(2026, 12, 10)),
            is_trial: true,
            trial_ends_at: Some(date(2026, 12, 10)),
            notes: None,
        },
        now,
    )
    .unwrap();
    db.upsert_subscription(&sub).unwrap();

    let due = prepare_due_notifications(&mut db, now).unwrap();
    assert!(!due.is_empty());
    assert!(due[0].title.contains("Free Trial Ending: Adobe CC"));

    for item in &due {
        assert!(db.mark_alert_dispatched(&item.alert_id, now).unwrap());
    }
    let after = prepare_due_notifications(&mut db, now).unwrap();
    assert!(after.is_empty());
}

#[test]
fn onboarding_csv_import_subscription_crud_and_analytics_work_end_to_end() {
    let dir = tempfile::tempdir().unwrap();
    let db_path = dir.path().join("vault.db");
    let playbooks = load_default_playbooks(None);
    let state = AppState::new(db_path, playbooks, "pair-token".to_owned());
    let keychain = KeychainManager::with_store(InMemorySecretStore::new());

    let status = complete_onboarding_with_store(&state, &keychain, "USD", true).unwrap();
    assert!(status.initialized);
    assert!(status.unlocked);
    assert_eq!(status.base_currency, "USD");
    assert!(status.playbook_count >= 30);

    // Rotate pairing token via KeychainManager
    let rotated = regenerate_pairing_token_with_store(&state, &keychain).unwrap();
    assert_eq!(rotated.len(), 64);
    assert_eq!(state.current_pairing_token().unwrap(), rotated);

    // Import synthetic CSV statement containing Netflix price hike
    let csv_bytes = b"Date,Description,Amount\n2026-09-10,NETFLIX.COM,-15.49\n2026-10-10,NETFLIX.COM,-15.49\n2026-11-10,NETFLIX.COM,-17.99\n";
    let profile = CsvBankProfile::standard("main", "Main", Currency::new("USD").unwrap());
    let parser = subsslayer_core::ingestion::CsvBankParser::new(profile);
    let import_res = import_statement_bytes(
        &state,
        &parser,
        SourceKind::CsvProfile,
        "Main Bank",
        None,
        csv_bytes,
        false,
    )
    .unwrap();
    assert_eq!(import_res.inserted_count, 3);
    assert_eq!(import_res.detected_subscriptions.len(), 1);
    assert_eq!(import_res.price_creeps.len(), 1);

    // Create two overlapping ai-assistant subscriptions (one in EUR) + test currency rate parsing
    let sub1 = state
        .with_db(|db| {
            upsert_subscription_core(
                db,
                UpsertSubscriptionInput {
                    id: None,
                    vendor_id: Some("openai-chatgpt".to_owned()),
                    display_name: "ChatGPT Plus".to_owned(),
                    category: "ai-assistant".to_owned(),
                    amount_minor: 2000,
                    currency: "USD".to_owned(),
                    billing_cycle: BillingCycle::Monthly,
                    next_billing_date: Some(date(2026, 12, 20)),
                    is_trial: false,
                    trial_ends_at: None,
                    status: None,
                    notes: None,
                },
                Timestamp::now(),
            )
        })
        .unwrap();

    let _sub2 = state
        .with_db(|db| {
            upsert_subscription_core(
                db,
                UpsertSubscriptionInput {
                    id: None,
                    vendor_id: Some("anthropic-claude".to_owned()),
                    display_name: "Claude Pro".to_owned(),
                    category: "ai-assistant".to_owned(),
                    amount_minor: 1800,
                    currency: "EUR".to_owned(),
                    billing_cycle: BillingCycle::Monthly,
                    next_billing_date: Some(date(2026, 12, 25)),
                    is_trial: true,
                    trial_ends_at: Some(date(2026, 12, 18)),
                    status: None,
                    notes: None,
                },
                Timestamp::now(),
            )
        })
        .unwrap();

    let rates = parse_frankfurter_rates_json(
        r#"{"amount":1.0,"base":"USD","date":"2026-12-10","rates":{"EUR":0.9}}"#,
        "USD",
    )
    .unwrap();
    assert_eq!(rates.get("EUR").copied(), Some(0.9));

    let rates_json = serde_json::to_string(&rates).unwrap();
    state
        .with_db(|db| {
            db.set_setting(SETTING_CURRENCY_RATES, &rates_json, Timestamp::now())?;
            Ok(())
        })
        .unwrap();

    let analytics = {
        let reg = state.playbooks.read().unwrap();
        state
            .with_db(|db| compute_dashboard_analytics_core(db, &reg))
            .unwrap()
    };
    assert_eq!(analytics.active_count, 2);
    assert_eq!(analytics.trial_count, 1);
    assert_eq!(analytics.overlaps.len(), 1);
    assert_eq!(analytics.overlaps[0].category, "ai-assistant");
    assert_eq!(
        analytics
            .estimated_annual_total_base
            .as_ref()
            .map(|m| m.amount_minor),
        Some(48_000)
    );

    // Export JSON backup snapshot (no plaintext secrets)
    let backup_json = state.with_db(|db| export_vault_backup_json_core(db)).unwrap();
    let parsed_backup: serde_json::Value = serde_json::from_str(&backup_json).unwrap();
    assert_eq!(parsed_backup["base_currency"], "USD");
    assert_eq!(parsed_backup["subscriptions"].as_array().unwrap().len(), 2);

    // Slay & delete subscription
    state
        .with_db(|db| {
            let mut s = db.get_subscription(&sub1.id)?;
            s.mark_slayed(Timestamp::now());
            db.upsert_subscription(&s)?;
            assert!(db.delete_subscription(&s.id)?);
            Ok(())
        })
        .unwrap();
}

#[test]
fn decodes_standard_and_data_url_base64_payloads() {
    let raw = decode_standard_base64("data:image/png;base64,U3Vic1NsYXllcg==").unwrap();
    assert_eq!(raw, b"SubsSlayer");
    assert!(decode_standard_base64("not-valid!").is_err());
}
