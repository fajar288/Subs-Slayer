import type {
  BillingCycleDto,
  DashboardAnalyticsDto,
  MoneyDto,
  SubscriptionDto,
  VendorPlaybookDto,
} from "./ipc";

const ZERO_DECIMAL_CURRENCIES = new Set(["JPY", "KRW", "VND", "CLP", "ISK", "IDR"]);
const THREE_DECIMAL_CURRENCIES = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);

export const POPULAR_CURRENCIES = [
  "USD",
  "EUR",
  "GBP",
  "IDR",
  "JPY",
  "SGD",
  "AUD",
  "CAD",
  "CHF",
  "INR",
] as const;

export function isSafeHttpUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function getCurrencyDecimalPlaces(currency: string): number {
  const code = currency.trim().toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(code)) return 0;
  if (THREE_DECIMAL_CURRENCIES.has(code)) return 3;
  return 2;
}

export function formatMoney(money: MoneyDto, locale = "en-US"): string {
  const code = money.currency.trim().toUpperCase();
  const decimals = getCurrencyDecimalPlaces(code);
  const major = money.amount_minor / 10 ** decimals;
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(major);
  } catch {
    return `${code} ${major.toFixed(decimals)}`;
  }
}

export function minorToMajorInput(amountMinor: number, currency: string): string {
  const decimals = getCurrencyDecimalPlaces(currency);
  const major = amountMinor / 10 ** decimals;
  return decimals === 0 ? String(Math.round(major)) : major.toFixed(decimals);
}

export function parseMajorToMinor(rawInput: string, currency: string): number | null {
  const cleaned = rawInput.trim().replaceAll(",", ".");
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  const decimals = getCurrencyDecimalPlaces(currency);
  return Math.round(parsed * 10 ** decimals);
}

export function formatBillingCycle(cycle: BillingCycleDto): string {
  switch (cycle.type) {
    case "weekly":
      return "Weekly";
    case "biweekly":
      return "Biweekly";
    case "monthly":
      return "Monthly";
    case "quarterly":
      return "Quarterly";
    case "semiannual":
      return "Semiannual";
    case "annual":
      return "Annual";
    case "custom_days":
      return `Every ${cycle.days}d`;
  }
}

export function annualizedMinor(amountMinor: number, cycle: BillingCycleDto): number {
  switch (cycle.type) {
    case "weekly":
      return amountMinor * 52;
    case "biweekly":
      return amountMinor * 26;
    case "monthly":
      return amountMinor * 12;
    case "quarterly":
      return amountMinor * 4;
    case "semiannual":
      return amountMinor * 2;
    case "annual":
      return amountMinor;
    case "custom_days":
      return cycle.days > 0 ? Math.round((amountMinor * 365) / cycle.days) : amountMinor;
  }
}

export function daysUntilDate(isoDate: string | null, referenceDate = new Date()): number | null {
  if (!isoDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!match) return null;
  const targetUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const refUtc = Date.UTC(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate(),
  );
  return Math.round((targetUtc - refUtc) / 86_400_000);
}

export interface ZombieSignalSummary {
  score: number;
  level: "low" | "watch" | "high";
  reasons: string[];
}

/**
 * Computes a deterministic risk/zombie score (0-100) from real vault signals:
 * expiring trial, price-creep alert, category overlap, or hard dark-pattern playbook.
 */
export function evaluateZombieSignals(
  sub: SubscriptionDto,
  analytics: DashboardAnalyticsDto | null,
  playbook: VendorPlaybookDto | null,
): ZombieSignalSummary {
  if (sub.status === "slayed") {
    return { score: 0, level: "low", reasons: [] };
  }

  let score = 0;
  const reasons: string[] = [];

  if (sub.is_trial) {
    const days = daysUntilDate(sub.trial_ends_at ?? sub.next_billing_date);
    if (days !== null && days <= 3) {
      score += 40;
      reasons.push("trial_urgent");
    } else {
      score += 20;
      reasons.push("active_trial");
    }
  }

  const hasCreep = analytics?.price_creeps.some(
    (c) =>
      c.subscription_id === sub.id ||
      (sub.vendor_id && c.vendor_id === sub.vendor_id) ||
      c.display_name.toLowerCase() === sub.display_name.toLowerCase(),
  );
  if (hasCreep) {
    score += 30;
    reasons.push("price_creep");
  }

  const hasOverlap = analytics?.overlaps.some((o) =>
    o.subscriptions.some((item) => item.id === sub.id),
  );
  if (hasOverlap) {
    score += 25;
    reasons.push("category_overlap");
  }

  if (playbook?.cancellation.difficulty === "hard") {
    score += 20;
    reasons.push("hard_cancel");
  }

  if (sub.status === "paused") {
    score += 15;
    reasons.push("paused_plan");
  }

  const clamped = Math.min(100, score);
  const level = clamped >= 50 ? "high" : clamped >= 25 ? "watch" : "low";
  return { score: clamped, level, reasons };
}
