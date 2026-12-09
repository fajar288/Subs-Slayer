use jiff::Timestamp;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::{Result, SubsSlayerError, ValidationError};

/// Origin channel for imported transactions or tracked subscriptions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SourceKind {
    CsvProfile,
    OfxImport,
    ImapAccount,
    EmlImport,
    BrowserExt,
    Manual,
}

impl SourceKind {
    #[must_use]
    pub const fn as_str(&self) -> &'static str {
        match self {
            Self::CsvProfile => "csv_profile",
            Self::OfxImport => "ofx_import",
            Self::ImapAccount => "imap_account",
            Self::EmlImport => "eml_import",
            Self::BrowserExt => "browser_ext",
            Self::Manual => "manual",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "csv_profile" => Some(Self::CsvProfile),
            "ofx_import" => Some(Self::OfxImport),
            "imap_account" => Some(Self::ImapAccount),
            "eml_import" => Some(Self::EmlImport),
            "browser_ext" => Some(Self::BrowserExt),
            "manual" => Some(Self::Manual),
            _ => None,
        }
    }
}

/// Configured data ingestion source (never stores plaintext secrets).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Source {
    pub id: String,
    pub kind: SourceKind,
    pub label: String,
    pub config_json: Option<serde_json::Value>,
    pub last_synced_at: Option<Timestamp>,
    pub created_at: Timestamp,
}

impl Source {
    /// Creates a new validated [`Source`] with a generated UUID v4 identifier.
    pub fn new(
        kind: SourceKind,
        label: impl Into<String>,
        config_json: Option<serde_json::Value>,
        now: Timestamp,
    ) -> Result<Self> {
        let label = label.into().trim().to_owned();
        if label.is_empty() {
            return Err(SubsSlayerError::Validation(ValidationError::EmptyField {
                field: "source.label",
            }));
        }

        Ok(Self {
            id: Uuid::new_v4().to_string(),
            kind,
            label,
            config_json,
            last_synced_at: None,
            created_at: now,
        })
    }
}
