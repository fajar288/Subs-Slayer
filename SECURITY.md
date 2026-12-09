# Security Policy

SubsSlayer processes sensitive local financial exports, email receipts, and local encryption keys. We take security and user privacy seriously.

## Privacy Guarantees

- SubsSlayer is **local-first** and **zero-telemetry** by design.
- Bank exports (`CSV`/`OFX`/`QFX`) and email receipts (`IMAP`/`EML`/`MBOX`) are processed strictly on the user's device.
- Database encryption keys and IMAP credentials must only be stored in the operating system's native keychain (`keyring`), never in plain-text config files.

## Reporting a Vulnerability

If you discover a security vulnerability (for example: local privilege escalation, insecure localhost bridge authentication, key leakage, XSS in Tauri webview/extension Shadow DOM, or IMAP credential exposure), **please do NOT open a public GitHub issue**.

Instead:
1. Use **GitHub Private Vulnerability Reporting** (`Security` tab -> `Report a vulnerability` in `https://github.com/fajar288/Subs-Slayer`).
2. Include a clear description of the vulnerability, affected component (`subsslayer-core`, `apps/desktop`, `apps/extension`), reproduction steps, and potential impact.

We aim to acknowledge reports within **72 hours** and coordinate a fix before public disclosure.
