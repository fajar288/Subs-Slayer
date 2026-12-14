use std::collections::HashMap;

use jiff::{Timestamp, ToSpan};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use subsslayer_core::alerts::{IcsExportOptions, generate_ics_for_subscriptions};
use subsslayer_core::detection::{
    DEFAULT_PRICE_CREEP_THRESHOLD_PERCENT, MatchKind, RecurringDetectionConfig,
    detect_category_overlaps, detect_price_creep, detect_recurring_subscriptions,
    normalize_merchant,
};
use subsslayer_core::domain::playbook::{CancellationDifficulty, DarkPattern};
use subsslayer_core::domain::{
    BillingCycle, Currency, Money, Source, SourceKind, SubscriptionStatus, Transaction,
};
use subsslayer_core::ingestion::{
    AmountColumnMode, BankParser, ColumnSelector, CsvBankParser, CsvBankProfile, CsvColumnMapping,
    DateFormat, DecimalSeparator, EmailFindingKind, OfxBankParser, inspect_csv_headers,
    parse_eml_finding, parse_mbox_findings,
};
use subsslayer_core::playbooks::PlaybookRegistry;

use crate::error::{McpError, McpResult};
use crate::path_guard::{
    MAX_EMAIL_FILE_BYTES, MAX_EXPORT_BYTES, MAX_STATEMENT_FILE_BYTES, read_validated_file,
    write_validated_file,
};
use crate::protocol::{ToolAnnotations, ToolCallResult, ToolDefinition};
use crate::redaction::{
    CancellationGuideDto, PlaybookSummaryDto, SubscriptionDto, redact_sensitive_text,
    sanitize_http_url,
};
use crate::vault::VaultProvider;

#[must_use]
pub fn list_tools() -> Vec<ToolDefinition> {
    vec![
        ToolDefinition {
            name: "search_playbooks",
            description: "Search community vendor cancellation playbooks by name, ID, cryptic bank billing descriptor (e.g. 'ADOBE *800-833'), category, cancellation difficulty, or dark-pattern tag.",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Vendor name, slug, or raw bank billing descriptor." },
                    "category": { "type": "string", "description": "Filter by canonical category (e.g. 'ai-assistant', 'cloud-storage', 'streaming')." },
                    "difficulty": { "type": "string", "enum": ["easy", "medium", "hard"] },
                    "dark_pattern": { "type": "string", "description": "Filter by dark pattern tag (e.g. 'early_termination_fee', 'hidden_cancel_button')." },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 100, "default": 25 }
                },
                "additionalProperties": false
            }),
            annotations: ToolAnnotations {
                read_only_hint: true,
                destructive_hint: false,
                idempotent_hint: true,
                open_world_hint: false,
            },
        },
        ToolDefinition {
            name: "get_cancellation_guide",
            description: "Retrieve the full step-by-step cancellation playbook, dark-pattern warnings, direct HTTP/HTTPS cancellation URL, and cancellation email template for a vendor.",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "vendor_id": { "type": "string", "description": "Exact kebab-case playbook ID (e.g. 'adobe-creative-cloud')." },
                    "query": { "type": "string", "description": "Fallback vendor name or bank descriptor when vendor_id is unknown." }
                },
                "additionalProperties": false
            }),
            annotations: ToolAnnotations {
                read_only_hint: true,
                destructive_hint: false,
                idempotent_hint: true,
                open_world_hint: false,
            },
        },
        ToolDefinition {
            name: "list_subscriptions",
            description: "List subscriptions stored in the local encrypted SQLCipher vault with redacted PII and attached cancellation playbook hints.",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "status": { "type": "string", "enum": ["active", "paused", "slayed"] },
                    "category": { "type": "string" },
                    "trials_only": { "type": "boolean", "default": false }
                },
                "additionalProperties": false
            }),
            annotations: ToolAnnotations {
                read_only_hint: true,
                destructive_hint: false,
                idempotent_hint: true,
                open_world_hint: false,
            },
        },
        ToolDefinition {
            name: "get_upcoming_renewals",
            description: "List active free-trial expirations and subscription renewals due within the next N days (default 30), sorted chronologically.",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "within_days": { "type": "integer", "minimum": 1, "maximum": 365, "default": 30 },
                    "include_trials": { "type": "boolean", "default": true }
                },
                "additionalProperties": false
            }),
            annotations: ToolAnnotations {
                read_only_hint: true,
                destructive_hint: false,
                idempotent_hint: true,
                open_world_hint: false,
            },
        },
        ToolDefinition {
            name: "detect_price_creep",
            description: "Analyze local encrypted vault transactions to detect silent subscription price increases above a relative threshold (default > 3%).",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "threshold_percent": { "type": "number", "exclusiveMinimum": 0, "maximum": 1000, "default": 3.0 }
                },
                "additionalProperties": false
            }),
            annotations: ToolAnnotations {
                read_only_hint: true,
                destructive_hint: false,
                idempotent_hint: true,
                open_world_hint: false,
            },
        },
        ToolDefinition {
            name: "detect_overlaps",
            description: "Detect duplicate or competing active subscriptions sharing the same category (e.g. multiple cloud-storage or ai-assistant plans) and calculate annualized cost.",
            input_schema: json!({
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }),
            annotations: ToolAnnotations {
                read_only_hint: true,
                destructive_hint: false,
                idempotent_hint: true,
                open_world_hint: false,
            },
        },
        ToolDefinition {
            name: "import_bank_file",
            description: "Parse a local CSV, OFX, QFX, EML, or MBOX file locally with SHA-256 deduplication and PII redaction. Supports dry_run preview without modifying the vault.",
            input_schema: json!({
                "type": "object",
                "required": ["path"],
                "properties": {
                    "path": { "type": "string", "description": "Local file path ending in .csv, .ofx, .qfx, .eml, or .mbox (no '..' traversal)." },
                    "source_label": { "type": "string", "description": "Human label for the bank/email source." },
                    "default_currency": { "type": "string", "description": "3-letter ISO-4217 currency code fallback (default 'USD').", "default": "USD" },
                    "dry_run": { "type": "boolean", "description": "If true, parses and runs recurring detection without writing to vault.db.", "default": false },
                    "csv_profile": { "type": "object", "description": "Optional explicit CsvBankProfile JSON object; when omitted for CSV, standard column names are auto-detected." }
                },
                "additionalProperties": false
            }),
            annotations: ToolAnnotations {
                read_only_hint: false,
                destructive_hint: false,
                idempotent_hint: true,
                open_world_hint: false,
            },
        },
        ToolDefinition {
            name: "export_ics_calendar",
            description: "Generate an RFC 5545 .ics calendar for upcoming trial endings and renewals with H-3/H-1 alarms, optionally writing it to a validated local .ics file path.",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "output_path": { "type": "string", "description": "Optional local output path ending in .ics." },
                    "include_inactive": { "type": "boolean", "default": false },
                    "alarm_lead_days": {
                        "type": "array",
                        "items": { "type": "integer", "minimum": 0, "maximum": 90 },
                        "default": [3, 1]
                    }
                },
                "additionalProperties": false
            }),
            annotations: ToolAnnotations {
                read_only_hint: false,
                destructive_hint: false,
                idempotent_hint: true,
                open_world_hint: false,
            },
        },
    ]
}

pub fn call_tool<V: VaultProvider>(
    name: &str,
    arguments: Option<Value>,
    playbooks: &PlaybookRegistry,
    vault: &V,
) -> McpResult<ToolCallResult> {
    let args = arguments.unwrap_or_else(|| json!({}));
    if !args.is_object() {
        return Err(McpError::InvalidParams(
            "tool arguments must be a JSON object".to_owned(),
        ));
    }

    let result = match name {
        "search_playbooks" => tool_search_playbooks(args, playbooks),
        "get_cancellation_guide" => tool_get_cancellation_guide(args, playbooks),
        "list_subscriptions" => tool_list_subscriptions(args, playbooks, vault),
        "get_upcoming_renewals" => tool_get_upcoming_renewals(args, playbooks, vault),
        "detect_price_creep" => tool_detect_price_creep(args, playbooks, vault),
        "detect_overlaps" => tool_detect_overlaps(playbooks, vault),
        "import_bank_file" => tool_import_bank_file(args, playbooks, vault),
        "export_ics_calendar" => tool_export_ics_calendar(args, playbooks, vault),
        unknown => return Err(McpError::MethodNotFound(format!("unknown tool '{unknown}'"))),
    };

    match result {
        Ok(call_res) => Ok(call_res),
        Err(McpError::InvalidParams(msg)) => Err(McpError::InvalidParams(msg)),
        Err(err) => Ok(ToolCallResult::error_text(redact_sensitive_text(
            &err.to_string(),
        ))),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SearchPlaybooksArgs {
    query: Option<String>,
    category: Option<String>,
    difficulty: Option<CancellationDifficulty>,
    dark_pattern: Option<DarkPattern>,
    limit: Option<usize>,
}

fn tool_search_playbooks(args: Value, playbooks: &PlaybookRegistry) -> McpResult<ToolCallResult> {
    let parsed: SearchPlaybooksArgs =
        serde_json::from_value(args).map_err(|e| McpError::InvalidParams(e.to_string()))?;

    let limit = parsed.limit.unwrap_or(25).clamp(1, 100);
    let query_trimmed = parsed
        .query
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let category_filter = parsed
        .category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_ascii_lowercase);

    #[derive(Serialize)]
    struct DescriptorMatch {
        vendor_id: Option<String>,
        display_name: String,
        match_kind: MatchKind,
        score: f64,
    }

    let descriptor_norm = query_trimmed.map(|q| normalize_merchant(q, playbooks));
    let matched_vendor_id = descriptor_norm
        .as_ref()
        .filter(|n| n.match_kind != MatchKind::Unmatched)
        .and_then(|n| n.vendor_id.clone());

    let q_lower = query_trimmed.map(str::to_ascii_lowercase);

    let mut matches: Vec<(u8, PlaybookSummaryDto)> = Vec::new();
    for pb in playbooks.all() {
        if let Some(cat) = &category_filter
            && pb.category.as_str() != cat
        {
            continue;
        }
        if let Some(diff) = parsed.difficulty
            && pb.cancellation.difficulty != diff
        {
            continue;
        }
        if let Some(dp) = parsed.dark_pattern
            && !pb.cancellation.dark_patterns.contains(&dp)
        {
            continue;
        }

        let rank = if let Some(q) = &q_lower {
            if matched_vendor_id.as_deref() == Some(pb.id.as_str()) {
                0
            } else if pb.id.to_ascii_lowercase() == *q || pb.name.to_ascii_lowercase() == *q {
                1
            } else if pb.id.to_ascii_lowercase().contains(q)
                || pb.name.to_ascii_lowercase().contains(q)
                || pb
                    .billing_descriptors
                    .iter()
                    .any(|d| d.to_ascii_lowercase().contains(q))
                || pb
                    .checkout_domains
                    .iter()
                    .any(|d| d.to_ascii_lowercase().contains(q))
            {
                2
            } else {
                continue;
            }
        } else {
            3
        };

        matches.push((rank, PlaybookSummaryDto::from_playbook(pb)));
    }

    matches.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.name.cmp(&b.1.name)));
    let total_matched = matches.len();
    let returned_items: Vec<PlaybookSummaryDto> =
        matches.into_iter().take(limit).map(|(_, dto)| dto).collect();

    let descriptor_match = descriptor_norm
        .filter(|n| n.match_kind != MatchKind::Unmatched)
        .map(|n| DescriptorMatch {
            vendor_id: n.vendor_id,
            display_name: redact_sensitive_text(&n.display_name),
            match_kind: n.match_kind,
            score: n.score,
        });

    Ok(ToolCallResult::json_ok(&json!({
        "total_matched": total_matched,
        "returned": returned_items.len(),
        "descriptor_match": descriptor_match,
        "playbooks": returned_items,
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GetCancellationGuideArgs {
    vendor_id: Option<String>,
    query: Option<String>,
}

fn tool_get_cancellation_guide(
    args: Value,
    playbooks: &PlaybookRegistry,
) -> McpResult<ToolCallResult> {
    let parsed: GetCancellationGuideArgs =
        serde_json::from_value(args).map_err(|e| McpError::InvalidParams(e.to_string()))?;

    let pb = if let Some(vid) = parsed
        .vendor_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        playbooks.get(vid).ok_or_else(|| {
            McpError::NotFound(format!("vendor playbook '{vid}' not found"))
        })?
    } else if let Some(query) = parsed
        .query
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let norm = normalize_merchant(query, playbooks);
        if let Some(vid) = norm.vendor_id.as_deref()
            && norm.match_kind != MatchKind::Unmatched
        {
            playbooks.get(vid).ok_or_else(|| {
                McpError::NotFound(format!("matched vendor '{vid}' not found in registry"))
            })?
        } else {
            let q_lower = query.to_ascii_lowercase();
            playbooks
                .all()
                .iter()
                .find(|p| {
                    p.id.eq_ignore_ascii_case(&q_lower)
                        || p.name.to_ascii_lowercase().contains(&q_lower)
                })
                .ok_or_else(|| {
                    McpError::NotFound(format!(
                        "no cancellation playbook matched '{}'",
                        redact_sensitive_text(query)
                    ))
                })?
        }
    } else {
        return Err(McpError::InvalidParams(
            "provide either 'vendor_id' or 'query'".to_owned(),
        ));
    };

    Ok(ToolCallResult::json_ok(&CancellationGuideDto::from_playbook(
        pb,
    )))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ListSubscriptionsArgs {
    status: Option<SubscriptionStatus>,
    category: Option<String>,
    trials_only: Option<bool>,
}

fn tool_list_subscriptions<V: VaultProvider>(
    args: Value,
    playbooks: &PlaybookRegistry,
    vault: &V,
) -> McpResult<ToolCallResult> {
    let parsed: ListSubscriptionsArgs =
        serde_json::from_value(args).map_err(|e| McpError::InvalidParams(e.to_string()))?;

    let category_filter = parsed
        .category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_ascii_lowercase);
    let trials_only = parsed.trials_only.unwrap_or(false);

    let db = vault.open_db()?;
    let subs = db.list_subscriptions(parsed.status)?;

    let items: Vec<SubscriptionDto> = subs
        .iter()
        .filter(|sub| {
            if let Some(cat) = &category_filter
                && sub.category.to_ascii_lowercase() != *cat
            {
                return false;
            }
            !(trials_only && !sub.is_trial)
        })
        .map(|sub| {
            let pb = sub
                .vendor_id
                .as_deref()
                .and_then(|id| playbooks.get(id));
            SubscriptionDto::from_subscription(sub, pb)
        })
        .collect();

    Ok(ToolCallResult::json_ok(&json!({
        "count": items.len(),
        "subscriptions": items,
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GetUpcomingRenewalsArgs {
    within_days: Option<i64>,
    include_trials: Option<bool>,
}

fn tool_get_upcoming_renewals<V: VaultProvider>(
    args: Value,
    playbooks: &PlaybookRegistry,
    vault: &V,
) -> McpResult<ToolCallResult> {
    let parsed: GetUpcomingRenewalsArgs =
        serde_json::from_value(args).map_err(|e| McpError::InvalidParams(e.to_string()))?;

    let within_days = parsed.within_days.unwrap_or(30).clamp(1, 365);
    let include_trials = parsed.include_trials.unwrap_or(true);

    let db = vault.open_db()?;
    let subs = db.list_subscriptions(Some(SubscriptionStatus::Active))?;

    let today = Timestamp::now()
        .to_zoned_datetime(jiff::tz::TimeZone::UTC)
        .date();
    let window_end = today
        .checked_add(within_days.days())
        .map_err(|err| McpError::InvalidParams(format!("invalid within_days window: {err}")))?;

    #[derive(Serialize)]
    struct RenewalItem {
        subscription_id: String,
        vendor_id: Option<String>,
        display_name: String,
        category: String,
        kind: &'static str,
        due_date: String,
        days_until: i64,
        price: Money,
        billing_cycle: BillingCycle,
        difficulty: Option<CancellationDifficulty>,
        dark_patterns: Vec<DarkPattern>,
        cancel_url: Option<String>,
    }

    let mut renewals = Vec::new();
    for sub in &subs {
        let pb = sub
            .vendor_id
            .as_deref()
            .and_then(|id| playbooks.get(id));
        let difficulty = pb.map(|p| p.cancellation.difficulty);
        let dark_patterns = pb
            .map(|p| p.cancellation.dark_patterns.clone())
            .unwrap_or_default();
        let cancel_url = pb.and_then(|p| sanitize_http_url(p.cancellation.direct_url.as_deref()));

        if include_trials
            && let Some(trial_end) = sub.trial_ends_at
            && trial_end >= today
            && trial_end <= window_end
        {
            let days_until = i64::from(today.until(trial_end).map(|s| s.get_days()).unwrap_or(0));
            renewals.push(RenewalItem {
                subscription_id: sub.id.clone(),
                vendor_id: sub.vendor_id.clone(),
                display_name: redact_sensitive_text(&sub.display_name),
                category: sub.category.clone(),
                kind: "trial_ending",
                due_date: trial_end.to_string(),
                days_until,
                price: sub.price.clone(),
                billing_cycle: sub.billing_cycle,
                difficulty,
                dark_patterns: dark_patterns.clone(),
                cancel_url: cancel_url.clone(),
            });
        }

        if let Some(next_bill) = sub.next_billing_date
            && next_bill >= today
            && next_bill <= window_end
        {
            let days_until = i64::from(today.until(next_bill).map(|s| s.get_days()).unwrap_or(0));
            renewals.push(RenewalItem {
                subscription_id: sub.id.clone(),
                vendor_id: sub.vendor_id.clone(),
                display_name: redact_sensitive_text(&sub.display_name),
                category: sub.category.clone(),
                kind: "renewal",
                due_date: next_bill.to_string(),
                days_until,
                price: sub.price.clone(),
                billing_cycle: sub.billing_cycle,
                difficulty,
                dark_patterns,
                cancel_url,
            });
        }
    }

    renewals.sort_by(|a, b| {
        a.days_until
            .cmp(&b.days_until)
            .then_with(|| a.display_name.cmp(&b.display_name))
    });

    Ok(ToolCallResult::json_ok(&json!({
        "as_of_date": today.to_string(),
        "within_days": within_days,
        "count": renewals.len(),
        "renewals": renewals,
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DetectPriceCreepArgs {
    threshold_percent: Option<f64>,
}

#[derive(Serialize)]
struct RedactedPriceCreepDto {
    subscription_id: Option<String>,
    vendor_id: Option<String>,
    display_name: String,
    previous_average: Money,
    latest_amount: Money,
    increase_minor: i64,
    increase_percent: f64,
    latest_charged_at: String,
}

fn tool_detect_price_creep<V: VaultProvider>(
    args: Value,
    playbooks: &PlaybookRegistry,
    vault: &V,
) -> McpResult<ToolCallResult> {
    let parsed: DetectPriceCreepArgs =
        serde_json::from_value(args).map_err(|e| McpError::InvalidParams(e.to_string()))?;

    let threshold = parsed
        .threshold_percent
        .unwrap_or(DEFAULT_PRICE_CREEP_THRESHOLD_PERCENT);
    if !threshold.is_finite() || threshold <= 0.0 || threshold > 1000.0 {
        return Err(McpError::InvalidParams(
            "threshold_percent must be a finite number in (0, 1000]".to_owned(),
        ));
    }

    let db = vault.open_db()?;
    let all_txs = db.list_all_transactions()?;
    let subs = db.list_subscriptions(None)?;

    let findings = collect_redacted_price_creeps(&all_txs, &subs, playbooks, threshold);

    Ok(ToolCallResult::json_ok(&json!({
        "threshold_percent": threshold,
        "count": findings.len(),
        "findings": findings,
    })))
}

fn collect_redacted_price_creeps(
    all_txs: &[Transaction],
    subs: &[subsslayer_core::domain::Subscription],
    playbooks: &PlaybookRegistry,
    threshold: f64,
) -> Vec<RedactedPriceCreepDto> {
    let tx_map: HashMap<&str, &Transaction> =
        all_txs.iter().map(|tx| (tx.id.as_str(), tx)).collect();
    let detected =
        detect_recurring_subscriptions(all_txs, playbooks, &RecurringDetectionConfig::default());

    let mut out = Vec::new();
    let mut covered_vendors = Vec::new();

    for cand in &detected {
        let cluster: Vec<Transaction> = cand
            .transaction_ids
            .iter()
            .filter_map(|id| tx_map.get(id.as_str()).copied().cloned())
            .collect();
        if let Some(creep) = detect_price_creep(
            None,
            cand.vendor_id.clone(),
            &cand.display_name,
            &cluster,
            threshold,
        ) {
            if let Some(vid) = &creep.vendor_id {
                covered_vendors.push(vid.clone());
            }
            out.push(RedactedPriceCreepDto {
                subscription_id: creep.subscription_id,
                vendor_id: creep.vendor_id,
                display_name: redact_sensitive_text(&creep.display_name),
                previous_average: creep.previous_average,
                latest_amount: creep.latest_amount,
                increase_minor: creep.increase_minor,
                increase_percent: creep.increase_percent,
                latest_charged_at: creep.latest_charged_at.to_string(),
            });
        }
    }

    // Also evaluate transactions explicitly linked to persisted subscriptions if not already covered.
    for sub in subs {
        if let Some(vid) = &sub.vendor_id
            && covered_vendors.contains(vid)
        {
            continue;
        }
        let linked: Vec<Transaction> = all_txs
            .iter()
            .filter(|tx| tx.subscription_id.as_deref() == Some(sub.id.as_str()))
            .cloned()
            .collect();
        if let Some(creep) = detect_price_creep(
            Some(sub.id.clone()),
            sub.vendor_id.clone(),
            &sub.display_name,
            &linked,
            threshold,
        ) {
            out.push(RedactedPriceCreepDto {
                subscription_id: creep.subscription_id,
                vendor_id: creep.vendor_id,
                display_name: redact_sensitive_text(&creep.display_name),
                previous_average: creep.previous_average,
                latest_amount: creep.latest_amount,
                increase_minor: creep.increase_minor,
                increase_percent: creep.increase_percent,
                latest_charged_at: creep.latest_charged_at.to_string(),
            });
        }
    }

    out
}

fn tool_detect_overlaps<V: VaultProvider>(
    playbooks: &PlaybookRegistry,
    vault: &V,
) -> McpResult<ToolCallResult> {
    let db = vault.open_db()?;
    let subs = db.list_subscriptions(None)?;
    let overlaps = detect_category_overlaps(&subs);

    #[derive(Serialize)]
    struct OverlapDto {
        category: String,
        total_annual_by_currency: Vec<Money>,
        subscriptions: Vec<SubscriptionDto>,
    }

    let items: Vec<OverlapDto> = overlaps
        .into_iter()
        .map(|ov| OverlapDto {
            category: ov.category,
            total_annual_by_currency: ov.total_annual_by_currency,
            subscriptions: ov
                .subscriptions
                .iter()
                .map(|s| {
                    let pb = s.vendor_id.as_deref().and_then(|id| playbooks.get(id));
                    SubscriptionDto::from_subscription(s, pb)
                })
                .collect(),
        })
        .collect();

    Ok(ToolCallResult::json_ok(&json!({
        "count": items.len(),
        "overlaps": items,
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ImportBankFileArgs {
    path: String,
    source_label: Option<String>,
    default_currency: Option<String>,
    dry_run: Option<bool>,
    csv_profile: Option<CsvBankProfile>,
}

fn tool_import_bank_file<V: VaultProvider>(
    args: Value,
    playbooks: &PlaybookRegistry,
    vault: &V,
) -> McpResult<ToolCallResult> {
    let parsed: ImportBankFileArgs =
        serde_json::from_value(args).map_err(|e| McpError::InvalidParams(e.to_string()))?;

    let (canonical_path, ext, bytes) = read_validated_file(
        &parsed.path,
        &["csv", "ofx", "qfx", "eml", "mbox"],
        |ext| {
            if ext == "eml" || ext == "mbox" {
                MAX_EMAIL_FILE_BYTES
            } else {
                MAX_STATEMENT_FILE_BYTES
            }
        },
    )?;

    let default_currency_str = parsed.default_currency.as_deref().unwrap_or("USD");
    let default_currency = Currency::new(default_currency_str)?;
    let dry_run = parsed.dry_run.unwrap_or(false);
    let now = Timestamp::now();

    if ext == "eml" || ext == "mbox" {
        let findings = if ext == "mbox" {
            parse_mbox_findings(&bytes, playbooks)?
        } else {
            parse_eml_finding(&bytes, playbooks)?.into_iter().collect()
        };

        #[derive(Serialize)]
        struct RedactedEmailFindingDto {
            sender_domain: Option<String>,
            subject_redacted: String,
            received_at: Option<String>,
            matched_vendor_id: Option<String>,
            vendor_name: Option<String>,
            kind: EmailFindingKind,
            is_trial: bool,
            trial_ends_at: Option<String>,
            next_billing_date: Option<String>,
            amount: Option<Money>,
            billing_cycle: Option<BillingCycle>,
            confidence: f64,
        }

        let redacted_findings: Vec<RedactedEmailFindingDto> = findings
            .into_iter()
            .map(|f| RedactedEmailFindingDto {
                sender_domain: f.sender_domain,
                subject_redacted: redact_sensitive_text(&f.subject),
                received_at: f.received_at.map(|d| d.to_string()),
                matched_vendor_id: f.matched_vendor_id,
                vendor_name: f.vendor_name.map(|v| redact_sensitive_text(&v)),
                kind: f.kind,
                is_trial: f.is_trial,
                trial_ends_at: f.trial_ends_at.map(|d| d.to_string()),
                next_billing_date: f.next_billing_date.map(|d| d.to_string()),
                amount: f.amount,
                billing_cycle: f.billing_cycle,
                confidence: f.confidence,
            })
            .collect();

        return Ok(ToolCallResult::json_ok(&json!({
            "file_type": ext,
            "dry_run": true,
            "findings_count": redacted_findings.len(),
            "email_findings": redacted_findings,
        })));
    }

    let source_label = parsed
        .source_label
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| {
            canonical_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("Imported Statement")
                .to_owned()
        });

    let (source_kind, config_json, csv_profile_opt) = if ext == "csv" {
        let profile = match parsed.csv_profile {
            Some(p) => p,
            None => infer_csv_profile_from_bytes(&bytes, &source_label, default_currency.clone())?,
        };
        let cfg = serde_json::to_value(&profile)?;
        (SourceKind::CsvProfile, Some(cfg), Some(profile))
    } else {
        (SourceKind::OfxImport, None, None)
    };

    let parse_for_source = |source_id: &str| -> McpResult<Vec<Transaction>> {
        let mut parsed_txs = if let Some(profile) = &csv_profile_opt {
            CsvBankParser::new(profile.clone()).parse_transactions(source_id, &bytes, now)?
        } else {
            OfxBankParser::new(default_currency.clone()).parse_transactions(source_id, &bytes, now)?
        };
        for tx in &mut parsed_txs {
            let norm = normalize_merchant(&tx.raw_description, playbooks);
            tx.normalized_merchant = Some(redact_sensitive_text(&norm.display_name));
        }
        Ok(parsed_txs)
    };

    let (source_id_out, parsed_txs, inserted_count, duplicates_skipped, analysis_txs, existing_subs) =
        if dry_run {
            let preview_id = if csv_profile_opt.is_some() {
                "preview-csv"
            } else {
                "preview-ofx"
            };
            let parsed_txs = parse_for_source(preview_id)?;
            (None, parsed_txs.clone(), 0usize, 0usize, parsed_txs, Vec::new())
        } else {
            let mut db = vault.open_db()?;
            // Reuse existing source matching (kind, label) so SHA-256 hash_dedup remains
            // deterministic and idempotent when the same bank file is re-imported.
            let existing_source = db
                .list_sources()?
                .into_iter()
                .find(|s| s.kind == source_kind && s.label.eq_ignore_ascii_case(&source_label));

            let mut src = match existing_source {
                Some(mut found) => {
                    found.last_synced_at = Some(now);
                    if config_json.is_some() {
                        found.config_json = config_json;
                    }
                    found
                }
                None => {
                    let mut created = Source::new(source_kind, &source_label, config_json, now)?;
                    created.last_synced_at = Some(now);
                    created
                }
            };
            let src_id = src.id.clone();
            let parsed_txs = parse_for_source(&src_id)?;

            src.last_synced_at = Some(now);
            db.upsert_source(&src)?;
            let stats = db.insert_transactions_batch(&parsed_txs)?;
            let all_txs = db.list_all_transactions()?;
            let subs = db.list_subscriptions(None)?;
            (
                Some(src_id),
                parsed_txs,
                stats.inserted,
                stats.duplicates_skipped,
                all_txs,
                subs,
            )
        };

    let parsed_count = parsed_txs.len();

    let detected = detect_recurring_subscriptions(
        &analysis_txs,
        playbooks,
        &RecurringDetectionConfig::default(),
    );

    #[derive(Serialize)]
    struct RedactedDetectedSubDto {
        vendor_id: Option<String>,
        display_name: String,
        category: String,
        billing_cycle: BillingCycle,
        latest_price: Money,
        average_price: Money,
        last_charged_at: String,
        next_billing_date: Option<String>,
        occurrence_count: usize,
        confidence: f64,
    }

    let detected_redacted: Vec<RedactedDetectedSubDto> = detected
        .iter()
        .map(|d| RedactedDetectedSubDto {
            vendor_id: d.vendor_id.clone(),
            display_name: redact_sensitive_text(&d.display_name),
            category: d.category.clone(),
            billing_cycle: d.billing_cycle,
            latest_price: d.latest_price.clone(),
            average_price: d.average_price.clone(),
            last_charged_at: d.last_charged_at.to_string(),
            next_billing_date: d.next_billing_date.map(|dt| dt.to_string()),
            occurrence_count: d.occurrence_count,
            confidence: d.confidence,
        })
        .collect();

    let price_creeps = collect_redacted_price_creeps(
        &analysis_txs,
        &existing_subs,
        playbooks,
        DEFAULT_PRICE_CREEP_THRESHOLD_PERCENT,
    );

    let sample_merchants: Vec<String> = parsed_txs
        .iter()
        .take(20)
        .map(|t| {
            t.normalized_merchant
                .as_deref()
                .map(redact_sensitive_text)
                .unwrap_or_else(|| redact_sensitive_text(&t.raw_description))
        })
        .collect();

    Ok(ToolCallResult::json_ok(&json!({
        "file_type": ext,
        "dry_run": dry_run,
        "source_id": source_id_out,
        "parsed_count": parsed_count,
        "inserted_count": inserted_count,
        "duplicates_skipped": duplicates_skipped,
        "detected_subscriptions": detected_redacted,
        "price_creeps": price_creeps,
        "sample_merchants_redacted": sample_merchants,
    })))
}

fn infer_csv_profile_from_bytes(
    bytes: &[u8],
    label: &str,
    default_currency: Currency,
) -> McpResult<CsvBankProfile> {
    let delimiter = detect_csv_delimiter(bytes);
    let headers = inspect_csv_headers(bytes, delimiter, 0)?;

    let date_col = find_header(
        &headers,
        &[
            "date",
            "posted date",
            "transaction date",
            "booked_at",
            "booking date",
            "tanggal",
        ],
    )
    .unwrap_or_else(|| "Date".to_owned());

    let desc_col = find_header(
        &headers,
        &[
            "description",
            "merchant",
            "memo",
            "payee",
            "name",
            "narrative",
            "keterangan",
        ],
    )
    .unwrap_or_else(|| "Description".to_owned());

    let currency_col = find_header(&headers, &["currency", "ccy", "curr"]).map(ColumnSelector::Name);

    let amount_mode = if let Some(amt_col) =
        find_header(&headers, &["amount", "value", "total", "nominal"])
    {
        AmountColumnMode::SingleSigned {
            amount: ColumnSelector::Name(amt_col),
        }
    } else if let (Some(debit_col), Some(credit_col)) = (
        find_header(&headers, &["debit", "withdrawal", "outflow"]),
        find_header(&headers, &["credit", "deposit", "inflow"]),
    ) {
        AmountColumnMode::SeparateDebitCredit {
            debit: ColumnSelector::Name(debit_col),
            credit: ColumnSelector::Name(credit_col),
        }
    } else {
        AmountColumnMode::SingleSigned {
            amount: ColumnSelector::Name("Amount".to_owned()),
        }
    };

    Ok(CsvBankProfile {
        id: "mcp-auto".to_owned(),
        name: label.to_owned(),
        delimiter,
        has_header: true,
        skip_rows: 0,
        date_format: DateFormat::Auto,
        day_first_fallback: true,
        decimal_separator: DecimalSeparator::Auto,
        invert_sign: false,
        mapping: CsvColumnMapping {
            date: ColumnSelector::Name(date_col),
            description: ColumnSelector::Name(desc_col),
            amount_mode,
            currency: currency_col,
            default_currency,
        },
    })
}

fn detect_csv_delimiter(bytes: &[u8]) -> u8 {
    let first_line = bytes
        .split(|&b| b == b'\n')
        .next()
        .unwrap_or_default();
    let commas = first_line.iter().filter(|&&b| b == b',').count();
    let semis = first_line.iter().filter(|&&b| b == b';').count();
    let tabs = first_line.iter().filter(|&&b| b == b'\t').count();
    if semis > commas && semis >= tabs {
        b';'
    } else if tabs > commas && tabs > semis {
        b'\t'
    } else {
        b','
    }
}

fn find_header(headers: &[String], candidates: &[&str]) -> Option<String> {
    for cand in candidates {
        if let Some(found) = headers
            .iter()
            .find(|h| h.trim().eq_ignore_ascii_case(cand))
        {
            return Some(found.clone());
        }
    }
    None
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ExportIcsArgs {
    output_path: Option<String>,
    include_inactive: Option<bool>,
    alarm_lead_days: Option<Vec<u16>>,
}

fn tool_export_ics_calendar<V: VaultProvider>(
    args: Value,
    playbooks: &PlaybookRegistry,
    vault: &V,
) -> McpResult<ToolCallResult> {
    let parsed: ExportIcsArgs =
        serde_json::from_value(args).map_err(|e| McpError::InvalidParams(e.to_string()))?;

    let alarm_lead_days = parsed.alarm_lead_days.unwrap_or_else(|| vec![3, 1]);
    if alarm_lead_days.iter().any(|&d| d > 90) {
        return Err(McpError::InvalidParams(
            "alarm_lead_days entries must be <= 90".to_owned(),
        ));
    }

    let db = vault.open_db()?;
    let mut subs = db.list_subscriptions(None)?;
    // Redact PII in subscription display names/notes before exporting calendar text.
    for sub in &mut subs {
        sub.display_name = redact_sensitive_text(&sub.display_name);
        sub.notes = sub.notes.as_deref().map(redact_sensitive_text);
    }

    let options = IcsExportOptions {
        include_inactive: parsed.include_inactive.unwrap_or(false),
        alarm_lead_days,
        ..IcsExportOptions::default()
    };

    let ics = generate_ics_for_subscriptions(&subs, Some(playbooks), &options, Timestamp::now())?;
    let event_count = ics.matches("BEGIN:VEVENT").count();

    let written_path = if let Some(raw_path) = parsed
        .output_path
        .as_deref()
        .map(str::trim)
        .filter(|p| !p.is_empty())
    {
        let target =
            write_validated_file(raw_path, &["ics"], ics.as_bytes(), MAX_EXPORT_BYTES)?;
        Some(target.to_string_lossy().into_owned())
    } else {
        None
    };

    Ok(ToolCallResult::json_ok(&json!({
        "written_path": written_path,
        "event_count": event_count,
        "bytes": ics.len(),
        "ics_content": ics,
    })))
}
