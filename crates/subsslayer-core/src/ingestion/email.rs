use jiff::{ToSpan, civil::Date};
use mail_parser::decoders::html::html_to_text;
use mail_parser::mailbox::mbox::MessageIterator;
use mail_parser::{DateTime as MailDateTime, MessageParser};
use serde::{Deserialize, Serialize};

use crate::detection::normalizer::{MatchKind, normalize_merchant};
use crate::domain::{BillingCycle, Currency, Money};
use crate::error::{IngestionError, Result, SubsSlayerError};
use crate::playbooks::PlaybookRegistry;

use super::parse::{DateFormat, DecimalSeparator, parse_decimal_amount_minor, parse_global_date};

/// Maximum `.eml` message payload size accepted by the local parser (25 MiB).
pub const MAX_EML_PAYLOAD_BYTES: usize = 25 * 1024 * 1024;
/// Maximum `.mbox` archive payload size accepted by the local parser (100 MiB).
pub const MAX_MBOX_PAYLOAD_BYTES: usize = 100 * 1024 * 1024;

/// Classification of a subscription-related email message.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EmailFindingKind {
    TrialConfirmation,
    Receipt,
    RenewalNotice,
    CancellationConfirmation,
}

/// Structured subscription / free-trial finding extracted locally from an email.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExtractedEmailFinding {
    pub message_id: Option<String>,
    pub sender_address: Option<String>,
    pub sender_domain: Option<String>,
    pub subject: String,
    pub received_at: Option<Date>,
    pub matched_vendor_id: Option<String>,
    pub vendor_name: Option<String>,
    pub kind: EmailFindingKind,
    pub is_trial: bool,
    pub trial_ends_at: Option<Date>,
    pub next_billing_date: Option<Date>,
    pub amount: Option<Money>,
    pub billing_cycle: Option<BillingCycle>,
    pub confidence: f64,
}

/// Parses a single RFC 5322 `.eml` payload and extracts subscription/trial metadata
/// if the email matches subscription, receipt, invoice, renewal, or trial signals.
pub fn parse_eml_finding(
    raw_eml: &[u8],
    registry: &PlaybookRegistry,
) -> Result<Option<ExtractedEmailFinding>> {
    if raw_eml.len() > MAX_EML_PAYLOAD_BYTES {
        return Err(SubsSlayerError::Ingestion(IngestionError::EmailParse(
            format!(
                ".eml payload exceeds maximum allowed size of {} bytes",
                MAX_EML_PAYLOAD_BYTES
            ),
        )));
    }
    if raw_eml.trim_ascii().is_empty() {
        return Err(SubsSlayerError::Ingestion(IngestionError::EmailParse(
            "empty .eml payload".to_owned(),
        )));
    }

    let parser = MessageParser::default();
    let msg = parser.parse(raw_eml).ok_or_else(|| {
        SubsSlayerError::Ingestion(IngestionError::EmailParse(
            "failed to parse RFC 5322 message".to_owned(),
        ))
    })?;

    let subject = msg.subject().unwrap_or("").trim().to_owned();
    let message_id = msg.message_id().map(|s| s.trim().to_owned());

    let sender_address = msg
        .from()
        .and_then(|addr| addr.first())
        .and_then(|entry| entry.address.as_deref())
        .map(|s| s.trim().to_ascii_lowercase());

    let sender_domain = sender_address
        .as_deref()
        .and_then(|addr| addr.rsplit_once('@').map(|(_, dom)| dom.to_owned()));

    let received_at = msg.date().and_then(mail_datetime_to_date);

    let text_body = msg
        .body_text(0)
        .map(|c| c.into_owned())
        .or_else(|| msg.body_html(0).map(|html| html_to_text(&html)))
        .unwrap_or_default();

    let combined = format!("{subject}\n{text_body}");
    let lower = combined.to_ascii_lowercase();

    // Match vendor by sender domain first, then fall back to subject/body descriptor matching.
    let domain_match = sender_domain
        .as_deref()
        .and_then(|dom| registry.find_by_email_domain(dom));

    let (matched_vendor_id, vendor_name, mut confidence): (Option<String>, Option<String>, f64) =
        if let Some(pb) = domain_match {
            (Some(pb.id.clone()), Some(pb.name.clone()), 0.90)
        } else {
            let probe = format!("{subject} {}", first_n_chars(&text_body, 300));
            let norm = normalize_merchant(&probe, registry);
            if norm.match_kind != MatchKind::Unmatched {
                (norm.vendor_id, Some(norm.display_name), 0.72)
            } else {
                (None, None, 0.45)
            }
        };

    let Some(kind) = classify_email_kind(&lower) else {
        return Ok(None);
    };

    let is_trial = kind == EmailFindingKind::TrialConfirmation
        || contains_any(&lower, &["free trial", "trial ends", "trial expires", "uji coba"]);
    let amount = extract_amount_near_keywords(&combined);
    let billing_cycle = infer_billing_cycle(&lower);

    let extracted_date = extract_relevant_date(&combined, received_at, is_trial);
    let (trial_ends_at, next_billing_date) = match kind {
        EmailFindingKind::TrialConfirmation => (extracted_date, extracted_date),
        EmailFindingKind::RenewalNotice | EmailFindingKind::Receipt => (None, extracted_date),
        EmailFindingKind::CancellationConfirmation => (None, None),
    };

    if amount.is_some() {
        confidence += 0.05;
    }
    if extracted_date.is_some() {
        confidence += 0.05;
    }

    Ok(Some(ExtractedEmailFinding {
        message_id,
        sender_address,
        sender_domain,
        subject,
        received_at,
        matched_vendor_id,
        vendor_name,
        kind,
        is_trial,
        trial_ends_at,
        next_billing_date,
        amount,
        billing_cycle,
        confidence: confidence.min(1.0),
    }))
}

/// Parses an `.mbox` archive containing multiple emails and returns all extracted
/// subscription/trial findings.
pub fn parse_mbox_findings(
    raw_mbox: &[u8],
    registry: &PlaybookRegistry,
) -> Result<Vec<ExtractedEmailFinding>> {
    if raw_mbox.len() > MAX_MBOX_PAYLOAD_BYTES {
        return Err(SubsSlayerError::Ingestion(IngestionError::EmailParse(
            format!(
                ".mbox payload exceeds maximum allowed size of {} bytes",
                MAX_MBOX_PAYLOAD_BYTES
            ),
        )));
    }
    let mut findings = Vec::new();
    for item in MessageIterator::new(raw_mbox) {
        let mbox_msg = item.map_err(|err| {
            SubsSlayerError::Ingestion(IngestionError::EmailParse(format!(
                "failed to iterate .mbox entry: {err}"
            )))
        })?;
        if mbox_msg.contents().trim_ascii().is_empty() {
            continue;
        }
        if let Some(finding) = parse_eml_finding(mbox_msg.contents(), registry)? {
            findings.push(finding);
        }
    }
    Ok(findings)
}

fn classify_email_kind(lower: &str) -> Option<EmailFindingKind> {
    if contains_any(
        lower,
        &[
            "cancellation confirmed",
            "subscription cancelled",
            "subscription canceled",
            "has been canceled",
            "has been cancelled",
            "successfully canceled",
            "successfully cancelled",
        ],
    ) {
        return Some(EmailFindingKind::CancellationConfirmation);
    }

    if contains_any(
        lower,
        &[
            "free trial",
            "trial started",
            "trial begins",
            "trial ends",
            "trial expires",
            "trial period",
            "percobaan gratis",
            "uji coba",
        ],
    ) {
        return Some(EmailFindingKind::TrialConfirmation);
    }

    if contains_any(
        lower,
        &[
            "receipt",
            "invoice",
            "payment received",
            "thank you for your payment",
            "billing statement",
            "kwitansi",
        ],
    ) {
        return Some(EmailFindingKind::Receipt);
    }

    if contains_any(
        lower,
        &[
            "upcoming renewal",
            "will renew",
            "will automatically renew",
            "auto-renew",
            "next billing",
            "pembayaran berikutnya",
        ],
    ) {
        return Some(EmailFindingKind::RenewalNotice);
    }

    if contains_any(lower, &["subscription", "renewal", "tagihan", "langganan"]) {
        return Some(EmailFindingKind::Receipt);
    }

    None
}

fn infer_billing_cycle(lower: &str) -> Option<BillingCycle> {
    if contains_any(lower, &["per year", "/year", "/yr", "annual", "yearly", "tahunan"]) {
        Some(BillingCycle::Annual)
    } else if contains_any(lower, &["quarterly", "every 3 months", "per quarter"]) {
        Some(BillingCycle::Quarterly)
    } else if contains_any(
        lower,
        &["per month", "/month", "/mo", "monthly", "every month", "bulanan"],
    ) {
        Some(BillingCycle::Monthly)
    } else if contains_any(lower, &["per week", "/week", "/wk", "weekly", "mingguan"]) {
        Some(BillingCycle::Weekly)
    } else {
        None
    }
}

fn extract_amount_near_keywords(text: &str) -> Option<Money> {
    let mut best: Option<(i32, Money)> = None;

    for line in text.lines() {
        let lower_line = line.to_ascii_lowercase();
        let priority = if contains_any(
            &lower_line,
            &["total", "amount", "charged", "charge", "price", "billed", "plan", "tagihan"],
        ) {
            2
        } else {
            1
        };

        if let Some(money) = extract_money_from_line(line)
            && best.as_ref().is_none_or(|(p, _)| priority > *p)
        {
            best = Some((priority, money));
        }
    }

    best.map(|(_, m)| m)
}

fn extract_money_from_line(line: &str) -> Option<Money> {
    // Prefix currency markers mapped to ISO-4217
    const PREFIXES: &[(&str, &str)] = &[
        ("US$", "USD"),
        ("USD", "USD"),
        ("$", "USD"),
        ("EUR", "EUR"),
        ("€", "EUR"),
        ("GBP", "GBP"),
        ("£", "GBP"),
        ("IDR", "IDR"),
        ("RP", "IDR"),
        ("JPY", "JPY"),
        ("¥", "JPY"),
        ("SGD", "SGD"),
        ("AUD", "AUD"),
        ("CAD", "CAD"),
    ];

    let upper = line.to_ascii_uppercase();
    for &(token, iso) in PREFIXES {
        let mut search_from = 0usize;
        while let Some(rel) = upper[search_from..].find(token) {
            let idx = search_from + rel;
            // Ensure alphabetic prefixes like "RP" or "USD" aren't mid-word (e.g. "SUPPORT").
            let prev_is_alpha = idx > 0
                && upper.as_bytes()[idx - 1].is_ascii_alphabetic()
                && token.bytes().all(|b| b.is_ascii_alphabetic());
            let after_idx = idx + token.len();
            search_from = after_idx;
            if prev_is_alpha {
                continue;
            }

            let after = line[after_idx..].trim_start();
            let num_token: String = after
                .chars()
                .take_while(|c| c.is_ascii_digit() || *c == '.' || *c == ',')
                .collect();
            let trimmed_num = num_token.trim_end_matches(['.', ',']);
            if trimmed_num.chars().any(|c| c.is_ascii_digit())
                && let Ok(curr) = Currency::new(iso)
                && let Ok(minor) =
                    parse_decimal_amount_minor(trimmed_num, &curr, DecimalSeparator::Auto)
                && minor > 0
            {
                return Some(Money::new(minor, curr));
            }
        }
    }

    // Suffix ISO currency codes (e.g., "15.99 USD", "19,99 EUR")
    let tokens: Vec<&str> = line.split_whitespace().collect();
    for pair in tokens.windows(2) {
        let num_cand = pair[0].trim_matches(|c: char| !c.is_ascii_digit() && c != '.' && c != ',');
        let code_cand = pair[1].trim_matches(|c: char| !c.is_ascii_alphabetic());
        if code_cand.len() == 3
            && num_cand.chars().any(|c| c.is_ascii_digit())
            && let Ok(curr) = Currency::new(code_cand)
            && let Ok(minor) = parse_decimal_amount_minor(num_cand, &curr, DecimalSeparator::Auto)
            && minor > 0
        {
            return Some(Money::new(minor, curr));
        }
    }

    None
}

fn extract_relevant_date(
    text: &str,
    received_at: Option<Date>,
    is_trial: bool,
) -> Option<Date> {
    let mut fallback_date: Option<Date> = None;

    for line in text.lines() {
        let lower = line.to_ascii_lowercase();
        let is_target_line = contains_any(
            &lower,
            &[
                "trial ends",
                "trial expires",
                "ends on",
                "expires on",
                "renews on",
                "next billing",
                "billing date",
                "charged on",
                "berakhir pada",
                "perpanjangan",
            ],
        );

        if let Some(date) = find_date_in_line(line) {
            if is_target_line {
                return Some(date);
            }
            if fallback_date.is_none() {
                fallback_date = Some(date);
            }
        }
    }

    if fallback_date.is_some() {
        return fallback_date;
    }

    if is_trial
        && let Some(anchor) = received_at
        && let Some(days) = extract_relative_trial_days(&text.to_ascii_lowercase())
    {
        return anchor.checked_add(i64::from(days).days()).ok();
    }

    None
}

fn find_date_in_line(line: &str) -> Option<Date> {
    let tokens: Vec<&str> = line.split_whitespace().collect();

    // 1. Direct numeric tokens like 2026-12-20, 20/12/2026, 12/20/2026
    for tok in &tokens {
        let clean = tok.trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '/');
        if (clean.contains('-') || clean.contains('/'))
            && clean.len() >= 8
            && clean.len() <= 10
            && let Ok(d) = parse_global_date(clean, DateFormat::Auto)
        {
            return Some(d);
        }
    }

    // 2. Month-name formats: "Dec 20, 2026" or "20 December 2026"
    for w in tokens.windows(3) {
        let a = w[0].trim_matches(|c: char| !c.is_ascii_alphanumeric());
        let b = w[1].trim_matches(|c: char| !c.is_ascii_alphanumeric());
        let c = w[2].trim_matches(|c: char| !c.is_ascii_alphanumeric());

        if let (Some(month), Ok(day), Ok(year)) =
            (parse_month_name(a), b.parse::<i8>(), c.parse::<i16>())
            && (2000..=2100).contains(&year)
            && let Ok(d) = Date::new(year, month, day)
        {
            return Some(d);
        }
        if let (Ok(day), Some(month), Ok(year)) =
            (a.parse::<i8>(), parse_month_name(b), c.parse::<i16>())
            && (2000..=2100).contains(&year)
            && let Ok(d) = Date::new(year, month, day)
        {
            return Some(d);
        }
    }

    None
}

fn parse_month_name(tok: &str) -> Option<i8> {
    match tok.to_ascii_lowercase().as_str() {
        "jan" | "january" | "januari" => Some(1),
        "feb" | "february" | "februari" => Some(2),
        "mar" | "march" | "maret" => Some(3),
        "apr" | "april" => Some(4),
        "may" | "mei" => Some(5),
        "jun" | "june" | "juni" => Some(6),
        "jul" | "july" | "juli" => Some(7),
        "aug" | "august" | "agustus" => Some(8),
        "sep" | "sept" | "september" => Some(9),
        "oct" | "october" | "oktober" => Some(10),
        "nov" | "november" => Some(11),
        "dec" | "december" | "desember" => Some(12),
        _ => None,
    }
}

fn extract_relative_trial_days(lower: &str) -> Option<u16> {
    let normalized = lower.replace('-', " ");
    let words: Vec<&str> = normalized.split_whitespace().collect();
    for w in words.windows(2) {
        if (w[1].starts_with("day") || w[1].starts_with("hari"))
            && let Ok(days) = w[0].parse::<u16>()
            && (1..=365).contains(&days)
        {
            return Some(days);
        }
    }
    None
}

fn mail_datetime_to_date(dt: &MailDateTime) -> Option<Date> {
    let year = i16::try_from(dt.year).ok()?;
    let month = i8::try_from(dt.month).ok()?;
    let day = i8::try_from(dt.day).ok()?;
    Date::new(year, month, day).ok()
}

fn contains_any(haystack: &str, needles: &[&str]) -> bool {
    needles.iter().any(|n| haystack.contains(n))
}

fn first_n_chars(s: &str, max_chars: usize) -> String {
    s.chars().take(max_chars).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn load_test_registry() -> PlaybookRegistry {
        let vendors_dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .join("registry")
            .join("vendors");
        PlaybookRegistry::load_from_dir(&vendors_dir).unwrap()
    }

    #[test]
    fn parses_free_trial_and_receipt_eml_files() {
        let registry = load_test_registry();

        let trial_eml = br#"From: Adobe <no-reply@mail.adobe.com>
Subject: Welcome to your Adobe Creative Cloud free trial
Date: Tue, 1 Dec 2026 10:00:00 +0000
Message-ID: <trial-1@adobe.com>
Content-Type: text/plain; charset=utf-8

Your 7-day free trial has started.
Your trial ends on Dec 8, 2026, after which you will be billed $59.99 per month.
"#;

        let finding = parse_eml_finding(trial_eml, &registry)
            .unwrap()
            .expect("trial email should match");

        assert_eq!(
            finding.matched_vendor_id.as_deref(),
            Some("adobe-creative-cloud")
        );
        assert_eq!(finding.kind, EmailFindingKind::TrialConfirmation);
        assert!(finding.is_trial);
        assert_eq!(finding.trial_ends_at, Some(jiff::civil::date(2026, 12, 8)));
        assert_eq!(finding.amount.as_ref().map(|m| m.amount_minor), Some(5999));
        assert_eq!(finding.billing_cycle, Some(BillingCycle::Monthly));
    }

    #[test]
    fn parses_mbox_with_multiple_messages_and_ignores_non_billing_mail() {
        let registry = load_test_registry();

        let mbox = br#"From mailer@netflix.com Tue Dec 01 10:00:00 2026
From: Netflix <info@mailer.netflix.com>
Subject: Your Netflix receipt
Date: Tue, 1 Dec 2026 10:00:00 +0000
Content-Type: text/plain; charset=utf-8

Thank you for your payment.
Total charged: $15.49 monthly.
Next billing date: 2027-01-01.

From newsletter@example.com Tue Dec 01 11:00:00 2026
From: Friend <friend@example.com>
Subject: Lunch tomorrow?
Date: Tue, 1 Dec 2026 11:00:00 +0000
Content-Type: text/plain; charset=utf-8

Hey, want to grab coffee?

From billing@openai.com Wed Dec 02 09:00:00 2026
From: OpenAI <noreply@tm.openai.com>
Subject: Your ChatGPT Plus free trial
Date: Wed, 2 Dec 2026 09:00:00 +0000
Content-Type: text/plain; charset=utf-8

Enjoy your 14-day free trial of ChatGPT Plus ($20.00 /month).
"#;

        let findings = parse_mbox_findings(mbox, &registry).unwrap();
        assert_eq!(findings.len(), 2);

        assert_eq!(findings[0].matched_vendor_id.as_deref(), Some("netflix"));
        assert_eq!(findings[0].kind, EmailFindingKind::Receipt);
        assert_eq!(
            findings[0].next_billing_date,
            Some(jiff::civil::date(2027, 1, 1))
        );

        assert_eq!(
            findings[1].matched_vendor_id.as_deref(),
            Some("openai-chatgpt")
        );
        assert_eq!(findings[1].kind, EmailFindingKind::TrialConfirmation);
        // Relative "14-day free trial" anchored to Dec 2, 2026 -> Dec 16, 2026.
        assert_eq!(
            findings[1].trial_ends_at,
            Some(jiff::civil::date(2026, 12, 16))
        );
    }

    #[test]
    fn rejects_oversized_eml_payloads() {
        let registry = load_test_registry();
        let oversized = vec![b'a'; MAX_EML_PAYLOAD_BYTES + 1];
        let err = parse_eml_finding(&oversized, &registry).unwrap_err();
        assert!(err.to_string().contains("maximum allowed size"));
    }
}
