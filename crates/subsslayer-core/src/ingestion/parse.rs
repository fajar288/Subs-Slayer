use std::collections::HashMap;

use jiff::{Timestamp, civil::Date};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::domain::{Currency, Money, Transaction};
use crate::error::{IngestionError, Result, SubsSlayerError, ValidationError};

/// Supported date formats across global bank CSV exports.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum DateFormat {
    /// Automatically disambiguate `YYYY-MM-DD`, `DD/MM/YYYY`, and `MM/DD/YYYY` across rows,
    /// falling back to `day_first = true` when ambiguous.
    #[default]
    Auto,
    /// `YYYY-MM-DD` (also accepts `YYYY/MM/DD` or `YYYY.MM.DD`).
    IsoYmd,
    /// `DD/MM/YYYY` (also accepts `DD-MM-YYYY` or `DD.MM.YYYY`).
    Dmy,
    /// `MM/DD/YYYY` (also accepts `MM-DD-YYYY` or `MM.DD.YYYY`).
    Mdy,
}

/// Decimal separator convention used by a bank statement export.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum DecimalSeparator {
    /// Infers `.` vs `,` from the numeric string shape and currency decimal places.
    #[default]
    Auto,
    /// Dot decimal (`1,234.56`).
    Dot,
    /// Comma decimal (`1.234,56` or `15,99`).
    Comma,
}

/// Intermediate parsed transaction row before deterministic SHA-256 deduplication hashing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RawParsedRow {
    pub booked_at: Date,
    pub raw_description: String,
    pub amount: Money,
}

/// Converts parsed rows into [`Transaction`] records with intra-file occurrence-aware
/// SHA-256 deduplication hashes.
pub(crate) fn finalize_transactions(
    source_id: &str,
    rows: Vec<RawParsedRow>,
    now: Timestamp,
) -> Result<Vec<Transaction>> {
    let source_id = source_id.trim();
    if source_id.is_empty() {
        return Err(SubsSlayerError::Validation(ValidationError::EmptyField {
            field: "transaction.source_id",
        }));
    }

    let mut occurrences: HashMap<(Date, i64, String, String), u32> =
        HashMap::with_capacity(rows.len());
    let mut out = Vec::with_capacity(rows.len());

    for row in rows {
        let desc = row.raw_description.trim().to_owned();
        if desc.is_empty() {
            return Err(SubsSlayerError::Validation(ValidationError::EmptyField {
                field: "transaction.raw_description",
            }));
        }

        let canonical_desc = desc
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_ascii_uppercase();
        let occ_key = (
            row.booked_at,
            row.amount.amount_minor,
            row.amount.currency.as_str().to_owned(),
            canonical_desc,
        );
        let occ_index = *occurrences
            .entry(occ_key)
            .and_modify(|c| *c += 1)
            .or_insert(0);

        let hash_dedup = Transaction::compute_dedup_hash_with_occurrence(
            source_id,
            row.booked_at,
            &row.amount,
            &desc,
            occ_index,
        );

        out.push(Transaction {
            id: Uuid::new_v4().to_string(),
            subscription_id: None,
            source_id: source_id.to_owned(),
            raw_description: desc,
            normalized_merchant: None,
            amount: row.amount,
            booked_at: row.booked_at,
            hash_dedup,
            created_at: now,
        });
    }

    Ok(out)
}

/// Inspects a slice of raw date strings to resolve `DateFormat::Auto` consistently
/// across an entire statement file (e.g., if any row has `25/12/2026`, pick `Dmy`).
#[must_use]
pub(crate) fn infer_date_format(samples: &[&str], day_first_fallback: bool) -> DateFormat {
    let mut saw_dmy_only = false;
    let mut saw_mdy_only = false;
    let mut saw_ymd = false;

    for raw in samples {
        let token = strip_time_suffix(raw.trim());
        let Some((p1, p2, p3, first_len)) = split_date_parts(token) else {
            continue;
        };
        if first_len == 4 {
            saw_ymd = true;
            continue;
        }
        if p1 > 12 && p2 <= 12 {
            saw_dmy_only = true;
        } else if p2 > 12 && p1 <= 12 {
            saw_mdy_only = true;
        }
        let _ = p3;
    }

    if saw_ymd && !saw_dmy_only && !saw_mdy_only {
        DateFormat::IsoYmd
    } else if saw_dmy_only && !saw_mdy_only {
        DateFormat::Dmy
    } else if saw_mdy_only && !saw_dmy_only {
        DateFormat::Mdy
    } else if day_first_fallback {
        DateFormat::Dmy
    } else {
        DateFormat::Mdy
    }
}

/// Parses a global date string (`YYYY-MM-DD`, `DD/MM/YYYY`, `MM/DD/YYYY`, etc.).
pub fn parse_global_date(raw: &str, format: DateFormat) -> Result<Date> {
    let cleaned = strip_time_suffix(raw.trim());
    let (p1, p2, p3, first_len) = split_date_parts(cleaned).ok_or_else(|| {
        SubsSlayerError::Ingestion(IngestionError::InvalidDate {
            raw: raw.to_owned(),
            expected: format!("{format:?}"),
        })
    })?;

    let (year, month, day) = match format {
        DateFormat::IsoYmd => (p1, p2, p3),
        DateFormat::Dmy => {
            if first_len == 4 {
                (p1, p2, p3)
            } else {
                (p3, p2, p1)
            }
        }
        DateFormat::Mdy => {
            if first_len == 4 {
                (p1, p2, p3)
            } else {
                (p3, p1, p2)
            }
        }
        DateFormat::Auto => {
            if first_len == 4 {
                (p1, p2, p3)
            } else if p1 > 12 {
                (p3, p2, p1)
            } else if p2 > 12 {
                (p3, p1, p2)
            } else {
                // Default ambiguous slash date to DMY when parsing single values.
                (p3, p2, p1)
            }
        }
    };

    let year_i16 = i16::try_from(year).map_err(|_| {
        SubsSlayerError::Ingestion(IngestionError::InvalidDate {
            raw: raw.to_owned(),
            expected: format!("{format:?}"),
        })
    })?;
    let month_i8 = i8::try_from(month).map_err(|_| {
        SubsSlayerError::Ingestion(IngestionError::InvalidDate {
            raw: raw.to_owned(),
            expected: format!("{format:?}"),
        })
    })?;
    let day_i8 = i8::try_from(day).map_err(|_| {
        SubsSlayerError::Ingestion(IngestionError::InvalidDate {
            raw: raw.to_owned(),
            expected: format!("{format:?}"),
        })
    })?;

    Date::new(year_i16, month_i8, day_i8).map_err(|_| {
        SubsSlayerError::Ingestion(IngestionError::InvalidDate {
            raw: raw.to_owned(),
            expected: format!("{format:?}"),
        })
    })
}

fn strip_time_suffix(s: &str) -> &str {
    let s = s.split('T').next().unwrap_or(s);
    s.split_whitespace().next().unwrap_or(s)
}

fn split_date_parts(s: &str) -> Option<(u32, u32, u32, usize)> {
    // Support compact YYYYMMDD (common in OFX DTPOSTED)
    if s.len() >= 8 && s.as_bytes()[..8].iter().all(u8::is_ascii_digit) {
        let y: u32 = s[0..4].parse().ok()?;
        let m: u32 = s[4..6].parse().ok()?;
        let d: u32 = s[6..8].parse().ok()?;
        return Some((y, m, d, 4));
    }

    let parts: Vec<&str> = s.split(['-', '/', '.']).collect();
    if parts.len() != 3 {
        return None;
    }
    let p1: u32 = parts[0].parse().ok()?;
    let p2: u32 = parts[1].parse().ok()?;
    let mut p3: u32 = parts[2].parse().ok()?;
    if parts[0].len() != 4 && parts[2].len() == 2 {
        p3 += 2000;
    }
    Some((p1, p2, p3, parts[0].len()))
}

/// Parses a monetary amount string into exact integer `amount_minor` without floating-point drift.
pub fn parse_decimal_amount_minor(
    raw: &str,
    currency: &Currency,
    separator: DecimalSeparator,
) -> Result<i64> {
    let err = |reason: &str| {
        SubsSlayerError::Ingestion(IngestionError::InvalidAmount {
            raw: raw.to_owned(),
            reason: reason.to_owned(),
        })
    };

    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(err("empty amount"));
    }

    let mut negative = false;
    let mut body = trimmed;

    if body.starts_with('(') && body.ends_with(')') && body.len() >= 2 {
        negative = true;
        body = &body[1..body.len() - 1];
    }

    let mut filtered = String::with_capacity(body.len());
    for ch in body.chars() {
        if ch == '-' {
            negative = true;
        } else if ch.is_ascii_digit() || ch == '.' || ch == ',' {
            filtered.push(ch);
        }
    }

    if filtered.is_empty() || !filtered.chars().any(|c| c.is_ascii_digit()) {
        return Err(err("no digits found"));
    }

    let decimals = currency.default_decimal_places();
    let effective_sep = match separator {
        DecimalSeparator::Dot => Some('.'),
        DecimalSeparator::Comma => Some(','),
        DecimalSeparator::Auto => detect_decimal_char(&filtered, decimals),
    };

    let (major_str, frac_str) = match effective_sep {
        Some(dec_ch) => {
            if let Some(pos) = filtered.rfind(dec_ch) {
                let left = &filtered[..pos];
                let right = &filtered[pos + 1..];
                // When explicit Dot/Comma is selected and there are multiple identical
                // separators (e.g. `1.234.567` with Dot? No, treat right-only if single, else integer).
                let count = filtered.chars().filter(|&c| c == dec_ch).count();
                if count > 1 {
                    (filtered.as_str(), "")
                } else {
                    (left, right)
                }
            } else {
                (filtered.as_str(), "")
            }
        }
        None => (filtered.as_str(), ""),
    };

    let major_digits: String = major_str.chars().filter(char::is_ascii_digit).collect();
    let frac_digits: String = frac_str.chars().filter(char::is_ascii_digit).collect();

    let major: i128 = if major_digits.is_empty() {
        0
    } else {
        major_digits.parse().map_err(|_| err("major integer overflow"))?
    };

    let scale = 10i128.pow(u32::from(decimals));
    let mut minor = major
        .checked_mul(scale)
        .ok_or_else(|| err("minor amount overflow"))?;

    if decimals > 0 && !frac_digits.is_empty() {
        let dec_usize = usize::from(decimals);
        let frac_scaled: i128 = if frac_digits.len() <= dec_usize {
            let mut padded = frac_digits.clone();
            while padded.len() < dec_usize {
                padded.push('0');
            }
            padded.parse().map_err(|_| err("invalid fraction"))?
        } else {
            let truncated = &frac_digits[..dec_usize];
            let next_digit = frac_digits.as_bytes()[dec_usize];
            let base: i128 = truncated.parse().map_err(|_| err("invalid fraction"))?;
            if next_digit >= b'5' { base + 1 } else { base }
        };
        minor = minor
            .checked_add(frac_scaled)
            .ok_or_else(|| err("minor amount overflow"))?;
    }

    if negative {
        minor = -minor;
    }

    i64::try_from(minor).map_err(|_| err("amount exceeds i64 minor range"))
}

fn detect_decimal_char(num: &str, currency_decimals: u8) -> Option<char> {
    let last_dot = num.rfind('.');
    let last_comma = num.rfind(',');

    match (last_dot, last_comma) {
        (Some(d), Some(c)) => Some(if d > c { '.' } else { ',' }),
        (Some(d), None) => {
            let dot_count = num.chars().filter(|&ch| ch == '.').count();
            if dot_count > 1 {
                return None;
            }
            let frac_len = num.len() - d - 1;
            let int_part = &num[..d];
            if frac_len == 3 && currency_decimals != 3 && int_part != "0" {
                None
            } else {
                Some('.')
            }
        }
        (None, Some(c)) => {
            let comma_count = num.chars().filter(|&ch| ch == ',').count();
            if comma_count > 1 {
                return None;
            }
            let frac_len = num.len() - c - 1;
            let int_part = &num[..c];
            if frac_len == 3 && currency_decimals != 3 && int_part != "0" {
                None
            } else {
                Some(',')
            }
        }
        (None, None) => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_global_dates_and_infers_ambiguous_files() {
        assert_eq!(
            parse_global_date("2026-12-01", DateFormat::IsoYmd).unwrap(),
            jiff::civil::date(2026, 12, 1)
        );
        assert_eq!(
            parse_global_date("25/12/2026", DateFormat::Dmy).unwrap(),
            jiff::civil::date(2026, 12, 25)
        );
        assert_eq!(
            parse_global_date("12/25/2026", DateFormat::Mdy).unwrap(),
            jiff::civil::date(2026, 12, 25)
        );

        assert_eq!(
            infer_date_format(&["01/05/2026", "25/05/2026"], false),
            DateFormat::Dmy
        );
        assert_eq!(
            infer_date_format(&["05/01/2026", "05/25/2026"], true),
            DateFormat::Mdy
        );
    }

    #[test]
    fn parses_amounts_across_dot_comma_and_zero_decimal_currencies() {
        let usd = Currency::new("USD").unwrap();
        let idr = Currency::new("IDR").unwrap();
        let eur = Currency::new("EUR").unwrap();

        assert_eq!(
            parse_decimal_amount_minor("-$1,234.56", &usd, DecimalSeparator::Auto).unwrap(),
            -123_456
        );
        assert_eq!(
            parse_decimal_amount_minor("(15.99)", &usd, DecimalSeparator::Dot).unwrap(),
            -1599
        );
        assert_eq!(
            parse_decimal_amount_minor("1.234,56 EUR", &eur, DecimalSeparator::Auto).unwrap(),
            123_456
        );
        assert_eq!(
            parse_decimal_amount_minor("-15,99", &eur, DecimalSeparator::Comma).unwrap(),
            -1599
        );
        assert_eq!(
            parse_decimal_amount_minor("Rp -150.000", &idr, DecimalSeparator::Auto).unwrap(),
            -150_000
        );
    }
}
