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

export interface DashboardAnalyticsDto {
  base_currency: string;
  active_count: number;
  trial_count: number;
  slayed_count: number;
  monthly_by_currency: MoneyDto[];
  annual_by_currency: MoneyDto[];
  estimated_annual_total_base: MoneyDto | null;
  overlaps: Array<{
    category: string;
    subscriptions: SubscriptionDto[];
    total_annual_by_currency: MoneyDto[];
  }>;
  price_creeps: Array<{
    subscription_id: string | null;
    vendor_id: string | null;
    display_name: string;
    previous_average: MoneyDto;
    latest_amount: MoneyDto;
    increase_minor: number;
    increase_percent: number;
    latest_charged_at: string;
  }>;
}

export const IPC_COMMANDS = {
  getVaultStatus: "get_vault_status",
  completeOnboarding: "complete_onboarding",
  unlockVault: "unlock_vault",
  lockVault: "lock_vault",
  inspectCsvHeaders: "inspect_csv_file_headers",
  importCsvTransactions: "import_csv_transactions",
  importOfxTransactions: "import_ofx_transactions",
  scanLocalEmailFile: "scan_local_email_file",
  saveImapSource: "save_imap_source",
  scanImapSource: "scan_imap_source",
  listSubscriptions: "list_subscriptions",
  upsertSubscription: "upsert_subscription",
  slaySubscription: "slay_subscription",
  deleteSubscription: "delete_subscription",
  getDashboardAnalytics: "get_dashboard_analytics",
  listPlaybooks: "list_playbooks",
  getPlaybook: "get_playbook",
  exportIcsCalendar: "export_ics_calendar",
  runAlertCheck: "run_alert_check",
  getCurrencyRates: "get_currency_rates",
  setManualCurrencyRate: "set_manual_currency_rate",
  updateCurrencyRatesOnline: "update_currency_rates_online",
  getPairingInfo: "get_pairing_info",
  regeneratePairingToken: "regenerate_pairing_token",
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
  exportIcsCalendar: (outputPath?: string | null, includeInactive = false) =>
    invoke<string>(IPC_COMMANDS.exportIcsCalendar, {
      outputPath: outputPath ?? null,
      includeInactive,
    }),
  runAlertCheck: () => invoke<number>(IPC_COMMANDS.runAlertCheck),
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
};
