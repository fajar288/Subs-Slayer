# SubsSlayer — MVP Scope & Execution Roadmap (v0.1.0)

> **Target Rilis MVP:** Versi `v0.1.0` siap rilis publik di GitHub (Windows, macOS, Linux + Chrome/Firefox Extension).  
> **Fokus MVP:** Memberikan momen *"Aha!"* dalam < 5 menit pertama: deteksi langganan tersembunyi dari CSV bank atau Email, lihat total kebocoran dana tahunan, ikuti panduan pembatalan anti-*dark-pattern*, dan tangkap *free trial* baru langsung dari browser.

---

## 1. Batasan MVP (Strict In-Scope vs Out-of-Scope)

### ✅ In-Scope (Wajib Ada di v0.1.0)
1. **Desktop App (Tauri v2 + Rust + React):**
   * Onboarding cepat dengan pembuatan kunci lokal otomatis (tersimpan di OS Keychain).
   * **CSV Bank Importer** dengan pemetaan kolom fleksibel + simpan profil bank lokal.
   * **Email Scanner (IMAP Read-Only + `.eml`/`.mbox` lokal):** Mendukung IMAP dengan *App Password* (Gmail, Outlook, iCloud, Fastmail, Yahoo, custom IMAP) dan impor file email lokal.
   * **Manual Add & Edit Subscription** (nama, nominal, mata uang, siklus tagihan, tanggal mulai/berikutnya, status trial).
   * **Recurring & Price-Creep Detector** (mendeteksi tagihan berulang dan kenaikan harga).
   * **Community Playbook Viewer** dengan 30–50 vendor global populer di `registry/vendors/*.yaml` (Adobe, Netflix, Spotify, ChatGPT/OpenAI, Claude, Amazon Prime, Apple, Microsoft 365, Notion, Figma, Canva, dll.).
   * **Trial & Renewal Alerts:** Notifikasi sistem desktop H-3 / H-1 + tombol 1-klik **Export `.ics`** ke Google/Apple Calendar.
   * **Privacy-Safe Shareable "Slay Card" (PNG)** untuk dibagikan ke media sosial tanpa membocorkan nama bank atau detail sensitif.
2. **Browser Extension (WXT MV3):**
   * Deteksi halaman checkout/pendaftaran *free trial* pada domain yang ada di *Vendor Registry*.
   * Tampilkan badge peringatan jika vendor punya riwayat *dark pattern* (misal: *"Sulit dibatalkan — butuh telepon CS"* atau *"Ada penalti pembatalan dini"*).
   * Tombol 1-klik **"Track Trial in SubsSlayer"** (terkirim ke Desktop app via localhost pairing, atau tersimpan di queue ekstensi saat desktop tutup).
3. **Open-Source Readiness:**
   * Lisensi `Apache-2.0` + `CONTRIBUTING.md` + CI GitHub Actions (test Rust, test UI, validasi schema YAML vendor).

### ❌ Out-of-Scope (Ditunda ke v0.2.0+)
* *OAuth2 PKCE Gmail/Outlook full flow* (membutuhkan verifikasi Google Cloud yang memakan waktu lama; untuk MVP gunakan IMAP App Password & file `.eml`/`.mbox`).
* *PDF Bank Statement OCR* (kompleksitas layout PDF bank global sangat tinggi; masuk v0.2).
* *Open Banking API (Plaid / GoCardless / SimpleFIN)* (masuk fase plugin v0.2+).
* *Local LLM / BYOK AI fallback* untuk struk email tak terstruktur (MVP pakai aturan terstruktur & regex yang deterministik dan cepat).
* *Auto-cancel bot* (risiko tinggi melanggar ToS vendor & rapuh terhadap perubahan UI; fokus pada *Direct Cancel Link + Playbook + Legal Email Template*).

---

## 2. Roadmap Eksekusi Bertahap (4 Fase)

Roadmap ini diurutkan agar kamu belajar Rust secara bertahap dari yang paling fundamental menuju *async* dan integrasi UI.

### Fase 1: Pondasi Repo, Rust Core & Registry (Minggu 1–2)
* **Deliverables:**
  * Setup struktur monorepo (`Cargo.toml` workspace + `pnpm-workspace.yaml`), `LICENSE` (`Apache-2.0`), `NOTICE`, dan `deny.toml`.
  * Definisikan `domain` models (`Subscription`, `Transaction`, `VendorPlaybook`, `AlertRule`).
  * Buat skema `registry/schemas/vendor.schema.json` dan isi **15–30 vendor YAML awal** + unit test loader di Rust.
  * Implementasikan lapisan `storage` dengan SQLite/SQLCipher dan migrasi tabel awal.
* **Skill Rust yang dipelajari:** `struct`, `enum`, `Result`/`thiserror`, `serde`, `rusqlite`, unit testing (`cargo test`).

### Fase 2: Engine Ingestion & Deteksi Cerdas (Minggu 3–4)
* **Deliverables:**
  * Parser CSV fleksibel (`csv` crate) + deteksi format tanggal/desimal global (`1,000.00` vs `1.000,00`).
  * Merchant normalizer (`strsim` crate) yang mencocokkan mutasi bank dengan `billing_descriptors` di YAML.
  * Algoritma **Recurring Detector** & **Price-Creep Detector** + test suite dengan data transaksi sintetis (termasuk edge case: tanggal 29–31, kenaikan harga, pembayaran ganda).
  * Modul **Email Scanner** (`.eml`/`.mbox` parser dengan `mail-parser`, lalu koneksi `async-imap` read-only dengan `tokio`).
* **Skill Rust yang dipelajari:** `Traits`, *Iterators*, algoritma pengelompokan data, `tokio` async basics, TLS & IMAP client.

### Fase 3: Tauri v2 Desktop App & UI Interaktif (Minggu 5–6)
* **Deliverables:**
  * Inisialisasi Tauri v2 (`apps/desktop`) dengan React + TypeScript + Tailwind + shadcn/ui.
  * Sambungkan *Tauri Commands* ke `subsslayer-core`.
  * Halaman utama:
    1. **Dashboard:** Total pengeluaran bulanan/tahunan, langganan aktif, *Upcoming Renewals*, dan peringatan *Price Creep* / *Overlap*.
    2. **Import Wizard:** Upload CSV (mapping kolom visual) & Setup Email IMAP / Drag-drop `.eml`.
    3. **Slay Playbook Drawer:** Klik langganan mana pun → lihat langkah pembatalan langsung, tag *dark pattern*, tombol buka link cancel, dan salin template email pembatalan.
    4. **Slay Card Generator:** Ekspor PNG ringkasan penghematan bebas data pribadi.
  * Desktop Notification + Ekspor `.ics`.

### Fase 4: Browser Extension, Hardening & Launch (Minggu 7–8)
* **Deliverables:**
  * Inisialisasi `apps/extension` dengan **WXT** (Chrome + Firefox).
  * Implementasi pairing token aman antara Extension ↔ Tauri Local Bridge.
  * Content script pendeteksi halaman checkout/trial + injeksi badge peringatan *dark pattern* yang tidak mengganggu tata letak halaman (*Shadow DOM* agar CSS tidak bentrok).
  * Penulisan `README.md` (dengan GIF demo & arsitektur), `CONTRIBUTING.md`, GitHub Actions CI/CD, dan rilis `v0.1.0`.

---

## 3. Strategi Peluncuran Open-Source (Meraih User & GitHub Stars)

1. **Siapkan "Good First Issues" sejak Hari Pertama:** Tandai 10–15 vendor populer yang belum punya playbook YAML sebagai issue `good first issue` agar kontributor baru langsung bisa mengirim PR pertamanya dalam 5 menit.
2. **Demo Visual < 20 Detik:** Rekam GIF di `README.md` yang memperlihatkan: *Drop CSV / Scan Email → Muncul 5 langganan tersembunyi → Klik "Slay" & lihat Playbook → Generate Slay Card*.
3. **Kanal Peluncuran:**
   * **GitHub + Hacker News (Show HN)** — Menekankan sudut pandang *Local-First Rust + Privacy-by-Architecture*.
   * **Reddit (`r/opensource`, `r/privacy`, `r/personalfinance`, `r/rust`)** — Berbagi cerita membangun alat anti-dark-pattern yang tidak mengirim data bank ke cloud mana pun.
   * **Product Hunt & X/Twitter** — Mengandalkan *Shareable Slay Card* agar pengguna ikut memamerkan total uang yang berhasil mereka hemat.
