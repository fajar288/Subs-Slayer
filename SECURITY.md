# Security Policy

SubsSlayer processes sensitive local financial exports, email receipts, and local encryption keys. We take security and user privacy seriously.

## Privacy Guarantees

- SubsSlayer is **local-first** and **zero-telemetry** by design.
- Bank exports (`CSV`/`OFX`/`QFX`) and email receipts (`IMAP`/`EML`/`MBOX`) are processed strictly on the user's device.
- Database encryption keys and IMAP credentials must only be stored in the operating system's native keychain (`keyring`), never in plain-text config files.

## Trust Boundaries & Security Architecture

- **Encrypted Local Vault:** `vault.db` uses SQLCipher (AES-256) with keys generated and stored exclusively in the OS Keychain (`keyring`).
- **Read-Only Email Scanning:** IMAP sync uses TLS, `EXAMINE` (read-only mailbox selection), and `BODY.PEEK[]` so message unread (`\Seen`) state is never modified.
- **Loopback Pairing Bridge (`127.0.0.1`):** Communication between the browser extension and desktop app is bound strictly to loopback (`127.0.0.1`) and requires a 256-bit constant-time verified pairing token.
- **Minimal Extension Surface:** The WXT MV3 extension requests only `storage`, `alarms`, and `activeTab` permissions, with `host_permissions` restricted to loopback (`127.0.0.1/*`, `localhost/*`), and never stores or transmits browsing history.
- **Hardening Roadmap:** Active security hardening items (strict WebView CSP, IPC file-path/size constraints, bridge CORS/Origin narrowing, extension `sender.tab` privilege checks, and IMAP/ICS bounds) are tracked in [task.md](./task.md) (Section 5.1) and [docs/BLUEPRINT.md](./docs/BLUEPRINT.md).

## Reporting a Vulnerability

If you discover a security vulnerability (for example: local privilege escalation, insecure localhost bridge authentication, key leakage, XSS in Tauri webview/extension Shadow DOM, or IMAP credential exposure), **please do NOT open a public GitHub issue**.

Instead:
1. Use **GitHub Private Vulnerability Reporting** (`Security` tab -> `Report a vulnerability` in `https://github.com/fajar288/Subs-Slayer`).
2. Include a clear description of the vulnerability, affected component (`subsslayer-core`, `apps/desktop`, `apps/extension`), reproduction steps, and potential impact.

We aim to acknowledge reports within **72 hours** and coordinate a fix before public disclosure.
