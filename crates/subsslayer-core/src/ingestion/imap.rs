use std::fmt;
use std::time::Duration;

use futures_util::TryStreamExt;
use jiff::civil::Date;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;

use crate::error::{IngestionError, Result, SubsSlayerError};
use crate::playbooks::PlaybookRegistry;

use super::email::{ExtractedEmailFinding, MAX_EML_PAYLOAD_BYTES, parse_eml_finding};

/// Default IMAP search keywords targeting subscription receipts, renewals, and free trials.
pub const DEFAULT_IMAP_KEYWORDS: &[&str] =
    &["trial", "receipt", "invoice", "renewal", "subscription"];
/// Default timeout for TCP/TLS connection establishment to the IMAP server.
pub const DEFAULT_IMAP_CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// Default per-command timeout for IMAP protocol round-trips.
pub const DEFAULT_IMAP_OP_TIMEOUT: Duration = Duration::from_secs(30);
/// Hard cap on the number of matching IMAP messages fetched per scan.
pub const MAX_IMAP_MESSAGES_CAP: usize = 500;
/// Maximum payload size accepted per `BODY.PEEK[]` message (25 MiB).
pub const MAX_IMAP_MESSAGE_BYTES: usize = MAX_EML_PAYLOAD_BYTES;

/// Read-only IMAP scan configuration (secrets are never stored in this struct; pass the
/// password from OS Keychain at scan time).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImapScanConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub mailbox: String,
    pub keywords: Vec<String>,
    pub since: Option<Date>,
    pub max_messages: usize,
}

impl ImapScanConfig {
    /// Creates a read-only IMAP scan config with default subscription/trial keywords.
    #[must_use]
    pub fn new(
        host: impl Into<String>,
        port: u16,
        username: impl Into<String>,
    ) -> Self {
        Self {
            host: host.into(),
            port,
            username: username.into(),
            mailbox: "INBOX".to_owned(),
            keywords: DEFAULT_IMAP_KEYWORDS
                .iter()
                .map(|s| (*s).to_owned())
                .collect(),
            since: None,
            max_messages: 100,
        }
    }
}

/// Builds an RFC 3501 IMAP `SEARCH` expression combining targeted `SUBJECT` keywords
/// (with quote/control-char sanitization) and an optional `SINCE` date filter.
pub fn build_imap_search_query(keywords: &[String], since: Option<Date>) -> Result<String> {
    let cleaned: Vec<String> = keywords
        .iter()
        .map(|k| sanitize_imap_quoted(k))
        .filter(|k| !k.is_empty())
        .collect();

    if cleaned.is_empty() {
        return Err(SubsSlayerError::Ingestion(IngestionError::InvalidConfig(
            "IMAP search requires at least one non-empty keyword".to_owned(),
        )));
    }

    let mut expr = format!("SUBJECT \"{}\"", cleaned[cleaned.len() - 1]);
    for kw in cleaned[..cleaned.len() - 1].iter().rev() {
        expr = format!("OR SUBJECT \"{kw}\" {expr}");
    }

    if let Some(date) = since {
        let since_str = format_imap_date(date);
        Ok(format!("SINCE {since_str} ({expr})"))
    } else {
        Ok(expr)
    }
}

/// Connects to an IMAP server over TLS, logs in, selects `config.mailbox` in strictly
/// **read-only** mode (`EXAMINE`), searches with targeted keywords, and fetches matching
/// messages with `BODY.PEEK[]` so unread (`\Seen`) flags are never modified.
pub async fn scan_imap_tls(
    config: &ImapScanConfig,
    password: &str,
    registry: &PlaybookRegistry,
) -> Result<Vec<ExtractedEmailFinding>> {
    if config.host.trim().is_empty() || config.username.trim().is_empty() {
        return Err(SubsSlayerError::Ingestion(IngestionError::InvalidConfig(
            "IMAP host and username must not be empty".to_owned(),
        )));
    }
    if password.is_empty() {
        return Err(SubsSlayerError::Ingestion(IngestionError::InvalidConfig(
            "IMAP password must not be empty".to_owned(),
        )));
    }

    let mailbox = sanitize_imap_mailbox(&config.mailbox)?;

    let tcp = tokio::time::timeout(
        DEFAULT_IMAP_CONNECT_TIMEOUT,
        TcpStream::connect((config.host.as_str(), config.port)),
    )
    .await
    .map_err(|_| {
        SubsSlayerError::Ingestion(IngestionError::Imap(
            "IMAP TCP connection timed out".to_owned(),
        ))
    })?
    .map_err(|err| SubsSlayerError::Ingestion(IngestionError::Imap(err.to_string())))?;

    let native_connector = native_tls::TlsConnector::new()
        .map_err(|err| SubsSlayerError::Ingestion(IngestionError::Imap(err.to_string())))?;
    let tls = tokio_native_tls::TlsConnector::from(native_connector);
    let tls_stream = tokio::time::timeout(
        DEFAULT_IMAP_CONNECT_TIMEOUT,
        tls.connect(config.host.as_str(), tcp),
    )
    .await
    .map_err(|_| {
        SubsSlayerError::Ingestion(IngestionError::Imap(
            "IMAP TLS handshake timed out".to_owned(),
        ))
    })?
    .map_err(|err| SubsSlayerError::Ingestion(IngestionError::Imap(err.to_string())))?;

    let mut clean_config = config.clone();
    clean_config.mailbox = mailbox;
    scan_imap_stream(tls_stream, &clean_config, password, registry).await
}

/// Executes the strictly read-only IMAP scan (`EXAMINE` + `UID SEARCH` + `BODY.PEEK[]`)
/// over any async stream (TLS socket in production, duplex stream in tests).
pub async fn scan_imap_stream<T>(
    stream: T,
    config: &ImapScanConfig,
    password: &str,
    registry: &PlaybookRegistry,
) -> Result<Vec<ExtractedEmailFinding>>
where
    T: AsyncRead + AsyncWrite + Unpin + fmt::Debug + Send,
{
    scan_imap_stream_with_timeout(stream, config, password, registry, DEFAULT_IMAP_OP_TIMEOUT).await
}

/// Executes [`scan_imap_stream`] with a caller-supplied per-operation timeout (useful for tests).
pub async fn scan_imap_stream_with_timeout<T>(
    stream: T,
    config: &ImapScanConfig,
    password: &str,
    registry: &PlaybookRegistry,
    op_timeout: Duration,
) -> Result<Vec<ExtractedEmailFinding>>
where
    T: AsyncRead + AsyncWrite + Unpin + fmt::Debug + Send,
{
    let mailbox = sanitize_imap_mailbox(&config.mailbox)?;

    let mut client = async_imap::Client::new(stream);
    tokio::time::timeout(op_timeout, client.read_response())
        .await
        .map_err(|_| {
            SubsSlayerError::Ingestion(IngestionError::Imap(
                "IMAP server greeting timed out".to_owned(),
            ))
        })?
        .map_err(|err| SubsSlayerError::Ingestion(IngestionError::Imap(err.to_string())))?
        .ok_or_else(|| {
            SubsSlayerError::Ingestion(IngestionError::Imap(
                "IMAP server closed connection before greeting".to_owned(),
            ))
        })?;

    let mut session = tokio::time::timeout(op_timeout, client.login(&config.username, password))
        .await
        .map_err(|_| {
            SubsSlayerError::Ingestion(IngestionError::Imap("IMAP login timed out".to_owned()))
        })?
        .map_err(|(err, _)| SubsSlayerError::Ingestion(IngestionError::Imap(err.to_string())))?;

    // CRITICAL: Use EXAMINE (RFC 3501 read-only mailbox selection), never SELECT.
    tokio::time::timeout(op_timeout, session.examine(&mailbox))
        .await
        .map_err(|_| {
            SubsSlayerError::Ingestion(IngestionError::Imap("IMAP EXAMINE timed out".to_owned()))
        })?
        .map_err(|err| SubsSlayerError::Ingestion(IngestionError::Imap(err.to_string())))?;

    let search_query = build_imap_search_query(&config.keywords, config.since)?;
    let uid_set = tokio::time::timeout(op_timeout, session.uid_search(&search_query))
        .await
        .map_err(|_| {
            SubsSlayerError::Ingestion(IngestionError::Imap(
                "IMAP UID SEARCH timed out".to_owned(),
            ))
        })?
        .map_err(|err| SubsSlayerError::Ingestion(IngestionError::Imap(err.to_string())))?;

    let mut uids: Vec<u32> = uid_set.into_iter().collect();
    // Scan newest UIDs first, bounded by max_messages and hard cap.
    uids.sort_unstable_by(|a, b| b.cmp(a));
    let effective_limit = if config.max_messages == 0 {
        MAX_IMAP_MESSAGES_CAP
    } else {
        config.max_messages.min(MAX_IMAP_MESSAGES_CAP)
    };
    if uids.len() > effective_limit {
        uids.truncate(effective_limit);
    }

    let mut findings = Vec::new();
    if !uids.is_empty() {
        let uid_csv = uids
            .iter()
            .map(u32::to_string)
            .collect::<Vec<_>>()
            .join(",");

        // CRITICAL: Fetch using BODY.PEEK[] so \Seen flags remain completely untouched.
        let mut fetch_stream = tokio::time::timeout(
            op_timeout,
            session.uid_fetch(&uid_csv, "BODY.PEEK[]"),
        )
        .await
        .map_err(|_| {
            SubsSlayerError::Ingestion(IngestionError::Imap(
                "IMAP UID FETCH timed out".to_owned(),
            ))
        })?
        .map_err(|err| SubsSlayerError::Ingestion(IngestionError::Imap(err.to_string())))?;

        while let Some(fetch) = tokio::time::timeout(op_timeout, fetch_stream.try_next())
            .await
            .map_err(|_| {
                SubsSlayerError::Ingestion(IngestionError::Imap(
                    "IMAP message stream read timed out".to_owned(),
                ))
            })?
            .map_err(|err| SubsSlayerError::Ingestion(IngestionError::Imap(err.to_string())))?
        {
            if let Some(body) = fetch.body() {
                if body.len() > MAX_IMAP_MESSAGE_BYTES {
                    eprintln!(
                        "Skipping oversized IMAP message ({} bytes > {} byte cap)",
                        body.len(),
                        MAX_IMAP_MESSAGE_BYTES
                    );
                    continue;
                }
                if let Some(finding) = parse_eml_finding(body, registry)? {
                    findings.push(finding);
                }
            }
        }
    }

    let _ = tokio::time::timeout(op_timeout, session.logout()).await;
    Ok(findings)
}

fn sanitize_imap_mailbox(raw: &str) -> Result<String> {
    if raw.chars().any(char::is_control) {
        return Err(SubsSlayerError::Ingestion(IngestionError::InvalidConfig(
            "IMAP mailbox name cannot contain control characters".to_owned(),
        )));
    }
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(SubsSlayerError::Ingestion(IngestionError::InvalidConfig(
            "IMAP mailbox name cannot be empty".to_owned(),
        )));
    }
    Ok(trimmed.to_owned())
}

fn sanitize_imap_quoted(raw: &str) -> String {
    raw.chars()
        .filter(|c| !c.is_control() && *c != '"' && *c != '\\')
        .collect::<String>()
        .trim()
        .to_owned()
}

fn format_imap_date(date: Date) -> String {
    const MONTHS: [&str; 12] = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    let month_idx = usize::from((date.month() - 1).max(0) as u8);
    let mon = MONTHS[month_idx];
    format!("{:02}-{mon}-{:04}", date.day(), date.year())
}

#[cfg(test)]
mod tests {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    use super::*;
    use crate::ingestion::email::EmailFindingKind;

    #[test]
    fn builds_safe_imap_search_queries_with_or_and_since() {
        let keywords = vec![
            "trial".to_owned(),
            "receipt".to_owned(),
            "in\"jec\ntion".to_owned(),
        ];
        let query = build_imap_search_query(&keywords, Some(jiff::civil::date(2026, 11, 1))).unwrap();
        assert_eq!(
            query,
            "SINCE 01-Nov-2026 (OR SUBJECT \"trial\" OR SUBJECT \"receipt\" SUBJECT \"injection\")"
        );
        assert!(!query.contains('\n'));
    }

    #[tokio::test]
    async fn imap_scanner_uses_examine_and_body_peek_only() {
        let vendors_dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .join("registry")
            .join("vendors");
        let registry = PlaybookRegistry::load_from_dir(&vendors_dir).unwrap();

        let (client_stream, server_stream) = tokio::io::duplex(8192);

        let eml = concat!(
            "From: Spotify <no-reply@spotify.com>\r\n",
            "Subject: Your Spotify Premium receipt\r\n",
            "Date: Tue, 1 Dec 2026 10:00:00 +0000\r\n",
            "Content-Type: text/plain; charset=utf-8\r\n",
            "\r\n",
            "Thank you for your payment of $11.99 monthly.\r\n"
        );

        let server_task = tokio::spawn(async move {
            let (read_half, mut write_half) = tokio::io::split(server_stream);
            let mut reader = BufReader::new(read_half);
            let mut commands = Vec::new();

            write_half
                .write_all(b"* OK [CAPABILITY IMAP4rev1] Mock IMAP Ready\r\n")
                .await
                .unwrap();

            let mut line = String::new();
            loop {
                line.clear();
                let n = reader.read_line(&mut line).await.unwrap();
                if n == 0 {
                    break;
                }
                let trimmed = line.trim_end_matches(['\r', '\n']).to_owned();
                let mut parts = trimmed.splitn(2, ' ');
                let tag = parts.next().unwrap_or("");
                let cmd = parts.next().unwrap_or("");
                commands.push(cmd.to_owned());

                if cmd.starts_with("LOGIN ") {
                    write_half
                        .write_all(format!("{tag} OK LOGIN completed\r\n").as_bytes())
                        .await
                        .unwrap();
                } else if cmd.starts_with("EXAMINE ") {
                    write_half
                        .write_all(b"* 1 EXISTS\r\n* FLAGS (\\Seen)\r\n")
                        .await
                        .unwrap();
                    write_half
                        .write_all(format!("{tag} OK [READ-ONLY] EXAMINE completed\r\n").as_bytes())
                        .await
                        .unwrap();
                } else if cmd.starts_with("UID SEARCH ") {
                    write_half
                        .write_all(b"* SEARCH 42\r\n")
                        .await
                        .unwrap();
                    write_half
                        .write_all(format!("{tag} OK UID SEARCH completed\r\n").as_bytes())
                        .await
                        .unwrap();
                } else if cmd.starts_with("UID FETCH ") {
                    let fetch_resp = format!(
                        "* 1 FETCH (UID 42 BODY[] {{{}}}\r\n{eml})\r\n{tag} OK UID FETCH completed\r\n",
                        eml.len()
                    );
                    write_half.write_all(fetch_resp.as_bytes()).await.unwrap();
                } else if cmd == "LOGOUT" {
                    write_half
                        .write_all(b"* BYE Logging out\r\n")
                        .await
                        .unwrap();
                    write_half
                        .write_all(format!("{tag} OK LOGOUT completed\r\n").as_bytes())
                        .await
                        .unwrap();
                    break;
                } else {
                    write_half
                        .write_all(format!("{tag} BAD Unexpected command: {cmd}\r\n").as_bytes())
                        .await
                        .unwrap();
                }
            }
            commands
        });

        let config = ImapScanConfig::new("imap.example.com", 993, "user@example.com");
        let findings = scan_imap_stream(client_stream, &config, "app-password", &registry)
            .await
            .unwrap();

        let sent_commands = server_task.await.unwrap();
        assert!(sent_commands.iter().any(|c| c.starts_with("EXAMINE ")));
        assert!(!sent_commands.iter().any(|c| c.starts_with("SELECT ")));
        assert!(
            sent_commands
                .iter()
                .any(|c| c.starts_with("UID FETCH ") && c.contains("BODY.PEEK[]"))
        );

        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].matched_vendor_id.as_deref(), Some("spotify"));
        assert_eq!(findings[0].kind, EmailFindingKind::Receipt);
        assert_eq!(findings[0].amount.as_ref().map(|m| m.amount_minor), Some(1199));
    }

    #[tokio::test]
    async fn imap_scanner_rejects_control_chars_in_mailbox_and_enforces_timeout() {
        let registry = PlaybookRegistry::default();
        let mut bad_config = ImapScanConfig::new("imap.example.com", 993, "user@example.com");
        bad_config.mailbox = "INBOX\r\nLOGOUT".to_owned();
        let (client_stream, _server_stream) = tokio::io::duplex(1024);
        let err = scan_imap_stream(client_stream, &bad_config, "pw", &registry)
            .await
            .unwrap_err();
        assert!(err.to_string().contains("control characters"));

        // Hanging server triggers explicit timeout instead of blocking forever.
        let config = ImapScanConfig::new("imap.example.com", 993, "user@example.com");
        let (hanging_client, _hanging_server) = tokio::io::duplex(1024);
        let timeout_err = scan_imap_stream_with_timeout(
            hanging_client,
            &config,
            "pw",
            &registry,
            Duration::from_millis(30),
        )
        .await
        .unwrap_err();
        assert!(timeout_err.to_string().contains("timed out"));
    }
}
