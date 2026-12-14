use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use jiff::Timestamp;
use jiff::civil::Date;
use serde::{Deserialize, Serialize};
use subsslayer_core::alerts::{IcsExportOptions, generate_ics_for_subscriptions};
use subsslayer_core::detection::{
    CategoryOverlap, DEFAULT_PRICE_CREEP_THRESHOLD_PERCENT, DetectedSubscription,
    PriceCreepFinding, RecurringDetectionConfig, detect_category_overlaps, detect_price_creep,
    detect_recurring_subscriptions, normalize_merchant,
};
use subsslayer_core::domain::subscription::NewSubscription;
use subsslayer_core::domain::{
    AlertRule, BillingCycle, Currency, Money, Source, SourceKind, Subscription,
    SubscriptionStatus, Transaction, VendorPlaybook,
};
use subsslayer_core::ingestion::{
    BankParser, CsvBankParser, CsvBankProfile, ExtractedEmailFinding, ImapScanConfig,
    OfxBankParser, inspect_csv_headers, parse_eml_finding, parse_mbox_findings, scan_imap_tls,
};
use subsslayer_core::keychain::{KeychainManager, SecretStore};
use subsslayer_core::playbooks::PlaybookRegistry;
use subsslayer_core::storage::Database;
use tauri::{AppHandle, State};

use crate::error::{AppError, AppResult};
use crate::notifications::run_alert_check_and_notify;
use crate::state::{
    AppState, BridgeEvent, SETTING_BASE_CURRENCY, SETTING_CURRENCY_RATES,
    SETTING_CURRENCY_RATES_UPDATED_AT,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultStatusDto {
    pub initialized: bool,
    pub unlocked: bool,
    pub base_currency: String,
    pub db_path: String,
    pub playbook_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairingInfoDto {
    pub host: String,
    pub port: u16,
    pub token: String,
    pub running: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StatementImportResult {
    pub source_id: Option<String>,
    pub parsed_count: usize,
    pub inserted_count: usize,
    pub duplicates_skipped: usize,
    pub detected_subscriptions: Vec<DetectedSubscription>,
    pub price_creeps: Vec<PriceCreepFinding>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpsertSubscriptionInput {
    pub id: Option<String>,
    pub vendor_id: Option<String>,
    pub display_name: String,
    pub category: String,
    pub amount_minor: i64,
    pub currency: String,
    pub billing_cycle: BillingCycle,
    pub next_billing_date: Option<Date>,
    pub is_trial: bool,
    pub trial_ends_at: Option<Date>,
    pub status: Option<SubscriptionStatus>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CurrencyRatesDto {
    pub base_currency: String,
    pub rates: BTreeMap<String, f64>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DashboardAnalyticsDto {
    pub base_currency: String,
    pub active_count: usize,
    pub trial_count: usize,
    pub slayed_count: usize,
    pub monthly_by_currency: Vec<Money>,
    pub annual_by_currency: Vec<Money>,
    pub estimated_annual_total_base: Option<Money>,
    pub overlaps: Vec<CategoryOverlap>,
    pub price_creeps: Vec<PriceCreepFinding>,
}

#[tauri::command]
pub fn get_vault_status(state: State<'_, Arc<AppState>>) -> AppResult<VaultStatusDto> {
    build_vault_status(&state)
}

#[tauri::command]
pub fn complete_onboarding(
    state: State<'_, Arc<AppState>>,
    base_currency: String,
    sync_playbooks: bool,
) -> AppResult<VaultStatusDto> {
    let keychain = KeychainManager::system();
    complete_onboarding_with_store(&state, &keychain, &base_currency, sync_playbooks)
}

#[tauri::command]
pub fn unlock_vault(state: State<'_, Arc<AppState>>) -> AppResult<VaultStatusDto> {
    let keychain = KeychainManager::system();
    unlock_vault_with_store(&state, &keychain)
}

#[tauri::command]
pub fn lock_vault(state: State<'_, Arc<AppState>>) -> AppResult<VaultStatusDto> {
    {
        let mut guard = state
            .db
            .lock()
            .map_err(|_| AppError::Internal("database mutex poisoned".to_owned()))?;
        *guard = None;
    }
    state.emit_bridge_event(BridgeEvent::VaultStateChanged { unlocked: false });
    build_vault_status(&state)
}

#[tauri::command]
pub fn list_sources(state: State<'_, Arc<AppState>>) -> AppResult<Vec<Source>> {
    state.with_db(|db| Ok(db.list_sources()?))
}

#[tauri::command]
pub fn set_base_currency(
    state: State<'_, Arc<AppState>>,
    base_currency: String,
) -> AppResult<VaultStatusDto> {
    let currency = Currency::new(&base_currency)?;
    let now = Timestamp::now();
    state.with_db(|db| {
        db.set_setting(SETTING_BASE_CURRENCY, currency.as_str(), now)?;
        Ok(())
    })?;
    build_vault_status(&state)
}

const MAX_STATEMENT_FILE_BYTES: usize = 50 * 1024 * 1024;
const MAX_EMAIL_FILE_BYTES: usize = 100 * 1024 * 1024;
const MAX_EXPORT_BYTES: usize = 25 * 1024 * 1024;
const MAX_BINARY_BASE64_LEN: usize = 35 * 1024 * 1024;

#[tauri::command]
pub fn inspect_csv_file_headers(
    path: String,
    delimiter: Option<u8>,
    skip_rows: Option<usize>,
) -> AppResult<Vec<String>> {
    let bytes = read_validated_file(&path, &["csv"], MAX_STATEMENT_FILE_BYTES)?;
    Ok(inspect_csv_headers(
        &bytes,
        delimiter.unwrap_or(b','),
        skip_rows.unwrap_or(0),
    )?)
}

#[tauri::command]
pub fn inspect_csv_bytes(
    bytes: Vec<u8>,
    delimiter: Option<u8>,
    skip_rows: Option<usize>,
) -> AppResult<Vec<String>> {
    ensure_payload_size(bytes.len(), MAX_STATEMENT_FILE_BYTES, "CSV payload")?;
    Ok(inspect_csv_headers(
        &bytes,
        delimiter.unwrap_or(b','),
        skip_rows.unwrap_or(0),
    )?)
}

#[tauri::command]
pub fn import_csv_transactions(
    state: State<'_, Arc<AppState>>,
    source_label: String,
    path: String,
    profile: CsvBankProfile,
    dry_run: bool,
) -> AppResult<StatementImportResult> {
    let bytes = read_validated_file(&path, &["csv"], MAX_STATEMENT_FILE_BYTES)?;
    import_csv_bytes_core(&state, &source_label, &bytes, profile, dry_run)
}

#[tauri::command]
pub fn import_csv_bytes(
    state: State<'_, Arc<AppState>>,
    source_label: String,
    bytes: Vec<u8>,
    profile: CsvBankProfile,
    dry_run: bool,
) -> AppResult<StatementImportResult> {
    ensure_payload_size(bytes.len(), MAX_STATEMENT_FILE_BYTES, "CSV payload")?;
    import_csv_bytes_core(&state, &source_label, &bytes, profile, dry_run)
}

#[tauri::command]
pub fn import_ofx_transactions(
    state: State<'_, Arc<AppState>>,
    source_label: String,
    path: String,
    default_currency: String,
    dry_run: bool,
) -> AppResult<StatementImportResult> {
    let bytes = read_validated_file(&path, &["ofx", "qfx"], MAX_STATEMENT_FILE_BYTES)?;
    import_ofx_bytes_core(&state, &source_label, &bytes, &default_currency, dry_run)
}

#[tauri::command]
pub fn import_ofx_bytes(
    state: State<'_, Arc<AppState>>,
    source_label: String,
    bytes: Vec<u8>,
    default_currency: String,
    dry_run: bool,
) -> AppResult<StatementImportResult> {
    ensure_payload_size(bytes.len(), MAX_STATEMENT_FILE_BYTES, "OFX/QFX payload")?;
    import_ofx_bytes_core(&state, &source_label, &bytes, &default_currency, dry_run)
}

#[tauri::command]
pub fn scan_local_email_file(
    state: State<'_, Arc<AppState>>,
    path: String,
) -> AppResult<Vec<ExtractedEmailFinding>> {
    let bytes = read_validated_file(&path, &["eml", "mbox"], MAX_EMAIL_FILE_BYTES)?;
    let registry = state
        .playbooks
        .read()
        .map_err(|_| AppError::Internal("playbook lock poisoned".to_owned()))?;
    scan_email_bytes_by_extension(Path::new(&path), &bytes, &registry)
}

#[tauri::command]
pub fn scan_local_email_bytes(
    state: State<'_, Arc<AppState>>,
    file_name: String,
    bytes: Vec<u8>,
) -> AppResult<Vec<ExtractedEmailFinding>> {
    ensure_payload_size(bytes.len(), MAX_EMAIL_FILE_BYTES, "email payload")?;
    let registry = state
        .playbooks
        .read()
        .map_err(|_| AppError::Internal("playbook lock poisoned".to_owned()))?;
    scan_email_bytes_by_extension(Path::new(&file_name), &bytes, &registry)
}

#[tauri::command]
pub fn save_imap_source(
    state: State<'_, Arc<AppState>>,
    label: String,
    config: ImapScanConfig,
    password: String,
) -> AppResult<Source> {
    let keychain = KeychainManager::system();
    save_imap_source_with_store(&state, &keychain, &label, &config, &password)
}

#[tauri::command]
pub async fn scan_imap_source(
    state: State<'_, Arc<AppState>>,
    source_id: String,
) -> AppResult<Vec<ExtractedEmailFinding>> {
    let (mut source, config) = state.with_db(|db| {
        let src = db.get_source(&source_id)?;
        let cfg_val = src.config_json.clone().ok_or_else(|| {
            AppError::BadRequest(format!("IMAP source '{source_id}' has no config_json"))
        })?;
        let cfg: ImapScanConfig = serde_json::from_value(cfg_val)
            .map_err(|err| AppError::BadRequest(format!("invalid IMAP config: {err}")))?;
        Ok((src, cfg))
    })?;

    let keychain = KeychainManager::system();
    let password = keychain
        .get_imap_secret(&source_id)?
        .ok_or_else(|| AppError::BadRequest(format!("missing keychain password for '{source_id}'")))?;

    let registry_snapshot = {
        let guard = state
            .playbooks
            .read()
            .map_err(|_| AppError::Internal("playbook lock poisoned".to_owned()))?;
        guard.clone()
    };

    let findings = scan_imap_tls(&config, &password, &registry_snapshot).await?;

    let now = Timestamp::now();
    source.last_synced_at = Some(now);
    state.with_db(|db| {
        db.upsert_source(&source)?;
        Ok(())
    })?;

    Ok(findings)
}

#[tauri::command]
pub fn list_subscriptions(
    state: State<'_, Arc<AppState>>,
    status: Option<SubscriptionStatus>,
) -> AppResult<Vec<Subscription>> {
    state.with_db(|db| Ok(db.list_subscriptions(status)?))
}

#[tauri::command]
pub fn upsert_subscription(
    state: State<'_, Arc<AppState>>,
    input: UpsertSubscriptionInput,
) -> AppResult<Subscription> {
    let now = Timestamp::now();
    state.with_db(|db| upsert_subscription_core(db, input, now))
}

#[tauri::command]
pub fn slay_subscription(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> AppResult<Subscription> {
    let now = Timestamp::now();
    state.with_db(|db| {
        let mut sub = db.get_subscription(&id)?;
        sub.mark_slayed(now);
        db.upsert_subscription(&sub)?;
        Ok(sub)
    })
}

#[tauri::command]
pub fn delete_subscription(state: State<'_, Arc<AppState>>, id: String) -> AppResult<bool> {
    state.with_db(|db| Ok(db.delete_subscription(&id)?))
}

#[tauri::command]
pub fn get_dashboard_analytics(
    state: State<'_, Arc<AppState>>,
) -> AppResult<DashboardAnalyticsDto> {
    let registry = state
        .playbooks
        .read()
        .map_err(|_| AppError::Internal("playbook lock poisoned".to_owned()))?;
    state.with_db(|db| compute_dashboard_analytics_core(db, &registry))
}

#[tauri::command]
pub fn list_playbooks(
    state: State<'_, Arc<AppState>>,
    category: Option<String>,
    search: Option<String>,
) -> AppResult<Vec<VendorPlaybook>> {
    let guard = state
        .playbooks
        .read()
        .map_err(|_| AppError::Internal("playbook lock poisoned".to_owned()))?;
    let cat_filter = category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_ascii_lowercase);
    let q_filter = search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_ascii_lowercase);

    let filtered = guard
        .all()
        .iter()
        .filter(|pb| {
            if let Some(cat) = &cat_filter
                && pb.category.as_str() != cat
            {
                return false;
            }
            if let Some(q) = &q_filter {
                let in_name = pb.name.to_ascii_lowercase().contains(q);
                let in_id = pb.id.to_ascii_lowercase().contains(q);
                let in_desc = pb
                    .billing_descriptors
                    .iter()
                    .any(|d| d.to_ascii_lowercase().contains(q));
                return in_name || in_id || in_desc;
            }
            true
        })
        .cloned()
        .collect();

    Ok(filtered)
}

#[tauri::command]
pub fn get_playbook(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> AppResult<Option<VendorPlaybook>> {
    let guard = state
        .playbooks
        .read()
        .map_err(|_| AppError::Internal("playbook lock poisoned".to_owned()))?;
    Ok(guard.get(&id).cloned())
}

#[tauri::command]
pub fn sync_playbooks_from_dir(
    state: State<'_, Arc<AppState>>,
    dir_path: String,
) -> AppResult<usize> {
    let canonical_dir = validate_directory_path(&dir_path)?;
    let loaded = PlaybookRegistry::load_from_dir(&canonical_dir)?;
    let count = loaded.len();
    {
        let mut guard = state
            .playbooks
            .write()
            .map_err(|_| AppError::Internal("playbook lock poisoned".to_owned()))?;
        *guard = loaded.clone();
    }
    if state.is_unlocked()? {
        state.with_db(|db| {
            db.sync_vendor_playbooks(loaded.all(), Timestamp::now())?;
            Ok(())
        })?;
    }
    state.emit_bridge_event(BridgeEvent::PlaybooksSynced { count });
    Ok(count)
}

#[tauri::command]
pub fn list_alert_rules(state: State<'_, Arc<AppState>>) -> AppResult<Vec<AlertRule>> {
    state.with_db(|db| Ok(db.list_alert_rules()?))
}

#[tauri::command]
pub fn upsert_alert_rule(
    state: State<'_, Arc<AppState>>,
    rule: AlertRule,
) -> AppResult<AlertRule> {
    state.with_db(|db| {
        db.upsert_alert_rule(&rule)?;
        Ok(rule)
    })
}

#[tauri::command]
pub fn run_alert_check(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> AppResult<usize> {
    run_alert_check_and_notify(&app, &state)
}

#[tauri::command]
pub fn export_ics_calendar(
    state: State<'_, Arc<AppState>>,
    output_path: Option<String>,
    include_inactive: Option<bool>,
) -> AppResult<String> {
    let registry = state
        .playbooks
        .read()
        .map_err(|_| AppError::Internal("playbook lock poisoned".to_owned()))?;
    let options = IcsExportOptions {
        include_inactive: include_inactive.unwrap_or(false),
        ..IcsExportOptions::default()
    };
    let ics = state.with_db(|db| {
        let subs = db.list_subscriptions(None)?;
        Ok(generate_ics_for_subscriptions(
            &subs,
            Some(&registry),
            &options,
            Timestamp::now(),
        )?)
    })?;

    if let Some(path) = output_path.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        write_validated_file(path, &["ics"], ics.as_bytes(), MAX_EXPORT_BYTES)?;
    }
    Ok(ics)
}

#[tauri::command]
pub fn get_currency_rates(state: State<'_, Arc<AppState>>) -> AppResult<CurrencyRatesDto> {
    state.with_db(|db| read_currency_rates_from_db(db))
}

#[tauri::command]
pub fn set_manual_currency_rate(
    state: State<'_, Arc<AppState>>,
    currency_code: String,
    rate_to_base: f64,
) -> AppResult<CurrencyRatesDto> {
    if !rate_to_base.is_finite() || rate_to_base <= 0.0 {
        return Err(AppError::BadRequest(
            "currency rate must be a positive finite number".to_owned(),
        ));
    }
    let currency = Currency::new(&currency_code)?;
    let now = Timestamp::now();
    state.with_db(|db| {
        let mut dto = read_currency_rates_from_db(db)?;
        dto.rates.insert(currency.as_str().to_owned(), rate_to_base);
        write_currency_rates_to_db(db, &dto.rates, now)?;
        read_currency_rates_from_db(db)
    })
}

#[tauri::command]
pub async fn update_currency_rates_online(
    state: State<'_, Arc<AppState>>,
) -> AppResult<CurrencyRatesDto> {
    let base_currency = state.with_db(|db| {
        Ok(db
            .get_setting(SETTING_BASE_CURRENCY)?
            .unwrap_or_else(|| "USD".to_owned()))
    })?;

    let url = format!("https://api.frankfurter.app/latest?from={base_currency}");
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    let body = client.get(&url).send().await?.error_for_status()?.text().await?;
    let fetched = parse_frankfurter_rates_json(&body, &base_currency)?;
    let now = Timestamp::now();

    state.with_db(|db| {
        let mut current = read_currency_rates_from_db(db)?.rates;
        for (code, rate) in fetched {
            current.insert(code, rate);
        }
        write_currency_rates_to_db(db, &current, now)?;
        read_currency_rates_from_db(db)
    })
}

#[tauri::command]
pub fn get_pairing_info(state: State<'_, Arc<AppState>>) -> AppResult<PairingInfoDto> {
    let status = state.get_bridge_status()?;
    let token = state.current_pairing_token()?;
    Ok(PairingInfoDto {
        host: status.host,
        port: status.port,
        token,
        running: status.running,
    })
}

#[tauri::command]
pub fn regenerate_pairing_token(state: State<'_, Arc<AppState>>) -> AppResult<PairingInfoDto> {
    let keychain = KeychainManager::system();
    let new_token = regenerate_pairing_token_with_store(&state, &keychain)?;
    let status = state.get_bridge_status()?;
    Ok(PairingInfoDto {
        host: status.host,
        port: status.port,
        token: new_token,
        running: status.running,
    })
}

#[tauri::command]
pub fn export_vault_backup_json(
    state: State<'_, Arc<AppState>>,
    output_path: Option<String>,
) -> AppResult<String> {
    let json = state.with_db(|db| export_vault_backup_json_core(db))?;
    if let Some(path) = output_path.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        write_validated_file(path, &["json"], json.as_bytes(), MAX_EXPORT_BYTES)?;
    }
    Ok(json)
}

#[tauri::command]
pub fn write_binary_file(path: String, base64_data: String) -> AppResult<()> {
    if base64_data.len() > MAX_BINARY_BASE64_LEN {
        return Err(AppError::BadRequest(format!(
            "binary export payload exceeds maximum allowed size of {} bytes",
            MAX_EXPORT_BYTES
        )));
    }
    let bytes = decode_standard_base64(&base64_data)?;
    write_validated_file(&path, &["png"], &bytes, MAX_EXPORT_BYTES)?;
    Ok(())
}

// --- Pure testable core helpers ---

fn validate_raw_path_basics(raw_path: &str) -> AppResult<&str> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(AppError::BadRequest("file path cannot be empty".to_owned()));
    }
    if trimmed.contains('\0') {
        return Err(AppError::BadRequest(
            "file path contains invalid NUL byte".to_owned(),
        ));
    }
    if Path::new(trimmed)
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err(AppError::BadRequest(
            "parent directory traversal ('..') is not allowed in file paths".to_owned(),
        ));
    }
    Ok(trimmed)
}

fn ensure_allowed_extension(path: &Path, allowed_extensions: &[&str]) -> AppResult<()> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    if allowed_extensions.iter().any(|allowed| *allowed == ext) {
        Ok(())
    } else {
        Err(AppError::BadRequest(format!(
            "unsupported file extension '.{ext}'; allowed: {}",
            allowed_extensions.join(", ")
        )))
    }
}

fn ensure_payload_size(len: usize, max_bytes: usize, label: &str) -> AppResult<()> {
    if len > max_bytes {
        return Err(AppError::BadRequest(format!(
            "{label} ({len} bytes) exceeds maximum allowed limit ({max_bytes} bytes)"
        )));
    }
    Ok(())
}

pub fn read_validated_file(
    raw_path: &str,
    allowed_extensions: &[&str],
    max_bytes: usize,
) -> AppResult<Vec<u8>> {
    let trimmed = validate_raw_path_basics(raw_path)?;
    ensure_allowed_extension(Path::new(trimmed), allowed_extensions)?;

    let canonical = fs::canonicalize(trimmed)?;
    ensure_allowed_extension(&canonical, allowed_extensions)?;

    let meta = fs::metadata(&canonical)?;
    if !meta.is_file() {
        return Err(AppError::BadRequest(
            "selected path is not a regular file".to_owned(),
        ));
    }
    if meta.len() > max_bytes as u64 {
        return Err(AppError::BadRequest(format!(
            "file size ({} bytes) exceeds maximum allowed limit ({max_bytes} bytes)",
            meta.len()
        )));
    }
    Ok(fs::read(&canonical)?)
}

pub fn write_validated_file(
    raw_path: &str,
    allowed_extensions: &[&str],
    bytes: &[u8],
    max_bytes: usize,
) -> AppResult<PathBuf> {
    let trimmed = validate_raw_path_basics(raw_path)?;
    ensure_payload_size(bytes.len(), max_bytes, "export payload")?;

    let path = Path::new(trimmed);
    ensure_allowed_extension(path, allowed_extensions)?;

    let file_name = path
        .file_name()
        .filter(|name| !name.is_empty())
        .ok_or_else(|| AppError::BadRequest("output path must include a file name".to_owned()))?;
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let canonical_parent = fs::canonicalize(parent)?;
    if !canonical_parent.is_dir() {
        return Err(AppError::BadRequest(
            "output parent path is not a directory".to_owned(),
        ));
    }

    let target = canonical_parent.join(file_name);
    if let Ok(meta) = fs::symlink_metadata(&target)
        && (meta.file_type().is_symlink() || !meta.file_type().is_file())
    {
        return Err(AppError::BadRequest(
            "refusing to overwrite symlink or non-regular file".to_owned(),
        ));
    }

    fs::write(&target, bytes)?;
    Ok(target)
}

pub fn validate_directory_path(raw_path: &str) -> AppResult<PathBuf> {
    let trimmed = validate_raw_path_basics(raw_path)?;
    let canonical = fs::canonicalize(trimmed)?;
    if !canonical.is_dir() {
        return Err(AppError::BadRequest(
            "playbook sync path must be an existing directory".to_owned(),
        ));
    }
    Ok(canonical)
}

fn import_csv_bytes_core(
    state: &AppState,
    source_label: &str,
    bytes: &[u8],
    profile: CsvBankProfile,
    dry_run: bool,
) -> AppResult<StatementImportResult> {
    let parser = CsvBankParser::new(profile.clone());
    let config_json = serde_json::to_value(&profile)
        .map_err(|err| AppError::BadRequest(format!("invalid CSV profile JSON: {err}")))?;
    import_statement_bytes(
        state,
        &parser,
        SourceKind::CsvProfile,
        source_label,
        Some(config_json),
        bytes,
        dry_run,
    )
}

fn import_ofx_bytes_core(
    state: &AppState,
    source_label: &str,
    bytes: &[u8],
    default_currency: &str,
    dry_run: bool,
) -> AppResult<StatementImportResult> {
    let currency = Currency::new(default_currency)?;
    let parser = OfxBankParser::new(currency);
    import_statement_bytes(
        state,
        &parser,
        SourceKind::OfxImport,
        source_label,
        None,
        bytes,
        dry_run,
    )
}

pub fn export_vault_backup_json_core(db: &Database) -> AppResult<String> {
    #[derive(Serialize)]
    struct VaultBackupPayload {
        schema_version: u32,
        exported_at: String,
        base_currency: String,
        currency_rates: BTreeMap<String, f64>,
        sources: Vec<Source>,
        subscriptions: Vec<Subscription>,
        alert_rules: Vec<AlertRule>,
    }

    let rates_dto = read_currency_rates_from_db(db)?;
    let payload = VaultBackupPayload {
        schema_version: db.schema_version()?,
        exported_at: Timestamp::now().to_string(),
        base_currency: rates_dto.base_currency,
        currency_rates: rates_dto.rates,
        sources: db.list_sources()?,
        subscriptions: db.list_subscriptions(None)?,
        alert_rules: db.list_alert_rules()?,
    };
    serde_json::to_string_pretty(&payload)
        .map_err(|err| AppError::Internal(format!("failed to serialize backup JSON: {err}")))
}

pub fn decode_standard_base64(input: &str) -> AppResult<Vec<u8>> {
    let raw = input
        .split_once(',')
        .map(|(_, data)| data)
        .unwrap_or(input);
    let filtered: Vec<u8> = raw
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if filtered.is_empty() || !filtered.len().is_multiple_of(4) {
        return Err(AppError::BadRequest("invalid base64 payload".to_owned()));
    }

    let mut out = Vec::with_capacity((filtered.len() / 4) * 3);
    for chunk in filtered.as_chunks::<4>().0 {
        let mut vals = [0u8; 4];
        let mut pad = 0usize;
        for (idx, &byte) in chunk.iter().enumerate() {
            if byte == b'=' {
                if idx < 2 {
                    return Err(AppError::BadRequest("invalid base64 padding".to_owned()));
                }
                pad += 1;
                vals[idx] = 0;
            } else {
                if pad > 0 {
                    return Err(AppError::BadRequest("invalid base64 padding position".to_owned()));
                }
                vals[idx] = match byte {
                    b'A'..=b'Z' => byte - b'A',
                    b'a'..=b'z' => byte - b'a' + 26,
                    b'0'..=b'9' => byte - b'0' + 52,
                    b'+' => 62,
                    b'/' => 63,
                    _ => return Err(AppError::BadRequest("invalid base64 character".to_owned())),
                };
            }
        }
        out.push((vals[0] << 2) | (vals[1] >> 4));
        if pad < 2 {
            out.push((vals[1] << 4) | (vals[2] >> 2));
        }
        if pad == 0 {
            out.push((vals[2] << 6) | vals[3]);
        }
    }
    Ok(out)
}

pub fn build_vault_status(state: &AppState) -> AppResult<VaultStatusDto> {
    let unlocked = state.is_unlocked()?;
    let initialized = state.db_path.exists() || unlocked;
    let base_currency = if unlocked {
        state.with_db(|db| {
            Ok(db
                .get_setting(SETTING_BASE_CURRENCY)?
                .unwrap_or_else(|| "USD".to_owned()))
        })?
    } else {
        "USD".to_owned()
    };
    let playbook_count = state
        .playbooks
        .read()
        .map_err(|_| AppError::Internal("playbook lock poisoned".to_owned()))?
        .len();

    Ok(VaultStatusDto {
        initialized,
        unlocked,
        base_currency,
        db_path: state.db_path.to_string_lossy().into_owned(),
        playbook_count,
    })
}

pub fn complete_onboarding_with_store<S: SecretStore>(
    state: &AppState,
    keychain: &KeychainManager<S>,
    base_currency: &str,
    sync_playbooks: bool,
) -> AppResult<VaultStatusDto> {
    let currency = Currency::new(base_currency)?;
    let key = keychain.get_or_create_db_key()?;
    let mut db = Database::open(&state.db_path, &key)?;
    let now = Timestamp::now();
    db.set_setting(SETTING_BASE_CURRENCY, currency.as_str(), now)?;

    if sync_playbooks {
        let playbooks = state
            .playbooks
            .read()
            .map_err(|_| AppError::Internal("playbook lock poisoned".to_owned()))?
            .all()
            .to_vec();
        if !playbooks.is_empty() {
            db.sync_vendor_playbooks(&playbooks, now)?;
        }
    }

    {
        let mut guard = state
            .db
            .lock()
            .map_err(|_| AppError::Internal("database mutex poisoned".to_owned()))?;
        *guard = Some(db);
    }
    state.emit_bridge_event(BridgeEvent::VaultStateChanged { unlocked: true });
    build_vault_status(state)
}

pub fn unlock_vault_with_store<S: SecretStore>(
    state: &AppState,
    keychain: &KeychainManager<S>,
) -> AppResult<VaultStatusDto> {
    let key = keychain.get_or_create_db_key()?;
    let db = Database::open(&state.db_path, &key)?;
    {
        let mut guard = state
            .db
            .lock()
            .map_err(|_| AppError::Internal("database mutex poisoned".to_owned()))?;
        *guard = Some(db);
    }
    state.emit_bridge_event(BridgeEvent::VaultStateChanged { unlocked: true });
    build_vault_status(state)
}

pub fn regenerate_pairing_token_with_store<S: SecretStore>(
    state: &AppState,
    keychain: &KeychainManager<S>,
) -> AppResult<String> {
    let hex_token = keychain.rotate_pairing_token()?;
    state.set_pairing_token(hex_token.clone())?;
    Ok(hex_token)
}

pub fn import_statement_bytes<P: BankParser>(
    state: &AppState,
    parser: &P,
    source_kind: SourceKind,
    source_label: &str,
    config_json: Option<serde_json::Value>,
    bytes: &[u8],
    dry_run: bool,
) -> AppResult<StatementImportResult> {
    let now = Timestamp::now();
    let registry = state
        .playbooks
        .read()
        .map_err(|_| AppError::Internal("playbook lock poisoned".to_owned()))?;

    let mut source_id_out = None;
    let source_id_for_hash = if dry_run {
        format!("preview-{}", parser.format_name())
    } else {
        let mut src = Source::new(source_kind, source_label, config_json, now)?;
        src.last_synced_at = Some(now);
        let id = src.id.clone();
        state.with_db(|db| {
            db.upsert_source(&src)?;
            Ok(())
        })?;
        source_id_out = Some(id.clone());
        id
    };

    let mut txs = parser.parse_transactions(&source_id_for_hash, bytes, now)?;
    for tx in &mut txs {
        let norm = normalize_merchant(&tx.raw_description, &registry);
        tx.normalized_merchant = Some(norm.display_name);
    }

    let parsed_count = txs.len();
    let (inserted_count, duplicates_skipped, analysis_txs) = if dry_run {
        (0, 0, txs)
    } else {
        let stats = state.with_db(|db| Ok(db.insert_transactions_batch(&txs)?))?;
        let all_txs = state.with_db(|db| Ok(db.list_all_transactions()?))?;
        (stats.inserted, stats.duplicates_skipped, all_txs)
    };

    let detected_subscriptions = detect_recurring_subscriptions(
        &analysis_txs,
        &registry,
        &RecurringDetectionConfig::default(),
    );

    let price_creeps = collect_price_creeps_for_candidates(&detected_subscriptions, &analysis_txs);

    Ok(StatementImportResult {
        source_id: source_id_out,
        parsed_count,
        inserted_count,
        duplicates_skipped,
        detected_subscriptions,
        price_creeps,
    })
}

pub fn scan_email_bytes_by_extension(
    path: &Path,
    bytes: &[u8],
    registry: &PlaybookRegistry,
) -> AppResult<Vec<ExtractedEmailFinding>> {
    let is_mbox = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("mbox"));

    if is_mbox {
        Ok(parse_mbox_findings(bytes, registry)?)
    } else {
        Ok(parse_eml_finding(bytes, registry)?.into_iter().collect())
    }
}

pub fn save_imap_source_with_store<S: SecretStore>(
    state: &AppState,
    keychain: &KeychainManager<S>,
    label: &str,
    config: &ImapScanConfig,
    password: &str,
) -> AppResult<Source> {
    if password.is_empty() {
        return Err(AppError::BadRequest(
            "IMAP password or app password cannot be empty".to_owned(),
        ));
    }
    let config_json = serde_json::to_value(config)
        .map_err(|err| AppError::BadRequest(format!("invalid IMAP config: {err}")))?;
    let source = Source::new(SourceKind::ImapAccount, label, Some(config_json), Timestamp::now())?;
    keychain.store_imap_secret(&source.id, password)?;
    state.with_db(|db| {
        db.upsert_source(&source)?;
        Ok(())
    })?;
    Ok(source)
}

pub fn upsert_subscription_core(
    db: &mut Database,
    input: UpsertSubscriptionInput,
    now: Timestamp,
) -> AppResult<Subscription> {
    let currency = Currency::new(&input.currency)?;
    let sub = if let Some(existing_id) = input.id.as_deref().filter(|id| !id.trim().is_empty()) {
        let mut existing = db.get_subscription(existing_id)?;
        let display_name = input.display_name.trim().to_owned();
        if display_name.is_empty() {
            return Err(AppError::BadRequest("display_name cannot be empty".to_owned()));
        }
        input.billing_cycle.validate()?;
        existing.vendor_id = input.vendor_id;
        existing.display_name = display_name;
        existing.category = input.category.trim().to_ascii_lowercase();
        existing.price = Money::new(input.amount_minor, currency);
        existing.billing_cycle = input.billing_cycle;
        existing.next_billing_date = input.next_billing_date;
        existing.is_trial = input.is_trial;
        existing.trial_ends_at = input.trial_ends_at;
        existing.notes = input.notes;
        if let Some(status) = input.status {
            if status == SubscriptionStatus::Slayed && existing.status != SubscriptionStatus::Slayed {
                existing.mark_slayed(now);
            } else {
                existing.status = status;
                if status != SubscriptionStatus::Slayed {
                    existing.slayed_at = None;
                }
            }
        }
        existing.updated_at = now;
        existing
    } else {
        Subscription::new(
            NewSubscription {
                vendor_id: input.vendor_id,
                display_name: input.display_name,
                category: input.category,
                price: Money::new(input.amount_minor, currency),
                billing_cycle: input.billing_cycle,
                next_billing_date: input.next_billing_date,
                is_trial: input.is_trial,
                trial_ends_at: input.trial_ends_at,
                notes: input.notes,
            },
            now,
        )?
    };

    db.upsert_subscription(&sub)?;
    Ok(sub)
}

pub fn compute_dashboard_analytics_core(
    db: &Database,
    registry: &PlaybookRegistry,
) -> AppResult<DashboardAnalyticsDto> {
    let rates_dto = read_currency_rates_from_db(db)?;
    let base_currency = Currency::new(&rates_dto.base_currency)?;
    let all_subs = db.list_subscriptions(None)?;

    let mut active_count = 0usize;
    let mut trial_count = 0usize;
    let mut slayed_count = 0usize;
    let mut annual_totals: BTreeMap<Currency, i64> = BTreeMap::new();

    for sub in &all_subs {
        match sub.status {
            SubscriptionStatus::Active => {
                active_count += 1;
                if sub.is_trial {
                    trial_count += 1;
                }
                let annual = sub.annualized_price()?;
                let entry = annual_totals.entry(annual.currency).or_insert(0);
                *entry = entry.saturating_add(annual.amount_minor);
            }
            SubscriptionStatus::Paused => {}
            SubscriptionStatus::Slayed => slayed_count += 1,
        }
    }

    let annual_by_currency: Vec<Money> = annual_totals
        .iter()
        .map(|(c, amt)| Money::new(*amt, c.clone()))
        .collect();
    let monthly_by_currency: Vec<Money> = annual_totals
        .iter()
        .map(|(c, amt)| Money::new((*amt + 6) / 12, c.clone()))
        .collect();

    let estimated_annual_total_base =
        estimate_total_in_base(&annual_by_currency, &base_currency, &rates_dto.rates);

    let overlaps = detect_category_overlaps(&all_subs);
    let all_txs = db.list_all_transactions()?;
    let detected = detect_recurring_subscriptions(
        &all_txs,
        registry,
        &RecurringDetectionConfig::default(),
    );
    let price_creeps = collect_price_creeps_for_candidates(&detected, &all_txs);

    Ok(DashboardAnalyticsDto {
        base_currency: rates_dto.base_currency,
        active_count,
        trial_count,
        slayed_count,
        monthly_by_currency,
        annual_by_currency,
        estimated_annual_total_base,
        overlaps,
        price_creeps,
    })
}

fn collect_price_creeps_for_candidates(
    candidates: &[DetectedSubscription],
    txs: &[Transaction],
) -> Vec<PriceCreepFinding> {
    let tx_map: HashMap<&str, &Transaction> = txs.iter().map(|t| (t.id.as_str(), t)).collect();
    let mut findings = Vec::new();
    for cand in candidates {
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
            DEFAULT_PRICE_CREEP_THRESHOLD_PERCENT,
        ) {
            findings.push(creep);
        }
    }
    findings
}

fn estimate_total_in_base(
    totals: &[Money],
    base: &Currency,
    rates_from_base: &BTreeMap<String, f64>,
) -> Option<Money> {
    if totals.is_empty() {
        return Some(Money::zero(base.clone()));
    }
    let base_decimals = base.default_decimal_places();
    let base_scale = 10f64.powi(i32::from(base_decimals));
    let mut sum_base_minor = 0f64;

    for m in totals {
        if &m.currency == base {
            sum_base_minor += m.amount_minor as f64;
            continue;
        }
        // Frankfurter rates map `1 BASE = rate CURRENCY`, so `amount_in_base = amount / rate`.
        let rate = *rates_from_base.get(m.currency.as_str())?;
        if rate <= 0.0 || !rate.is_finite() {
            return None;
        }
        let m_scale = 10f64.powi(i32::from(m.currency.default_decimal_places()));
        let major_src = m.amount_minor as f64 / m_scale;
        let major_base = major_src / rate;
        sum_base_minor += major_base * base_scale;
    }

    Some(Money::new(sum_base_minor.round() as i64, base.clone()))
}

fn read_currency_rates_from_db(db: &Database) -> AppResult<CurrencyRatesDto> {
    let base_currency = db
        .get_setting(SETTING_BASE_CURRENCY)?
        .unwrap_or_else(|| "USD".to_owned());
    let rates = match db.get_setting(SETTING_CURRENCY_RATES)? {
        Some(raw) => serde_json::from_str(&raw)
            .map_err(|err| AppError::Internal(format!("corrupt currency rates JSON: {err}")))?,
        None => BTreeMap::new(),
    };
    let updated_at = db.get_setting(SETTING_CURRENCY_RATES_UPDATED_AT)?;
    Ok(CurrencyRatesDto {
        base_currency,
        rates,
        updated_at,
    })
}

fn write_currency_rates_to_db(
    db: &Database,
    rates: &BTreeMap<String, f64>,
    now: Timestamp,
) -> AppResult<()> {
    let json = serde_json::to_string(rates)
        .map_err(|err| AppError::Internal(format!("failed to serialize rates: {err}")))?;
    db.set_setting(SETTING_CURRENCY_RATES, &json, now)?;
    db.set_setting(SETTING_CURRENCY_RATES_UPDATED_AT, &now.to_string(), now)?;
    Ok(())
}

/// Parses Frankfurter API JSON (`{"base":"USD","rates":{"EUR":0.92,"IDR":15800}}`).
pub fn parse_frankfurter_rates_json(
    raw_json: &str,
    expected_base: &str,
) -> AppResult<BTreeMap<String, f64>> {
    #[derive(Deserialize)]
    struct FrankfurterPayload {
        base: String,
        rates: BTreeMap<String, f64>,
    }

    let parsed: FrankfurterPayload = serde_json::from_str(raw_json)
        .map_err(|err| AppError::BadRequest(format!("invalid exchange-rate payload: {err}")))?;
    if !parsed.base.eq_ignore_ascii_case(expected_base) {
        return Err(AppError::BadRequest(format!(
            "rate base mismatch: expected {expected_base}, got {}",
            parsed.base
        )));
    }
    let mut cleaned = BTreeMap::new();
    for (k, v) in parsed.rates {
        if let Ok(curr) = Currency::new(&k)
            && v.is_finite()
            && v > 0.0
        {
            cleaned.insert(curr.as_str().to_owned(), v);
        }
    }
    Ok(cleaned)
}
