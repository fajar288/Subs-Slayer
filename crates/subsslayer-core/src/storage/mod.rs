pub mod migrations;

use std::path::Path;

use jiff::{Timestamp, civil::Date};
use rusqlite::{Connection, OptionalExtension, params};

use crate::domain::{
    Alert, AlertChannel, AlertRule, AlertTriggerKind, BillingCycle, Currency, Money, Source,
    SourceKind, Subscription, SubscriptionStatus, Transaction, VendorPlaybook,
};
use crate::error::{Result, StorageError, SubsSlayerError};

/// Summary returned after inserting a batch of transactions with SHA-256 deduplication.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct InsertBatchStats {
    pub inserted: usize,
    pub duplicates_skipped: usize,
}

/// Encrypted SQLite/SQLCipher database handle and repository operations.
pub struct Database {
    conn: Connection,
}

impl Database {
    /// Opens (or creates) an encrypted SQLCipher database at `path` using `encryption_key`
    /// and applies all pending schema migrations.
    pub fn open(path: &Path, encryption_key: &str) -> Result<Self> {
        validate_key(encryption_key)?;
        if let Some(parent) = path.parent()
            && !parent.as_os_str().is_empty()
        {
            std::fs::create_dir_all(parent)?;
        }
        let mut conn = Connection::open(path).map_err(StorageError::Sqlite)?;
        configure_and_migrate(&mut conn, encryption_key, true)?;
        Ok(Self { conn })
    }

    /// Opens an encrypted in-memory SQLCipher database for tests.
    pub fn open_in_memory(encryption_key: &str) -> Result<Self> {
        validate_key(encryption_key)?;
        let mut conn = Connection::open_in_memory().map_err(StorageError::Sqlite)?;
        configure_and_migrate(&mut conn, encryption_key, false)?;
        Ok(Self { conn })
    }

    /// Returns the applied SQLCipher version string if SQLCipher is compiled in.
    pub fn cipher_version(&self) -> Result<Option<String>> {
        let version: Option<String> = self
            .conn
            .query_row("PRAGMA cipher_version", [], |row| row.get(0))
            .optional()
            .map_err(StorageError::Sqlite)?;
        Ok(version)
    }

    /// Returns the current applied schema migration version.
    pub fn schema_version(&self) -> Result<u32> {
        migrations::current_version(&self.conn)
    }

    /// Inserts or updates a [`Source`] record.
    pub fn upsert_source(&self, source: &Source) -> Result<()> {
        let config_json = source
            .config_json
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(StorageError::Json)?;

        self.conn
            .execute(
                r#"
                INSERT INTO sources (id, kind, label, config_json, last_synced_at, created_at)
                VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                ON CONFLICT(id) DO UPDATE SET
                    kind = excluded.kind,
                    label = excluded.label,
                    config_json = excluded.config_json,
                    last_synced_at = excluded.last_synced_at
                "#,
                params![
                    source.id,
                    source.kind.as_str(),
                    source.label,
                    config_json,
                    source.last_synced_at.map(|dt| dt.to_string()),
                    source.created_at.to_string(),
                ],
            )
            .map_err(StorageError::Sqlite)?;
        Ok(())
    }

    /// Fetches a [`Source`] by id.
    pub fn get_source(&self, id: &str) -> Result<Source> {
        self.conn
            .query_row(
                "SELECT id, kind, label, config_json, last_synced_at, created_at FROM sources WHERE id = ?1",
                params![id],
                |row| {
                    let kind_raw: String = row.get(1)?;
                    let config_raw: Option<String> = row.get(3)?;
                    let last_synced_raw: Option<String> = row.get(4)?;
                    let created_raw: String = row.get(5)?;
                    Ok((
                        row.get::<_, String>(0)?,
                        kind_raw,
                        row.get::<_, String>(2)?,
                        config_raw,
                        last_synced_raw,
                        created_raw,
                    ))
                },
            )
            .optional()
            .map_err(StorageError::Sqlite)?
            .ok_or_else(|| {
                SubsSlayerError::Storage(StorageError::NotFound {
                    entity: "source",
                    id: id.to_owned(),
                })
            })
            .and_then(|(id, kind_raw, label, config_raw, last_synced_raw, created_raw)| {
                let kind = SourceKind::parse(&kind_raw).ok_or_else(|| {
                    StorageError::InvalidRowData {
                        table: "sources",
                        column: "kind",
                        detail: kind_raw,
                    }
                })?;
                let config_json = config_raw
                    .map(|raw| serde_json::from_str(&raw))
                    .transpose()
                    .map_err(StorageError::Json)?;
                let last_synced_at = last_synced_raw
                    .map(|s| parse_timestamp("sources", "last_synced_at", &s))
                    .transpose()?;
                let created_at = parse_timestamp("sources", "created_at", &created_raw)?;
                Ok(Source {
                    id,
                    kind,
                    label,
                    config_json,
                    last_synced_at,
                    created_at,
                })
            })
    }

    /// Lists all configured [`Source`] records ordered by creation time descending.
    pub fn list_sources(&self) -> Result<Vec<Source>> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, kind, label, config_json, last_synced_at, created_at FROM sources ORDER BY created_at DESC",
            )
            .map_err(StorageError::Sqlite)?;
        let mut rows = stmt.query([]).map_err(StorageError::Sqlite)?;
        let mut out = Vec::new();
        while let Some(row) = rows.next().map_err(StorageError::Sqlite)? {
            let kind_raw: String = row.get(1).map_err(StorageError::Sqlite)?;
            let config_raw: Option<String> = row.get(3).map_err(StorageError::Sqlite)?;
            let last_synced_raw: Option<String> = row.get(4).map_err(StorageError::Sqlite)?;
            let created_raw: String = row.get(5).map_err(StorageError::Sqlite)?;
            let kind = SourceKind::parse(&kind_raw).ok_or_else(|| StorageError::InvalidRowData {
                table: "sources",
                column: "kind",
                detail: kind_raw,
            })?;
            let config_json = config_raw
                .map(|raw| serde_json::from_str(&raw))
                .transpose()
                .map_err(StorageError::Json)?;
            let last_synced_at = last_synced_raw
                .map(|s| parse_timestamp("sources", "last_synced_at", &s))
                .transpose()?;
            let created_at = parse_timestamp("sources", "created_at", &created_raw)?;
            out.push(Source {
                id: row.get(0).map_err(StorageError::Sqlite)?,
                kind,
                label: row.get(2).map_err(StorageError::Sqlite)?,
                config_json,
                last_synced_at,
                created_at,
            });
        }
        Ok(out)
    }

    /// Inserts or updates a [`Subscription`] record.
    pub fn upsert_subscription(&self, sub: &Subscription) -> Result<()> {
        let (cycle_type, cycle_days) = encode_billing_cycle(sub.billing_cycle);
        self.conn
            .execute(
                r#"
                INSERT INTO subscriptions (
                    id, vendor_id, display_name, category, amount_minor, currency,
                    billing_cycle_type, billing_cycle_days, next_billing_date,
                    is_trial, trial_ends_at, status, slayed_at, notes, created_at, updated_at
                )
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
                ON CONFLICT(id) DO UPDATE SET
                    vendor_id = excluded.vendor_id,
                    display_name = excluded.display_name,
                    category = excluded.category,
                    amount_minor = excluded.amount_minor,
                    currency = excluded.currency,
                    billing_cycle_type = excluded.billing_cycle_type,
                    billing_cycle_days = excluded.billing_cycle_days,
                    next_billing_date = excluded.next_billing_date,
                    is_trial = excluded.is_trial,
                    trial_ends_at = excluded.trial_ends_at,
                    status = excluded.status,
                    slayed_at = excluded.slayed_at,
                    notes = excluded.notes,
                    updated_at = excluded.updated_at
                "#,
                params![
                    sub.id,
                    sub.vendor_id,
                    sub.display_name,
                    sub.category,
                    sub.price.amount_minor,
                    sub.price.currency.as_str(),
                    cycle_type,
                    cycle_days.map(i64::from),
                    sub.next_billing_date.map(|d| d.to_string()),
                    i64::from(sub.is_trial),
                    sub.trial_ends_at.map(|d| d.to_string()),
                    sub.status.as_str(),
                    sub.slayed_at.map(|dt| dt.to_string()),
                    sub.notes,
                    sub.created_at.to_string(),
                    sub.updated_at.to_string(),
                ],
            )
            .map_err(StorageError::Sqlite)?;
        Ok(())
    }

    /// Fetches a [`Subscription`] by id.
    pub fn get_subscription(&self, id: &str) -> Result<Subscription> {
        let mut stmt = self
            .conn
            .prepare(
                r#"
                SELECT id, vendor_id, display_name, category, amount_minor, currency,
                       billing_cycle_type, billing_cycle_days, next_billing_date,
                       is_trial, trial_ends_at, status, slayed_at, notes, created_at, updated_at
                FROM subscriptions WHERE id = ?1
                "#,
            )
            .map_err(StorageError::Sqlite)?;

        let mut rows = stmt.query(params![id]).map_err(StorageError::Sqlite)?;
        let Some(row) = rows.next().map_err(StorageError::Sqlite)? else {
            return Err(SubsSlayerError::Storage(StorageError::NotFound {
                entity: "subscription",
                id: id.to_owned(),
            }));
        };
        row_to_subscription(row)
    }

    /// Lists subscriptions, optionally filtered by [`SubscriptionStatus`].
    pub fn list_subscriptions(
        &self,
        status: Option<SubscriptionStatus>,
    ) -> Result<Vec<Subscription>> {
        let mut subs = Vec::new();
        match status {
            Some(st) => {
                let mut stmt = self
                    .conn
                    .prepare(
                        r#"
                        SELECT id, vendor_id, display_name, category, amount_minor, currency,
                               billing_cycle_type, billing_cycle_days, next_billing_date,
                               is_trial, trial_ends_at, status, slayed_at, notes, created_at, updated_at
                        FROM subscriptions WHERE status = ?1 ORDER BY display_name ASC
                        "#,
                    )
                    .map_err(StorageError::Sqlite)?;
                let mut rows = stmt
                    .query(params![st.as_str()])
                    .map_err(StorageError::Sqlite)?;
                while let Some(row) = rows.next().map_err(StorageError::Sqlite)? {
                    subs.push(row_to_subscription(row)?);
                }
            }
            None => {
                let mut stmt = self
                    .conn
                    .prepare(
                        r#"
                        SELECT id, vendor_id, display_name, category, amount_minor, currency,
                               billing_cycle_type, billing_cycle_days, next_billing_date,
                               is_trial, trial_ends_at, status, slayed_at, notes, created_at, updated_at
                        FROM subscriptions ORDER BY display_name ASC
                        "#,
                    )
                    .map_err(StorageError::Sqlite)?;
                let mut rows = stmt.query([]).map_err(StorageError::Sqlite)?;
                while let Some(row) = rows.next().map_err(StorageError::Sqlite)? {
                    subs.push(row_to_subscription(row)?);
                }
            }
        }
        Ok(subs)
    }

    /// Deletes a [`Subscription`] by id, returning `true` if a row was removed.
    pub fn delete_subscription(&self, id: &str) -> Result<bool> {
        let affected = self
            .conn
            .execute("DELETE FROM subscriptions WHERE id = ?1", params![id])
            .map_err(StorageError::Sqlite)?;
        Ok(affected > 0)
    }

    /// Inserts a [`Transaction`] idempotently using its SHA-256 `hash_dedup`.
    ///
    /// Returns `Ok(true)` if inserted, or `Ok(false)` if an identical `hash_dedup`
    /// already existed in the database.
    pub fn insert_transaction_dedup(&self, tx: &Transaction) -> Result<bool> {
        let affected = insert_tx_stmt(&self.conn, tx)?;
        Ok(affected > 0)
    }

    /// Inserts a slice of [`Transaction`] records inside a single SQLite transaction,
    /// skipping any duplicates whose `hash_dedup` already exists.
    pub fn insert_transactions_batch(&mut self, txs: &[Transaction]) -> Result<InsertBatchStats> {
        let db_tx = self.conn.transaction().map_err(StorageError::Sqlite)?;
        let mut inserted = 0usize;
        let mut duplicates_skipped = 0usize;

        for item in txs {
            let affected = insert_tx_stmt(&db_tx, item)?;
            if affected > 0 {
                inserted += 1;
            } else {
                duplicates_skipped += 1;
            }
        }

        db_tx.commit().map_err(StorageError::Sqlite)?;
        Ok(InsertBatchStats {
            inserted,
            duplicates_skipped,
        })
    }

    /// Lists all transactions belonging to `source_id`, ordered newest first.
    pub fn list_transactions_for_source(&self, source_id: &str) -> Result<Vec<Transaction>> {
        let mut stmt = self
            .conn
            .prepare(
                r#"
                SELECT id, subscription_id, source_id, raw_description, normalized_merchant,
                       amount_minor, currency, booked_at, hash_dedup, created_at
                FROM transactions
                WHERE source_id = ?1
                ORDER BY booked_at DESC, created_at DESC
                "#,
            )
            .map_err(StorageError::Sqlite)?;

        let mut rows = stmt
            .query(params![source_id])
            .map_err(StorageError::Sqlite)?;
        collect_transactions(&mut rows)
    }

    /// Lists all persisted transactions across all sources, ordered newest first.
    pub fn list_all_transactions(&self) -> Result<Vec<Transaction>> {
        let mut stmt = self
            .conn
            .prepare(
                r#"
                SELECT id, subscription_id, source_id, raw_description, normalized_merchant,
                       amount_minor, currency, booked_at, hash_dedup, created_at
                FROM transactions
                ORDER BY booked_at DESC, created_at DESC
                "#,
            )
            .map_err(StorageError::Sqlite)?;

        let mut rows = stmt.query([]).map_err(StorageError::Sqlite)?;
        collect_transactions(&mut rows)
    }

    /// Replaces or updates the local `vendor_playbooks` cache from loaded YAML playbooks.
    pub fn sync_vendor_playbooks(
        &mut self,
        playbooks: &[VendorPlaybook],
        now: Timestamp,
    ) -> Result<usize> {
        let tx = self.conn.transaction().map_err(StorageError::Sqlite)?;
        let ts = now.to_string();
        for pb in playbooks {
            let payload_json = serde_json::to_string(pb).map_err(StorageError::Json)?;
            tx.execute(
                r#"
                INSERT INTO vendor_playbooks (id, name, category, website, payload_json, updated_at)
                VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    category = excluded.category,
                    website = excluded.website,
                    payload_json = excluded.payload_json,
                    updated_at = excluded.updated_at
                "#,
                params![
                    pb.id,
                    pb.name,
                    pb.category.as_str(),
                    pb.website,
                    payload_json,
                    ts,
                ],
            )
            .map_err(StorageError::Sqlite)?;
        }
        tx.commit().map_err(StorageError::Sqlite)?;
        Ok(playbooks.len())
    }

    /// Reads a cached [`VendorPlaybook`] by id from SQLite.
    pub fn get_cached_playbook(&self, id: &str) -> Result<Option<VendorPlaybook>> {
        let payload: Option<String> = self
            .conn
            .query_row(
                "SELECT payload_json FROM vendor_playbooks WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()
            .map_err(StorageError::Sqlite)?;

        payload
            .map(|raw| {
                serde_json::from_str(&raw)
                    .map_err(StorageError::Json)
                    .map_err(SubsSlayerError::from)
            })
            .transpose()
    }

    /// Lists all cached [`VendorPlaybook`] entries from SQLite ordered by id.
    pub fn list_cached_playbooks(&self) -> Result<Vec<VendorPlaybook>> {
        let mut stmt = self
            .conn
            .prepare("SELECT payload_json FROM vendor_playbooks ORDER BY id ASC")
            .map_err(StorageError::Sqlite)?;
        let mut rows = stmt.query([]).map_err(StorageError::Sqlite)?;
        let mut out = Vec::new();
        while let Some(row) = rows.next().map_err(StorageError::Sqlite)? {
            let raw: String = row.get(0).map_err(StorageError::Sqlite)?;
            let pb: VendorPlaybook = serde_json::from_str(&raw).map_err(StorageError::Json)?;
            out.push(pb);
        }
        Ok(out)
    }

    /// Inserts or updates an [`AlertRule`].
    pub fn upsert_alert_rule(&self, rule: &AlertRule) -> Result<()> {
        let trigger_kind = serde_json::to_string(&rule.trigger_kind).map_err(StorageError::Json)?;
        let channels_json = serde_json::to_string(&rule.channels).map_err(StorageError::Json)?;

        self.conn
            .execute(
                r#"
                INSERT INTO alert_rules (id, name, trigger_kind, lead_days, channels_json, enabled)
                VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    trigger_kind = excluded.trigger_kind,
                    lead_days = excluded.lead_days,
                    channels_json = excluded.channels_json,
                    enabled = excluded.enabled
                "#,
                params![
                    rule.id,
                    rule.name,
                    trigger_kind.trim_matches('"'),
                    i64::from(rule.lead_days),
                    channels_json,
                    i64::from(rule.enabled),
                ],
            )
            .map_err(StorageError::Sqlite)?;
        Ok(())
    }

    /// Lists all configured [`AlertRule`] entries.
    pub fn list_alert_rules(&self) -> Result<Vec<AlertRule>> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, name, trigger_kind, lead_days, channels_json, enabled FROM alert_rules ORDER BY lead_days DESC")
            .map_err(StorageError::Sqlite)?;
        let mut rows = stmt.query([]).map_err(StorageError::Sqlite)?;
        let mut out = Vec::new();
        while let Some(row) = rows.next().map_err(StorageError::Sqlite)? {
            let trigger_raw: String = row.get(2).map_err(StorageError::Sqlite)?;
            let trigger_kind: AlertTriggerKind =
                serde_json::from_str(&format!("\"{trigger_raw}\"")).map_err(StorageError::Json)?;
            let lead_days_i64: i64 = row.get(3).map_err(StorageError::Sqlite)?;
            let lead_days =
                u16::try_from(lead_days_i64).map_err(|_| StorageError::InvalidRowData {
                    table: "alert_rules",
                    column: "lead_days",
                    detail: lead_days_i64.to_string(),
                })?;
            let channels_raw: String = row.get(4).map_err(StorageError::Sqlite)?;
            let channels: Vec<AlertChannel> =
                serde_json::from_str(&channels_raw).map_err(StorageError::Json)?;
            let enabled_i64: i64 = row.get(5).map_err(StorageError::Sqlite)?;

            out.push(AlertRule {
                id: row.get(0).map_err(StorageError::Sqlite)?,
                name: row.get(1).map_err(StorageError::Sqlite)?,
                trigger_kind,
                lead_days,
                channels,
                enabled: enabled_i64 != 0,
            });
        }
        Ok(out)
    }

    /// Schedules a new [`Alert`].
    pub fn insert_alert(&self, alert: &Alert) -> Result<()> {
        self.conn
            .execute(
                r#"
                INSERT INTO alerts (id, subscription_id, rule_id, trigger_at, channel, dispatched, dispatched_at, created_at)
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                "#,
                params![
                    alert.id,
                    alert.subscription_id,
                    alert.rule_id,
                    alert.trigger_at.to_string(),
                    alert.channel.as_str(),
                    i64::from(alert.dispatched),
                    alert.dispatched_at.map(|dt| dt.to_string()),
                    alert.created_at.to_string(),
                ],
            )
            .map_err(StorageError::Sqlite)?;
        Ok(())
    }

    /// Lists all pending (undispatched) alerts whose `trigger_at <= as_of`.
    pub fn list_pending_alerts(&self, as_of: Timestamp) -> Result<Vec<Alert>> {
        let mut stmt = self
            .conn
            .prepare(
                r#"
                SELECT id, subscription_id, rule_id, trigger_at, channel, dispatched, dispatched_at, created_at
                FROM alerts
                WHERE dispatched = 0 AND trigger_at <= ?1
                ORDER BY trigger_at ASC
                "#,
            )
            .map_err(StorageError::Sqlite)?;
        let mut rows = stmt
            .query(params![as_of.to_string()])
            .map_err(StorageError::Sqlite)?;
        collect_alerts(&mut rows)
    }

    /// Lists all scheduled alerts (both pending and dispatched).
    pub fn list_all_alerts(&self) -> Result<Vec<Alert>> {
        let mut stmt = self
            .conn
            .prepare(
                r#"
                SELECT id, subscription_id, rule_id, trigger_at, channel, dispatched, dispatched_at, created_at
                FROM alerts
                ORDER BY trigger_at ASC
                "#,
            )
            .map_err(StorageError::Sqlite)?;
        let mut rows = stmt.query([]).map_err(StorageError::Sqlite)?;
        collect_alerts(&mut rows)
    }

    /// Marks an [`Alert`] as dispatched at `dispatched_at`.
    pub fn mark_alert_dispatched(&self, alert_id: &str, dispatched_at: Timestamp) -> Result<bool> {
        let affected = self
            .conn
            .execute(
                "UPDATE alerts SET dispatched = 1, dispatched_at = ?2 WHERE id = ?1",
                params![alert_id, dispatched_at.to_string()],
            )
            .map_err(StorageError::Sqlite)?;
        Ok(affected > 0)
    }

    /// Persists a key-value setting.
    pub fn set_setting(&self, key: &str, value: &str, now: Timestamp) -> Result<()> {
        self.conn
            .execute(
                r#"
                INSERT INTO settings (key, value, updated_at)
                VALUES (?1, ?2, ?3)
                ON CONFLICT(key) DO UPDATE SET
                    value = excluded.value,
                    updated_at = excluded.updated_at
                "#,
                params![key, value, now.to_string()],
            )
            .map_err(StorageError::Sqlite)?;
        Ok(())
    }

    /// Retrieves a stored setting value by `key`.
    pub fn get_setting(&self, key: &str) -> Result<Option<String>> {
        self.conn
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![key],
                |row| row.get(0),
            )
            .optional()
            .map_err(StorageError::Sqlite)
            .map_err(SubsSlayerError::from)
    }
}

fn validate_key(key: &str) -> Result<()> {
    if key.trim().is_empty() {
        return Err(SubsSlayerError::Storage(StorageError::InvalidDatabaseKey));
    }
    Ok(())
}

fn configure_and_migrate(
    conn: &mut Connection,
    encryption_key: &str,
    enable_wal: bool,
) -> Result<()> {
    conn.busy_timeout(std::time::Duration::from_millis(5000))
        .map_err(StorageError::Sqlite)?;
    conn.pragma_update(None, "key", encryption_key)
        .map_err(StorageError::Sqlite)?;
    // Verify the key immediately against existing databases (triggers SQLITE_NOTADB on mismatch).
    conn.query_row("SELECT count(*) FROM sqlite_master", [], |row| {
        row.get::<_, i64>(0)
    })
    .map_err(StorageError::Sqlite)?;

    conn.pragma_update(None, "foreign_keys", "ON")
        .map_err(StorageError::Sqlite)?;
    if enable_wal {
        conn.pragma_update(None, "journal_mode", "WAL")
            .map_err(StorageError::Sqlite)?;
    }

    migrations::run(conn)
}

fn insert_tx_stmt(conn: &Connection, tx: &Transaction) -> Result<usize> {
    conn.execute(
        r#"
        INSERT INTO transactions (
            id, subscription_id, source_id, raw_description, normalized_merchant,
            amount_minor, currency, booked_at, hash_dedup, created_at
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
        ON CONFLICT(hash_dedup) DO NOTHING
        "#,
        params![
            tx.id,
            tx.subscription_id,
            tx.source_id,
            tx.raw_description,
            tx.normalized_merchant,
            tx.amount.amount_minor,
            tx.amount.currency.as_str(),
            tx.booked_at.to_string(),
            tx.hash_dedup,
            tx.created_at.to_string(),
        ],
    )
    .map_err(StorageError::Sqlite)
    .map_err(SubsSlayerError::from)
}

fn encode_billing_cycle(cycle: BillingCycle) -> (&'static str, Option<u16>) {
    match cycle {
        BillingCycle::Weekly => ("weekly", None),
        BillingCycle::Biweekly => ("biweekly", None),
        BillingCycle::Monthly => ("monthly", None),
        BillingCycle::Quarterly => ("quarterly", None),
        BillingCycle::Semiannual => ("semiannual", None),
        BillingCycle::Annual => ("annual", None),
        BillingCycle::CustomDays(days) => ("custom_days", Some(days)),
    }
}

fn decode_billing_cycle(kind: &str, days: Option<i64>) -> Result<BillingCycle> {
    match kind {
        "weekly" => Ok(BillingCycle::Weekly),
        "biweekly" => Ok(BillingCycle::Biweekly),
        "monthly" => Ok(BillingCycle::Monthly),
        "quarterly" => Ok(BillingCycle::Quarterly),
        "semiannual" => Ok(BillingCycle::Semiannual),
        "annual" => Ok(BillingCycle::Annual),
        "custom_days" => {
            let d = days.and_then(|v| u16::try_from(v).ok()).ok_or_else(|| {
                StorageError::InvalidRowData {
                    table: "subscriptions",
                    column: "billing_cycle_days",
                    detail: format!("{days:?}"),
                }
            })?;
            Ok(BillingCycle::CustomDays(d))
        }
        _ => Err(SubsSlayerError::Storage(StorageError::InvalidRowData {
            table: "subscriptions",
            column: "billing_cycle_type",
            detail: kind.to_owned(),
        })),
    }
}

fn row_to_subscription(row: &rusqlite::Row<'_>) -> Result<Subscription> {
    let amount_minor: i64 = row.get(4).map_err(StorageError::Sqlite)?;
    let currency_raw: String = row.get(5).map_err(StorageError::Sqlite)?;
    let cycle_type: String = row.get(6).map_err(StorageError::Sqlite)?;
    let cycle_days: Option<i64> = row.get(7).map_err(StorageError::Sqlite)?;
    let next_billing_raw: Option<String> = row.get(8).map_err(StorageError::Sqlite)?;
    let is_trial_i64: i64 = row.get(9).map_err(StorageError::Sqlite)?;
    let trial_ends_raw: Option<String> = row.get(10).map_err(StorageError::Sqlite)?;
    let status_raw: String = row.get(11).map_err(StorageError::Sqlite)?;
    let slayed_raw: Option<String> = row.get(12).map_err(StorageError::Sqlite)?;
    let created_raw: String = row.get(14).map_err(StorageError::Sqlite)?;
    let updated_raw: String = row.get(15).map_err(StorageError::Sqlite)?;

    let status =
        SubscriptionStatus::parse(&status_raw).ok_or_else(|| StorageError::InvalidRowData {
            table: "subscriptions",
            column: "status",
            detail: status_raw,
        })?;

    Ok(Subscription {
        id: row.get(0).map_err(StorageError::Sqlite)?,
        vendor_id: row.get(1).map_err(StorageError::Sqlite)?,
        display_name: row.get(2).map_err(StorageError::Sqlite)?,
        category: row.get(3).map_err(StorageError::Sqlite)?,
        price: Money::new(amount_minor, Currency::new(currency_raw)?),
        billing_cycle: decode_billing_cycle(&cycle_type, cycle_days)?,
        next_billing_date: next_billing_raw
            .map(|s| parse_date("subscriptions", "next_billing_date", &s))
            .transpose()?,
        is_trial: is_trial_i64 != 0,
        trial_ends_at: trial_ends_raw
            .map(|s| parse_date("subscriptions", "trial_ends_at", &s))
            .transpose()?,
        status,
        slayed_at: slayed_raw
            .map(|s| parse_timestamp("subscriptions", "slayed_at", &s))
            .transpose()?,
        notes: row.get(13).map_err(StorageError::Sqlite)?,
        created_at: parse_timestamp("subscriptions", "created_at", &created_raw)?,
        updated_at: parse_timestamp("subscriptions", "updated_at", &updated_raw)?,
    })
}

fn collect_transactions(rows: &mut rusqlite::Rows<'_>) -> Result<Vec<Transaction>> {
    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(StorageError::Sqlite)? {
        let amount_minor: i64 = row.get(5).map_err(StorageError::Sqlite)?;
        let currency_raw: String = row.get(6).map_err(StorageError::Sqlite)?;
        let booked_raw: String = row.get(7).map_err(StorageError::Sqlite)?;
        let created_raw: String = row.get(9).map_err(StorageError::Sqlite)?;

        out.push(Transaction {
            id: row.get(0).map_err(StorageError::Sqlite)?,
            subscription_id: row.get(1).map_err(StorageError::Sqlite)?,
            source_id: row.get(2).map_err(StorageError::Sqlite)?,
            raw_description: row.get(3).map_err(StorageError::Sqlite)?,
            normalized_merchant: row.get(4).map_err(StorageError::Sqlite)?,
            amount: Money::new(amount_minor, Currency::new(currency_raw)?),
            booked_at: parse_date("transactions", "booked_at", &booked_raw)?,
            hash_dedup: row.get(8).map_err(StorageError::Sqlite)?,
            created_at: parse_timestamp("transactions", "created_at", &created_raw)?,
        });
    }
    Ok(out)
}

fn collect_alerts(rows: &mut rusqlite::Rows<'_>) -> Result<Vec<Alert>> {
    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(StorageError::Sqlite)? {
        let trigger_raw: String = row.get(3).map_err(StorageError::Sqlite)?;
        let channel_raw: String = row.get(4).map_err(StorageError::Sqlite)?;
        let dispatched_i64: i64 = row.get(5).map_err(StorageError::Sqlite)?;
        let dispatched_raw: Option<String> = row.get(6).map_err(StorageError::Sqlite)?;
        let created_raw: String = row.get(7).map_err(StorageError::Sqlite)?;

        let channel =
            AlertChannel::parse(&channel_raw).ok_or_else(|| StorageError::InvalidRowData {
                table: "alerts",
                column: "channel",
                detail: channel_raw,
            })?;

        out.push(Alert {
            id: row.get(0).map_err(StorageError::Sqlite)?,
            subscription_id: row.get(1).map_err(StorageError::Sqlite)?,
            rule_id: row.get(2).map_err(StorageError::Sqlite)?,
            trigger_at: parse_timestamp("alerts", "trigger_at", &trigger_raw)?,
            channel,
            dispatched: dispatched_i64 != 0,
            dispatched_at: dispatched_raw
                .map(|s| parse_timestamp("alerts", "dispatched_at", &s))
                .transpose()?,
            created_at: parse_timestamp("alerts", "created_at", &created_raw)?,
        });
    }
    Ok(out)
}

fn parse_date(table: &'static str, column: &'static str, raw: &str) -> Result<Date> {
    raw.parse::<Date>().map_err(|err| {
        SubsSlayerError::Storage(StorageError::InvalidRowData {
            table,
            column,
            detail: format!("{raw}: {err}"),
        })
    })
}

fn parse_timestamp(table: &'static str, column: &'static str, raw: &str) -> Result<Timestamp> {
    raw.parse::<Timestamp>().map_err(|err| {
        SubsSlayerError::Storage(StorageError::InvalidRowData {
            table,
            column,
            detail: format!("{raw}: {err}"),
        })
    })
}

#[cfg(test)]
mod tests {
    use jiff::SignedDuration;

    use super::*;
    use crate::domain::subscription::NewSubscription;
    use crate::keychain::{InMemorySecretStore, KeychainManager};

    #[test]
    fn sqlcipher_encrypts_file_and_rejects_wrong_key() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("vault.db");

        let keychain = KeychainManager::with_store(InMemorySecretStore::new());
        let key = keychain.get_or_create_db_key().unwrap();

        {
            let db = Database::open(&db_path, &key).unwrap();
            let cipher = db.cipher_version().unwrap();
            assert!(cipher.is_some(), "SQLCipher must be active");
            assert_eq!(db.schema_version().unwrap(), 1);
            db.set_setting("base_currency", "USD", Timestamp::now())
                .unwrap();
        }

        // Raw file bytes on disk must not be a plaintext SQLite header.
        let header = std::fs::read(&db_path).unwrap();
        assert!(!header.starts_with(b"SQLite format 3\0"));

        // Opening with the wrong key must fail.
        assert!(Database::open(&db_path, "wrong-key").is_err());

        // Opening with the keychain key succeeds and preserves data.
        let db = Database::open(&db_path, &key).unwrap();
        assert_eq!(
            db.get_setting("base_currency").unwrap().as_deref(),
            Some("USD")
        );
    }

    #[test]
    fn deduplicates_transactions_by_sha256_hash() {
        let mut db = Database::open_in_memory("test-key-123").unwrap();
        let now = Timestamp::now();
        let src = Source::new(SourceKind::CsvProfile, "Main Bank", None, now).unwrap();
        db.upsert_source(&src).unwrap();

        let usd = Currency::new("USD").unwrap();
        let date = jiff::civil::date(2026, 12, 1);
        let tx1 = Transaction::new(
            &src.id,
            "NETFLIX.COM 866",
            Money::new(-1549, usd.clone()),
            date,
            now,
        )
        .unwrap();
        let tx_dup = Transaction::new(
            &src.id,
            "  netflix.com   866 ",
            Money::new(-1549, usd.clone()),
            date,
            now,
        )
        .unwrap();
        let tx2 =
            Transaction::new(&src.id, "SPOTIFY USA", Money::new(-1199, usd), date, now).unwrap();

        let stats = db
            .insert_transactions_batch(&[tx1.clone(), tx_dup, tx2])
            .unwrap();
        assert_eq!(
            stats,
            InsertBatchStats {
                inserted: 2,
                duplicates_skipped: 1
            }
        );

        assert!(!db.insert_transaction_dedup(&tx1).unwrap());
        let stored = db.list_transactions_for_source(&src.id).unwrap();
        assert_eq!(stored.len(), 2);
    }

    #[test]
    fn crud_subscriptions_alerts_and_playbooks() {
        let mut db = Database::open_in_memory("test-key-123").unwrap();
        let now = Timestamp::now();
        let usd = Currency::new("USD").unwrap();

        let mut sub = Subscription::new(
            NewSubscription {
                vendor_id: Some("adobe-creative-cloud".to_owned()),
                display_name: "Adobe CC".to_owned(),
                category: "productivity".to_owned(),
                price: Money::new(5999, usd),
                billing_cycle: BillingCycle::Monthly,
                next_billing_date: Some(jiff::civil::date(2026, 12, 15)),
                is_trial: true,
                trial_ends_at: Some(jiff::civil::date(2026, 12, 14)),
                notes: Some("Cancel before trial converts".to_owned()),
            },
            now,
        )
        .unwrap();

        db.upsert_subscription(&sub).unwrap();
        let fetched = db.get_subscription(&sub.id).unwrap();
        assert_eq!(fetched.display_name, "Adobe CC");
        assert!(fetched.is_trial);

        sub.mark_slayed(now);
        db.upsert_subscription(&sub).unwrap();
        assert_eq!(
            db.list_subscriptions(Some(SubscriptionStatus::Slayed))
                .unwrap()
                .len(),
            1
        );

        let rule = AlertRule::new(
            "H-3 Trial Reminder",
            AlertTriggerKind::TrialEnding,
            3,
            vec![AlertChannel::DesktopNotification, AlertChannel::CalendarIcs],
        )
        .unwrap();
        db.upsert_alert_rule(&rule).unwrap();
        assert_eq!(db.list_alert_rules().unwrap().len(), 1);

        let alert = Alert::new(
            &sub.id,
            Some(rule.id.clone()),
            now.checked_sub(SignedDuration::from_mins(5)).unwrap(),
            AlertChannel::DesktopNotification,
            now,
        )
        .unwrap();
        db.insert_alert(&alert).unwrap();
        assert_eq!(db.list_pending_alerts(now).unwrap().len(), 1);

        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .join("registry")
            .join("vendors");
        let registry = crate::playbooks::PlaybookRegistry::load_from_dir(&root).unwrap();
        let count = db.sync_vendor_playbooks(registry.all(), now).unwrap();
        assert!(count >= 30);
        assert!(db.get_cached_playbook("netflix").unwrap().is_some());
        assert_eq!(db.list_cached_playbooks().unwrap().len(), count);
    }

    #[test]
    fn configures_busy_timeout_and_allows_concurrent_wal_handles() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("vault.db");
        let now = Timestamp::now();
        let usd = Currency::new("USD").unwrap();

        let db_desktop = Database::open(&db_path, "concurrent-test-key").unwrap();
        let timeout_ms: i64 = db_desktop
            .conn
            .query_row("PRAGMA busy_timeout", [], |row| row.get(0))
            .unwrap();
        assert!(timeout_ms >= 5000);

        let sub = Subscription::new(
            NewSubscription {
                vendor_id: Some("netflix".to_owned()),
                display_name: "Netflix".to_owned(),
                category: "streaming".to_owned(),
                price: Money::new(1599, usd),
                billing_cycle: BillingCycle::Monthly,
                next_billing_date: Some(jiff::civil::date(2026, 12, 20)),
                is_trial: false,
                trial_ends_at: None,
                notes: None,
            },
            now,
        )
        .unwrap();
        db_desktop.upsert_subscription(&sub).unwrap();

        // Second handle (simulating headless MCP server alongside desktop app).
        let db_mcp = Database::open(&db_path, "concurrent-test-key").unwrap();
        let list = db_mcp.list_subscriptions(None).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].display_name, "Netflix");
    }
}
