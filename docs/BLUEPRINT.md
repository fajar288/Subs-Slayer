# SubsSlayer — Architecture & Technical Blueprint

> **Repository:** `https://github.com/fajar288/Subs-Slayer`  
> **License:** Apache-2.0  
> **Architecture Model:** Local-First Desktop App (Tauri v2 + Rust Core) + Companion Browser Extension (WXT MV3) + Community Vendor Registry

---

## 1. Visi Arsitektur & Prinsip Desain

SubsSlayer dibangun dengan prinsip **Privacy-by-Architecture**:
1. **Zero Cloud Dependency by Default:** Seluruh pemrosesan mutasi bank, scanning email, dan penyimpanan database terjadi 100% di perangkat pengguna.
2. **Rust-First Core Logic:** Semua *business logic* (parsing, normalisasi merchant, deteksi pola berulang, IMAP client, enkripsi database) berada di crate Rust murni (`subsslayer-core`) yang terpisah dari UI. Ini menjaga performa tinggi sekaligus menjadi jalur belajar Rust yang terstruktur.
3. **Data-Driven Community Registry:** Pengetahuan tentang cara membatalkan layanan dan *dark pattern* vendor disimpan sebagai file deklaratif `YAML` di repo GitHub, terpisah dari kode program, sehingga mudah dikontribusikan oleh siapa saja melalui Pull Request.

---

## 2. Tech Stack Terpilih

| Layer | Teknologi | Alasan Pemilihan |
| :--- | :--- | :--- |
| **Desktop Shell** | **Tauri v2** | Installer sangat ringan (~5–15 MB), memori jauh lebih hemat dibanding Electron, keamanan IPC ketat, backend native Rust. |
| **Core Engine** | **Rust** (Edition 2021/2024) | Keamanan memori, performa tinggi untuk parsing ribuan transaksi, belajar *ownership*, *async* (`tokio`), dan *error handling* nyata. |
| **Desktop UI** | **React 19 + TypeScript + Vite** | Ekosistem kontributor open-source terbesar di GitHub; dukungan UI library finansial dan komponen sangat matang. |
| **Styling & UI Kit** | **Tailwind CSS + shadcn/ui + Lucide Icons** | Desain modern, aksesibel, mudah dikustomisasi, tanpa *vendor lock-in* komponen. |
| **Charts & Share Card** | **Recharts** + **html-to-image** | Visualisasi pengeluaran bulanan/tahunan dan ekspor gambar *Privacy-Safe Slay Card*. |
| **Local Database** | **SQLite + SQLCipher** (`rusqlite` / `sqlx`) | Database single-file terenkripsi AES-256; portabel dan mudah di-backup pengguna. |
| **Secret Storage** | **OS Keychain** (`keyring` crate) | Menyimpan kunci enkripsi DB dan kredensial IMAP secara aman di Windows Credential Manager / macOS Keychain / Linux Secret Service. |
| **Email Scanner** | **Rust `async-imap` + `mail-parser`** | Koneksi IMAP *read-only* (`BODY.PEEK`) serta parser file `.eml`/`.mbox` lokal. |
| **Browser Extension** | **WXT (`wxt.dev`) + React + TypeScript** | Satu codebase untuk Chrome, Edge, Firefox, dan Brave dengan Manifest V3 modern + HMR. |
| **i18n (Global)** | **i18next / react-i18next** | Mendukung kontribusi terjemahan multi-bahasa dari komunitas global. |
| **CI/CD & Quality** | **GitHub Actions + `cargo-deny` + `vitest`** | Validasi build lintas OS (Windows/macOS/Linux), uji skema YAML vendor, dan audit kompatibilitas lisensi Apache-2.0. |

---

## 3. Diagram Arsitektur Sistem

```mermaid
flowchart TB
    subgraph UserDevice["Perangkat Pengguna (100% Lokal)"]
        subgraph Browser["Browser (Chrome / Firefox / Edge)"]
            EXT["WXT Browser Extension\n(Trial & Dark Pattern Guard)"]
        end

        subgraph Desktop["SubsSlayer Desktop App (Tauri v2)"]
            UI["React + TypeScript + Tailwind UI\n(Dashboard, Playbooks, Slay Card)"]
            IPC["Tauri IPC Commands & Events"]
            BRIDGE["Local Pairing Bridge\n(Localhost Authenticated API / Native Messaging)"]

            subgraph Core["crates/subsslayer-core (Pure Rust)"]
                INGEST["Ingestion Engine\n(CSV/OFX/Email IMAP & .eml)"]
                NORM["Merchant Normalizer\n(Fuzzy Match + Regex)"]
                DETECT["Recurring & Price-Creep\nDetector"]
                PLAY["Playbook & Dark Pattern\nEngine"]
                ALERT["Alert & ICS Calendar\nGenerator"]
            end

            DB[("Encrypted SQLite\n(SQLCipher)")]
            KEY["OS Keychain\n(keyring)"]
        end
    end

    subgraph External["Sumber Data & Komunitas"]
        BANK["File Bank Lokal\n(CSV / OFX / QFX)"]
        MAIL["Email Server (IMAP)\natau File .eml/.mbox"]
        GH["GitHub Community Registry\n(registry/vendors/*.yaml)"]
    end

    EXT <-->|"Pairing Token + TLS/Loopback"| BRIDGE
    BRIDGE --> IPC
    UI <--> IPC
    IPC <--> Core
    BANK --> INGEST
    MAIL -->|"Read-Only PEEK"| INGEST
    INGEST --> NORM --> DETECT --> DB
    PLAY <--> DB
    ALERT --> DB
    KEY <--> DB
    KEY <--> INGEST
    GH -->|"Sync Playbooks (Read-Only HTTP)"| PLAY
```

---

## 4. Struktur Monorepo GitHub

Struktur ini dirancang agar kode Rust inti, UI desktop, ekstensi browser, dan database komunitas dapat berkembang rapi dalam satu repositori:

```text
Subs-Slayer/
├── LICENSE                         # Apache License 2.0
├── NOTICE                          # Atribusi Apache-2.0
├── README.md                       # Dokumentasi utama, badge, demo GIF, quick start
├── CONTRIBUTING.md                 # Panduan kontribusi kode & cara PR vendor YAML
├── Cargo.toml                      # Rust Workspace root
├── package.json                    # pnpm workspace root (frontend & extension)
├── pnpm-workspace.yaml
├── deny.toml                       # Konfigurasi cargo-deny (audit lisensi Apache-2.0)
│
├── crates/
│   └── subsslayer-core/            # Pure Rust library (tanpa dependensi UI/Tauri)
│       ├── Cargo.toml
│       └── src/
│           ├── lib.rs
│           ├── domain/             # Struct Subscription, Transaction, Playbook, Currency
│           ├── ingestion/          # CSV, OFX, IMAP, EML/MBOX parsers (Trait-based)
│           ├── detection/          # Merchant normalizer, interval clustering, price-creep
│           ├── playbooks/          # YAML loader, matcher, dark pattern evaluator
│           ├── storage/            # SQLite/SQLCipher repository & migrations
│           └── alerts/             # Renewal scheduler, .ics generator, webhook payload
│
├── apps/
│   ├── desktop/                    # Tauri v2 Desktop Application
│   │   ├── src/                    # React + TypeScript + Tailwind + shadcn/ui
│   │   └── src-tauri/              # Tauri Rust wrapper, IPC commands, tray, bridge
│   │
│   └── extension/                  # WXT Browser Extension (MV3)
│       ├── wxt.config.ts
│       └── entrypoints/
│           ├── background.ts       # Sinkronisasi registry & koneksi ke desktop bridge
│           ├── content.ts          # Deteksi halaman checkout/free trial & badge peringatan
│           └── popup/              # React popup: quick-add trial & status koneksi
│
├── registry/                       # Database Komunitas (PR-Friendly)
│   ├── schemas/
│   │   └── vendor.schema.json      # JSON Schema validasi otomatis di CI
│   └── vendors/
│       ├── adobe.yaml
│       ├── netflix.yaml
│       ├── spotify.yaml
│       └── ...
│
├── skills/
│   └── subsslayer/                 # Open Agent Skill (npx skills add)
│       ├── SKILL.md                # Progressive-disclosure workflows & zero-PII rules
│       ├── references/             # Ringkasan schema, lookup guide & katalog vendor
│       └── scripts/                # Helper read-only lookup & validasi YAML lokal
│
├── docs/
│   ├── BLUEPRINT.md
│   ├── MVP.md
│   └── PRD.md
│
└── .github/
    ├── workflows/
    │   ├── ci.yml                  # Rust test, Clippy, TS test, Vendor YAML validation
    │   └── release.yml             # Auto-build installer Win/macOS/Linux + Extension zip
    └── ISSUE_TEMPLATE/
        ├── bug_report.md
        └── new_vendor_playbook.yml # Form khusus user non-coder untuk usul vendor
```

---

## 5. Desain Teknis Komponen Kritis

### A. Ingestion & Email Scanner (Rust)
* **CSV/OFX Mapper:** Menggunakan pola `Trait BankParser` agar format bank negara mana pun bisa dipetakan (kolom tanggal, deskripsi, debit/kredit, mata uang) dan profil pemetaannya disimpan di DB lokal.
* **Email Scanner Aman:**
  * Terhubung ke IMAP menggunakan TLS dengan mode **read-only** (`SELECT`/`EXAMINE` + `BODY.PEEK[]` agar status *unread* email pengguna tidak berubah).
  * Filter pencarian awal menggunakan query IMAP di server (`SUBJECT "trial"`, `"receipt"`, `"invoice"`, `"subscription"`, `"renewal"`, `"langganan"`, dll.) agar tidak mengunduh seluruh isi kotak masuk.
  * Ekstraksi nilai uang, tanggal tagihan berikutnya, dan nama vendor dilakukan secara lokal di Rust menggunakan regex terstruktur + pencocokan domain pengirim (`@adobe.com`, `@stripe.com`, dll.) terhadap *Vendor Registry*.

### B. Recurring & "Price-Creep" Detection Engine
1. **Normalisasi Teks:** Bersihkan noise mutasi bank (kode transaksi, nomor kartu, tanggal, singkatan `POS`/`RECURRING`/`PAYPAL *`), lalu cocokkan dengan daftar `billing_descriptors` di `registry/vendors/*.yaml` menggunakan **exact prefix** dan **Jaro-Winkler / Levenshtein** (`strsim` crate).
2. **Interval Clustering:** Kelompokkan transaksi per merchant yang sudah dinormalisasi:
   * Mingguan (`7 ± 2` hari)
   * Bulanan (`28–31` hari, toleransi ±3 hari untuk akhir pekan/libur)
   * Kuartalan (`90 ± 5` hari)
   * Tahunan (`365 ± 7` hari)
3. **Deteksi Anomali:**
   * **Price Creep:** Bandingkan nominal terbaru dengan rata-rata 3 siklus sebelumnya. Jika naik `> 3%`, tandai dengan badge `Price Increased`.
   * **Overlap / Duplicate:** Kelompokkan berdasarkan kategori di YAML (`cloud-storage`, `ai-assistant`, `streaming`, `music`). Jika ada ≥ 2 langganan aktif di kategori sama, munculkan saran konsolidasi.

### C. Koneksi Browser Extension ↔ Tauri Desktop
* **Mekanisme:** Saat aplikasi Desktop berjalan, Tauri menjalankan HTTP/WebSocket server lokal minimal hanya di `127.0.0.1` dengan **pairing token acak** yang ditukar saat setup awal.
* **Offline Fallback:** Jika Desktop sedang ditutup saat user mendaftar *free trial* di browser, ekstensi menyimpan *pending trial* di `browser.storage.local` dan otomatis mengirimkannya ke Desktop saat aplikasi dibuka kembali.

### D. Format Community Playbook (`registry/vendors/*.yaml`)
```yaml
id: adobe-creative-cloud
name: Adobe Creative Cloud
category: productivity
website: https://www.adobe.com
billing_descriptors:
  - "ADOBE *CREATIVE"
  - "ADOBE SYSTEMS"
  - "ADOBE *800-833"
email_domains:
  - adobe.com
  - mail.adobe.com
cancellation:
  difficulty: hard # easy | medium | hard
  direct_url: "https://account.adobe.com/plans"
  requires_support_contact: false
  dark_patterns:
    - "early_termination_fee"
    - "hidden_cancel_button"
    - "retention_discount_maze"
  notes: "Waspadai biaya penalti pembatalan dini pada paket tahunan yang dibayar bulanan."
  steps:
    - "Buka account.adobe.com/plans dan login."
    - "Klik 'Manage plan' pada paket aktif."
    - "Pilih 'Cancel your plan' di bagian bawah (abaikan tawaran diskon retensi)."
    - "Konfirmasi hingga muncul nomor konfirmasi pembatalan."
```

---

## 6. Jalur Belajar Rust di Proyek Ini

Karena kamu ingin belajar Rust sambil membangun SubsSlayer:
1. **Tahap 1 (Dasar Struct, Enum, Error Handling):** Mulai di `crates/subsslayer-core/src/domain/` dan `playbooks/` (belajar `struct`, `enum`, `Result`, `Option`, `serde`, `thiserror`).
2. **Tahap 2 (Traits, Iterators, Algorithm):** Bangun `ingestion/csv.rs` dan `detection/` (belajar `Iterator`, `HashMap` grouping, `Trait` untuk parser).
3. **Tahap 3 (SQLite & Enkripsi):** Bangun `storage/` (belajar lifetime/borrowing sederhana dengan `rusqlite` dan manajemen *connection*).
4. **Tahap 4 (Async Rust & Networking):** Bangun `ingestion/imap.rs` dengan `tokio` dan `async-imap`.
5. **Tahap 5 (FFI / IPC):** Sambungkan `subsslayer-core` ke `apps/desktop/src-tauri` lewat `#[tauri::command]`.

---

## 7. Security Architecture, Trust Boundaries & Hardening Invariants

Setiap komponen SubsSlayer memisahkan *trust boundary* secara eksplisit agar data finansial lokal dan kredensial pengguna tetap terlindungi:

| Trust Boundary | Risiko Utama | Invarian Wajib |
| :--- | :--- | :--- |
| **Desktop WebView <-> Tauri Rust (`commands.rs`, `tauri.conf.json`)** | XSS / kompromi WebView membaca atau menimpa file lokal via IPC | WebView wajib memakai **strict CSP** (tanpa `unsafe-eval`/remote scripts); seluruh command baca/tulis (`fs::read`, `fs::write`) wajib memvalidasi canonical path, ekstensi yang diizinkan (`.csv`, `.ofx`, `.qfx`, `.eml`, `.mbox`, `.ics`, `.json`, `.png`), dan batas ukuran file. |
| **Browser / Website <-> Local Pairing Bridge (`127.0.0.1:47832`)** | Situs web pihak ketiga melakukan fingerprinting `/health` atau mencoba CSWSH/spam | Bridge hanya bind ke `127.0.0.1`, memvalidasi 256-bit Bearer token dengan `constant_time_eq`, membatasi CORS & WebSocket `Origin` ke skema ekstensi browser (`chrome-extension://`, `moz-extension://`), serta menolak token kosong (*fail-closed*). |
| **Content Script (`http://*/*`) <-> Extension Background (`background.ts`)** | Halaman web/content-script memanggil aksi pairing sensitif | `runtime.onMessage` wajib memverifikasi `sender.id === browser.runtime.id` dan **menolak** pesan sensitif (`SAVE_PAIRING_CONFIG`, `CLEAR_PAIRING_CONFIG`, `FLUSH_QUEUE`, `REMOVE_QUEUED_TRIAL`, `SYNC_VENDORS`) jika berasal dari `sender.tab` (hanya popup ekstensi yang diizinkan). |
| **Community YAML Playbooks <-> UI / `.ics` Exporter** | Injeksi URL `javascript:` di UI atau CRLF property injection di `.ics` | Seluruh tautan eksternal (`direct_url`, `checkout_url`) wajib lolos validasi `http://` / `https://` di Rust (`validate_playbook`) **dan** di komponen UI (`isSafeHttpUrl`); generator `.ics` wajib menyaring `\r`/`\n` dari properti `URL:` selain teks `SUMMARY`/`DESCRIPTION`. |
| **External IMAP / Frankfurter API <-> Rust Core** | Slowloris/hanging socket, OOM dari lampiran email besar, redirect lintas host | Koneksi IMAP selalu memakai TLS + `EXAMINE` + `BODY.PEEK[]` dengan timeout eksplisit, sanitasi nama mailbox, dan batas ukuran payload; `update_currency_rates_online` hanya mengakses `https://api.frankfurter.app` tanpa mengikuti redirect eksternal. |
| **GitHub Actions CI/CD (`.github/workflows/`)** | Penyalahgunaan token workflow atau mutasi tag action pihak ketiga | Workflow CI membatasi `permissions: contents: read`, memakai `persist-credentials: false`, serta mem-pin third-party actions ke commit SHA penuh. |
| **AI Agent Skill (`skills/subsslayer`) <-> User Prompt & Repo** | Kebocoran PII finansial/kredensial ke LLM cloud atau pembacaan file sensitif oleh helper script | `SKILL.md` melarang input nomor kartu, kredensial bank/IMAP, dan `vault.db`; `lookup-playbook.mjs` murni *read-only*, memblokir traversal `..`/symlink, dan hanya memvalidasi `.yaml`/`.yml` <= 256 KiB. |

Lihat daftar tindak lanjut detail pada [task.md (Section 5.1)](../task.md#51-security-hardening--vulnerability-remediation-bug-hunter-audit).
