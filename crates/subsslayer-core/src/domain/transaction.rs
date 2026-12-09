use jiff::{Timestamp, civil::Date};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::money::Money;
use crate::error::{Result, SubsSlayerError, ValidationError};

/// Normalized financial transaction imported from a bank statement or receipt.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Transaction {
    pub id: String,
    pub subscription_id: Option<String>,
    pub source_id: String,
    pub raw_description: String,
    pub normalized_merchant: Option<String>,
    pub amount: Money,
    pub booked_at: Date,
    pub hash_dedup: String,
    pub created_at: Timestamp,
}

impl Transaction {
    /// Creates a new [`Transaction`] with an automatically computed SHA-256 deduplication hash.
    pub fn new(
        source_id: impl Into<String>,
        raw_description: impl Into<String>,
        amount: Money,
        booked_at: Date,
        now: Timestamp,
    ) -> Result<Self> {
        let source_id = source_id.into().trim().to_owned();
        if source_id.is_empty() {
            return Err(SubsSlayerError::Validation(ValidationError::EmptyField {
                field: "transaction.source_id",
            }));
        }

        let raw_description = raw_description.into().trim().to_owned();
        if raw_description.is_empty() {
            return Err(SubsSlayerError::Validation(ValidationError::EmptyField {
                field: "transaction.raw_description",
            }));
        }

        let hash_dedup = Self::compute_dedup_hash(&source_id, booked_at, &amount, &raw_description);

        Ok(Self {
            id: Uuid::new_v4().to_string(),
            subscription_id: None,
            source_id,
            raw_description,
            normalized_merchant: None,
            amount,
            booked_at,
            hash_dedup,
            created_at: now,
        })
    }

    /// Computes a deterministic 64-character lowercase hex SHA-256 deduplication hash.
    ///
    /// Uses unit-separator (`\x1f`) delimiters and collapses whitespace in `raw_description`
    /// so re-importing the same statement produces the exact same digest.
    #[must_use]
    pub fn compute_dedup_hash(
        source_id: &str,
        booked_at: Date,
        amount: &Money,
        raw_description: &str,
    ) -> String {
        Self::compute_dedup_hash_with_occurrence(source_id, booked_at, amount, raw_description, 0)
    }

    /// Computes a deterministic SHA-256 deduplication hash with an explicit intra-file
    /// occurrence index (to preserve legitimate identical charges occurring on the same date).
    #[must_use]
    pub fn compute_dedup_hash_with_occurrence(
        source_id: &str,
        booked_at: Date,
        amount: &Money,
        raw_description: &str,
        occurrence_index: u32,
    ) -> String {
        let canonical_desc = raw_description
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_ascii_uppercase();

        let mut hasher = Sha256::new();
        hasher.update(source_id.trim().as_bytes());
        hasher.update(b"\x1f");
        hasher.update(booked_at.to_string().as_bytes());
        hasher.update(b"\x1f");
        hasher.update(amount.amount_minor.to_string().as_bytes());
        hasher.update(b"\x1f");
        hasher.update(amount.currency.as_str().as_bytes());
        hasher.update(b"\x1f");
        hasher.update(canonical_desc.as_bytes());
        hasher.update(b"\x1f");
        hasher.update(occurrence_index.to_le_bytes());

        hex::encode(hasher.finalize())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::money::Currency;

    #[test]
    fn dedup_hash_is_deterministic_and_whitespace_insensitive() {
        let usd = Currency::new("USD").unwrap();
        let date = jiff::civil::date(2026, 12, 1);
        let h1 = Transaction::compute_dedup_hash(
            "src-1",
            date,
            &Money::new(-1599, usd.clone()),
            "NETFLIX.COM  866-579-7172",
        );
        let h2 = Transaction::compute_dedup_hash(
            "src-1",
            date,
            &Money::new(-1599, usd.clone()),
            "netflix.com 866-579-7172",
        );
        let h3 = Transaction::compute_dedup_hash_with_occurrence(
            "src-1",
            date,
            &Money::new(-1599, usd),
            "netflix.com 866-579-7172",
            1,
        );

        assert_eq!(h1.len(), 64);
        assert_eq!(h1, h2);
        assert_ne!(h1, h3);
    }
}
