use std::io::BufReader;
use std::path::PathBuf;

use jiff::{Timestamp, ToSpan};
use serde_json::{Value, json};
use subsslayer_core::domain::subscription::NewSubscription;
use subsslayer_core::domain::{BillingCycle, Currency, Money, Source, SourceKind, Subscription, Transaction};
use subsslayer_core::keychain::{InMemorySecretStore, KeychainManager};
use subsslayer_core::playbooks::PlaybookRegistry;
use subsslayer_core::storage::Database;
use subsslayer_mcp::redaction::{is_safe_http_url, redact_sensitive_text};
use subsslayer_mcp::{LocalVaultProvider, McpConfig, McpServer};

fn repo_vendors_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("registry")
        .join("vendors")
}

fn load_repo_playbooks() -> PlaybookRegistry {
    PlaybookRegistry::load_from_dir(&repo_vendors_dir()).expect("load repo vendor playbooks")
}

fn call_json(server: &McpServer<LocalVaultProvider<InMemorySecretStore>>, req: Value) -> Value {
    let raw = server
        .handle_line(&req.to_string())
        .expect("expected JSON-RPC response");
    serde_json::from_str(&raw).expect("valid JSON-RPC response")
}

fn parse_tool_json(resp: &Value) -> Value {
    assert!(resp.get("error").is_none(), "unexpected rpc error: {resp}");
    let result = &resp["result"];
    assert_eq!(result["isError"], Value::Bool(false), "tool returned isError: {result}");
    let text = result["content"][0]["text"]
        .as_str()
        .expect("tool content text");
    serde_json::from_str(text).expect("tool text JSON")
}

#[test]
fn redaction_masks_pii_without_corrupting_dates_or_short_codes() {
    let input = "ADOBE *800-833 4111-2222-3333-4444 ACCT#987654321 DE89370400440532013000 alice@example.com ****5678 2026-12-14";
    let redacted = redact_sensitive_text(input);

    assert!(redacted.contains("ADOBE *800-833"), "kept short descriptor: {redacted}");
    assert!(redacted.contains("2026-12-14"), "kept ISO date: {redacted}");
    assert!(!redacted.contains("4111-2222-3333-4444"));
    assert!(!redacted.contains("987654321"));
    assert!(!redacted.contains("DE89370400440532013000"));
    assert!(!redacted.contains("alice@example.com"));
    assert!(!redacted.contains("****5678"));
    assert!(redacted.contains("[REDACTED_CARD]"));
    assert!(redacted.contains("[REDACTED_ACCOUNT]"));
    assert!(redacted.contains("[REDACTED_IBAN]"));
    assert!(redacted.contains("[REDACTED_EMAIL]"));

    assert!(is_safe_http_url("https://account.adobe.com/plans"));
    assert!(is_safe_http_url("http://localhost:3000/cancel"));
    assert!(!is_safe_http_url("javascript:alert(1)"));
    assert!(!is_safe_http_url("data:text/html,hi"));
    assert!(!is_safe_http_url("https://example.com\r\nX-Inject: 1"));
}

#[test]
fn cli_arg_parsing_handles_flags_help_and_errors() {
    use subsslayer_mcp::CliAction;

    assert_eq!(
        McpConfig::parse_args(["subsslayer-mcp", "--help"]).unwrap(),
        CliAction::PrintHelp
    );
    assert_eq!(
        McpConfig::parse_args(["subsslayer-mcp", "-V"]).unwrap(),
        CliAction::PrintVersion
    );
    let run = McpConfig::parse_args([
        "subsslayer-mcp",
        "--db",
        "/tmp/custom.db",
        "--playbooks=/tmp/vendors",
    ])
    .unwrap();
    match run {
        CliAction::Run(cfg) => {
            assert_eq!(cfg.db_path, PathBuf::from("/tmp/custom.db"));
            assert_eq!(cfg.playbooks_dir, Some(PathBuf::from("/tmp/vendors")));
        }
        other => panic!("expected Run, got {other:?}"),
    }
    assert!(McpConfig::parse_args(["subsslayer-mcp", "--unknown"]).is_err());
}

#[test]
fn stdio_lifecycle_resources_tools_and_privacy_guardrails() {
    let dir = tempfile::tempdir().unwrap();
    let db_path = dir.path().join("vault.db");

    let keychain = KeychainManager::with_store(InMemorySecretStore::new());
    let db_key = keychain.get_or_create_db_key().unwrap();
    let imap_secret = "super-secret-imap-app-password-999";
    keychain.store_imap_secret("imap-src-1", imap_secret).unwrap();

    let now = Timestamp::now();
    let today = now.to_zoned_datetime(jiff::tz::TimeZone::UTC).date();
    let usd = Currency::new("USD").unwrap();

    // Seed an encrypted SQLCipher vault simulating SubsSlayer Desktop.
    let mut desktop_db = Database::open(&db_path, &db_key).unwrap();
    desktop_db.set_setting("base_currency", "USD", now).unwrap();

    let imap_source = Source::new(
        SourceKind::ImapAccount,
        "Personal Gmail",
        Some(json!({ "host": "imap.gmail.com", "username": "secret.user@gmail.com" })),
        now,
    )
    .unwrap();
    desktop_db.upsert_source(&imap_source).unwrap();

    let sub_chatgpt = Subscription::new(
        NewSubscription {
            vendor_id: Some("openai-chatgpt".to_owned()),
            display_name: "ChatGPT Plus 4111-2222-3333-4444".to_owned(),
            category: "ai-assistant".to_owned(),
            price: Money::new(2000, usd.clone()),
            billing_cycle: BillingCycle::Monthly,
            next_billing_date: Some(today.checked_add(5.days()).unwrap()),
            is_trial: true,
            trial_ends_at: Some(today.checked_add(2.days()).unwrap()),
            notes: Some("Card ****4444 email owner@example.com".to_owned()),
        },
        now,
    )
    .unwrap();
    let sub_claude = Subscription::new(
        NewSubscription {
            vendor_id: Some("anthropic-claude".to_owned()),
            display_name: "Claude Pro".to_owned(),
            category: "ai-assistant".to_owned(),
            price: Money::new(2000, usd.clone()),
            billing_cycle: BillingCycle::Monthly,
            next_billing_date: Some(today.checked_add(10.days()).unwrap()),
            is_trial: false,
            trial_ends_at: None,
            notes: None,
        },
        now,
    )
    .unwrap();
    desktop_db.upsert_subscription(&sub_chatgpt).unwrap();
    desktop_db.upsert_subscription(&sub_claude).unwrap();

    // Seed historical Netflix transactions with a > 3% price creep.
    let bank_src = Source::new(SourceKind::CsvProfile, "Checking", None, now).unwrap();
    desktop_db.upsert_source(&bank_src).unwrap();
    let tx1 = Transaction::new(
        &bank_src.id,
        "NETFLIX.COM 866 ACCT#123456789",
        Money::new(-1549, usd.clone()),
        today.checked_sub(62.days()).unwrap(),
        now,
    )
    .unwrap();
    let tx2 = Transaction::new(
        &bank_src.id,
        "NETFLIX.COM 866 ACCT#123456789",
        Money::new(-1549, usd.clone()),
        today.checked_sub(31.days()).unwrap(),
        now,
    )
    .unwrap();
    let tx3 = Transaction::new(
        &bank_src.id,
        "NETFLIX.COM 866 ACCT#123456789",
        Money::new(-1799, usd),
        today.checked_sub(1.days()).unwrap(),
        now,
    )
    .unwrap();
    desktop_db.insert_transactions_batch(&[tx1, tx2, tx3]).unwrap();

    // Keep `desktop_db` open while `McpServer` runs to verify WAL + busy_timeout coexistence!
    let vault = LocalVaultProvider::with_keychain(db_path.clone(), keychain);
    let server = McpServer::new(load_repo_playbooks(), vault);

    // 1. stdio framing: initialize -> notifications/initialized (no output) -> ping
    let input_stream = concat!(
        r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","clientInfo":{"name":"test","version":"1.0"}}}"#,
        "\n",
        r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
        "\n",
        r#"{"jsonrpc":"2.0","id":2,"method":"ping"}"#,
        "\n"
    );
    let mut output_buf = Vec::new();
    server
        .serve_stdio(BufReader::new(input_stream.as_bytes()), &mut output_buf)
        .unwrap();
    let out_lines: Vec<&str> = std::str::from_utf8(&output_buf)
        .unwrap()
        .lines()
        .collect();
    assert_eq!(out_lines.len(), 2, "notification must not emit a response");
    let init_resp: Value = serde_json::from_str(out_lines[0]).unwrap();
    assert_eq!(init_resp["result"]["protocolVersion"], "2025-03-26");
    assert_eq!(init_resp["result"]["serverInfo"]["name"], "subsslayer-mcp");

    // 2. Verify all 8 tools and MCP tool annotations
    let tools_resp = call_json(&server, json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/list" }));
    let tools = tools_resp["result"]["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 8);
    for tool in tools {
        let name = tool["name"].as_str().unwrap();
        let ann = &tool["annotations"];
        assert_eq!(ann["destructiveHint"], Value::Bool(false), "{name} must be non-destructive");
        assert_eq!(ann["openWorldHint"], Value::Bool(false), "{name} must be local/closed-world");
        assert_eq!(ann["idempotentHint"], Value::Bool(true), "{name} must be idempotent");
        let expected_ro = !matches!(name, "import_bank_file" | "export_ics_calendar");
        assert_eq!(ann["readOnlyHint"], Value::Bool(expected_ro), "{name} readOnlyHint");
    }

    // 3. Resources list, templates, and read
    let res_list = call_json(&server, json!({ "jsonrpc": "2.0", "id": 4, "method": "resources/list" }));
    assert_eq!(res_list["result"]["resources"].as_array().unwrap().len(), 2);

    let tpl_list = call_json(
        &server,
        json!({ "jsonrpc": "2.0", "id": 5, "method": "resources/templates/list" }),
    );
    assert_eq!(
        tpl_list["result"]["resourceTemplates"][0]["uriTemplate"],
        "subsslayer://playbooks/{vendor_id}"
    );

    let pb_res = call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 6,
            "method": "resources/read",
            "params": { "uri": "subsslayer://playbooks/adobe-creative-cloud" }
        }),
    );
    let pb_text = pb_res["result"]["contents"][0]["text"].as_str().unwrap();
    assert!(pb_text.contains("Adobe Creative Cloud"));

    let summary_res = call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 7,
            "method": "resources/read",
            "params": { "uri": "subsslayer://subscriptions/summary" }
        }),
    );
    let summary_text = summary_res["result"]["contents"][0]["text"].as_str().unwrap();
    let summary_json: Value = serde_json::from_str(summary_text).unwrap();
    assert_eq!(summary_json["vault_initialized"], true);
    assert_eq!(summary_json["active_count"], 2);
    assert_eq!(summary_json["trial_count"], 1);
    assert!(!summary_text.contains("4111-2222-3333-4444"));
    assert!(!summary_text.contains(&db_key));
    assert!(!summary_text.contains(imap_secret));

    // 4. Playbook tools
    let search_json = parse_tool_json(&call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 8,
            "method": "tools/call",
            "params": { "name": "search_playbooks", "arguments": { "query": "ADOBE *800-833" } }
        }),
    ));
    assert_eq!(search_json["descriptor_match"]["vendor_id"], "adobe-creative-cloud");

    let guide_json = parse_tool_json(&call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 9,
            "method": "tools/call",
            "params": { "name": "get_cancellation_guide", "arguments": { "vendor_id": "netflix" } }
        }),
    ));
    assert_eq!(guide_json["id"], "netflix");

    // 5. Vault & detection tools (plus PII/secret leak checks)
    let subs_resp = call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 10,
            "method": "tools/call",
            "params": { "name": "list_subscriptions", "arguments": { "status": "active" } }
        }),
    );
    let subs_raw = subs_resp.to_string();
    assert!(!subs_raw.contains("4111-2222-3333-4444"));
    assert!(!subs_raw.contains("****4444"));
    assert!(!subs_raw.contains("owner@example.com"));
    assert!(!subs_raw.contains(&db_key));
    assert!(!subs_raw.contains(imap_secret));
    let subs_json = parse_tool_json(&subs_resp);
    assert_eq!(subs_json["count"], 2);

    let renewals_json = parse_tool_json(&call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 11,
            "method": "tools/call",
            "params": { "name": "get_upcoming_renewals", "arguments": { "within_days": 14 } }
        }),
    ));
    assert_eq!(renewals_json["count"], 3);
    assert_eq!(renewals_json["renewals"][0]["kind"], "trial_ending");

    let creep_json = parse_tool_json(&call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 12,
            "method": "tools/call",
            "params": { "name": "detect_price_creep", "arguments": { "threshold_percent": 3.0 } }
        }),
    ));
    assert_eq!(creep_json["count"], 1);
    assert_eq!(creep_json["findings"][0]["vendor_id"], "netflix");

    let overlaps_json = parse_tool_json(&call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 13,
            "method": "tools/call",
            "params": { "name": "detect_overlaps", "arguments": {} }
        }),
    ));
    assert_eq!(overlaps_json["count"], 1);
    assert_eq!(overlaps_json["overlaps"][0]["category"], "ai-assistant");

    // 6. Ingestion (CSV dry-run, persisted + SHA-256 idempotency) and ICS export
    let csv_path = dir.path().join("statement.csv");
    std::fs::write(
        &csv_path,
        concat!(
            "Date,Description,Amount\n",
            "2026-10-01,SPOTIFY USA 4111-2222-3333-4444,-11.99\n",
            "2026-11-01,SPOTIFY USA ACCT#99887766,-11.99\n",
            "2026-12-01,SPOTIFY USA user@example.com,-11.99\n"
        ),
    )
    .unwrap();

    let dry_json = parse_tool_json(&call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 14,
            "method": "tools/call",
            "params": {
                "name": "import_bank_file",
                "arguments": { "path": csv_path.to_string_lossy(), "dry_run": true }
            }
        }),
    ));
    assert_eq!(dry_json["dry_run"], true);
    assert_eq!(dry_json["parsed_count"], 3);
    assert_eq!(dry_json["inserted_count"], 0);
    assert_eq!(dry_json["detected_subscriptions"][0]["vendor_id"], "spotify");

    let import_resp = call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 15,
            "method": "tools/call",
            "params": {
                "name": "import_bank_file",
                "arguments": { "path": csv_path.to_string_lossy(), "dry_run": false }
            }
        }),
    );
    let import_raw = import_resp.to_string();
    assert!(!import_raw.contains("4111-2222-3333-4444"));
    assert!(!import_raw.contains("99887766"));
    assert!(!import_raw.contains("user@example.com"));
    let import_json = parse_tool_json(&import_resp);
    assert_eq!(import_json["inserted_count"], 3);

    // Re-importing the exact same CSV is idempotent (0 inserted, 3 duplicates_skipped).
    let reimport_json = parse_tool_json(&call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 16,
            "method": "tools/call",
            "params": {
                "name": "import_bank_file",
                "arguments": { "path": csv_path.to_string_lossy(), "dry_run": false }
            }
        }),
    ));
    assert_eq!(reimport_json["inserted_count"], 0);
    assert_eq!(reimport_json["duplicates_skipped"], 3);

    // Export .ics calendar to validated path
    let ics_path = dir.path().join("renewals.ics");
    let ics_json = parse_tool_json(&call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 17,
            "method": "tools/call",
            "params": {
                "name": "export_ics_calendar",
                "arguments": { "output_path": ics_path.to_string_lossy() }
            }
        }),
    ));
    assert!(ics_path.is_file());
    let ics_on_disk = std::fs::read_to_string(&ics_path).unwrap();
    assert!(ics_on_disk.contains("BEGIN:VCALENDAR"));
    assert!(!ics_on_disk.contains("4111-2222-3333-4444"));
    assert!(ics_json["event_count"].as_u64().unwrap() >= 2);

    // 7. Path traversal & extension guardrails
    let bad_path_resp = call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 18,
            "method": "tools/call",
            "params": {
                "name": "import_bank_file",
                "arguments": { "path": "../vault.db" }
            }
        }),
    );
    assert_eq!(bad_path_resp["result"]["isError"], Value::Bool(true));

    let bad_ext_resp = call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 19,
            "method": "tools/call",
            "params": {
                "name": "export_ics_calendar",
                "arguments": { "output_path": dir.path().join("evil.exe").to_string_lossy() }
            }
        }),
    );
    assert_eq!(bad_ext_resp["result"]["isError"], Value::Bool(true));

    drop(desktop_db);
}

#[test]
fn uninitialized_vault_does_not_create_db_or_keychain_entry() {
    let dir = tempfile::tempdir().unwrap();
    let missing_db = dir.path().join("nonexistent-vault.db");
    let store = InMemorySecretStore::new();
    let keychain = KeychainManager::with_store(store);
    let vault = LocalVaultProvider::with_keychain(missing_db.clone(), keychain);
    let server = McpServer::new(load_repo_playbooks(), vault);

    let summary_res = call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "resources/read",
            "params": { "uri": "subsslayer://subscriptions/summary" }
        }),
    );
    let summary_text = summary_res["result"]["contents"][0]["text"].as_str().unwrap();
    let summary_json: Value = serde_json::from_str(summary_text).unwrap();
    assert_eq!(summary_json["vault_initialized"], false);
    assert!(!missing_db.exists(), "read-only MCP call must not create vault.db");

    let list_resp = call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": { "name": "list_subscriptions", "arguments": {} }
        }),
    );
    assert_eq!(list_resp["result"]["isError"], Value::Bool(true));
    assert!(!missing_db.exists());
}

#[test]
fn imports_eml_and_ofx_with_redaction_and_filters_playbooks() {
    let dir = tempfile::tempdir().unwrap();
    let db_path = dir.path().join("vault.db");
    let keychain = KeychainManager::with_store(InMemorySecretStore::new());
    let db_key = keychain.get_or_create_db_key().unwrap();
    Database::open(&db_path, &db_key).unwrap();

    let vault = LocalVaultProvider::with_keychain(db_path, keychain);
    let server = McpServer::new(load_repo_playbooks(), vault);

    // 1. Read subsslayer://playbooks full catalog resource
    let catalog_res = call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "resources/read",
            "params": { "uri": "subsslayer://playbooks" }
        }),
    );
    let catalog_json: Value = serde_json::from_str(
        catalog_res["result"]["contents"][0]["text"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert!(catalog_json["count"].as_u64().unwrap() >= 30);

    // 2. Filter playbooks by category + difficulty + dark_pattern
    let filtered_json = parse_tool_json(&call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": "search_playbooks",
                "arguments": {
                    "category": "productivity",
                    "difficulty": "hard",
                    "dark_pattern": "early_termination_fee"
                }
            }
        }),
    ));
    assert!(
        filtered_json["playbooks"]
            .as_array()
            .unwrap()
            .iter()
            .any(|pb| pb["id"] == "adobe-creative-cloud")
    );

    // 3. EML import with email & card PII inside subject/from
    let eml_path = dir.path().join("trial.eml");
    std::fs::write(
        &eml_path,
        concat!(
            "From: Adobe Billing <billing@adobe.com>\r\n",
            "To: private.buyer@example.com\r\n",
            "Subject: Your Adobe free trial starts today (Card 4111-2222-3333-4444, private.buyer@example.com)\r\n",
            "Date: Mon, 14 Dec 2026 10:00:00 +0000\r\n",
            "Content-Type: text/plain; charset=utf-8\r\n\r\n",
            "Your free trial ends on 2026-12-21, after which $59.99/month applies.\r\n"
        ),
    )
    .unwrap();

    let eml_resp = call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "import_bank_file",
                "arguments": { "path": eml_path.to_string_lossy() }
            }
        }),
    );
    let eml_raw = eml_resp.to_string();
    assert!(!eml_raw.contains("billing@adobe.com"), "sender_address must not leak");
    assert!(!eml_raw.contains("private.buyer@example.com"));
    assert!(!eml_raw.contains("4111-2222-3333-4444"));
    let eml_json = parse_tool_json(&eml_resp);
    assert_eq!(eml_json["findings_count"], 1);
    assert_eq!(eml_json["email_findings"][0]["matched_vendor_id"], "adobe-creative-cloud");
    assert_eq!(eml_json["email_findings"][0]["sender_domain"], "adobe.com");

    // 4. OFX import
    let ofx_path = dir.path().join("bank.ofx");
    std::fs::write(
        &ofx_path,
        concat!(
            "<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD<BANKTRANLIST>",
            "<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261101<TRNAMT>-20.00<FITID>101<NAME>ANTHROPIC CLAUDE 4111-2222-3333-4444</STMTTRN>",
            "<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261201<TRNAMT>-20.00<FITID>102<NAME>ANTHROPIC CLAUDE 4111-2222-3333-4444</STMTTRN>",
            "</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>"
        ),
    )
    .unwrap();
    let ofx_resp = call_json(
        &server,
        json!({
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {
                "name": "import_bank_file",
                "arguments": { "path": ofx_path.to_string_lossy(), "dry_run": false }
            }
        }),
    );
    assert!(!ofx_resp.to_string().contains("4111-2222-3333-4444"));
    let ofx_json = parse_tool_json(&ofx_resp);
    assert_eq!(ofx_json["inserted_count"], 2);
}

#[test]
fn binary_stdio_keeps_stdout_strictly_jsonrpc_and_logs_to_stderr() {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let dir = tempfile::tempdir().unwrap();
    let missing_db = dir.path().join("missing.db");

    let mut child = Command::new(env!("CARGO_BIN_EXE_subsslayer-mcp"))
        .arg("--db")
        .arg(&missing_db)
        .arg("--playbooks")
        .arg(repo_vendors_dir())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn subsslayer-mcp binary");

    {
        let stdin = child.stdin.as_mut().expect("child stdin");
        stdin
            .write_all(
                concat!(
                    r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}"#,
                    "\n",
                    r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
                    "\n",
                    r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#,
                    "\n"
                )
                .as_bytes(),
            )
            .unwrap();
    }

    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());

    let stdout_str = String::from_utf8(output.stdout).unwrap();
    let lines: Vec<&str> = stdout_str.lines().collect();
    assert_eq!(lines.len(), 2, "stdout must contain only JSON-RPC responses: {stdout_str}");
    let _: Value = serde_json::from_str(lines[0]).expect("line 0 valid JSON-RPC");
    let tools_resp: Value = serde_json::from_str(lines[1]).expect("line 1 valid JSON-RPC");
    assert_eq!(tools_resp["result"]["tools"].as_array().unwrap().len(), 8);

    let stderr_str = String::from_utf8(output.stderr).unwrap();
    assert!(stderr_str.contains("subsslayer-mcp ready"), "diagnostics must go to stderr");
}
