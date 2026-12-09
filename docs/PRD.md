# SubsSlayer — Product Requirements Document (PRD)

| Metadata | Detail |
| :--- | :--- |
| **Nama Produk** | SubsSlayer |
| **Versi Dokumen** | 1.0 (MVP Baseline) |
| **Lisensi** | Apache License 2.0 (`Apache-2.0`) |
| **Repositori** | `https://github.com/fajar288/Subs-Slayer` |
| **Platform Target** | Desktop (Windows, macOS, Linux via Tauri v2) + Browser Extension (Chrome, Firefox, Edge via WXT) |
| **Target Pasar** | Global (Multi-currency & i18n-ready) |

---

## 1. Latar Belakang & Pernyataan Masalah

Ekonomi berbasis langganan (*subscription economy*) membuat pengguna rata-rata memiliki belasan layanan berulang—banyak di antaranya terlupakan setelah masa *free trial*, menaikkan harga secara diam-diam (*price creep*), atau sengaja mempersulit proses pembatalan (*dark patterns* seperti tombol tersembunyi, alur labirin retensi, atau kewajiban menghubungi CS).

Aplikasi pelacak langganan yang ada saat ini umumnya bersifat tertutup (*closed-source* SaaS) dan menuntut pengguna menyerahkan kredensial bank atau akses penuh kotak masuk email ke server pihak ketiga. Hal ini menciptakan hambatan kepercayaan (*trust barrier*) yang besar.

**Solusi SubsSlayer:** Software *open-source* dan *local-first* yang mendeteksi seluruh langganan dari mutasi bank lokal, email *read-only*, serta aktivitas pendaftaran *trial* di browser—tanpa mengirim data finansial keluar dari perangkat pengguna—serta dilengkapi panduan pembatalan berbasis komunitas untuk melawan *dark patterns*.

---

## 2. Persona Pengguna Target

1. **The Privacy-Conscious User (Pengguna Sadar Privasi):** Ingin tahu ke mana perginya uang langganan setiap bulan, namun menolak keras menghubungkan akun bank/emailnya ke startup SaaS tertutup.
2. **The Forgetful Trial Hunter (Pemburu Free Trial):** Sering mencoba software AI, SaaS, atau layanan streaming dengan *free trial* 7–14 hari dan sering lupa membatalkan sebelum kartu tertagih otomatis.
3. **The Multi-Tool Creator / Developer:** Berlangganan banyak tool (cloud, domain, AI, desain, produktivitas) dalam berbagai mata uang dan ingin melihat total biaya tahunan, kenaikan harga, serta tool yang tumpang tindih.
4. **The Open-Source Contributor:** Developer atau advokat konsumen global yang ingin berkontribusi menambah daftar vendor *dark pattern* atau menyempurnakan engine Rust.

---

## 3. Functional Requirements & Acceptance Criteria

### Epic 1: Data Ingestion (Bank & Email)

* **US-1.1 Impor Mutasi Bank CSV/OFX**
  * *Sebagai pengguna,* saya ingin mengunggah file ekspor mutasi bank (`CSV`, `OFX`, `QFX`) dari bank negara mana pun agar SubsSlayer dapat mendeteksi tagihan berulang saya.
  * **Acceptance Criteria:**
    * Pengguna dapat memetakan kolom (`Date`, `Description`, `Amount`, `Debit/Credit`, `Currency`) secara visual dan menyimpannya sebagai template bank lokal.
    * Mendukung pemisah desimal koma (`,`) dan titik (`.`) serta berbagai format tanggal (`YYYY-MM-DD`, `DD/MM/YYYY`, `MM/DD/YYYY`).
    * Proses parsing 10.000 baris transaksi selesai dalam `< 2 detik`.

* **US-1.2 Pemindaian Email Struk & Trial (IMAP Read-Only & File Lokal)**
  * *Sebagai pengguna,* saya ingin menghubungkan email saya via IMAP *read-only* (atau mengimpor file `.eml`/`.mbox`) agar struk pembelian dan konfirmasi *free trial* yang belum muncul di mutasi bank tetap terdeteksi.
  * **Acceptance Criteria:**
    * Koneksi IMAP wajib menggunakan TLS dan metode *read-only* (`BODY.PEEK`) agar tidak mengubah status *unread* email pengguna.
    * Kredensial IMAP disimpan di OS Keychain (`keyring`), tidak pernah dalam bentuk teks biasa di disk.
    * Pengguna dapat melihat daftar hasil deteksi email dan mengonfirmasi sebelum masuk ke daftar langganan aktif.

### Epic 2: Detection, Analytics & Normalization

* **US-2.1 Normalisasi Merchant & Deteksi Berulang**
  * *Sebagai pengguna,* saya ingin deskripsi mutasi bank yang membingungkan otomatis diterjemahkan menjadi nama layanan yang jelas beserta siklus tagihannya.
  * **Acceptance Criteria:**
    * Deskripsi bank dicocokkan dengan `billing_descriptors` di *Vendor Registry* (exact match + fuzzy similarity).
    * Sistem mengklasifikasikan siklus mingguan, bulanan, kuartalan, dan tahunan dengan toleransi pergeseran tanggal akhir pekan.

* **US-2.2 Deteksi Price Creep & Langganan Tumpang Tindih**
  * *Sebagai pengguna,* saya ingin langsung tahu jika ada langganan yang diam-diam menaikkan harga atau jika saya membayar dua layanan serupa.
  * **Acceptance Criteria:**
    * Jika nominal tagihan terbaru `> 3%` lebih tinggi dari rata-rata siklus sebelumnya, sistem menampilkan indikator `Price Increased (+X%)`.
    * Jika ada ≥ 2 langganan aktif dalam kategori yang sama (misal `cloud-storage` atau `ai-assistant`), dashboard menampilkan saran penghematan duplikasi.

* **US-2.3 Multi-Currency Aggregation**
  * *Sebagai pengguna global,* saya ingin melihat seluruh langganan (USD, EUR, IDR, JPY, dll.) diringkas dalam satu mata uang utama pilihan saya.
  * **Acceptance Criteria:**
    * Pengguna memilih mata uang dasar (*base currency*) saat onboarding.
    * Kurs dapat diperbarui dari API kurs publik ringan (opt-in) atau diisi manual secara offline.

### Epic 3: Dark Pattern Slayer & Action Layer

* **US-3.1 Vendor Cancellation Playbook**
  * *Sebagai pengguna,* saya ingin langsung mendapatkan link pembatalan asli, peringatan jebakan vendor, dan langkah-langkahnya tanpa harus mencari di menu yang sengaja disembunyikan.
  * **Acceptance Criteria:**
    * Setiap vendor yang cocok di registry menampilkan: tingkat kesulitan pembatalan (`Easy` / `Medium` / `Hard`), daftar tag *dark pattern*, tombol buka *direct cancellation URL*, dan checklist langkah pembatalan.
    * Tersedia template email permintaan pembatalan (bahasa Inggris & dapat disesuaikan) bagi vendor yang mewajibkan email/CS.

* **US-3.2 Pengingat Proaktif & Ekspor Kalender**
  * *Sebagai pengguna,* saya ingin diingatkan sebelum masa *free trial* habis atau sebelum langganan tahunan diperpanjang.
  * **Acceptance Criteria:**
    * Notifikasi desktop native muncul pada H-3 dan H-1 (dapat dikustomisasi pengguna).
    * Pengguna dapat mengekspor jadwal pengingat sebagai file `.ics` untuk diimpor ke aplikasi kalender mana pun.

### Epic 4: Browser Extension Companion (Trial & Dark-Pattern Guard)

* **US-4.1 Deteksi Checkout & Peringatan Dark Pattern Real-Time**
  * *Sebagai pengguna,* saat saya membuka halaman checkout atau pendaftaran *free trial* di browser, saya ingin langsung diperingatkan jika vendor tersebut terkenal sulit dibatalkan.
  * **Acceptance Criteria:**
    * Ekstensi mengecek domain halaman aktif terhadap database *Vendor Registry* lokal (tidak mengirim URL riwayat browsing ke server eksternal).
    * Jika vendor memiliki `difficulty: hard` atau tag `dark_patterns`, ekstensi menampilkan banner/badge non-intrusif via Shadow DOM.

* **US-4.2 1-Click Track Trial ke Desktop App**
  * *Sebagai pengguna,* saya ingin menekan satu tombol di popup ekstensi saat baru mendaftar *free trial* agar langsung tercatat dengan pengingat di SubsSlayer Desktop.
  * **Acceptance Criteria:**
    * Komunikasi ke aplikasi desktop menggunakan token *pairing* lokal di `127.0.0.1`.
    * Jika aplikasi desktop sedang tidak aktif, entri disimpan di antrean lokal ekstensi dan otomatis tersinkronkan begitu desktop app dibuka.

### Epic 5: Viral Growth & Community Ecosystem

* **US-5.1 Privacy-Safe Shareable "Slay Card"**
  * *Sebagai pengguna yang baru membatalkan langganan,* saya ingin membagikan pencapaian penghematan saya ke media sosial tanpa membocorkan nama layanan atau data pribadi apa pun.
  * **Acceptance Criteria:**
    * Pengguna dapat mengklik *"Generate Slay Card"* setelah menandai ≥ 1 langganan sebagai `Slayed` (dibatalkan).
    * Gambar PNG yang dihasilkan hanya memuat jumlah langganan yang dibatalkan, total penghematan tahunan (dalam mata uang pilihan atau simbol anonim), dan branding/link repo SubsSlayer.

* **US-5.2 Kontribusi Playbook Komunitas**
  * *Sebagai pengguna,* saya ingin dengan mudah melaporkan vendor baru atau langkah pembatalan yang berubah.
  * **Acceptance Criteria:**
    * Aplikasi menyediakan form *"Contribute Playbook"* yang menghasilkan output YAML siap tempel atau membuka halaman template Issue/PR GitHub dengan data terisi otomatis.

---

## 4. Ringkasan Model Data Lokal (SQLite / SQLCipher)

* **`sources`**: Sumber data yang diimpor (`csv_profile`, `imap_account`, `eml_import`, `browser_ext`).
* **`subscriptions`**: Entitas langganan utama (`id`, `vendor_id`, `display_name`, `category`, `amount_minor`, `currency`, `billing_cycle`, `next_billing_date`, `is_trial`, `trial_ends_at`, `status` [`active` | `paused` | `slayed`], `slayed_at`, `notes`).
* **`transactions`**: Riwayat transaksi ternormalisasi (`id`, `subscription_id`, `source_id`, `raw_description`, `amount_minor`, `currency`, `booked_at`, `hash_dedup`).
* **`vendor_playbooks`**: Cache lokal hasil sinkronisasi `registry/vendors/*.yaml`.
* **`alerts`**: Jadwal pengingat (`id`, `subscription_id`, `trigger_at`, `channel`, `dispatched`).
* **`settings`**: Preferensi pengguna (mata uang dasar, bahasa, aturan notifikasi, pairing token hash).

*(Catatan implementasi: Seluruh nominal uang disimpan sebagai integer dalam satuan terkecil / `amount_minor`—misal sen untuk USD atau rupiah penuh—untuk menghindari galat pembulatan floating-point).*

---

## 5. Non-Functional Requirements (NFR)

1. **Privasi & Keamanan:**
   * Nol *analytics/telemetry* tersembunyi di aplikasi desktop maupun ekstensi browser.
   * Database lokal dienkripsi menggunakan SQLCipher dengan kunci yang disimpan di OS Keychain.
   * Deduplikasi transaksi menggunakan hash lokal (`SHA-256`) agar impor ulang file CSV/email yang sama tidak menggandakan data.
2. **Performa:**
   * Penggunaan RAM aplikasi desktop saat *idle* `< 100 MB` (didukung oleh arsitektur Rust + Tauri v2).
   * Ukuran installer target `< 20 MB`.
3. **Globalisasi (i18n & l10n):**
   * Seluruh teks UI dipisahkan ke file translasi JSON (`en` sebagai default di MVP, struktur siap untuk `id`, `es`, `de`, `fr`, `ja`, dll.).
4. **Kepatuhan Open-Source:**
   * Semua dependensi Rust (`cargo-deny`) dan npm wajib kompatibel dengan lisensi **Apache-2.0**.
   * Tersedia `NOTICE`, `LICENSE`, `CODE_OF_CONDUCT.md`, dan `CONTRIBUTING.md`.

---

## 6. Definisi Sukses (Success Metrics — 90 Hari Pasca Rilis v0.1.0)

* **Adopsi Open-Source:** ≥ 1.000 GitHub Stars dan ≥ 25 kontributor eksternal (terutama melalui PR penambahan vendor YAML).
* **Cakupan Registry:** Pertumbuhan database dari 30 vendor awal menjadi ≥ 150 vendor global.
* **Retensi & Nilai Pengguna:** Pengguna aktif berhasil mengidentifikasi rata-rata ≥ 2 langganan tak terpakai atau *trial* aktif dalam sesi onboarding pertama mereka.
