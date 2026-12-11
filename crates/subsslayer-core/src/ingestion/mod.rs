pub mod csv;
pub mod email;
pub mod imap;
pub mod ofx;
pub mod parse;

use jiff::Timestamp;

use crate::domain::Transaction;
use crate::error::Result;

/// Modular trait implemented by bank statement format parsers (CSV, OFX/QFX, etc.).
pub trait BankParser {
    /// Short identifier for the statement format (e.g., `"csv"`, `"ofx"`).
    fn format_name(&self) -> &'static str;

    /// Parses raw statement bytes into normalized [`Transaction`] records bound to `source_id`.
    fn parse_transactions(
        &self,
        source_id: &str,
        input: &[u8],
        now: Timestamp,
    ) -> Result<Vec<Transaction>>;
}

pub use csv::{
    AmountColumnMode, ColumnSelector, CsvBankParser, CsvBankProfile, CsvColumnMapping,
    inspect_csv_headers,
};
pub use email::{
    EmailFindingKind, ExtractedEmailFinding, parse_eml_finding, parse_mbox_findings,
};
pub use imap::{
    DEFAULT_IMAP_KEYWORDS, ImapScanConfig, build_imap_search_query, scan_imap_stream,
    scan_imap_tls,
};
pub use ofx::OfxBankParser;
pub use parse::{DateFormat, DecimalSeparator, parse_decimal_amount_minor, parse_global_date};
