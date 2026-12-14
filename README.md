<p align="center">
  <img src="./docs/logo/readme-banner.svg" alt="SubsSlayer: Local-First Subscription and Dark-Pattern Slayer" width="100%" />
</p>

<p align="center">
  <strong>Detect forgotten subscriptions, hidden free trials, and silent price hikes without your financial data ever leaving your device.</strong>
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-8B0000?style=flat-square" alt="License: Apache-2.0" /></a>
  <a href="./.github/workflows/ci.yml"><img src="https://github.com/fajar288/Subs-Slayer/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="./docs/BLUEPRINT.md"><img src="https://img.shields.io/badge/Core-Rust-000000?style=flat-square&logo=rust&logoColor=white" alt="Core: Rust" /></a>
  <a href="./docs/BLUEPRINT.md"><img src="https://img.shields.io/badge/Desktop-Tauri%20v2-24C8DB?style=flat-square&logo=tauri&logoColor=white" alt="Desktop: Tauri v2" /></a>
  <a href="./docs/BLUEPRINT.md"><img src="https://img.shields.io/badge/UI-React%20%2B%20TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="UI: React + TypeScript" /></a>
  <a href="./docs/BLUEPRINT.md"><img src="https://img.shields.io/badge/Extension-WXT%20MV3-16A34A?style=flat-square" alt="Extension: WXT MV3" /></a>
  <a href="./docs/GOOD_FIRST_ISSUES.md"><img src="https://img.shields.io/badge/PRs-Welcome-DC2626?style=flat-square" alt="PRs Welcome" /></a>
</p>

<p align="center">
  <a href="./docs/BLUEPRINT.md">Architecture Blueprint</a> ·
  <a href="./docs/MVP.md">MVP Roadmap</a> ·
  <a href="./docs/PRD.md">PRD</a> ·
  <a href="./task.md">Task Checklist</a> ·
  <a href="./docs/GOOD_FIRST_ISSUES.md">Good First Issues</a> ·
  <a href="./CONTRIBUTING.md">Contribute</a>
</p>

---

> **Project Status:** Core Rust engine (`subsslayer-core`), Tauri v2 desktop app, WXT MV3 browser extension, 38 community vendor playbooks, and CI/E2E pipelines are implemented on `main` ahead of the `v0.1.0` tag.

## Why SubsSlayer?

Most subscription trackers require handing over your bank login credentials or full inbox access to a closed-source cloud SaaS. **SubsSlayer** takes the opposite approach: **Privacy-by-Architecture**.

- **100% Local-First & Encrypted:** All parsing, recurring detection, and storage happen locally inside an encrypted SQLite database (`SQLCipher`), with encryption keys and credentials protected by your OS Keychain (`keyring`).
- **Bank Exports & Read-Only Email Scanning:** Import bank statements (`CSV`, `OFX`, `QFX`) from any country, or scan receipt and trial emails locally via `.eml`/`.mbox` or read-only IMAP (`BODY.PEEK` - never alters unread flags).
- **Community Cancellation Playbooks ("Cancel-as-Code"):** Open YAML database (38 services included) mapping cryptic bank billing descriptors (`ADOBE *800-833`, `AMZN*Mktp`) to real services, direct cancellation links, and known vendor *dark patterns*.
- **Browser Extension Companion:** Real-time Shadow DOM warnings on checkout and free-trial pages when a vendor has known cancellation traps, plus 1-click trial tracking into your desktop vault via `127.0.0.1`.
- **Price-Creep & Overlap Detection:** Catch silent subscription price hikes (`> 3%`) and duplicate category spend across global currencies.
- **Privacy-Safe Slay Cards:** Export shareable PNG summaries showing how many subscriptions you slayed and annual savings without exposing merchant names or personal banking details.

---

## Screenshots & Demo

> **Demo GIF (`< 20s` native walkthrough):** Place `docs/screenshots/demo.gif` here once recorded from `pnpm --filter @subsslayer/desktop tauri dev` (flow: Drop CSV / Scan Email -> Inspect Detected Subscriptions -> Open Slay Playbook -> Export Slay Card).

### Desktop Dashboard (Obsidian Ruby Dark Mode)
![SubsSlayer Desktop Dashboard](./docs/screenshots/dashboard-dark.png)

### Slay Playbook Drawer & Privacy-Safe Slay Card
<table>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/playbook-drawer.png" alt="Slay Playbook Drawer showing dark pattern warnings and cancellation checklist" />
    </td>
    <td width="50%">
      <img src="./docs/screenshots/slay-card.png" alt="Privacy-Safe Slay Card modal showing annual savings without vendor names" />
    </td>
  </tr>
</table>

### Browser Extension Dark-Pattern Guard (Shadow DOM)
![SubsSlayer Browser Extension Shadow DOM warning banner on a checkout page](./docs/screenshots/extension-guard.png)

---

## Tech Stack

- **Desktop App:** [Tauri v2](https://v2.tauri.app/) + **Rust** core (`crates/subsslayer-core`)
- **Desktop UI:** React 19, TypeScript, Vite, Tailwind CSS, shadcn/ui
- **Browser Extension:** [WXT](https://wxt.dev/) (Manifest V3 for Chrome, Firefox, Edge)
- **Database & Secrets:** SQLite + SQLCipher (`rusqlite`) + OS Keychain (`keyring`)
- **Email & Data Ingestion:** `async-imap`, `mail-parser`, `csv`
- **Community Registry:** Declarative YAML playbooks validated against [JSON Schema](./registry/schemas/vendor.schema.json)
- **Testing & CI:** `cargo test`, `cargo clippy`, `cargo-deny`, Vitest, Playwright E2E, GitHub Actions

---

## Project Structure

```text
Subs-Slayer/
├── .github/workflows/      # CI checks (ci.yml) & cross-platform release builds (release.yml)
├── crates/
│   ├── subsslayer-core/    # Pure Rust parsing, detection, playbook & storage engine
│   └── subsslayer-mcp/     # Local headless MCP server (JSON-RPC 2.0 over stdio)
├── apps/
│   ├── desktop/            # Tauri v2 desktop shell + React/TypeScript UI
│   └── extension/          # WXT Manifest V3 browser extension
├── packages/
│   └── mcp-wrapper/        # Zero-dep @subsslayer/mcp CLI launcher (npx -y @subsslayer/mcp)
├── e2e/                    # Playwright E2E suite (desktop UI + MV3 extension)
├── registry/
│   ├── schemas/            # JSON Schema for vendor playbooks
│   └── vendors/            # Community-maintained cancellation playbooks (*.yaml)
├── skills/
│   └── subsslayer/         # External AI Agent Skill (npx skills add)
├── scripts/                # Schema, skill & good-first-issue helpers
├── docs/
│   ├── logo/               # Official SubsSlayer vector branding
│   ├── screenshots/        # UI screenshots for documentation
│   ├── BLUEPRINT.md        # System architecture & Rust learning roadmap
│   ├── GOOD_FIRST_ISSUES.md# Curated vendor playbook backlog for contributors
│   ├── MVP.md              # v0.1.0 scope & phased milestones
│   └── PRD.md              # Product Requirements Document
└── task.md                 # Step-by-step implementation checklist
```

---

## Local Development & Verification

### Prerequisites
- Rust `1.89+` (with `clippy` and `cargo-deny`)
- Node.js `22+` and `pnpm`
- Platform Tauri v2 prerequisites (WebView2 + MSVC Build Tools on Windows; Xcode CLT on macOS; `libwebkit2gtk-4.1-dev` + `libayatana-appindicator3-dev` on Ubuntu/Debian)

### Install & Run
```bash
pnpm install

# Run the Tauri desktop app in development mode
pnpm --filter @subsslayer/desktop tauri dev

# Build the browser extension (Chrome MV3, Firefox, Edge)
pnpm run extension:build
pnpm run extension:build:firefox
pnpm run extension:build:edge
```

### Run Local Test & Audit Suite
```bash
# 1. Validate all 38 community YAML playbooks, External Agent Skill, and MCP wrapper
pnpm run validate:playbooks
pnpm run validate:skill
pnpm run mcp:check && pnpm run mcp:test

# 2. Frontend & Extension typecheck, lint, unit tests, and Playwright E2E
pnpm run desktop:typecheck && pnpm run desktop:lint && pnpm run desktop:test
pnpm run extension:typecheck && pnpm run extension:lint && pnpm run extension:test
pnpm run test:e2e

# 3. Rust core & Tauri shell tests, strict Clippy, and Apache-2.0 license audit
pnpm run desktop:build
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo deny check
```

---

## AI Agent Integration (External Skill)

Use the **SubsSlayer Agent Skill** directly inside AI coding & productivity agents (**Antigravity**, **Claude Code**, **Cursor**, **Codex**, **Windsurf**, and **OpenCode**) to identify cryptic billing descriptors, surface dark-pattern warnings, follow step-by-step cancellation checklists, or author and validate new `registry/vendors/*.yaml` playbooks — even without opening the desktop vault.

### Install via `npx skills`

```bash
npx skills add fajar288/Subs-Slayer
```

To inspect available skills before installing:

```bash
npx skills add fajar288/Subs-Slayer --list
```

### Offline Playbook Lookup & YAML Validation

The skill bundles a zero-dependency, strictly read-only helper script (`skills/subsslayer/scripts/lookup-playbook.mjs`) backed by `skills/subsslayer/references/`:

```bash
# Identify a cryptic bank statement descriptor
node skills/subsslayer/scripts/lookup-playbook.mjs --query "ADOBE *800-833"

# Fetch a full cancellation playbook by vendor slug
node skills/subsslayer/scripts/lookup-playbook.mjs --id nytimes

# Validate a newly authored vendor YAML playbook locally
node skills/subsslayer/scripts/lookup-playbook.mjs --validate-file registry/vendors/netflix.yaml
```

> **Privacy Guardrail:** The skill enforces strict zero-cloud and zero-PII rules: never paste raw card numbers, bank credentials, IMAP passwords, or `vault.db` secrets into an AI prompt.

---

## Local MCP Server (`npx -y @subsslayer/mcp`)

SubsSlayer includes a 100% local headless **Model Context Protocol (MCP)** server ([crates/subsslayer-mcp](./crates/subsslayer-mcp)) over `stdio` backed directly by `subsslayer-core` and your encrypted SQLCipher vault, plus a zero-dependency launcher ([packages/mcp-wrapper](./packages/mcp-wrapper)) so AI clients can run it via `npx` without a Rust toolchain.

### Exposed MCP Capabilities

- **Read-Only Resources:**
  - `subsslayer://playbooks` — Catalog of community vendor cancellation playbooks & dark-pattern metadata
  - `subsslayer://playbooks/{vendor_id}` — Full step-by-step cancellation checklist & email template for a vendor
  - `subsslayer://subscriptions/summary` — Redacted active/trial/slayed counts, annualized currency totals, and upcoming 14-day renewals
- **Tools (with MCP Tool Annotations):**
  - Playbooks (`readOnlyHint`): `search_playbooks`, `get_cancellation_guide`
  - Vault & Detection (`readOnlyHint`): `list_subscriptions`, `get_upcoming_renewals`, `detect_price_creep`, `detect_overlaps`
  - Ingestion & Export (`idempotentHint`): `import_bank_file` (local `.csv`/`.ofx`/`.qfx`/`.eml`/`.mbox` with `dry_run` support), `export_ics_calendar`
- **Privacy & Safety Guardrails:** SQLCipher keys and IMAP credentials stay strictly in your OS Keychain (`keyring`), card/IBAN/account/email PII is redacted before tool outputs are returned, and SQLite WAL + `busy_timeout` (5000 ms) allow safe concurrent access alongside SubsSlayer Desktop.

### Client Setup Snippets

#### Claude Desktop (`claude_desktop_config.json`) & Antigravity (`mcp_config.json`)

```json
{
  "mcpServers": {
    "subsslayer": {
      "command": "npx",
      "args": ["-y", "@subsslayer/mcp"]
    }
  }
}
```

#### Claude Code (`.mcp.json` in project root)

```json
{
  "mcpServers": {
    "subsslayer": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@subsslayer/mcp"]
    }
  }
}
```

#### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "subsslayer": {
      "command": "npx",
      "args": ["-y", "@subsslayer/mcp"]
    }
  }
}
```

#### VS Code (`.vscode/mcp.json`)

```json
{
  "servers": {
    "subsslayer": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@subsslayer/mcp"]
    }
  }
}
```

> **Optional Overrides:** Pass `["-y", "@subsslayer/mcp", "--db", "/path/to/vault.db", "--playbooks", "/path/to/registry/vendors"]` or set `SUBSSLAYER_DB_PATH` / `SUBSSLAYER_PLAYBOOKS_DIR` / `SUBSSLAYER_MCP_BIN` in the server's `env` block. If building from source instead of `npx`, set `"command": "cargo"` with `"args": ["run", "--quiet", "--release", "-p", "subsslayer-mcp"]`.

---

## Documentation

- [Architecture Blueprint](./docs/BLUEPRINT.md)
- [MVP Scope & Roadmap](./docs/MVP.md)
- [Product Requirements Document (PRD)](./docs/PRD.md)
- [Implementation Task Checklist](./task.md)
- [Good First Issues (Vendor Playbooks)](./docs/GOOD_FIRST_ISSUES.md)
- [Contributing Guide](./CONTRIBUTING.md)
- [Security Policy](./SECURITY.md)

---

## Contributing

Contributions of all kinds are welcome, from Rust core improvements and UI craft to adding new vendor cancellation playbooks in `registry/vendors/*.yaml` (no coding required).

Check out [Good First Issues](./docs/GOOD_FIRST_ISSUES.md) for 15 high-demand vendor playbooks ready to claim, and please read [CONTRIBUTING.md](./CONTRIBUTING.md) and our [Code of Conduct](./CODE_OF_CONDUCT.md) before opening a Pull Request.

---

## License

SubsSlayer is licensed under the [Apache License 2.0](./LICENSE). See [NOTICE](./NOTICE) for attribution details.
