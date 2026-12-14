import { addDaysIsoDate } from "../detector/trial-detector";
import type { BillingCycleDto } from "../types/bridge";
import type { CancellationDifficulty, DarkPattern, VendorCategory } from "../types/vendor";

export const POPULAR_CURRENCIES = [
  "USD",
  "EUR",
  "GBP",
  "IDR",
  "JPY",
  "SGD",
  "AUD",
  "CAD",
] as const;

export const VENDOR_CATEGORIES: readonly VendorCategory[] = [
  "ai-assistant",
  "cloud-storage",
  "communication",
  "design",
  "developer-tools",
  "ecommerce",
  "education",
  "finance",
  "fitness",
  "gaming",
  "music",
  "news-media",
  "productivity",
  "security",
  "streaming",
  "other",
];

const ZERO_DECIMAL_CURRENCIES = new Set(["JPY", "KRW", "VND", "CLP", "ISK", "IDR"]);
const THREE_DECIMAL_CURRENCIES = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);

export function isSafeHttpUrl(rawUrl: string | null | undefined): rawUrl is string {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function currencyDecimalPlaces(currency: string): number {
  const code = currency.trim().toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(code)) return 0;
  if (THREE_DECIMAL_CURRENCIES.has(code)) return 3;
  return 2;
}

export function minorUnitsToInputString(amountMinor: number | null, currency: string): string {
  if (amountMinor === null || !Number.isFinite(amountMinor) || amountMinor <= 0) {
    return "";
  }
  const decimals = currencyDecimalPlaces(currency);
  if (decimals === 0) {
    return String(Math.round(amountMinor));
  }
  return (amountMinor / 10 ** decimals).toFixed(decimals);
}

export function inputStringToMinorUnits(rawValue: string, currency: string): number | null {
  const trimmed = rawValue.trim().replace(/,/g, ".");
  if (!trimmed) {
    return 0;
  }
  const parsed = Number.parseFloat(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null;
  }
  const decimals = currencyDecimalPlaces(currency);
  return Math.round(parsed * 10 ** decimals);
}

export function formatMoneyDisplay(amountMinor: number, currency: string): string {
  const code = currency.trim().toUpperCase() || "USD";
  const decimals = currencyDecimalPlaces(code);
  const major = amountMinor / 10 ** decimals;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: code,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(major);
  } catch {
    return `${code} ${major.toFixed(decimals)}`;
  }
}

export function defaultTrialEndDate(daysAhead = 7): string {
  return addDaysIsoDate(new Date(), daysAhead);
}

export function formatDarkPatternLabel(pattern: DarkPattern): string {
  switch (pattern) {
    case "hidden_cancel_button":
      return "Hidden cancel button";
    case "retention_discount_maze":
      return "Retention discount maze";
    case "requires_phone_or_chat_support":
      return "Requires phone or chat support";
    case "early_termination_fee":
      return "Early termination fee";
    case "forced_pause_instead_of_cancel":
      return "Forced pause instead of cancel";
    case "no_email_confirmation":
      return "No email confirmation";
    case "app_store_billing_lock":
      return "App Store billing lock";
    case "account_deletion_required":
      return "Requires account deletion";
    case "cooling_off_delay":
      return "Cooling-off delay";
  }
}

export function formatDifficultyLabel(difficulty: CancellationDifficulty): string {
  switch (difficulty) {
    case "easy":
      return "Easy cancel";
    case "medium":
      return "Medium cancel";
    case "hard":
      return "Hard cancel";
  }
}

export function billingCycleToSelectValue(cycle: BillingCycleDto | null | undefined): string {
  if (!cycle) return "monthly";
  if (cycle.type === "custom_days") return "monthly";
  return cycle.type;
}

export function selectValueToBillingCycle(value: string): BillingCycleDto {
  switch (value) {
    case "weekly":
      return { type: "weekly" };
    case "biweekly":
      return { type: "biweekly" };
    case "quarterly":
      return { type: "quarterly" };
    case "semiannual":
      return { type: "semiannual" };
    case "annual":
      return { type: "annual" };
    default:
      return { type: "monthly" };
  }
}
