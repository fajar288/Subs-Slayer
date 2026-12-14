use std::collections::BTreeMap;

use jiff::{Timestamp, ToSpan};
use serde::Serialize;
use subsslayer_core::domain::{Money, SubscriptionStatus};
use subsslayer_core::playbooks::PlaybookRegistry;

use crate::error::{McpError, McpResult};
use crate::protocol::{ResourceContent, ResourceDefinition, ResourceTemplateDefinition};
use crate::redaction::{
    CancellationGuideDto, PlaybookSummaryDto, redact_sensitive_text, sanitize_http_url,
};
use crate::vault::VaultProvider;

pub const URI_PLAYBOOKS: &str = "subsslayer://playbooks";
pub const URI_PLAYBOOK_TEMPLATE: &str = "subsslayer://playbooks/{vendor_id}";
pub const URI_SUBSCRIPTIONS_SUMMARY: &str = "subsslayer://subscriptions/summary";

#[must_use]
pub fn list_resources() -> Vec<ResourceDefinition> {
    vec![
        ResourceDefinition {
            uri: URI_PLAYBOOKS,
            name: "SubsSlayer Vendor Playbooks",
            description: "Read-only catalog of community vendor cancellation playbooks, billing descriptors, and dark-pattern metadata.",
            mime_type: "application/json",
        },
        ResourceDefinition {
            uri: URI_SUBSCRIPTIONS_SUMMARY,
            name: "SubsSlayer Subscriptions Summary",
            description: "Read-only privacy-safe summary of local encrypted vault subscriptions, annualized spend by currency, and upcoming renewals.",
            mime_type: "application/json",
        },
    ]
}

#[must_use]
pub fn list_resource_templates() -> Vec<ResourceTemplateDefinition> {
    vec![ResourceTemplateDefinition {
        uri_template: URI_PLAYBOOK_TEMPLATE,
        name: "SubsSlayer Vendor Playbook Details",
        description: "Full cancellation steps, dark-pattern warnings, direct cancellation URL, and email template for a single vendor_id.",
        mime_type: "application/json",
    }]
}

pub fn read_resource<V: VaultProvider>(
    uri: &str,
    playbooks: &PlaybookRegistry,
    vault: &V,
) -> McpResult<ResourceContent> {
    let trimmed = uri.trim();
    if trimmed == URI_PLAYBOOKS {
        let items: Vec<PlaybookSummaryDto> = playbooks
            .all()
            .iter()
            .map(PlaybookSummaryDto::from_playbook)
            .collect();
        let payload = serde_json::json!({
            "count": items.len(),
            "playbooks": items,
        });
        return Ok(ResourceContent {
            uri: URI_PLAYBOOKS.to_owned(),
            mime_type: "application/json",
            text: serde_json::to_string_pretty(&payload)?,
        });
    }

    if let Some(vendor_id) = trimmed.strip_prefix("subsslayer://playbooks/") {
        if vendor_id.is_empty() || vendor_id.contains('/') {
            return Err(McpError::NotFound(format!(
                "invalid playbook URI '{trimmed}'"
            )));
        }
        let pb = playbooks.get(vendor_id).ok_or_else(|| {
            McpError::NotFound(format!("vendor playbook '{vendor_id}' not found"))
        })?;
        let dto = CancellationGuideDto::from_playbook(pb);
        return Ok(ResourceContent {
            uri: trimmed.to_owned(),
            mime_type: "application/json",
            text: serde_json::to_string_pretty(&dto)?,
        });
    }

    if trimmed == URI_SUBSCRIPTIONS_SUMMARY {
        let summary = build_subscriptions_summary(playbooks, vault)?;
        return Ok(ResourceContent {
            uri: URI_SUBSCRIPTIONS_SUMMARY.to_owned(),
            mime_type: "application/json",
            text: serde_json::to_string_pretty(&summary)?,
        });
    }

    Err(McpError::NotFound(format!(
        "unknown MCP resource URI '{trimmed}'"
    )))
}

#[derive(Debug, Serialize)]
struct UpcomingSummaryItem {
    id: String,
    vendor_id: Option<String>,
    display_name: String,
    kind: &'static str,
    date: String,
    days_until: i64,
    price: Money,
    cancel_url: Option<String>,
}

#[derive(Debug, Serialize)]
struct SubscriptionsSummaryPayload {
    vault_initialized: bool,
    base_currency: String,
    active_count: usize,
    trial_count: usize,
    paused_count: usize,
    slayed_count: usize,
    monthly_by_currency: Vec<Money>,
    annual_by_currency: Vec<Money>,
    category_counts: BTreeMap<String, usize>,
    upcoming_within_14_days: Vec<UpcomingSummaryItem>,
    note: Option<String>,
}

fn build_subscriptions_summary<V: VaultProvider>(
    playbooks: &PlaybookRegistry,
    vault: &V,
) -> McpResult<SubscriptionsSummaryPayload> {
    if !vault.is_initialized() {
        return Ok(SubscriptionsSummaryPayload {
            vault_initialized: false,
            base_currency: "USD".to_owned(),
            active_count: 0,
            trial_count: 0,
            paused_count: 0,
            slayed_count: 0,
            monthly_by_currency: Vec::new(),
            annual_by_currency: Vec::new(),
            category_counts: BTreeMap::new(),
            upcoming_within_14_days: Vec::new(),
            note: Some(
                "Vault database has not been initialized yet. Complete onboarding in SubsSlayer Desktop first."
                    .to_owned(),
            ),
        });
    }

    let db = vault.open_db()?;
    let base_currency = db
        .get_setting("base_currency")?
        .unwrap_or_else(|| "USD".to_owned());
    let subs = db.list_subscriptions(None)?;

    let today = Timestamp::now()
        .to_zoned_datetime(jiff::tz::TimeZone::UTC)
        .date();
    let window_end = today
        .checked_add(14.days())
        .unwrap_or(today);

    let mut active_count = 0usize;
    let mut trial_count = 0usize;
    let mut paused_count = 0usize;
    let mut slayed_count = 0usize;
    let mut annual_totals = BTreeMap::new();
    let mut category_counts = BTreeMap::new();
    let mut upcoming = Vec::new();

    for sub in &subs {
        match sub.status {
            SubscriptionStatus::Active => {
                active_count += 1;
                if sub.is_trial {
                    trial_count += 1;
                }
                *category_counts.entry(sub.category.clone()).or_insert(0) += 1;
                let annual = sub.annualized_price()?;
                let entry = annual_totals.entry(annual.currency).or_insert(0i64);
                *entry = entry.saturating_add(annual.amount_minor);

                let playbook = sub
                    .vendor_id
                    .as_deref()
                    .and_then(|id| playbooks.get(id));
                let cancel_url = playbook
                    .and_then(|pb| sanitize_http_url(pb.cancellation.direct_url.as_deref()));

                if let Some(trial_end) = sub.trial_ends_at
                    && trial_end >= today
                    && trial_end <= window_end
                {
                    let days_until = i64::from(today.until(trial_end).map(|s| s.get_days()).unwrap_or(0));
                    upcoming.push(UpcomingSummaryItem {
                        id: sub.id.clone(),
                        vendor_id: sub.vendor_id.clone(),
                        display_name: redact_sensitive_text(&sub.display_name),
                        kind: "trial_ending",
                        date: trial_end.to_string(),
                        days_until,
                        price: sub.price.clone(),
                        cancel_url: cancel_url.clone(),
                    });
                }

                if let Some(renewal) = sub.next_billing_date
                    && renewal >= today
                    && renewal <= window_end
                {
                    let days_until = i64::from(today.until(renewal).map(|s| s.get_days()).unwrap_or(0));
                    upcoming.push(UpcomingSummaryItem {
                        id: sub.id.clone(),
                        vendor_id: sub.vendor_id.clone(),
                        display_name: redact_sensitive_text(&sub.display_name),
                        kind: "renewal",
                        date: renewal.to_string(),
                        days_until,
                        price: sub.price.clone(),
                        cancel_url,
                    });
                }
            }
            SubscriptionStatus::Paused => paused_count += 1,
            SubscriptionStatus::Slayed => slayed_count += 1,
        }
    }

    upcoming.sort_by_key(|item| item.days_until);

    let annual_by_currency: Vec<Money> = annual_totals
        .iter()
        .map(|(currency, amount)| Money::new(*amount, currency.clone()))
        .collect();
    let monthly_by_currency: Vec<Money> = annual_totals
        .iter()
        .map(|(currency, amount)| Money::new((*amount + 6) / 12, currency.clone()))
        .collect();

    Ok(SubscriptionsSummaryPayload {
        vault_initialized: true,
        base_currency,
        active_count,
        trial_count,
        paused_count,
        slayed_count,
        monthly_by_currency,
        annual_by_currency,
        category_counts,
        upcoming_within_14_days: upcoming,
        note: None,
    })
}
