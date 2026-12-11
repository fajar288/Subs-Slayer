use jiff::Timestamp;

use crate::domain::{Currency, Money, Transaction};
use crate::error::{IngestionError, Result, SubsSlayerError};

use super::BankParser;
use super::parse::{
    DateFormat, DecimalSeparator, RawParsedRow, finalize_transactions, parse_decimal_amount_minor,
    parse_global_date,
};

/// Parser for OFX / QFX bank statement files (supports both OFX 1.x SGML and OFX 2.x XML).
#[derive(Debug, Clone)]
pub struct OfxBankParser {
    default_currency: Currency,
}

impl OfxBankParser {
    #[must_use]
    pub const fn new(default_currency: Currency) -> Self {
        Self { default_currency }
    }
}

impl BankParser for OfxBankParser {
    fn format_name(&self) -> &'static str {
        "ofx"
    }

    fn parse_transactions(
        &self,
        source_id: &str,
        input: &[u8],
        now: Timestamp,
    ) -> Result<Vec<Transaction>> {
        let text = String::from_utf8_lossy(input);
        let upper = text.to_ascii_uppercase();

        if !upper.contains("<OFX>") && !upper.contains("<STMTTRN>") {
            return Err(SubsSlayerError::Ingestion(IngestionError::OfxParse(
                "missing <OFX> or <STMTTRN> markers".to_owned(),
            )));
        }

        let statement_currency = extract_tag_value(&text, "CURDEF")
            .map(|c| Currency::new(c.trim()))
            .transpose()?
            .unwrap_or_else(|| self.default_currency.clone());

        let mut rows = Vec::new();
        let mut search_from = 0usize;

        while let Some(rel_start) = upper[search_from..].find("<STMTTRN>") {
            let block_start = search_from + rel_start + "<STMTTRN>".len();
            let block_end = if let Some(rel_close) = upper[block_start..].find("</STMTTRN>") {
                search_from = block_start + rel_close + "</STMTTRN>".len();
                block_start + rel_close
            } else if let Some(next_open) = upper[block_start..].find("<STMTTRN>") {
                search_from = block_start + next_open;
                block_start + next_open
            } else {
                search_from = text.len();
                text.len()
            };

            let block = &text[block_start..block_end];
            let dt_raw = extract_tag_value(block, "DTPOSTED").ok_or_else(|| {
                SubsSlayerError::Ingestion(IngestionError::OfxParse(
                    "STMTTRN block missing <DTPOSTED>".to_owned(),
                ))
            })?;
            let booked_at = parse_global_date(dt_raw.trim(), DateFormat::IsoYmd)?;

            let amt_raw = extract_tag_value(block, "TRNAMT").ok_or_else(|| {
                SubsSlayerError::Ingestion(IngestionError::OfxParse(
                    "STMTTRN block missing <TRNAMT>".to_owned(),
                ))
            })?;

            let currency = extract_tag_value(block, "CURRENCY")
                .or_else(|| extract_tag_value(block, "CURSYM"))
                .and_then(|c| Currency::new(c.trim()).ok())
                .unwrap_or_else(|| statement_currency.clone());

            let mut amount_minor =
                parse_decimal_amount_minor(amt_raw, &currency, DecimalSeparator::Auto)?;
            if let Some(trntype) = extract_tag_value(block, "TRNTYPE")
                && trntype.trim().eq_ignore_ascii_case("DEBIT")
                && amount_minor > 0
            {
                amount_minor = -amount_minor;
            }

            let name = extract_tag_value(block, "NAME").unwrap_or("");
            let memo = extract_tag_value(block, "MEMO").unwrap_or("");
            let raw_description = match (name.trim(), memo.trim()) {
                ("", "") => extract_tag_value(block, "FITID")
                    .unwrap_or("OFX TRANSACTION")
                    .trim()
                    .to_owned(),
                (n, "") => n.to_owned(),
                ("", m) => m.to_owned(),
                (n, m) if n.eq_ignore_ascii_case(m) => n.to_owned(),
                (n, m) => format!("{n} {m}"),
            };

            rows.push(RawParsedRow {
                booked_at,
                raw_description,
                amount: Money::new(amount_minor, currency),
            });
        }

        finalize_transactions(source_id, rows, now)
    }
}

/// Extracts a tag value from either OFX 1.x SGML (`<TAG>value\n`) or OFX 2.x XML (`<TAG>value</TAG>`).
fn extract_tag_value<'a>(block: &'a str, tag: &str) -> Option<&'a str> {
    let upper = block.to_ascii_uppercase();
    let needle = format!("<{}>", tag.to_ascii_uppercase());
    let start = upper.find(&needle)? + needle.len();
    let rest = &block[start..];

    let end = rest
        .find(['<', '\r', '\n'])
        .unwrap_or(rest.len());
    let val = rest[..end].trim();
    if val.is_empty() { None } else { Some(val) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ofx_sgml_and_xml_statements() {
        let fallback = Currency::new("USD").unwrap();
        let parser = OfxBankParser::new(fallback);

        let sgml = br#"
OFXHEADER:100
DATA:OFXSGML
<OFX>
<BANKMSGSRSV1>
<STMTTRNRS>
<STMTRS>
<CURDEF>USD
<BANKTRANLIST>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261201120000[0:GMT]
<TRNAMT>-15.49
<FITID>1001
<NAME>NETFLIX.COM
<MEMO>RECURRING
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261205
<TRNAMT>-20.00
<FITID>1002
<NAME>OPENAI *CHATGPT
</STMTTRN>
</BANKTRANLIST>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>
"#;

        let txs = parser
            .parse_transactions("src-ofx", sgml, Timestamp::now())
            .unwrap();
        assert_eq!(txs.len(), 2);
        assert_eq!(txs[0].booked_at, jiff::civil::date(2026, 12, 1));
        assert_eq!(txs[0].amount.amount_minor, -1549);
        assert_eq!(txs[0].raw_description, "NETFLIX.COM RECURRING");
        assert_eq!(txs[1].amount.amount_minor, -2000);
        assert_eq!(txs[1].raw_description, "OPENAI *CHATGPT");
    }
}
