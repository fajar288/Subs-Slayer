<p align="center">
  <img src="./docs/logo/readme-banner.svg" alt="SubsSlayer — Local-First Subscription & Dark-Pattern Slayer" width="100%" />
</p>

<p align="center">
  <strong>Detect forgotten subscriptions, hidden free trials, and silent price hikes - without your financial data ever leaving your device.</strong>
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-8B0000?style=flat-square" alt="License: Apache-2.0" /></a>
  <a href="./docs/BLUEPRINT.md"><img src="https://img.shields.io/badge/Core-Rust-000000?style=flat-square&logo=rust&logoColor=white" alt="Core: Rust" /></a>
  <a href="./docs/BLUEPRINT.md"><img src="https://img.shields.io/badge/Desktop-Tauri%20v2-24C8DB?style=flat-square&logo=tauri&logoColor=white" alt="Desktop: Tauri v2" /></a>
  <a href="./docs/BLUEPRINT.md"><img src="https://img.shields.io/badge/UI-React%20%2B%20TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="UI: React + TypeScript" /></a>
  <a href="./docs/BLUEPRINT.md"><img src="https://img.shields.io/badge/Extension-WXT%20MV3-16A34A?style=flat-square" alt="Extension: WXT MV3" /></a>
  <a href="./CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-Welcome-DC2626?style=flat-square" alt="PRs Welcome" /></a>
</p>

<p align="center">
  <a href="./docs/BLUEPRINT.md">Architecture Blueprint</a> ·
  <a href="./docs/MVP.md">MVP Roadmap</a> ·
  <a href="./docs/PRD.md">PRD</a> ·
  <a href="./task.md">Task Checklist</a> ·
  <a href="./CONTRIBUTING.md">Contribute</a>
</p>

---

> **Project Status:** Architecture, PRD, branding, and open-source governance are complete. Implementation begins in [Phase 1](./task.md#phase-1-monorepo-scaffolding-rust-core-domain--community-registry).

## Why SubsSlayer?

Most subscription trackers require handing over your bank login credentials or full inbox access to a closed-source cloud SaaS. **SubsSlayer** takes the opposite approach: **Privacy-by-Architecture**.

- **100% Local-First & Encrypted:** All parsing, recurring detection, and storage happen locally inside an encrypted SQLite database (`SQLCipher`), with encryption keys and credentials protected by your OS Keychain (`keyring`).
- **Bank Exports & Read-Only Email Scanning:** Import bank statements (`CSV`, `OFX`, `QFX`) from any country, or scan receipt and trial emails locally via `.eml`/`.mbox` or read-only IMAP (`BODY.PEEK` - never alters unread flags).
- **Community Cancellation Playbooks ("Cancel-as-Code"):** Open YAML database mapping cryptic bank billing descriptors (`ADOBE *800-833`, `AMZN*Mktp`) to real services, direct cancellation links, and known vendor *dark patterns*.
- **Browser Extension Companion:** Real-time warnings on checkout and free-trial pages when a vendor has known cancellation traps, plus 1-click trial tracking into your desktop vault.
- **Price-Creep & Overlap Detection:** Catch silent subscription price hikes and duplicate category spend across global currencies.
- **Privacy-Safe Slay Cards:** Export shareable PNG summaries showing how much you saved without exposing merchant names or personal banking details.

---

## Tech Stack

- **Desktop App:** [Tauri v2](https://v2.tauri.app/) + **Rust** core (`crates/subsslayer-core`)
- **Desktop UI:** React 19, TypeScript, Vite, Tailwind CSS, shadcn/ui
- **Browser Extension:** [WXT](https://wxt.dev/) (Manifest V3 for Chrome, Firefox, Edge)
- **Database & Secrets:** SQLite + SQLCipher (`rusqlite`) + OS Keychain (`keyring`)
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
│   ├── logo/               # Official SubsSlayer vector branding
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

Contributions of all kinds are welcome - from Rust core improvements and UI craft to adding new vendor cancellation playbooks in `registry/vendors/*.yaml` (no coding required!).

Please read [CONTRIBUTING.md](./CONTRIBUTING.md) and our [Code of Conduct](./CODE_OF_CONDUCT.md) before opening a Pull Request.

---

## License

SubsSlayer is licensed under the [Apache License 2.0](./LICENSE). See [NOTICE](./NOTICE) for attribution details.
