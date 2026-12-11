use csv::ReaderBuilder;
use jiff::Timestamp;
use serde::{Deserialize, Serialize};

use crate::domain::{Currency, Money, Transaction};
use crate::error::{IngestionError, Result, SubsSlayerError};

use super::BankParser;
use super::parse::{
    DateFormat, DecimalSeparator, RawParsedRow, finalize_transactions, infer_date_format,
    parse_decimal_amount_minor, parse_global_date,
};

/// Selects a column either by header name (case-insensitive) or 0-based index.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "by", content = "value", rename_all = "snake_case")]
pub enum ColumnSelector {
    Name(String),
    Index(usize),
}

impl ColumnSelector {
    fn resolve(&self, headers: Option<&csv::StringRecord>) -> Result<usize> {
        match self {
            Self::Index(idx) => Ok(*idx),
            Self::Name(name) => {
                let hdrs = headers.ok_or_else(|| {
                    SubsSlayerError::Ingestion(IngestionError::InvalidConfig(format!(
                        "column '{name}' selected by name but CSV profile has has_header = false"
                    )))
                })?;
                let needle = name.trim();
                hdrs.iter()
                    .position(|h| h.trim().eq_ignore_ascii_case(needle))
                    .ok_or_else(|| {
                        SubsSlayerError::Ingestion(IngestionError::MissingColumn {
                            column: needle.to_owned(),
                        })
                    })
            }
        }
    }
}

/// How transaction amounts and debit/credit signs are encoded across columns.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum AmountColumnMode {
    /// Single signed amount column (e.g., `-15.99` for debits, `15.99` for credits).
    SingleSigned { amount: ColumnSelector },
    /// Unsigned amount column paired with a Debit/Credit indicator column (e.g., `DR`/`CR`).
    AmountWithType {
        amount: ColumnSelector,
        type_column: ColumnSelector,
        debit_values: Vec<String>,
        credit_values: Vec<String>,
    },
    /// Separate `Debit` and `Credit` columns.
    SeparateDebitCredit {
        debit: ColumnSelector,
        credit: ColumnSelector,
    },
}

/// Explicit column mapping for a bank CSV export.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CsvColumnMapping {
    pub date: ColumnSelector,
    pub description: ColumnSelector,
    pub amount_mode: AmountColumnMode,
    pub currency: Option<ColumnSelector>,
    pub default_currency: Currency,
}

/// Reusable saved bank CSV import profile (persisted in `Source.config_json`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CsvBankProfile {
    pub id: String,
    pub name: String,
    pub delimiter: u8,
    pub has_header: bool,
    pub skip_rows: usize,
    pub date_format: DateFormat,
    pub day_first_fallback: bool,
    pub decimal_separator: DecimalSeparator,
    /// Set `true` if a bank exports positive numbers for expenses in `SingleSigned` mode.
    pub invert_sign: bool,
    pub mapping: CsvColumnMapping,
}

impl CsvBankProfile {
    /// Standard profile expecting `Date,Description,Amount[,Currency]` headers.
    #[must_use]
    pub fn standard(id: impl Into<String>, name: impl Into<String>, default_currency: Currency) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            delimiter: b',',
            has_header: true,
            skip_rows: 0,
            date_format: DateFormat::Auto,
            day_first_fallback: true,
            decimal_separator: DecimalSeparator::Auto,
            invert_sign: false,
            mapping: CsvColumnMapping {
                date: ColumnSelector::Name("Date".to_owned()),
                description: ColumnSelector::Name("Description".to_owned()),
                amount_mode: AmountColumnMode::SingleSigned {
                    amount: ColumnSelector::Name("Amount".to_owned()),
                },
                currency: None,
                default_currency,
            },
        }
    }
}

/// CSV bank statement parser driven by a [`CsvBankProfile`].
#[derive(Debug, Clone)]
pub struct CsvBankParser {
    profile: CsvBankProfile,
}

impl CsvBankParser {
    #[must_use]
    pub const fn new(profile: CsvBankProfile) -> Self {
        Self { profile }
    }

    #[must_use]
    pub const fn profile(&self) -> &CsvBankProfile {
        &self.profile
    }
}

/// Extracts header row and sample rows for interactive column-mapping previews.
pub fn inspect_csv_headers(
    input: &[u8],
    delimiter: u8,
    skip_rows: usize,
) -> Result<Vec<String>> {
    let trimmed = skip_leading_lines(strip_utf8_bom(input), skip_rows);
    let mut reader = ReaderBuilder::new()
        .delimiter(delimiter)
        .has_headers(true)
        .flexible(true)
        .from_reader(trimmed);

    let headers = reader.headers().map_err(|err| {
        SubsSlayerError::Ingestion(IngestionError::CsvParse {
            row: 0,
            reason: err.to_string(),
        })
    })?;
    Ok(headers.iter().map(|h| h.trim().to_owned()).collect())
}

impl BankParser for CsvBankParser {
    fn format_name(&self) -> &'static str {
        "csv"
    }

    fn parse_transactions(
        &self,
        source_id: &str,
        input: &[u8],
        now: Timestamp,
    ) -> Result<Vec<Transaction>> {
        let body = skip_leading_lines(strip_utf8_bom(input), self.profile.skip_rows);
        let mut reader = ReaderBuilder::new()
            .delimiter(self.profile.delimiter)
            .has_headers(self.profile.has_header)
            .flexible(true)
            .trim(csv::Trim::Fields)
            .from_reader(body);

        let headers = if self.profile.has_header {
            Some(
                reader
                    .headers()
                    .map_err(|err| {
                        SubsSlayerError::Ingestion(IngestionError::CsvParse {
                            row: 0,
                            reason: err.to_string(),
                        })
                    })?
                    .clone(),
            )
        } else {
            None
        };
        let hdr_ref = headers.as_ref();

        let date_idx = self.profile.mapping.date.resolve(hdr_ref)?;
        let desc_idx = self.profile.mapping.description.resolve(hdr_ref)?;
        let curr_idx = self
            .profile
            .mapping
            .currency
            .as_ref()
            .map(|c| c.resolve(hdr_ref))
            .transpose()?;

        let resolved_amount = match &self.profile.mapping.amount_mode {
            AmountColumnMode::SingleSigned { amount } => {
                ResolvedAmount::SingleSigned(amount.resolve(hdr_ref)?)
            }
            AmountColumnMode::AmountWithType {
                amount,
                type_column,
                debit_values,
                credit_values,
            } => ResolvedAmount::WithType {
                amount: amount.resolve(hdr_ref)?,
                type_col: type_column.resolve(hdr_ref)?,
                debit_values: normalize_markers(debit_values),
                credit_values: normalize_markers(credit_values),
            },
            AmountColumnMode::SeparateDebitCredit { debit, credit } => {
                ResolvedAmount::Separate {
                    debit: debit.resolve(hdr_ref)?,
                    credit: credit.resolve(hdr_ref)?,
                }
            }
        };

        let mut records = Vec::new();
        for (idx, result) in reader.records().enumerate() {
            let row_num = idx + 1;
            let rec = result.map_err(|err| {
                SubsSlayerError::Ingestion(IngestionError::CsvParse {
                    row: row_num,
                    reason: err.to_string(),
                })
            })?;
            if rec.iter().all(|field| field.trim().is_empty()) {
                continue;
            }
            records.push((row_num, rec));
        }

        let effective_date_fmt = match self.profile.date_format {
            DateFormat::Auto => {
                let samples: Vec<&str> = records
                    .iter()
                    .filter_map(|(_, r)| r.get(date_idx))
                    .collect();
                infer_date_format(&samples, self.profile.day_first_fallback)
            }
            explicit => explicit,
        };

        let mut parsed_rows = Vec::with_capacity(records.len());
        for (row_num, rec) in records {
            let date_raw = field_at(&rec, date_idx, row_num)?;
            let booked_at = parse_global_date(date_raw, effective_date_fmt)?;

            let desc_raw = field_at(&rec, desc_idx, row_num)?;
            if desc_raw.trim().is_empty() {
                return Err(SubsSlayerError::Ingestion(IngestionError::CsvParse {
                    row: row_num,
                    reason: "description column is empty".to_owned(),
                }));
            }

            let currency = match curr_idx {
                Some(idx) => {
                    let raw_curr = field_at(&rec, idx, row_num)?;
                    if raw_curr.trim().is_empty() {
                        self.profile.mapping.default_currency.clone()
                    } else {
                        Currency::new(raw_curr)?
                    }
                }
                None => self.profile.mapping.default_currency.clone(),
            };

            let mut amount_minor = parse_row_amount(
                &rec,
                row_num,
                &resolved_amount,
                &currency,
                self.profile.decimal_separator,
            )?;
            if self.profile.invert_sign {
                amount_minor = amount_minor
                    .checked_neg()
                    .ok_or_else(|| {
                        SubsSlayerError::Ingestion(IngestionError::InvalidAmount {
                            raw: amount_minor.to_string(),
                            reason: "negation overflow".to_owned(),
                        })
                    })?;
            }

            parsed_rows.push(RawParsedRow {
                booked_at,
                raw_description: desc_raw.trim().to_owned(),
                amount: Money::new(amount_minor, currency),
            });
        }

        finalize_transactions(source_id, parsed_rows, now)
    }
}

enum ResolvedAmount {
    SingleSigned(usize),
    WithType {
        amount: usize,
        type_col: usize,
        debit_values: Vec<String>,
        credit_values: Vec<String>,
    },
    Separate {
        debit: usize,
        credit: usize,
    },
}

fn parse_row_amount(
    rec: &csv::StringRecord,
    row_num: usize,
    mode: &ResolvedAmount,
    currency: &Currency,
    sep: DecimalSeparator,
) -> Result<i64> {
    match mode {
        ResolvedAmount::SingleSigned(idx) => {
            let raw = field_at(rec, *idx, row_num)?;
            parse_decimal_amount_minor(raw, currency, sep)
        }
        ResolvedAmount::WithType {
            amount,
            type_col,
            debit_values,
            credit_values,
        } => {
            let raw_amt = field_at(rec, *amount, row_num)?;
            let raw_kind = field_at(rec, *type_col, row_num)?.trim().to_ascii_uppercase();
            let parsed = parse_decimal_amount_minor(raw_amt, currency, sep)?.abs();
            if debit_values.iter().any(|d| d == &raw_kind) {
                Ok(-parsed)
            } else if credit_values.iter().any(|c| c == &raw_kind) {
                Ok(parsed)
            } else {
                Err(SubsSlayerError::Ingestion(IngestionError::CsvParse {
                    row: row_num,
                    reason: format!("unrecognized debit/credit indicator '{raw_kind}'"),
                }))
            }
        }
        ResolvedAmount::Separate { debit, credit } => {
            let d_raw = field_at(rec, *debit, row_num)?.trim();
            let c_raw = field_at(rec, *credit, row_num)?.trim();
            if !d_raw.is_empty() {
                let minor = parse_decimal_amount_minor(d_raw, currency, sep)?.abs();
                if minor > 0 {
                    return Ok(-minor);
                }
            }
            if !c_raw.is_empty() {
                let minor = parse_decimal_amount_minor(c_raw, currency, sep)?.abs();
                return Ok(minor);
            }
            Err(SubsSlayerError::Ingestion(IngestionError::CsvParse {
                row: row_num,
                reason: "both debit and credit columns are empty".to_owned(),
            }))
        }
    }
}

fn field_at(rec: &csv::StringRecord, idx: usize, row_num: usize) -> Result<&str> {
    rec.get(idx).ok_or_else(|| {
        SubsSlayerError::Ingestion(IngestionError::CsvParse {
            row: row_num,
            reason: format!("column index {idx} out of bounds (len={})", rec.len()),
        })
    })
}

fn normalize_markers(values: &[String]) -> Vec<String> {
    values
        .iter()
        .map(|s| s.trim().to_ascii_uppercase())
        .filter(|s| !s.is_empty())
        .collect()
}

fn strip_utf8_bom(bytes: &[u8]) -> &[u8] {
    bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes)
}

fn skip_leading_lines(mut bytes: &[u8], count: usize) -> &[u8] {
    for _ in 0..count {
        if let Some(pos) = bytes.iter().position(|&b| b == b'\n') {
            bytes = &bytes[pos + 1..];
        } else {
            return b"";
        }
    }
    bytes
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_european_semicolon_csv_with_comma_decimal_and_dmy_dates() {
        let eur = Currency::new("EUR").unwrap();
        let profile = CsvBankProfile {
            id: "eu-bank".to_owned(),
            name: "EU Semicolon Bank".to_owned(),
            delimiter: b';',
            has_header: true,
            skip_rows: 1, // e.g., bank account metadata banner on line 1
            date_format: DateFormat::Auto,
            day_first_fallback: true,
            decimal_separator: DecimalSeparator::Comma,
            invert_sign: false,
            mapping: CsvColumnMapping {
                date: ColumnSelector::Name("Datum".to_owned()),
                description: ColumnSelector::Name("Empfaenger".to_owned()),
                amount_mode: AmountColumnMode::SingleSigned {
                    amount: ColumnSelector::Name("Betrag".to_owned()),
                },
                currency: Some(ColumnSelector::Name("Waehrung".to_owned())),
                default_currency: eur,
            },
        };

        let csv_bytes = b"\xEF\xBB\xBFAccount Export;DE89...\nDatum;Empfaenger;Betrag;Waehrung\n25/11/2026;ADOBE *CREATIVE;-59,99;EUR\n01/12/2026;SALARY;3.250,00;EUR\n";
        let parser = CsvBankParser::new(profile);
        let txs = parser
            .parse_transactions("src-eu", csv_bytes, Timestamp::now())
            .unwrap();

        assert_eq!(txs.len(), 2);
        assert_eq!(txs[0].booked_at, jiff::civil::date(2026, 11, 25));
        assert_eq!(txs[0].amount.amount_minor, -5999);
        assert_eq!(txs[1].booked_at, jiff::civil::date(2026, 12, 1));
        assert_eq!(txs[1].amount.amount_minor, 325_000);
    }

    #[test]
    fn parses_indonesian_debit_credit_column_format_and_preserves_same_day_duplicates() {
        let idr = Currency::new("IDR").unwrap();
        let profile = CsvBankProfile {
            id: "id-bank".to_owned(),
            name: "ID Bank".to_owned(),
            delimiter: b',',
            has_header: true,
            skip_rows: 0,
            date_format: DateFormat::Dmy,
            day_first_fallback: true,
            decimal_separator: DecimalSeparator::Auto,
            invert_sign: false,
            mapping: CsvColumnMapping {
                date: ColumnSelector::Name("Tanggal".to_owned()),
                description: ColumnSelector::Name("Keterangan".to_owned()),
                amount_mode: AmountColumnMode::AmountWithType {
                    amount: ColumnSelector::Name("Nominal".to_owned()),
                    type_column: ColumnSelector::Name("Mutasi".to_owned()),
                    debit_values: vec!["DB".to_owned(), "DEBIT".to_owned()],
                    credit_values: vec!["CR".to_owned(), "KREDIT".to_owned()],
                },
                currency: None,
                default_currency: idr,
            },
        };

        let csv_bytes = b"Tanggal,Keterangan,Nominal,Mutasi\n01/12/2026,SPOTIFY,54.990,DB\n01/12/2026,SPOTIFY,54.990,DB\n";
        let parser = CsvBankParser::new(profile);
        let txs = parser
            .parse_transactions("src-id", csv_bytes, Timestamp::now())
            .unwrap();

        assert_eq!(txs.len(), 2);
        assert_eq!(txs[0].amount.amount_minor, -54_990);
        // Same-day identical charges get distinct occurrence hashes.
        assert_ne!(txs[0].hash_dedup, txs[1].hash_dedup);
    }

    #[test]
    fn parses_separate_debit_credit_columns_and_roundtrips_profile_json() {
        let usd = Currency::new("USD").unwrap();
        let profile = CsvBankProfile {
            id: "us-split".to_owned(),
            name: "US Split".to_owned(),
            delimiter: b',',
            has_header: true,
            skip_rows: 0,
            date_format: DateFormat::Mdy,
            day_first_fallback: false,
            decimal_separator: DecimalSeparator::Dot,
            invert_sign: false,
            mapping: CsvColumnMapping {
                date: ColumnSelector::Index(0),
                description: ColumnSelector::Index(1),
                amount_mode: AmountColumnMode::SeparateDebitCredit {
                    debit: ColumnSelector::Index(2),
                    credit: ColumnSelector::Index(3),
                },
                currency: None,
                default_currency: usd,
            },
        };

        let json = serde_json::to_string(&profile).unwrap();
        let restored: CsvBankProfile = serde_json::from_str(&json).unwrap();
        assert_eq!(profile, restored);

        let csv_bytes = b"Date,Merchant,Debit,Credit\n12/20/2026,NOTION LABS,10.00,\n12/21/2026,REFUND NOTION,,10.00\n";
        let txs = CsvBankParser::new(restored)
            .parse_transactions("src-us", csv_bytes, Timestamp::now())
            .unwrap();
        assert_eq!(txs[0].amount.amount_minor, -1000);
        assert_eq!(txs[1].amount.amount_minor, 1000);
    }
}
