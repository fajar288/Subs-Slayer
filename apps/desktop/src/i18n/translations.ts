export type AppLocale = "en" | "id";

export interface TranslationDictionary {
  appTagline: string;
  navDashboard: string;
  navImport: string;
  navPlaybooks: string;
  navSettings: string;
  themeDark: string;
  themeLight: string;
  switchToLight: string;
  switchToDark: string;
  lockVault: string;
  onboardingTitle: string;
  onboardingUnlockTitle: string;
  onboardingLead: string;
  onboardingPrivacyPoint1: string;
  onboardingPrivacyPoint2: string;
  onboardingPrivacyPoint3: string;
  baseCurrencyLabel: string;
  initializeVaultBtn: string;
  unlockVaultBtn: string;
  vaultLoading: string;
  retryBtn: string;
  dashboardTitle: string;
  dashboardSubtitle: string;
  addSubscriptionBtn: string;
  importDataBtn: string;
  exportIcsBtn: string;
  generateSlayCardBtn: string;
  annualBurnLabel: string;
  monthlyBurnLabel: string;
  activePlansLabel: string;
  activeTrialsLabel: string;
  slayedPlansLabel: string;
  ratesHintMissing: string;
  upcomingRenewalsTitle: string;
  upcomingRenewalsEmpty: string;
  currencyBreakdownTitle: string;
  currencyBreakdownEmpty: string;
  anomaliesTitle: string;
  noAnomalies: string;
  priceCreepBadge: string;
  overlapBadge: string;
  ledgerTitle: string;
  filterSearchLabel: string;
  filterStatusLabel: string;
  filterRiskLabel: string;
  searchPlaceholder: string;
  filterStatusAll: string;
  filterStatusActive: string;
  filterStatusPaused: string;
  filterStatusSlayed: string;
  filterZombieAll: string;
  filterZombieHigh: string;
  filterZombieTrials: string;
  filterZombieCreep: string;
  filterZombieOverlaps: string;
  emptySubscriptionsTitle: string;
  emptySubscriptionsBody: string;
  slayGuideBtn: string;
  markSlayedBtn: string;
  editBtn: string;
  deleteBtn: string;
  confirmDeleteBtn: string;
  cancelBtn: string;
  saveBtn: string;
  importTitle: string;
  importSubtitle: string;
  tabBankCsv: string;
  tabEmailScan: string;
  dropBankFileTitle: string;
  dropBankFileHint: string;
  chooseFileBtn: string;
  sourceLabelInput: string;
  delimiterLabel: string;
  skipRowsLabel: string;
  dateFormatLabel: string;
  decimalSepLabel: string;
  invertSignLabel: string;
  savedProfilesLabel: string;
  previewImportBtn: string;
  commitImportBtn: string;
  dropEmailTitle: string;
  dropEmailHint: string;
  imapSetupTitle: string;
  imapHostLabel: string;
  imapPortLabel: string;
  imapUserLabel: string;
  imapPasswordLabel: string;
  imapMailboxLabel: string;
  imapKeywordsLabel: string;
  saveAndScanImapBtn: string;
  savedImapSourcesTitle: string;
  scanNowBtn: string;
  reviewCandidatesTitle: string;
  trackSubscriptionBtn: string;
  trackedLabel: string;
  playbooksTitle: string;
  playbooksSubtitle: string;
  playbookSearchPlaceholder: string;
  playbookSearchLabel: string;
  playbookCategoryLabel: string;
  playbookDifficultyLabel: string;
  allCategories: string;
  allDifficulties: string;
  openSlayGuideBtn: string;
  trackFromPlaybookBtn: string;
  drawerDarkPatternsTitle: string;
  drawerStepsTitle: string;
  drawerEmailTemplateTitle: string;
  drawerOpenCancelUrl: string;
  drawerCopyUrl: string;
  drawerCopyEmail: string;
  copiedLabel: string;
  supportRequiredNotice: string;
  slayCardTitle: string;
  slayCardSubtitle: string;
  slayCardHideAmounts: string;
  slayCardExportPngBtn: string;
  slayCardPrivacyFootnote: string;
  slayCardSlayedUnit: string;
  slayCardSavingsLabel: string;
  settingsTitle: string;
  settingsSubtitle: string;
  settingsAppearanceTitle: string;
  settingsCurrencyTitle: string;
  settingsAlertsTitle: string;
  settingsPairingTitle: string;
  settingsBackupTitle: string;
  languageLabel: string;
  updateRatesOnlineBtn: string;
  runAlertCheckBtn: string;
  copyTokenBtn: string;
  rotateTokenBtn: string;
  exportBackupBtn: string;
  exportBackupPlaintextWarning: string;
  confirmPlaintextExportBtn: string;
}

export const TRANSLATIONS: Record<AppLocale, TranslationDictionary> = {
  en: {
    appTagline: "Local-First Subscription Guard",
    navDashboard: "Dashboard",
    navImport: "Import Wizard",
    navPlaybooks: "Playbooks",
    navSettings: "Settings",
    themeDark: "Obsidian Ruby (Dark)",
    themeLight: "Alabaster Ruby (Light)",
    switchToLight: "Switch to Light Theme",
    switchToDark: "Switch to Dark Theme",
    lockVault: "Lock Vault",
    onboardingTitle: "Initialize Your Encrypted Local Vault",
    onboardingUnlockTitle: "Unlock SubsSlayer Vault",
    onboardingLead:
      "Every bank statement, email scan, and subscription record stays on your device inside an encrypted SQLCipher database.",
    onboardingPrivacyPoint1: "AES-256 SQLCipher database with key stored in your OS Keychain.",
    onboardingPrivacyPoint2: "Zero cloud accounts, zero hidden telemetry, and read-only IMAP scanning.",
    onboardingPrivacyPoint3: "Community cancellation playbooks loaded locally to expose dark patterns.",
    baseCurrencyLabel: "Primary Display Currency",
    initializeVaultBtn: "Create Encrypted Vault",
    unlockVaultBtn: "Unlock Local Vault",
    vaultLoading: "Checking local encrypted vault...",
    retryBtn: "Retry",
    dashboardTitle: "Subscription Ledger",
    dashboardSubtitle: "Track recurring burn, expiring free trials, and silent price hikes.",
    addSubscriptionBtn: "Add Subscription",
    importDataBtn: "Import Bank / Email",
    exportIcsBtn: "Export .ics",
    generateSlayCardBtn: "Slay Card",
    annualBurnLabel: "Estimated Annual Burn",
    monthlyBurnLabel: "Monthly Burn by Currency",
    activePlansLabel: "Active Plans",
    activeTrialsLabel: "Active Trials",
    slayedPlansLabel: "Slayed Plans",
    ratesHintMissing: "Set exchange rates in Settings to combine multiple currencies.",
    upcomingRenewalsTitle: "Upcoming Renewals & Expiring Trials",
    upcomingRenewalsEmpty: "No scheduled renewal or trial dates yet.",
    currencyBreakdownTitle: "Multi-Currency Annual Breakdown",
    currencyBreakdownEmpty: "Add an active subscription to see currency allocation.",
    anomaliesTitle: "Price-Creep & Overlap Alerts",
    noAnomalies: "No silent price hikes (>3%) or duplicate category overlaps detected.",
    priceCreepBadge: "Price Creep",
    overlapBadge: "Overlap",
    ledgerTitle: "Tracked Subscriptions",
    filterSearchLabel: "Search",
    filterStatusLabel: "Status",
    filterRiskLabel: "Risk Filter",
    searchPlaceholder: "Search name or category...",
    filterStatusAll: "All Statuses",
    filterStatusActive: "Active",
    filterStatusPaused: "Paused",
    filterStatusSlayed: "Slayed",
    filterZombieAll: "All Risk Levels",
    filterZombieHigh: "High Zombie Risk",
    filterZombieTrials: "Free Trials",
    filterZombieCreep: "Price Creep",
    filterZombieOverlaps: "Category Overlaps",
    emptySubscriptionsTitle: "Your subscription ledger is empty",
    emptySubscriptionsBody:
      "Import a bank CSV/OFX file, scan local .eml receipts, or add a subscription manually to audit your recurring spend.",
    slayGuideBtn: "Slay Guide",
    markSlayedBtn: "Slay",
    editBtn: "Edit",
    deleteBtn: "Delete",
    confirmDeleteBtn: "Confirm Delete",
    cancelBtn: "Cancel",
    saveBtn: "Save Subscription",
    importTitle: "Import Wizard",
    importSubtitle:
      "Parse bank statements (CSV/OFX) or scan receipts (.eml, .mbox, read-only IMAP) completely offline.",
    tabBankCsv: "Bank CSV / OFX",
    tabEmailScan: "Email Receipts & IMAP",
    dropBankFileTitle: "Drop a CSV, OFX, or QFX statement here",
    dropBankFileHint: "Supports global date formats (YYYY-MM-DD, DD/MM/YYYY, MM/DD/YYYY) and comma/dot decimals.",
    chooseFileBtn: "Choose Local File",
    sourceLabelInput: "Bank / Account Label",
    delimiterLabel: "CSV Delimiter",
    skipRowsLabel: "Skip Top Rows",
    dateFormatLabel: "Date Format",
    decimalSepLabel: "Decimal Separator",
    invertSignLabel: "Bank exports expenses as positive numbers",
    savedProfilesLabel: "Saved Bank Profiles",
    previewImportBtn: "Preview Detection",
    commitImportBtn: "Import into Vault",
    dropEmailTitle: "Drop an .eml or .mbox file here",
    dropEmailHint: "Extracts trial end dates, vendor matches, and renewal notices locally.",
    imapSetupTitle: "Read-Only IMAP Connection (App Password)",
    imapHostLabel: "IMAP Host",
    imapPortLabel: "Port (TLS)",
    imapUserLabel: "Username / Email",
    imapPasswordLabel: "App Password (stored in OS Keychain)",
    imapMailboxLabel: "Mailbox",
    imapKeywordsLabel: "Search Keywords (comma separated)",
    saveAndScanImapBtn: "Save to Keychain & Scan Read-Only",
    savedImapSourcesTitle: "Saved Email Sources",
    scanNowBtn: "Scan Read-Only",
    reviewCandidatesTitle: "Detected Candidates Ready to Track",
    trackSubscriptionBtn: "Confirm & Track",
    trackedLabel: "Tracked",
    playbooksTitle: "Vendor Cancellation Playbooks",
    playbooksSubtitle:
      "Community-maintained guides exposing cancellation URLs, dark patterns, and legal templates.",
    playbookSearchPlaceholder: "Filter by vendor name, ID, or bank descriptor...",
    playbookSearchLabel: "Search Vendors",
    playbookCategoryLabel: "Category",
    playbookDifficultyLabel: "Difficulty",
    allCategories: "All Categories",
    allDifficulties: "All Difficulties",
    openSlayGuideBtn: "Open Playbook",
    trackFromPlaybookBtn: "Track Plan",
    drawerDarkPatternsTitle: "Known Dark Patterns & Warnings",
    drawerStepsTitle: "Cancellation Checklist",
    drawerEmailTemplateTitle: "Cancellation Request Email Template",
    drawerOpenCancelUrl: "Open Cancellation Page",
    drawerCopyUrl: "Copy URL",
    drawerCopyEmail: "Copy Email Template",
    copiedLabel: "Copied",
    supportRequiredNotice: "This vendor may require contacting support or submitting a cancellation request.",
    slayCardTitle: "Privacy-Safe Slay Card",
    slayCardSubtitle:
      "Share your subscription savings without exposing merchant names, bank accounts, or personal details.",
    slayCardHideAmounts: "Hide currency figure (show slayed count only)",
    slayCardExportPngBtn: "Export PNG",
    slayCardPrivacyFootnote: "Verified local-only summary. Zero merchant names or financial identifiers.",
    slayCardSlayedUnit: "Subscriptions Slayed",
    slayCardSavingsLabel: "Estimated Annual Savings",
    settingsTitle: "Settings & Extension Pairing",
    settingsSubtitle: "Configure local currency rates, reminder lead times, language, and browser extension pairing.",
    settingsAppearanceTitle: "Appearance & Language",
    settingsCurrencyTitle: "Base Currency & Exchange Rates",
    settingsAlertsTitle: "Notification Lead Times & Calendar",
    settingsPairingTitle: "Browser Extension Local Bridge (127.0.0.1)",
    settingsBackupTitle: "Local Backup & Vault Security",
    languageLabel: "Interface Language",
    updateRatesOnlineBtn: "Fetch Latest Rates (Frankfurter)",
    runAlertCheckBtn: "Check Due Alerts Now",
    copyTokenBtn: "Copy Pairing Token",
    rotateTokenBtn: "Rotate Token",
    exportBackupBtn: "Export JSON Snapshot",
    exportBackupPlaintextWarning:
      "Security notice: The JSON snapshot is exported in plaintext (unencrypted) and includes your subscription list, sources, and alert rules. Store it securely or delete it after use.",
    confirmPlaintextExportBtn: "Confirm Plaintext Export",
  },
  id: {
    appTagline: "Penjaga Langganan Lokal",
    navDashboard: "Dasbor",
    navImport: "Wizard Impor",
    navPlaybooks: "Playbook",
    navSettings: "Pengaturan",
    themeDark: "Obsidian Ruby (Gelap)",
    themeLight: "Alabaster Ruby (Terang)",
    switchToLight: "Ubah ke Tema Terang",
    switchToDark: "Ubah ke Tema Gelap",
    lockVault: "Kunci Vault",
    onboardingTitle: "Inisialisasi Vault Lokal Terenkripsi",
    onboardingUnlockTitle: "Buka Vault SubsSlayer",
    onboardingLead:
      "Seluruh mutasi bank, hasil pindai email, dan daftar langganan tersimpan 100% lokal di dalam database SQLCipher terenkripsi.",
    onboardingPrivacyPoint1: "Database SQLCipher AES-256 dengan kunci disimpan aman di OS Keychain.",
    onboardingPrivacyPoint2: "Tanpa akun cloud, tanpa telemetri tersembunyi, dan IMAP baca-saja.",
    onboardingPrivacyPoint3: "Panduan pembatalan komunitas dimuat lokal untuk mengungkap dark pattern.",
    baseCurrencyLabel: "Mata Uang Utama",
    initializeVaultBtn: "Buat Vault Terenkripsi",
    unlockVaultBtn: "Buka Vault Lokal",
    vaultLoading: "Memeriksa vault lokal terenkripsi...",
    retryBtn: "Coba Lagi",
    dashboardTitle: "Buku Besar Langganan",
    dashboardSubtitle: "Pantau pengeluaran berulang, masa uji coba, dan kenaikan harga diam-diam.",
    addSubscriptionBtn: "Tambah Langganan",
    importDataBtn: "Impor Bank / Email",
    exportIcsBtn: "Ekspor .ics",
    generateSlayCardBtn: "Slay Card",
    annualBurnLabel: "Estimasi Pengeluaran Tahunan",
    monthlyBurnLabel: "Pengeluaran Bulanan per Mata Uang",
    activePlansLabel: "Paket Aktif",
    activeTrialsLabel: "Trial Aktif",
    slayedPlansLabel: "Berhasil Dibatalkan",
    ratesHintMissing: "Atur kurs di Pengaturan untuk menggabungkan beberapa mata uang.",
    upcomingRenewalsTitle: "Perpanjangan & Akhir Trial Terdekat",
    upcomingRenewalsEmpty: "Belum ada jadwal perpanjangan atau akhir trial.",
    currencyBreakdownTitle: "Rincian Tahunan Multi-Mata Uang",
    currencyBreakdownEmpty: "Tambahkan langganan aktif untuk melihat rincian mata uang.",
    anomaliesTitle: "Peringatan Price Creep & Duplikasi",
    noAnomalies: "Tidak ada kenaikan harga (>3%) atau langganan kategori ganda yang terdeteksi.",
    priceCreepBadge: "Harga Naik",
    overlapBadge: "Duplikasi",
    ledgerTitle: "Daftar Langganan",
    filterSearchLabel: "Cari",
    filterStatusLabel: "Status",
    filterRiskLabel: "Filter Risiko",
    searchPlaceholder: "Cari nama layanan atau kategori...",
    filterStatusAll: "Semua Status",
    filterStatusActive: "Aktif",
    filterStatusPaused: "Dijeda",
    filterStatusSlayed: "Dibatalkan",
    filterZombieAll: "Semua Risiko",
    filterZombieHigh: "Risiko Zombie Tinggi",
    filterZombieTrials: "Free Trial",
    filterZombieCreep: "Kenaikan Harga",
    filterZombieOverlaps: "Kategori Ganda",
    emptySubscriptionsTitle: "Daftar langganan masih kosong",
    emptySubscriptionsBody:
      "Impor file CSV/OFX bank, pindai file email .eml, atau tambahkan langganan secara manual untuk mulai mengaudit biaya rutin.",
    slayGuideBtn: "Panduan Slay",
    markSlayedBtn: "Batalkan",
    editBtn: "Ubah",
    deleteBtn: "Hapus",
    confirmDeleteBtn: "Konfirmasi Hapus",
    cancelBtn: "Batal",
    saveBtn: "Simpan Langganan",
    importTitle: "Wizard Impor",
    importSubtitle:
      "Proses mutasi bank (CSV/OFX) atau pindai struk email (.eml, .mbox, IMAP baca-saja) secara lokal.",
    tabBankCsv: "CSV / OFX Bank",
    tabEmailScan: "Email Struk & IMAP",
    dropBankFileTitle: "Letakkan file mutasi CSV, OFX, atau QFX di sini",
    dropBankFileHint: "Mendukung format tanggal global dan pemisah desimal titik maupun koma.",
    chooseFileBtn: "Pilih File Lokal",
    sourceLabelInput: "Label Bank / Rekening",
    delimiterLabel: "Pemisah CSV",
    skipRowsLabel: "Lewati Baris Awal",
    dateFormatLabel: "Format Tanggal",
    decimalSepLabel: "Pemisah Desimal",
    invertSignLabel: "Bank mengekspor pengeluaran sebagai angka positif",
    savedProfilesLabel: "Profil Bank Tersimpan",
    previewImportBtn: "Pratinjau Deteksi",
    commitImportBtn: "Impor ke Vault",
    dropEmailTitle: "Letakkan file .eml atau .mbox di sini",
    dropEmailHint: "Mengekstrak tanggal akhir trial, vendor, dan jadwal tagihan secara lokal.",
    imapSetupTitle: "Koneksi IMAP Baca-Saja (App Password)",
    imapHostLabel: "Host IMAP",
    imapPortLabel: "Port (TLS)",
    imapUserLabel: "Username / Email",
    imapPasswordLabel: "App Password (disimpan di OS Keychain)",
    imapMailboxLabel: "Folder Mailbox",
    imapKeywordsLabel: "Kata Kunci Pencarian (pisahkan koma)",
    saveAndScanImapBtn: "Simpan ke Keychain & Pindai",
    savedImapSourcesTitle: "Sumber Email Tersimpan",
    scanNowBtn: "Pindai Sekarang",
    reviewCandidatesTitle: "Kandidat Terdeteksi Siap Dilacak",
    trackSubscriptionBtn: "Konfirmasi & Lacak",
    trackedLabel: "Dilacak",
    playbooksTitle: "Playbook Pembatalan Vendor",
    playbooksSubtitle:
      "Panduan komunitas berisi URL pembatalan langsung, peringatan dark pattern, dan template email legal.",
    playbookSearchPlaceholder: "Cari nama vendor, ID, atau deskripsi bank...",
    playbookSearchLabel: "Cari Vendor",
    playbookCategoryLabel: "Kategori",
    playbookDifficultyLabel: "Kesulitan",
    allCategories: "Semua Kategori",
    allDifficulties: "Semua Tingkat Kesulitan",
    openSlayGuideBtn: "Buka Panduan",
    trackFromPlaybookBtn: "Lacak Layanan",
    drawerDarkPatternsTitle: "Peringatan & Dark Pattern Terdeteksi",
    drawerStepsTitle: "Checklist Langkah Pembatalan",
    drawerEmailTemplateTitle: "Template Email Permintaan Pembatalan",
    drawerOpenCancelUrl: "Buka Halaman Pembatalan",
    drawerCopyUrl: "Salin URL",
    drawerCopyEmail: "Salin Template Email",
    copiedLabel: "Tersalin",
    supportRequiredNotice: "Vendor ini mungkin mewajibkan kontak CS atau pengajuan email pembatalan.",
    slayCardTitle: "Slay Card Aman Privasi",
    slayCardSubtitle:
      "Bagikan pencapaian penghematan tanpa membocorkan nama merchant, bank, atau data sensitif.",
    slayCardHideAmounts: "Sembunyikan nominal uang (tampilkan jumlah langganan saja)",
    slayCardExportPngBtn: "Ekspor PNG",
    slayCardPrivacyFootnote: "Ringkasan terverifikasi 100% lokal. Tanpa nama vendor atau data finansial.",
    slayCardSlayedUnit: "Langganan Dibatalkan",
    slayCardSavingsLabel: "Estimasi Penghematan Tahunan",
    settingsTitle: "Pengaturan & Pairing Ekstensi",
    settingsSubtitle: "Atur kurs mata uang, waktu pengingat, bahasa antarmuka, dan pairing ekstensi browser.",
    settingsAppearanceTitle: "Tampilan & Bahasa",
    settingsCurrencyTitle: "Mata Uang Dasar & Kurs",
    settingsAlertsTitle: "Aturan Notifikasi & Kalender",
    settingsPairingTitle: "Bridge Lokal Ekstensi Browser (127.0.0.1)",
    settingsBackupTitle: "Cadangan Lokal & Keamanan Vault",
    languageLabel: "Bahasa Antarmuka",
    updateRatesOnlineBtn: "Ambil Kurs Terbaru (Frankfurter)",
    runAlertCheckBtn: "Periksa Pengingat Sekarang",
    copyTokenBtn: "Salin Token Pairing",
    rotateTokenBtn: "Putar Token Baru",
    exportBackupBtn: "Ekspor Snapshot JSON",
    exportBackupPlaintextWarning:
      "Peringatan keamanan: Snapshot JSON diekspor dalam bentuk plaintext (tidak terenkripsi) dan memuat daftar langganan, sumber data, serta aturan pengingat. Simpan di lokasi aman atau hapus setelah digunakan.",
    confirmPlaintextExportBtn: "Konfirmasi Ekspor Plaintext",
  },
};
