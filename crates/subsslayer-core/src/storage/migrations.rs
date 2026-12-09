use jiff::Timestamp;
use rusqlite::Connection;

use crate::error::{Result, StorageError, SubsSlayerError};

struct Migration {
    version: u32,
    sql: &'static str,
}

const MIGRATIONS: &[Migration] = &[Migration {
    version: 1,
    sql: r#"
CREATE TABLE IF NOT EXISTS sources (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL,
    label TEXT NOT NULL,
    config_json TEXT,
    last_synced_at TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY NOT NULL,
    vendor_id TEXT,
    display_name TEXT NOT NULL,
    category TEXT NOT NULL,
    amount_minor INTEGER NOT NULL,
    currency TEXT NOT NULL,
    billing_cycle_type TEXT NOT NULL,
    billing_cycle_days INTEGER,
    next_billing_date TEXT,
    is_trial INTEGER NOT NULL DEFAULT 0,
    trial_ends_at TEXT,
    status TEXT NOT NULL,
    slayed_at TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status);
CREATE INDEX IF NOT EXISTS idx_subscriptions_category ON subscriptions(category);

CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY NOT NULL,
    subscription_id TEXT REFERENCES subscriptions(id) ON DELETE SET NULL,
    source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    raw_description TEXT NOT NULL,
    normalized_merchant TEXT,
    amount_minor INTEGER NOT NULL,
    currency TEXT NOT NULL,
    booked_at TEXT NOT NULL,
    hash_dedup TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_transactions_source_id ON transactions(source_id);
CREATE INDEX IF NOT EXISTS idx_transactions_subscription_id ON transactions(subscription_id);
CREATE INDEX IF NOT EXISTS idx_transactions_booked_at ON transactions(booked_at);

CREATE TABLE IF NOT EXISTS vendor_playbooks (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    website TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_rules (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    trigger_kind TEXT NOT NULL,
    lead_days INTEGER NOT NULL,
    channels_json TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY NOT NULL,
    subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
    rule_id TEXT REFERENCES alert_rules(id) ON DELETE SET NULL,
    trigger_at TEXT NOT NULL,
    channel TEXT NOT NULL,
    dispatched INTEGER NOT NULL DEFAULT 0,
    dispatched_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alerts_pending ON alerts(dispatched, trigger_at);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"#,
}];

/// Applies any pending schema migrations inside individual transactions.
pub fn run(conn: &mut Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY NOT NULL,
            applied_at TEXT NOT NULL
        );",
    )
    .map_err(StorageError::Sqlite)?;

    let current = current_version(conn)?;

    for migration in MIGRATIONS {
        if migration.version <= current {
            continue;
        }

        let tx = conn.transaction().map_err(StorageError::Sqlite)?;
        tx.execute_batch(migration.sql).map_err(|err| {
            SubsSlayerError::Storage(StorageError::MigrationFailed {
                version: migration.version,
                reason: err.to_string(),
            })
        })?;
        tx.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (?1, ?2)",
            rusqlite::params![migration.version, Timestamp::now().to_string()],
        )
        .map_err(StorageError::Sqlite)?;
        tx.commit().map_err(StorageError::Sqlite)?;
    }

    Ok(())
}

/// Returns the highest applied schema migration version (0 if none applied).
pub fn current_version(conn: &Connection) -> Result<u32> {
    let version: Option<u32> = conn
        .query_row("SELECT MAX(version) FROM schema_migrations", [], |row| {
            row.get(0)
        })
        .map_err(StorageError::Sqlite)?;
    Ok(version.unwrap_or(0))
}
