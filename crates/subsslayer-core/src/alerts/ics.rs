use std::fmt::Write as _;

use jiff::{Timestamp, ToSpan, civil::Date};

use crate::domain::{BillingCycle, Money, Subscription, SubscriptionStatus};
use crate::error::{Result, SubsSlayerError, ValidationError};
use crate::playbooks::PlaybookRegistry;

/// Options for generating RFC 5545 `.ics` calendar exports.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IcsExportOptions {
    /// `PRODID` header value written into the `VCALENDAR` container.
    pub prod_id: String,
    /// Reminder lead days emitted as `VALARM` triggers (e.g., `[3, 1]` for H-3 and H-1).
    pub alarm_lead_days: Vec<u16>,
    /// Whether non-active (`Paused` / `Slayed`) subscriptions are included.
    pub include_inactive: bool,
}

impl Default for IcsExportOptions {
    fn default() -> Self {
        Self {
            prod_id: "-//SubsSlayer//Subscription & Trial Calendar//EN".to_owned(),
            alarm_lead_days: vec![3, 1],
            include_inactive: false,
        }
    }
}

/// Generates an RFC 5545 `.ics` calendar string for upcoming trial endings and renewals.
pub fn generate_ics_for_subscriptions(
    subscriptions: &[Subscription],
    playbooks: Option<&PlaybookRegistry>,
    options: &IcsExportOptions,
    now: Timestamp,
) -> Result<String> {
    let dtstamp = format_utc_timestamp(now)?;
    let mut lines = vec![
        "BEGIN:VCALENDAR".to_owned(),
        "VERSION:2.0".to_owned(),
        format!("PRODID:{}", escape_ics_text(&options.prod_id)),
        "CALSCALE:GREGORIAN".to_owned(),
        "METHOD:PUBLISH".to_owned(),
        "X-WR-CALNAME:SubsSlayer Renewals & Trials".to_owned(),
    ];

    for sub in subscriptions {
        if !options.include_inactive && sub.status != SubscriptionStatus::Active {
            continue;
        }

        let playbook = playbooks.and_then(|reg| sub.vendor_id.as_deref().and_then(|id| reg.get(id)));

        if let Some(trial_end) = sub.trial_ends_at {
            append_event(
                &mut lines,
                sub,
                "trial",
                trial_end,
                &format!("Trial Ends: {}", sub.display_name),
                build_description(sub, "Free trial ends", playbook),
                playbook.and_then(|p| p.cancellation.direct_url.as_deref()),
                &dtstamp,
                &options.alarm_lead_days,
            )?;
        }

        if let Some(renewal_date) = sub.next_billing_date {
            let formatted_price = format_money(&sub.price);
            append_event(
                &mut lines,
                sub,
                "renewal",
                renewal_date,
                &format!("Renewal: {} ({})", sub.display_name, formatted_price),
                build_description(sub, "Subscription renewal", playbook),
                playbook.and_then(|p| p.cancellation.direct_url.as_deref()),
                &dtstamp,
                &options.alarm_lead_days,
            )?;
        }
    }

    lines.push("END:VCALENDAR".to_owned());

    let mut out = String::new();
    for line in lines {
        fold_ics_line(&line, &mut out);
    }
    Ok(out)
}

#[allow(clippy::too_many_arguments)]
fn append_event(
    lines: &mut Vec<String>,
    sub: &Subscription,
    kind: &str,
    event_date: Date,
    summary: &str,
    description: String,
    cancel_url: Option<&str>,
    dtstamp: &str,
    alarm_lead_days: &[u16],
) -> Result<()> {
    let next_day = event_date.checked_add(1.day()).map_err(|err| {
        SubsSlayerError::Validation(ValidationError::InvalidDateRange {
            detail: format!("failed to compute DTEND after {event_date}: {err}"),
        })
    })?;

    lines.push("BEGIN:VEVENT".to_owned());
    lines.push(format!("UID:{}-{kind}@subsslayer.local", sub.id));
    lines.push(format!("DTSTAMP:{dtstamp}"));
    lines.push(format!("DTSTART;VALUE=DATE:{}", format_ics_date(event_date)));
    lines.push(format!("DTEND;VALUE=DATE:{}", format_ics_date(next_day)));
    lines.push(format!("SUMMARY:{}", escape_ics_text(summary)));
    lines.push(format!("DESCRIPTION:{}", escape_ics_text(&description)));
    if let Some(safe_url) = cancel_url.and_then(sanitize_ics_http_url) {
        lines.push(format!("URL:{safe_url}"));
    }
    lines.push("STATUS:CONFIRMED".to_owned());
    lines.push("TRANSP:TRANSPARENT".to_owned());

    for &lead_days in alarm_lead_days {
        lines.push("BEGIN:VALARM".to_owned());
        lines.push("ACTION:DISPLAY".to_owned());
        lines.push(format!("DESCRIPTION:{}", escape_ics_text(summary)));
        if lead_days == 0 {
            lines.push("TRIGGER:PT0S".to_owned());
        } else {
            lines.push(format!("TRIGGER:-P{lead_days}D"));
        }
        lines.push("END:VALARM".to_owned());
    }

    lines.push("END:VEVENT".to_owned());
    Ok(())
}

fn build_description(
    sub: &Subscription,
    event_label: &str,
    playbook: Option<&crate::domain::VendorPlaybook>,
) -> String {
    let mut parts = vec![
        format!("{event_label}: {}", sub.display_name),
        format!(
            "Amount: {} ({})",
            format_money(&sub.price),
            cycle_label(sub.billing_cycle)
        ),
        format!("Category: {}", sub.category),
    ];

    if let Some(pb) = playbook {
        if let Some(url) = pb
            .cancellation
            .direct_url
            .as_deref()
            .and_then(sanitize_ics_http_url)
        {
            parts.push(format!("Cancel URL: {url}"));
        }
        if !pb.cancellation.dark_patterns.is_empty() {
            let flags = pb
                .cancellation
                .dark_patterns
                .iter()
                .map(|dp| format!("{dp:?}"))
                .collect::<Vec<_>>()
                .join(", ");
            parts.push(format!("Dark Pattern Warnings: {flags}"));
        }
    }

    if let Some(notes) = &sub.notes
        && !notes.trim().is_empty()
    {
        parts.push(format!("Notes: {}", notes.trim()));
    }

    parts.join("\n")
}

fn cycle_label(cycle: BillingCycle) -> String {
    match cycle {
        BillingCycle::Weekly => "weekly".to_owned(),
        BillingCycle::Biweekly => "biweekly".to_owned(),
        BillingCycle::Monthly => "monthly".to_owned(),
        BillingCycle::Quarterly => "quarterly".to_owned(),
        BillingCycle::Semiannual => "semiannual".to_owned(),
        BillingCycle::Annual => "annual".to_owned(),
        BillingCycle::CustomDays(days) => format!("every {days} days"),
    }
}

fn format_money(money: &Money) -> String {
    let decimals = money.currency.default_decimal_places();
    let abs = money.amount_minor.unsigned_abs();
    let sign = if money.amount_minor < 0 { "-" } else { "" };

    if decimals == 0 {
        format!("{sign}{abs} {}", money.currency)
    } else {
        let factor = 10u64.pow(u32::from(decimals));
        let major = abs / factor;
        let minor = abs % factor;
        let width = usize::from(decimals);
        format!("{sign}{major}.{minor:0width$} {}", money.currency)
    }
}

fn format_ics_date(date: Date) -> String {
    format!("{:04}{:02}{:02}", date.year(), date.month(), date.day())
}

fn format_utc_timestamp(ts: Timestamp) -> Result<String> {
    let zdt = ts.to_zoned_datetime(jiff::tz::TimeZone::UTC);
    Ok(format!(
        "{:04}{:02}{:02}T{:02}{:02}{:02}Z",
        zdt.year(),
        zdt.month(),
        zdt.day(),
        zdt.hour(),
        zdt.minute(),
        zdt.second()
    ))
}

fn sanitize_ics_http_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        Some(trimmed.to_owned())
    } else {
        None
    }
}

fn escape_ics_text(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            ';' => out.push_str("\\;"),
            ',' => out.push_str("\\,"),
            '\n' => out.push_str("\\n"),
            '\r' => {}
            other => out.push(other),
        }
    }
    out
}

/// Folds a single ICS content line at 75 UTF-8 octets using CRLF + single-space continuation.
fn fold_ics_line(line: &str, out: &mut String) {
    const MAX_OCTETS: usize = 75;
    if line.len() <= MAX_OCTETS {
        let _ = write!(out, "{line}\r\n");
        return;
    }

    let mut remaining = line;
    let mut first = true;
    while !remaining.is_empty() {
        let limit = if first { MAX_OCTETS } else { MAX_OCTETS - 1 };
        let split_at = if remaining.len() <= limit {
            remaining.len()
        } else {
            let mut idx = limit;
            while !remaining.is_char_boundary(idx) {
                idx -= 1;
            }
            idx
        };

        let (chunk, rest) = remaining.split_at(split_at);
        if first {
            let _ = write!(out, "{chunk}\r\n");
            first = false;
        } else {
            let _ = write!(out, " {chunk}\r\n");
        }
        remaining = rest;
    }
}

#[cfg(test)]
mod tests {
    use jiff::civil::date;

    use super::*;
    use crate::domain::{Currency, NewSubscription};

    #[test]
    fn generates_rfc5545_ics_with_alarms_and_playbook_url() {
        let now = date(2026, 12, 1)
            .at(9, 0, 0, 0)
            .to_zoned_datetime(jiff::tz::TimeZone::UTC)
            .unwrap()
            .timestamp();
        let usd = Currency::new("USD").unwrap();

        let sub = Subscription::new(
            NewSubscription {
                vendor_id: Some("adobe-creative-cloud".to_owned()),
                display_name: "Adobe Creative Cloud, Pro".to_owned(),
                category: "productivity".to_owned(),
                price: Money::new(5999, usd),
                billing_cycle: BillingCycle::Monthly,
                next_billing_date: Some(date(2026, 12, 20)),
                is_trial: true,
                trial_ends_at: Some(date(2026, 12, 14)),
                notes: Some("Line1\nLine2; special".to_owned()),
            },
            now,
        )
        .unwrap();

        let vendors_dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .join("registry")
            .join("vendors");
        let registry = PlaybookRegistry::load_from_dir(&vendors_dir).unwrap();

        let ics = generate_ics_for_subscriptions(
            &[sub],
            Some(&registry),
            &IcsExportOptions::default(),
            now,
        )
        .unwrap();

        assert!(ics.starts_with("BEGIN:VCALENDAR\r\n"));
        assert!(ics.ends_with("END:VCALENDAR\r\n"));
        assert!(ics.contains("DTSTART;VALUE=DATE:20261214\r\n"));
        assert!(ics.contains("DTSTART;VALUE=DATE:20261220\r\n"));
        assert!(ics.contains("TRIGGER:-P3D\r\n"));
        assert!(ics.contains("TRIGGER:-P1D\r\n"));
        assert!(ics.contains("URL:https://account.adobe.com/plans\r\n"));
        assert!(ics.contains("Adobe Creative Cloud\\, Pro"));
        // Verify line folding never exceeds 75 bytes per physical line.
        for raw_line in ics.split("\r\n").filter(|l| !l.is_empty()) {
            assert!(
                raw_line.len() <= 75,
                "line exceeded 75 bytes ({}): {raw_line}",
                raw_line.len()
            );
        }
    }

    #[test]
    fn sanitize_ics_http_url_rejects_control_chars_and_unsafe_schemes() {
        assert_eq!(
            sanitize_ics_http_url("  https://account.adobe.com/plans  ").as_deref(),
            Some("https://account.adobe.com/plans")
        );
        assert_eq!(
            sanitize_ics_http_url("http://localhost:8080/cancel").as_deref(),
            Some("http://localhost:8080/cancel")
        );
        assert!(sanitize_ics_http_url("https://evil.test\r\nATTACH:http://x").is_none());
        assert!(sanitize_ics_http_url("https://evil.test\nMETHOD:CANCEL").is_none());
        assert!(sanitize_ics_http_url("javascript:alert(1)").is_none());
        assert!(sanitize_ics_http_url("data:text/html,<script>").is_none());
        assert!(sanitize_ics_http_url("   ").is_none());
    }
}
