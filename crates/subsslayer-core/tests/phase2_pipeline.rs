use std::path::PathBuf;

use jiff::{SignedDuration, Timestamp, civil::date};
use subsslayer_core::alerts::{
    AlertScheduleOptions, IcsExportOptions, default_mvp_alert_rules, generate_ics_for_subscriptions,
    schedule_alerts_for_subscriptions,
};
use subsslayer_core::detection::{
    DEFAULT_PRICE_CREEP_THRESHOLD_PERCENT, RecurringDetectionConfig, detect_category_overlaps,
    detect_price_creep, detect_recurring_subscriptions, normalize_merchant,
};
use subsslayer_core::domain::{
    BillingCycle, Currency, Money, NewSubscription, Source, SourceKind, Subscription,
};
use subsslayer_core::ingestion::{
    BankParser, CsvBankParser, CsvBankProfile, OfxBankParser, parse_eml_finding,
    parse_mbox_findings,
};
use subsslayer_core::playbooks::PlaybookRegistry;
use subsslayer_core::storage::{Database, InsertBatchStats};

fn load_registry() -> PlaybookRegistry {
    let vendors_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("crates dir")
        .parent()
        .expect("repo root")
        .join("registry")
        .join("vendors");
    PlaybookRegistry::load_from_dir(&vendors_dir).expect("vendor playbooks should load")
}

#[test]
fn full_phase2_synthetic_csv_to_detection_alerts_and_ics_pipeline() {
    let registry = load_registry();
    let usd = Currency::new("USD").unwrap();
    let now = date(2026, 12, 10)
        .at(9, 0, 0, 0)
        .to_zoned_datetime(jiff::tz::TimeZone::UTC)
        .unwrap()
        .timestamp();

    let mut db = Database::open_in_memory("phase2-test-key").unwrap();
    let csv_source = Source::new(SourceKind::CsvProfile, "Checking CSV", None, now).unwrap();
    db.upsert_source(&csv_source).unwrap();

    // Synthetic CSV statement containing:
    // - Netflix monthly with a silent >3% price hike ($15.49 -> $15.49 -> $17.99)
    // - OpenAI ChatGPT monthly ($20.00 x 2)
    // - One-off grocery noise
    let csv_fixture = br#"Date,Description,Amount
2026-09-15,POS DEBIT NETFLIX.COM 866-579-7172,-15.49
2026-10-16,RECURRING NETFLIX *866,-15.49
2026-11-15,NETFLIX.COM,-17.99
2026-10-20,OPENAI *CHATGPT,-20.00
2026-11-20,OPENAI *CHATGPT,-20.00
2026-11-22,TRADER JOE'S #104,-48.20
"#;

    let parser = CsvBankParser::new(CsvBankProfile::standard(
        "checking",
        "Checking Standard",
        usd.clone(),
    ));
    let mut txs = parser
        .parse_transactions(&csv_source.id, csv_fixture, now)
        .unwrap();
    assert_eq!(txs.len(), 6);

    for tx in &mut txs {
        let norm = normalize_merchant(&tx.raw_description, &registry);
        tx.normalized_merchant = Some(norm.display_name);
    }

    // Store & verify idempotent SHA-256 deduplication on re-import.
    let first_insert = db.insert_transactions_batch(&txs).unwrap();
    assert_eq!(
        first_insert,
        InsertBatchStats {
            inserted: 6,
            duplicates_skipped: 0
        }
    );
    let second_insert = db.insert_transactions_batch(&txs).unwrap();
    assert_eq!(
        second_insert,
        InsertBatchStats {
            inserted: 0,
            duplicates_skipped: 6
        }
    );

    let stored_txs = db.list_transactions_for_source(&csv_source.id).unwrap();
    let detected = detect_recurring_subscriptions(
        &stored_txs,
        &registry,
        &RecurringDetectionConfig::default(),
    );
    assert_eq!(detected.len(), 2);

    let netflix_candidate = detected
        .iter()
        .find(|d| d.vendor_id.as_deref() == Some("netflix"))
        .expect("netflix should be detected");
    assert_eq!(netflix_candidate.billing_cycle, BillingCycle::Monthly);
    assert_eq!(netflix_candidate.next_billing_date, Some(date(2026, 12, 15)));

    let netflix_txs: Vec<_> = stored_txs
        .iter()
        .filter(|t| netflix_candidate.transaction_ids.contains(&t.id))
        .cloned()
        .collect();
    let creep = detect_price_creep(
        None,
        netflix_candidate.vendor_id.clone(),
        &netflix_candidate.display_name,
        &netflix_txs,
        DEFAULT_PRICE_CREEP_THRESHOLD_PERCENT,
    )
    .expect("Netflix 16% hike must trigger price creep");
    assert_eq!(creep.increase_minor, 250);

    // Also parse an OFX statement and synthetic EML trial confirmation for Claude Pro.
    let ofx_fixture = br#"
<OFX>
<BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261110<TRNAMT>-11.99<NAME>SPOTIFY USA</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>"#;
    let ofx_txs = OfxBankParser::new(usd.clone())
        .parse_transactions(&csv_source.id, ofx_fixture, now)
        .unwrap();
    assert_eq!(ofx_txs.len(), 1);
    assert_eq!(
        normalize_merchant(&ofx_txs[0].raw_description, &registry)
            .vendor_id
            .as_deref(),
        Some("spotify")
    );

    let claude_trial_eml = br#"From: Anthropic <billing@mail.anthropic.com>
Subject: Your Claude Pro free trial confirmation
Date: Thu, 10 Dec 2026 08:00:00 +0000
Content-Type: text/plain; charset=utf-8

Welcome! Your 7-day free trial starts today and ends on 2026-12-17.
After your trial, you will be charged $20.00 monthly.
"#;
    let email_finding = parse_eml_finding(claude_trial_eml, &registry)
        .unwrap()
        .expect("Claude trial email should be extracted");
    assert_eq!(
        email_finding.matched_vendor_id.as_deref(),
        Some("anthropic-claude")
    );
    assert!(email_finding.is_trial);
    assert_eq!(email_finding.trial_ends_at, Some(date(2026, 12, 17)));

    // Convert ChatGPT + Claude trial into persisted Subscriptions and verify category overlap.
    let mut active_subs = Vec::new();
    for cand in &detected {
        let sub = Subscription::new(
            NewSubscription {
                vendor_id: cand.vendor_id.clone(),
                display_name: cand.display_name.clone(),
                category: cand.category.clone(),
                price: cand.latest_price.clone(),
                billing_cycle: cand.billing_cycle,
                next_billing_date: cand.next_billing_date,
                is_trial: false,
                trial_ends_at: None,
                notes: None,
            },
            now,
        )
        .unwrap();
        db.upsert_subscription(&sub).unwrap();
        active_subs.push(sub);
    }

    let claude_sub = Subscription::new(
        NewSubscription {
            vendor_id: email_finding.matched_vendor_id.clone(),
            display_name: email_finding
                .vendor_name
                .clone()
                .unwrap_or_else(|| "Claude Pro".to_owned()),
            category: "ai-assistant".to_owned(),
            price: email_finding
                .amount
                .clone()
                .unwrap_or_else(|| Money::new(2000, usd)),
            billing_cycle: email_finding
                .billing_cycle
                .unwrap_or(BillingCycle::Monthly),
            next_billing_date: email_finding.next_billing_date,
            is_trial: email_finding.is_trial,
            trial_ends_at: email_finding.trial_ends_at,
            notes: None,
        },
        now,
    )
    .unwrap();
    db.upsert_subscription(&claude_sub).unwrap();
    active_subs.push(claude_sub);

    let overlaps = detect_category_overlaps(&active_subs);
    assert_eq!(overlaps.len(), 1);
    assert_eq!(overlaps[0].category, "ai-assistant");
    assert_eq!(overlaps[0].subscriptions.len(), 2);

    // Schedule H-3 / H-1 alerts, persist them, and verify pending lookup + .ics export.
    let rules = default_mvp_alert_rules().unwrap();
    for rule in &rules {
        db.upsert_alert_rule(rule).unwrap();
    }
    let scheduled = schedule_alerts_for_subscriptions(
        &active_subs,
        &rules,
        &[],
        &AlertScheduleOptions::default(),
        now,
    )
    .unwrap();
    assert!(!scheduled.is_empty());
    for alert in &scheduled {
        db.insert_alert(alert).unwrap();
    }
    let future_check = now.checked_add(SignedDuration::from_hours(24 * 10)).unwrap();
    assert_eq!(
        db.list_pending_alerts(future_check).unwrap().len(),
        scheduled.len()
    );

    let ics = generate_ics_for_subscriptions(
        &active_subs,
        Some(&registry),
        &IcsExportOptions::default(),
        now,
    )
    .unwrap();
    assert!(ics.contains("BEGIN:VCALENDAR\r\n"));
    assert!(ics.contains("https://www.netflix.com/cancelplan"));
    assert!(ics.contains("https://claude.ai/settings/billing"));

    // Sanity check mbox parsing in the same integration suite.
    let mbox_bytes = b"From info@dropbox.com Thu Dec 10 08:00:00 2026\nFrom: Dropbox <no-reply@dropboxmail.com>\nSubject: Your Dropbox Plus invoice\nDate: Thu, 10 Dec 2026 08:00:00 +0000\n\nTotal: $11.99 /month\n";
    let mbox_findings = parse_mbox_findings(mbox_bytes, &registry).unwrap();
    assert_eq!(mbox_findings.len(), 1);
    assert_eq!(
        mbox_findings[0].matched_vendor_id.as_deref(),
        Some("dropbox")
    );
}

#[test]
fn parses_10000_csv_rows_within_performance_budget() {
    use std::fmt::Write as _;
    let mut csv_buf = String::from("Date,Description,Amount\n");
    for i in 0..10_000 {
        let day = (i % 28) + 1;
        let _ = writeln!(csv_buf, "2026-11-{day:02},NETFLIX.COM #{i},-15.49");
    }

    let parser = CsvBankParser::new(CsvBankProfile::standard(
        "perf",
        "Perf",
        Currency::new("USD").unwrap(),
    ));
    let start = std::time::Instant::now();
    let txs = parser
        .parse_transactions("src-perf", csv_buf.as_bytes(), Timestamp::now())
        .unwrap();
    let elapsed = start.elapsed();

    assert_eq!(txs.len(), 10_000);
    assert!(
        elapsed.as_secs_f64() < 2.0,
        "10,000-row CSV parse took {:?} (PRD US-1.1 requires < 2s)",
        elapsed
    );
}
