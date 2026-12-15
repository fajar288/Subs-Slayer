# SubsSlayer — Implementation Task Checklist

> **References:** [BLUEPRINT.md](./docs/BLUEPRINT.md) | [MVP.md](./docs/MVP.md) | [PRD.md](./docs/PRD.md)  
> **License:** Apache-2.0

---

## Phase 0: Open-Source Foundation & Repo Setup
- [x] Initialize Git repository (`main`) and link remote `origin` (`https://github.com/fajar288/Subs-Slayer.git`)
- [x] Create architecture & product documentation (`docs/BLUEPRINT.md`, `docs/MVP.md`, `docs/PRD.md`)
- [x] Add `LICENSE` (Apache-2.0), `NOTICE`, `.gitignore`, `deny.toml` (`cargo-deny`)
- [x] Add `README.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`
- [x] Add `.github/ISSUE_TEMPLATE/` and `.github/PULL_REQUEST_TEMPLATE.md`
- [x] Create initial commit locally
- [x] Push foundation docs to `origin main`
- [x] Design & finalize official SubsSlayer logo (`docs/logo/logo-8-recurring-infinity.svg` + `docs/logo/readme-banner.svg`) and hero `README.md`

---

## Phase 1: Monorepo Scaffolding, Rust Core Domain & Community Registry
- [x] Initialize root Rust workspace (`Cargo.toml`) and `pnpm-workspace.yaml`
- [x] Scaffold `crates/subsslayer-core` library crate
- [x] Define core domain models (`Subscription`, `Transaction`, `Source`, `VendorPlaybook`, `AlertRule`, `Money` with integer `amount_minor` + currency)
- [x] Implement typed error hierarchy with `thiserror`
- [x] Define JSON Schema `registry/schemas/vendor.schema.json` for vendor playbooks
- [x] Seed 30–50 initial global vendor playbooks in `registry/vendors/*.yaml` (Adobe, Netflix, Spotify, OpenAI, Anthropic, Amazon Prime, Apple, Microsoft 365, Notion, Figma, Canva, etc.)
- [x] Implement YAML Playbook Loader + validation tests in `subsslayer-core`
- [x] Implement local storage layer (`rusqlite` + `bundled-sqlcipher`) with schema migrations and SHA-256 transaction deduplication
- [x] Integrate OS Keychain (`keyring` crate) to generate, store, and retrieve the SQLCipher database encryption key and IMAP secrets

---

## Phase 2: Data Ingestion & Detection Engine (`crates/subsslayer-core`)
- [x] **CSV / OFX Bank Importer:**
  - [x] Implement `BankParser` trait for modular parsers
  - [x] Build flexible CSV parser (`csv` crate) with custom column mapping & saved bank profiles
  - [x] Support global date formats (`YYYY-MM-DD`, `DD/MM/YYYY`, `MM/DD/YYYY`) and decimal separators (`.` vs `,`)
  - [x] Add OFX/QFX basic transaction parser
- [x] **Email Receipt & Free Trial Scanner (Read-Only):**
  - [x] Build local `.eml` and `.mbox` parser using `mail-parser`
  - [x] Build TLS `async-imap` client using read-only mailbox selection (`EXAMINE`) and `BODY.PEEK[]` (never alters unread flags)
  - [x] Add targeted IMAP search filters (`trial`, `receipt`, `invoice`, `renewal`, `subscription`) and structured extraction for vendor, amount, currency, and next billing/trial-end date
- [x] **Normalization & Detection Engine:**
  - [x] Build merchant text cleaner + `billing_descriptors` matcher (`strsim` Jaro-Winkler / Levenshtein + exact prefix)
  - [x] Implement interval clustering detector (weekly, monthly, quarterly, annual with weekend/holiday drift tolerance)
  - [x] Implement **Price-Creep Detector** (flag `> 3%` price increases against historical cycle average)
  - [x] Implement **Overlap / Duplicate Category Detector** (e.g., multiple active `cloud-storage` or `ai-assistant` plans)
- [x] **Alerts & Calendar:**
  - [x] Implement renewal & trial-end alert scheduler (customizable H-3 / H-1 rules)
  - [x] Implement `.ics` calendar file generator for 1-click calendar export
- [x] Write comprehensive unit & integration tests with **synthetic** CSV/EML fixtures (`cargo test`, `cargo clippy`, `cargo deny check`)

---

## Phase 3: Tauri v2 Desktop App (`apps/desktop`)

### 3.1 Tauri Rust Shell & IPC Bridge
- [x] Scaffold Tauri v2 desktop app (`apps/desktop`) with React 19 + TypeScript + Vite + Tailwind CSS + shadcn/ui
- [x] Expose `subsslayer-core` workflows via `#[tauri::command]` IPC handlers (onboarding, import CSV, scan IMAP/EML, CRUD subscriptions, query playbooks, generate `.ics`, update currency rates)
- [x] Implement native desktop notifications and system tray background check for upcoming trial expirations
- [x] Implement **Local Pairing Bridge** (`127.0.0.1` authenticated HTTP/WebSocket server with per-install pairing token) for Browser Extension communication

### 3.2 Frontend UI/UX Implementation & Quality Pipeline (Sequential 2-Skill Workflow)

> **CRITICAL WORKFLOW RULE FOR ALL FRONTEND WORK:**  
> Frontend implementation **MUST** execute in two distinct, sequential stages using the two specified skills:
> 1. **Stage A — `ui-ux-pro-max` (Design & Build First)**
> 2. **Stage B — `antislop` (Audit, Review & Clean Up Second)**

#### Stage A: Build Desktop UI (`DESIGN.md` + React/Tauri)
- [x] Establish cohesive visual direction (`apps/desktop/DESIGN.md`: Ruby Red `#9E1118` + Obsidian Dark primary + Alabaster Light toggle, typography, spacing, elevation, data visualization craft) tailored to a trustworthy, privacy-first personal finance & anti-dark-pattern tool
- [x] Build **Onboarding & Vault Unlock Flow** (base currency selection, OS keychain setup, zero-cloud privacy explanation)
- [x] Build **Main Dashboard** (Monthly/Annual burn summary, Upcoming Renewals timeline, Price-Creep & Overlap alerts, Zombie score filters, multi-currency breakdown chart)
- [x] Build **Import Wizard** (CSV drag-and-drop visual column mapper + saved profiles, Email IMAP setup / `.eml`/`.mbox` dropzone, review & confirm detected subscriptions)
- [x] Build **Slay Playbook Drawer** (vendor difficulty badge, dark pattern warnings, direct cancellation URL button, interactive cancellation checklist, copyable legal cancellation email template)
- [x] Build **Privacy-Safe Shareable "Slay Card" Modal** (`html-to-image` PNG export showing total slayed count & annual savings without exposing merchant names or sensitive data)
- [x] Build **Settings & Extension Pairing Screen** (notification lead times, i18n language switcher, extension pairing token/QR/copy, local backup/export)

#### Stage B: Audit, Review & Polish Desktop UI with `antislop` (Run AFTER Stage A Completes)
- [x] Activate **`antislop`** (Mode: **AFTER** / Audit) to inspect **all** frontend components, layouts, copywriting, accessibility, and states
- [x] Generate full numbered audit review report in `anti-slop/audit-001-2026-12-11.md` covering:
  - **Hard Gates:** WCAG AA contrast (`4.5:1` / `3:1`) across light & dark themes, keyboard navigation & visible focus rings, `Empty` / `Loading` / `Error` UI states on every view, no non-functional controls, no fabricated numbers/claims, no em-dash (`—`) slop in UI copy, mobile/narrow-window responsiveness (≥ 44px touch/click targets, zero horizontal overflow)
  - **Purpose-Gates & Quality Locks:** Verify every visual choice (badges, shadows, animations, icons, spacing, typography) serves clear hierarchy rather than generic AI templates
- [x] Review audit findings with user, approve remediation items, and execute cleanup/refactoring across all flagged files
- [x] Run `antislop` Delivery Gate verification across interactive controls, theme modes, and breakpoints; log follow-up report in `anti-slop/audit-002-2026-12-11.md`

---

## Phase 4: Browser Extension (`apps/extension` — WXT Manifest V3)

### 4.1 Extension Core Logic
- [x] Scaffold `apps/extension` using **WXT** (`wxt.config.ts`, React + TypeScript + Tailwind CSS) targeting Chrome, Firefox, and Edge
- [x] Implement background worker to cache/sync `registry/vendors` metadata locally (zero browsing-history transmission)
- [x] Implement checkout / free-trial page detector (URL patterns, domain match, trial keyword heuristics)
- [x] Implement secure pairing client to `127.0.0.1` Tauri Local Bridge + offline queue in `browser.storage.local` when desktop app is closed

### 4.2 Extension UI (`ui-ux-pro-max` → `antislop`)
- [x] **Stage A (`ui-ux-pro-max`):** Design and build the **Extension Popup UI** (connection status, 1-click "Track Trial in SubsSlayer" form, pending sync queue) and **Shadow DOM Dark-Pattern Warning Banner** (non-intrusive checkout warning)
- [x] **Stage B (`antislop`):** Run `antislop` audit on both the Popup UI and Shadow DOM injected banner (contrast over arbitrary host sites, keyboard Escape dismissal, zero layout shift, crisp non-hype copywriting), publish audit review, and clean up findings

---

## Phase 5: Testing, CI/CD & `v0.1.0` Public Launch
- [x] Configure `.github/workflows/ci.yml`:
  - `cargo test --workspace`
  - `cargo clippy --all-targets -- -D warnings`
  - `cargo deny check`
  - JSON Schema validation for all `registry/vendors/*.yaml` (`scripts/validate-playbooks.mjs`)
  - Frontend & Extension `pnpm test`, `pnpm typecheck`, `pnpm lint`, and Playwright E2E (`e2e/`)
- [x] Configure `.github/workflows/release.yml` for cross-platform builds (Windows `.msi`/`.exe`, macOS `.dmg`, Linux `.AppImage`/`.deb`) and Browser Extension `.zip` artifacts
- [x] Record < 20-second demo GIF and update `README.md` with real screenshots (`docs/screenshots/demo.gif` 16s + `docs/screenshots/*.png` embedded in `README.md`)
- [x] Create 10–15 `good first issue` vendor playbook tickets to welcome global contributors (15 tickets published on GitHub `#16`–`#30` via `scripts/create-good-first-issues.ps1`)
- [ ] Tag `v0.1.0` and launch on GitHub, Show HN, Reddit (`r/opensource`, `r/privacy`, `r/rust`), and Product Hunt (`v0.1.0` git tag pushed to trigger `.github/workflows/release.yml`; Show HN / Reddit / Product Hunt social posts pending manual publish)

### 5.1 Security Hardening & Vulnerability Remediation (Bug-Hunter Audit)

> **Catatan Audit:** Hasil audit *white-box* menyeluruh di `crates/subsslayer-core`, `apps/desktop`, `apps/extension`, dan `.github/workflows/`. Item bertanda **[Mandatory]** wajib diperbaiki sebelum rilis publik `v0.1.0` penuh; item **[Hardening]** dapat menyusul di maintenance track.

- **WebView CSP & IPC Filesystem Boundary (`apps/desktop`):**
  - [x] **[Mandatory / High]** Aktifkan CSP WebView ketat di `apps/desktop/src-tauri/tauri.conf.json` (ganti `"csp": null` dengan mis. `default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'`)
  - [x] **[Mandatory / High]** Perketat command baca/tulis file di `apps/desktop/src-tauri/src/commands.rs` (`write_binary_file`, `export_vault_backup_json`, `export_ics_calendar`, `inspect_csv_file_headers`, `import_csv_transactions`, `import_ofx_transactions`, `scan_local_email_file`, `sync_playbooks_from_dir`): validasi canonical path, allowlist ekstensi (`.csv`, `.ofx`, `.qfx`, `.eml`, `.mbox`, `.ics`, `.json`, `.png`), dan batas ukuran file maksimum sebelum `fs::read` / `fs::write` (mencegah arbitrary file read/write & OOM jika WebView terkompromi)
  - [x] **[Hardening / Low]** Tambahkan opsi enkripsi passphrase (atau peringatan plaintext eksplisit) untuk ekspor `export_vault_backup_json` serta logging error saat `keychain.get_or_create_pairing_token()` gagal di `apps/desktop/src-tauri/src/lib.rs`
- **Local Pairing Bridge (`apps/desktop/src-tauri/src/bridge.rs`):**
  - [x] **[Mandatory / High]** Ganti `CorsLayer::new().allow_origin(Any)` di `build_bridge_router` menjadi origin allowlist ketat (skema ekstensi `chrome-extension://` / `moz-extension://`) dan terapkan validasi header `Origin` pada `ws_handler` WebSocket handshake
  - [x] **[Mandatory / Medium]** Validasi `TrackTrialRequest.checkout_url` (harus `http://`/`https://` atau `None`) serta batasi panjang field teks (`display_name`, `notes`, `checkout_url`) dan rate-limit / body-limit pada endpoint bridge
  - [x] **[Hardening / Medium]** Pindahkan otentikasi WebSocket `/v1/ws` dari query string `?token=...` ke subprotocol/first-frame auth agar pairing token tidak pernah muncul di URL
- **Browser Extension Privilege Separation & Safe URLs (`apps/extension` & Desktop UI):**
  - [x] **[Mandatory / Medium]** Validasi `sender.id === browser.runtime.id` dan tolak pesan istimewa (`SAVE_PAIRING_CONFIG`, `CLEAR_PAIRING_CONFIG`, `FLUSH_QUEUE`, `REMOVE_QUEUED_TRIAL`, `SYNC_VENDORS`, `GET_STATUS_SNAPSHOT`) yang dikirim dari `sender.tab` (content script di `http://*/*` / `https://*/*`) pada `apps/extension/entrypoints/background.ts`
  - [x] **[Mandatory / Medium]** Terapkan helper `isSafeHttpUrl` (`http:`/`https:` saja, tolak `javascript:`/`data:`) secara konsisten di `apps/desktop/src/components/SlayPlaybookDrawer.tsx` (`direct_url`) dan `apps/extension/src/popup/TrackTrialForm.tsx` (menyamai `dark-pattern-banner.ts`)
- **Core Parsers, IMAP & `.ics` Export (`crates/subsslayer-core`):**
  - [x] **[Mandatory / Medium]** Sanitasi `URL:` di `crates/subsslayer-core/src/alerts/ics.rs` (`append_event`) dari karakter kontrol `\r`/`\n` serta verifikasi skema `http://`/`https://` untuk mencegah `.ics` property injection
  - [x] **[Mandatory / Medium]** Tambahkan `tokio::time::timeout` pada koneksi TCP/TLS/IMAP, sanitasi `config.mailbox` dari control characters, dan batas ukuran payload `BODY.PEEK[]` / `.mbox` di `crates/subsslayer-core/src/ingestion/imap.rs` dan `email.rs`
  - [x] **[Hardening / Low]** Pada `update_currency_rates_online` (`commands.rs`), atur `reqwest::redirect::Policy::none()` agar request kurs ke `api.frankfurter.app` tidak mengikuti redirect ke host lain
- **Supply Chain & CI/CD Hygiene (`.github/workflows/` & `package.json`):**
  - [x] **[Hardening / Low]** Upgrade `vitest` (`>=4.1.12`) di `apps/desktop` & `apps/extension` untuk membersihkan 5 dev-only advisories (`tinypool` & `@vitest/mocker`)
  - [x] **[Hardening / Low]** Tambahkan `permissions: contents: read` di top-level `.github/workflows/ci.yml`, `persist-credentials: false` pada `actions/checkout@v4`, commit-SHA pinning untuk third-party actions di `ci.yml` & `release.yml`, dan `.github/dependabot.yml`
  - [ ] **[Hardening / Low]** Tambahkan code-signing secrets (Windows/macOS) di `.github/workflows/release.yml` untuk rilis mendatang (ditunda hingga signing secrets tersedia)

---

## Phase 6: AI Agent Integration (External Skill & Local MCP Server — `v0.2.0+` / Optional Track)

> **Arsitektur Hybrid:** **External Skill** (`npx skills add`) berperan sebagai *orchestration & playbook layer* lintas AI agent, sedangkan **Local MCP Server** (`subsslayer-mcp` via `stdio`) berperan sebagai *execution & encrypted vault layer* yang berjalan 100% lokal di atas `subsslayer-core`.

### 6.1 External Agent Skill (`skills/subsslayer` — `npx skills add`)
- [x] Create `skills/subsslayer/SKILL.md` following the open Agent Skills spec (valid YAML `name` + `description` for progressive disclosure, cancellation & audit workflows, and strict zero-cloud/PII privacy rules)
- [x] Add `skills/subsslayer/references/` summarizing `registry/schemas/vendor.schema.json` and vendor playbook lookup patterns (`registry/vendors/*.yaml`) so agents can guide cancellations and flag dark patterns even without vault access
- [x] Add optional `skills/subsslayer/scripts/` helper for local read-only YAML playbook search/validation without leaking sensitive files
- [x] Verify installation & discovery via `npx skills add` (`--list` dry-check on local repo; remote `fajar288/Subs-Slayer` verifiable once pushed) across multiple agents (Antigravity, Claude Code, Cursor, Codex, Windsurf, OpenCode) and document usage in `README.md`

### 6.2 Local Headless MCP Server (`crates/subsslayer-mcp`)
- [x] Scaffold `crates/subsslayer-mcp` binary crate in root `Cargo.toml` workspace depending on `subsslayer-core` (zero Tauri/UI dependencies; depends on Phase 2 completion for full ingestion/detection tools)
- [x] Implement MCP protocol over **`stdio`** (JSON-RPC 2.0 via `stdin`/`stdout`, with all diagnostics/logs strictly routed to `stderr`)
- [x] Expose read-only **MCP Resources** (`subsslayer://playbooks`, `subsslayer://playbooks/{vendor_id}`, `subsslayer://subscriptions/summary`)
- [x] Implement **MCP Tools** with proper MCP Tool Annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`):
  - [x] Playbooks: `search_playbooks`, `get_cancellation_guide`
  - [x] Vault & Detection: `list_subscriptions`, `get_upcoming_renewals`, `detect_price_creep`, `detect_overlaps`
  - [x] Ingestion & Export: `import_bank_file` (CSV/OFX/EML local path), `export_ics_calendar`
- [x] Enforce **Privacy & Vault Safety Guardrails**:
  - [x] Never expose SQLCipher keys or IMAP credentials from OS Keychain (`keyring`) to LLM context
  - [x] Redact/mask card numbers, account IDs, and raw PII from transaction descriptors before returning tool outputs
  - [x] Handle SQLite/SQLCipher busy timeout / locking safely when running alongside `apps/desktop`

### 6.3 Terminal Distribution & Multi-Agent Packaging (`npx` / Prebuilt Binaries)
- [x] Add lightweight Node.js CLI wrapper package (e.g., `packages/mcp-wrapper` published as `@subsslayer/mcp`) so users can launch via `npx -y @subsslayer/mcp` without a Rust toolchain
- [x] Extend `.github/workflows/release.yml` to build and publish `subsslayer-mcp` binaries for `win32-x64`, `darwin-arm64`, `darwin-x64`, and `linux-x64`
- [x] Document copy-paste `mcp_config.json` / `.mcp.json` setup snippets for Claude Desktop/Code, Cursor, Antigravity, and VS Code in `README.md`

