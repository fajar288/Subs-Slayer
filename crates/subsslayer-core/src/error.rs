use std::path::PathBuf;
use thiserror::Error;

/// Crate-wide result alias for [`SubsSlayerError`].
pub type Result<T> = std::result::Result<T, SubsSlayerError>;

/// Top-level error hierarchy for `subsslayer-core`.
#[derive(Debug, Error)]
pub enum SubsSlayerError {
    /// Domain invariant or input validation failure.
    #[error("validation error: {0}")]
    Validation(#[from] ValidationError),

    /// Community vendor playbook loading or validation failure.
    #[error("playbook error: {0}")]
    Playbook(#[from] PlaybookError),

    /// Encrypted local SQLite/SQLCipher storage failure.
    #[error("storage error: {0}")]
    Storage(#[from] StorageError),

    /// Operating system keychain secret access failure.
    #[error("keychain error: {0}")]
    Keychain(#[from] KeychainError),

    /// Standard filesystem I/O failure.
    #[error("i/o error: {0}")]
    Io(#[from] std::io::Error),
}

/// Errors raised when domain models or inputs violate invariants.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum ValidationError {
    #[error("invalid ISO-4217 currency code '{code}'; expected 3 uppercase ASCII letters")]
    InvalidCurrencyCode { code: String },

    #[error("currency mismatch: expected {expected}, got {actual}")]
    CurrencyMismatch { expected: String, actual: String },

    #[error("monetary arithmetic overflow")]
    ArithmeticOverflow,

    #[error("field '{field}' cannot be empty")]
    EmptyField { field: &'static str },

    #[error("invalid URL '{url}': {reason}")]
    InvalidUrl { url: String, reason: String },

    #[error("invalid billing cycle days: {days}; must be >= 1")]
    InvalidCustomDays { days: u16 },

    #[error("invalid date or range: {detail}")]
    InvalidDateRange { detail: String },
}

/// Errors raised while reading, parsing, or validating vendor YAML playbooks.
#[derive(Debug, Error)]
pub enum PlaybookError {
    #[error("playbook directory does not exist: {path}")]
    DirectoryNotFound { path: PathBuf },

    #[error("failed to read playbook file '{path}': {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },

    #[error("failed to parse YAML playbook '{path}': {source}")]
    YamlParse {
        path: PathBuf,
        #[source]
        source: serde_yaml_ng::Error,
    },

    #[error("invalid playbook '{id}': {reason}")]
    InvalidPlaybook { id: String, reason: String },

    #[error("duplicate vendor playbook id '{id}'")]
    DuplicatePlaybookId { id: String },
}

/// Errors raised by the local SQLCipher persistence layer.
#[derive(Debug, Error)]
pub enum StorageError {
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),

    #[error("invalid database encryption key (must be non-empty)")]
    InvalidDatabaseKey,

    #[error("database migration v{version} failed: {reason}")]
    MigrationFailed { version: u32, reason: String },

    #[error("{entity} '{id}' was not found")]
    NotFound { entity: &'static str, id: String },

    #[error("corrupt or unexpected row data in {table}.{column}: {detail}")]
    InvalidRowData {
        table: &'static str,
        column: &'static str,
        detail: String,
    },

    #[error("failed to serialize or deserialize JSON payload: {0}")]
    Json(#[from] serde_json::Error),
}

/// Errors raised by the OS Keychain integration layer.
#[derive(Debug, Error)]
pub enum KeychainError {
    #[error("os keychain backend error: {0}")]
    Backend(#[from] keyring::Error),

    #[error("keychain entry '{key}' returned an empty secret")]
    EmptySecret { key: String },

    #[error("failed to generate or format secret: {0}")]
    KeyFormat(String),
}
