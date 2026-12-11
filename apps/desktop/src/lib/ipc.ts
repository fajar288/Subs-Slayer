import { invoke } from "@tauri-apps/api/core";

export interface MoneyDto {
  amount_minor: number;
  currency: string;
}

export type BillingCycleDto =
  | { type: "weekly" }
  | { type: "biweekly" }
  | { type: "monthly" }
  | { type: "quarterly" }
  | { type: "semiannual" }
  | { type: "annual" }
  | { type: "custom_days"; days: number };

export type SubscriptionStatusDto = "active" | "paused" | "slayed";

export interface SubscriptionDto {
  id: string;
  vendor_id: string | null;
  display_name: string;
  category: string;
  price: MoneyDto;
  billing_cycle: BillingCycleDto;
  next_billing_date: string | null;
  is_trial: boolean;
  trial_ends_at: string | null;
  status: SubscriptionStatusDto;
  slayed_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface UpsertSubscriptionInput {
  id?: string | null;
  vendor_id?: string | null;
  display_name: string;
  category: string;
  amount_minor: number;
  currency: string;
  billing_cycle: BillingCycleDto;
  next_billing_date?: string | null;
  is_trial: boolean;
  trial_ends_at?: string | null;
  status?: SubscriptionStatusDto | null;
  notes?: string | null;
}

export interface VaultStatusDto {
  initialized: boolean;
  unlocked: boolean;
  base_currency: string;
  db_path: string;
  playbook_count: number;
}

export interface PairingInfoDto {
  host: string;
  port: number;
  token: string;
  running: boolean;
}

export interface CurrencyRatesDto {
  base_currency: string;
  rates: Record<string, number>;
  updated_at: string | null;
}

export interface VendorPlaybookDto {
  id: string;
  name: string;
  category: string;
  website: string;
  billing_descriptors: string[];
  email_domains: string[];
  checkout_domains: string[];
  cancellation: {
    difficulty: "easy" | "medium" | "hard";
    direct_url: string | null;
    requires_support_contact: boolean;
    dark_patterns: string[];
    notes: string | null;
    steps: string[];
    email_template: string | null;
  };
}

export interface DetectedSubscriptionDto {
  vendor_id: string | null;
  display_name: string;
  category: string;
  normalized_key: string;
  billing_cycle: BillingCycleDto;
  latest_price: MoneyDto;
  average_price: MoneyDto;
  last_charged_at: string;
  next_billing_date: string | null;
  occurrence_count: number;
  transaction_ids: string[];
  confidence: number;
}

export interface PriceCreepFindingDto {
  subscription_id: string | null;
  vendor_id: string | null;
  display_name: string;
  previous_average: MoneyDto;
  latest_amount: MoneyDto;
  increase_minor: number;
  increase_percent: number;
  latest_charged_at: string;
}

export interface CategoryOverlapDto {
  category: string;
  subscriptions: SubscriptionDto[];
  total_annual_by_currency: MoneyDto[];
}

export interface DashboardAnalyticsDto {
  base_currency: string;
  active_count: number;
  trial_count: number;
  slayed_count: number;
  monthly_by_currency: MoneyDto[];
  annual_by_currency: MoneyDto[];
  estimated_annual_total_base: MoneyDto | null;
  overlaps: CategoryOverlapDto[];
  price_creeps: PriceCreepFindingDto[];
}

export type ColumnSelectorDto =
  | { by: "name"; value: string }
  | { by: "index"; value: number };

export type AmountColumnModeDto =
  | { mode: "single_signed"; amount: ColumnSelectorDto }
  | {
      mode: "amount_with_type";
      amount: ColumnSelectorDto;
      type_column: ColumnSelectorDto;
      debit_values: string[];
      credit_values: string[];
    }
  | {
      mode: "separate_debit_credit";
      debit: ColumnSelectorDto;
      credit: ColumnSelectorDto;
    };

export type DateFormatDto = "auto" | "iso_ymd" | "dmy" | "mdy";
export type DecimalSeparatorDto = "auto" | "dot" | "comma";

export interface CsvBankProfileDto {
  id: string;
  name: string;
  delimiter: number;
  has_header: boolean;
  skip_rows: number;
  date_format: DateFormatDto;
  day_first_fallback: boolean;
  decimal_separator: DecimalSeparatorDto;
  invert_sign: boolean;
  mapping: {
    date: ColumnSelectorDto;
    description: ColumnSelectorDto;
    amount_mode: AmountColumnModeDto;
    currency: ColumnSelectorDto | null;
    default_currency: string;
  };
}

export interface StatementImportResultDto {
  source_id: string | null;
  parsed_count: number;
  inserted_count: number;
  duplicates_skipped: number;
  detected_subscriptions: DetectedSubscriptionDto[];
  price_creeps: PriceCreepFindingDto[];
}

export type EmailFindingKindDto =
  | "trial_confirmation"
  | "receipt"
  | "renewal_notice"
  | "cancellation_confirmation";

export interface ExtractedEmailFindingDto {
  message_id: string | null;
  sender_address: string | null;
  sender_domain: string | null;
  subject: string;
  received_at: string | null;
  matched_vendor_id: string | null;
  vendor_name: string | null;
  kind: EmailFindingKindDto;
  is_trial: boolean;
  trial_ends_at: string | null;
  next_billing_date: string | null;
  amount: MoneyDto | null;
  billing_cycle: BillingCycleDto | null;
  confidence: number;
}

export interface ImapScanConfigDto {
  host: string;
  port: number;
  username: string;
  mailbox: string;
  keywords: string[];
  since: string | null;
  max_messages: number;
}

export type SourceKindDto =
  | "csv_profile"
  | "ofx_import"
  | "imap_account"
  | "eml_import"
  | "browser_ext"
  | "manual";

export interface SourceDto {
  id: string;
  kind: SourceKindDto;
  label: string;
  config_json: Record<string, unknown> | null;
  last_synced_at: string | null;
  created_at: string;
}

export type AlertChannelDto = "desktop_notification" | "calendar_ics" | "in_app";
export type AlertTriggerKindDto =
  | "trial_ending"
  | "renewal_upcoming"
  | "price_creep"
  | "overlap_detected";

export interface AlertRuleDto {
  id: string;
  name: string;
  trigger_kind: AlertTriggerKindDto;
  lead_days: number;
  channels: AlertChannelDto[];
  enabled: boolean;
}

export const IPC_COMMANDS = {
  getVaultStatus: "get_vault_status",
  completeOnboarding: "complete_onboarding",
  unlockVault: "unlock_vault",
  lockVault: "lock_vault",
  listSources: "list_sources",
  setBaseCurrency: "set_base_currency",
  inspectCsvHeaders: "inspect_csv_file_headers",
  inspectCsvBytes: "inspect_csv_bytes",
  importCsvTransactions: "import_csv_transactions",
  importCsvBytes: "import_csv_bytes",
  importOfxTransactions: "import_ofx_transactions",
  importOfxBytes: "import_ofx_bytes",
  scanLocalEmailFile: "scan_local_email_file",
  scanLocalEmailBytes: "scan_local_email_bytes",
  saveImapSource: "save_imap_source",
  scanImapSource: "scan_imap_source",
  listSubscriptions: "list_subscriptions",
  upsertSubscription: "upsert_subscription",
  slaySubscription: "slay_subscription",
  deleteSubscription: "delete_subscription",
  getDashboardAnalytics: "get_dashboard_analytics",
  listPlaybooks: "list_playbooks",
  getPlaybook: "get_playbook",
  listAlertRules: "list_alert_rules",
  upsertAlertRule: "upsert_alert_rule",
  runAlertCheck: "run_alert_check",
  exportIcsCalendar: "export_ics_calendar",
  getCurrencyRates: "get_currency_rates",
  setManualCurrencyRate: "set_manual_currency_rate",
  updateCurrencyRatesOnline: "update_currency_rates_online",
  getPairingInfo: "get_pairing_info",
  regeneratePairingToken: "regenerate_pairing_token",
  exportVaultBackupJson: "export_vault_backup_json",
  writeBinaryFile: "write_binary_file",
} as const;

export const subsslayerIpc = {
  getVaultStatus: () => invoke<VaultStatusDto>(IPC_COMMANDS.getVaultStatus),
  completeOnboarding: (baseCurrency: string, syncPlaybooks = true) =>
    invoke<VaultStatusDto>(IPC_COMMANDS.completeOnboarding, {
      baseCurrency,
      syncPlaybooks,
    }),
  unlockVault: () => invoke<VaultStatusDto>(IPC_COMMANDS.unlockVault),
  lockVault: () => invoke<VaultStatusDto>(IPC_COMMANDS.lockVault),
  listSources: () => invoke<SourceDto[]>(IPC_COMMANDS.listSources),
  setBaseCurrency: (baseCurrency: string) =>
    invoke<VaultStatusDto>(IPC_COMMANDS.setBaseCurrency, { baseCurrency }),
  inspectCsvHeaders: (path: string, delimiter?: number, skipRows?: number) =>
    invoke<string[]>(IPC_COMMANDS.inspectCsvHeaders, {
      path,
      delimiter: delimiter ?? null,
      skipRows: skipRows ?? null,
    }),
  inspectCsvBytes: (bytes: number[], delimiter?: number, skipRows?: number) =>
    invoke<string[]>(IPC_COMMANDS.inspectCsvBytes, {
      bytes,
      delimiter: delimiter ?? null,
      skipRows: skipRows ?? null,
    }),
  importCsvTransactions: (
    sourceLabel: string,
    path: string,
    profile: CsvBankProfileDto,
    dryRun: boolean,
  ) =>
    invoke<StatementImportResultDto>(IPC_COMMANDS.importCsvTransactions, {
      sourceLabel,
      path,
      profile,
      dryRun,
    }),
  importCsvBytes: (
    sourceLabel: string,
    bytes: number[],
    profile: CsvBankProfileDto,
    dryRun: boolean,
  ) =>
    invoke<StatementImportResultDto>(IPC_COMMANDS.importCsvBytes, {
      sourceLabel,
      bytes,
      profile,
      dryRun,
    }),
  importOfxTransactions: (
    sourceLabel: string,
    path: string,
    defaultCurrency: string,
    dryRun: boolean,
  ) =>
    invoke<StatementImportResultDto>(IPC_COMMANDS.importOfxTransactions, {
      sourceLabel,
      path,
      defaultCurrency,
      dryRun,
    }),
  importOfxBytes: (
    sourceLabel: string,
    bytes: number[],
    defaultCurrency: string,
    dryRun: boolean,
  ) =>
    invoke<StatementImportResultDto>(IPC_COMMANDS.importOfxBytes, {
      sourceLabel,
      bytes,
      defaultCurrency,
      dryRun,
    }),
  scanLocalEmailFile: (path: string) =>
    invoke<ExtractedEmailFindingDto[]>(IPC_COMMANDS.scanLocalEmailFile, { path }),
  scanLocalEmailBytes: (fileName: string, bytes: number[]) =>
    invoke<ExtractedEmailFindingDto[]>(IPC_COMMANDS.scanLocalEmailBytes, {
      fileName,
      bytes,
    }),
  saveImapSource: (label: string, config: ImapScanConfigDto, password: string) =>
    invoke<SourceDto>(IPC_COMMANDS.saveImapSource, { label, config, password }),
  scanImapSource: (sourceId: string) =>
    invoke<ExtractedEmailFindingDto[]>(IPC_COMMANDS.scanImapSource, { sourceId }),
  listSubscriptions: (status?: SubscriptionStatusDto | null) =>
    invoke<SubscriptionDto[]>(IPC_COMMANDS.listSubscriptions, { status: status ?? null }),
  upsertSubscription: (input: UpsertSubscriptionInput) =>
    invoke<SubscriptionDto>(IPC_COMMANDS.upsertSubscription, { input }),
  slaySubscription: (id: string) =>
    invoke<SubscriptionDto>(IPC_COMMANDS.slaySubscription, { id }),
  deleteSubscription: (id: string) =>
    invoke<boolean>(IPC_COMMANDS.deleteSubscription, { id }),
  getDashboardAnalytics: () =>
    invoke<DashboardAnalyticsDto>(IPC_COMMANDS.getDashboardAnalytics),
  listPlaybooks: (category?: string | null, search?: string | null) =>
    invoke<VendorPlaybookDto[]>(IPC_COMMANDS.listPlaybooks, {
      category: category ?? null,
      search: search ?? null,
    }),
  getPlaybook: (id: string) =>
    invoke<VendorPlaybookDto | null>(IPC_COMMANDS.getPlaybook, { id }),
  listAlertRules: () => invoke<AlertRuleDto[]>(IPC_COMMANDS.listAlertRules),
  upsertAlertRule: (rule: AlertRuleDto) =>
    invoke<AlertRuleDto>(IPC_COMMANDS.upsertAlertRule, { rule }),
  runAlertCheck: () => invoke<number>(IPC_COMMANDS.runAlertCheck),
  exportIcsCalendar: (outputPath?: string | null, includeInactive = false) =>
    invoke<string>(IPC_COMMANDS.exportIcsCalendar, {
      outputPath: outputPath ?? null,
      includeInactive,
    }),
  getCurrencyRates: () => invoke<CurrencyRatesDto>(IPC_COMMANDS.getCurrencyRates),
  setManualCurrencyRate: (currencyCode: string, rateToBase: number) =>
    invoke<CurrencyRatesDto>(IPC_COMMANDS.setManualCurrencyRate, {
      currencyCode,
      rateToBase,
    }),
  updateCurrencyRatesOnline: () =>
    invoke<CurrencyRatesDto>(IPC_COMMANDS.updateCurrencyRatesOnline),
  getPairingInfo: () => invoke<PairingInfoDto>(IPC_COMMANDS.getPairingInfo),
  regeneratePairingToken: () =>
    invoke<PairingInfoDto>(IPC_COMMANDS.regeneratePairingToken),
  exportVaultBackupJson: (outputPath?: string | null) =>
    invoke<string>(IPC_COMMANDS.exportVaultBackupJson, {
      outputPath: outputPath ?? null,
    }),
  writeBinaryFile: (path: string, base64Data: string) =>
    invoke<void>(IPC_COMMANDS.writeBinaryFile, { path, base64Data }),
};
