# SubsSlayer

**Local-First, Open-Source Subscription & Dark-Pattern Slayer.**

Detect forgotten subscriptions, hidden free trials, and silent price hikes directly from your local bank exports and read-only email receipts—without ever uploading your financial data to a third-party cloud.

> **Status:** Early Design & Foundation Phase. See [task.md](./task.md) and [docs/](./docs) for the full roadmap and architecture.

---

## Why SubsSlayer?

Most subscription trackers require handing over your bank credentials or full inbox access to a closed-source SaaS. SubsSlayer takes the opposite approach:

- **Privacy-by-Architecture:** All parsing, recurring detection, and storage happen locally on your device inside an encrypted SQLite database (`SQLCipher`), with secrets protected by your OS Keychain.
- **Read-Only Email & Local Bank Files:** Import bank statements (`CSV`, `OFX`, `QFX`) or scan receipt/trial emails locally via `.eml`/`.mbox` or read-only IMAP (`BODY.PEEK`).
- **Community Cancellation Playbooks:** Built-in, PR-driven YAML database mapping cryptic bank billing descriptors (`ADOBE *800-833`, `AMZN*Mktp`) to real services, direct cancellation URLs, and known *dark patterns*.
- **Browser Extension Companion:** Real-time warnings on checkout/free-trial pages when a vendor has known cancellation traps, plus 1-click trial tracking into your desktop app.
- **Price-Creep & Overlap Detection:** Spot silent price increases and redundant subscriptions across currencies.
- **Privacy-Safe Slay Cards:** Shareable PNG summaries of your annual savings without leaking merchant names or account details.

---

## Tech Stack

- **Desktop App:** [Tauri v2](https://v2.tauri.app/) + **Rust** core (`crates/subsslayer-core`)
- **Desktop UI:** React 19, TypeScript, Vite, Tailwind CSS, shadcn/ui
- **Browser Extension:** [WXT](https://wxt.dev/) (Manifest V3 for Chrome, Firefox, Edge)
- **Database & Security:** SQLite + SQLCipher (`rusqlite`) + OS Keychain (`keyring`)
- **Email & Data Ingestion:** `async-imap`, `mail-parser`, `csv`
- **Community Registry:** Declarative YAML playbooks validated by JSON Schema

---

## Project Structure

```text
Subs-Slayer/
├── crates/
│   └── subsslayer-core/    # Pure Rust parsing, detection, playbook & storage engine
├── apps/
│   ├── desktop/            # Tauri v2 desktop shell + React/TypeScript UI
│   └── extension/          # WXT Manifest V3 browser extension
├── registry/
│   ├── schemas/            # JSON Schema for vendor playbooks
│   └── vendors/            # Community-maintained cancellation playbooks (*.yaml)
├── docs/
│   ├── BLUEPRINT.md        # System architecture & Rust learning roadmap
│   ├── MVP.md              # v0.1.0 scope & phased milestones
│   └── PRD.md              # Product Requirements Document
└── task.md                 # Step-by-step implementation checklist
```

---

## Documentation

- [Architecture Blueprint](./docs/BLUEPRINT.md)
- [MVP Scope & Roadmap](./docs/MVP.md)
- [Product Requirements Document (PRD)](./docs/PRD.md)
- [Implementation Task Checklist](./task.md)
- [Contributing Guide](./CONTRIBUTING.md)
- [Security Policy](./SECURITY.md)

---

## Contributing

Contributions of all kinds are welcome—from Rust core improvements and UI polish to adding new vendor cancellation playbooks in `registry/vendors/*.yaml`.

Please read [CONTRIBUTING.md](./CONTRIBUTING.md) and our [Code of Conduct](./CODE_OF_CONDUCT.md) before opening a Pull Request.

---

## License

SubsSlayer is licensed under the [Apache License 2.0](./LICENSE). See [NOTICE](./NOTICE) for attribution details.
