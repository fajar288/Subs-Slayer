import {
  extractHostnameFromUrl,
  matchVendorByHostname,
  type VendorMatchType,
} from "../registry/vendor-matcher";
import type { BillingCycleDto } from "../types/bridge";
import type { VendorPlaybook } from "../types/vendor";

export interface PageDetectionInput {
  url: string;
  title?: string;
  headingsText?: string;
  ctaTexts?: string[];
  bodyTextSample?: string;
  hasPaymentInputs?: boolean;
}

export interface ExtractedTrialDetails {
  trialDays: number | null;
  suggestedTrialEndsAt: string | null;
  suggestedAmountMinor: number | null;
  suggestedCurrency: string | null;
  suggestedBillingCycle: BillingCycleDto | null;
}

export type DetectionConfidence = "high" | "medium" | "low" | "none";

export interface PageDetectionResult {
  isCheckoutOrTrial: boolean;
  isTrialPage: boolean;
  confidence: DetectionConfidence;
  score: number;
  hostname: string;
  url: string;
  vendor: VendorPlaybook | null;
  vendorMatchType: VendorMatchType | null;
  hasDarkPatterns: boolean;
  signals: string[];
  extractedTrial: ExtractedTrialDetails;
}

const KNOWN_PAYMENT_HOSTS = new Set([
  "checkout.stripe.com",
  "buy.stripe.com",
  "billing.stripe.com",
  "pay.paddle.com",
  "checkout.paddle.com",
  "checkout.lemonsqueezy.com",
  "secure.2checkout.com",
]);

const CHECKOUT_URL_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  {
    label: "url:checkout",
    regex: /(?:^|[/?&=])(checkout|order|payment|pay|billing)(?:$|[/?&=])/i,
  },
  {
    label: "url:subscribe",
    regex: /(?:^|[/?&=])(subscribe|subscription|plans?|pricing|upgrade|membership)(?:$|[/?&=])/i,
  },
];

const TRIAL_URL_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  {
    label: "url:trial",
    regex: /(?:^|[/?&=])(?:start-)?(?:free-)?trial(?:-signup)?(?:$|[/?&=])/i,
  },
];

const TRIAL_KEYWORD_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: "kw:free-trial", regex: /\b(free\s+trial|start\s+(your\s+)?free\s+trial|try\s+(it\s+)?for\s+free|uji\s+coba\s+gratis|coba\s+gratis)\b/i },
  { label: "kw:duration-trial", regex: /\b\d{1,3}[\s-]*(day|days|week|weeks|month|months|hari|minggu|bulan)\s+(free\s+)?(trial|free|uji\s+coba)\b/i },
  { label: "kw:auto-renew", regex: /\b(auto[\s-]?renews?|automatically\s+renews?|after\s+(your\s+)?trial|perpanjang\s+otomatis|cancel\s+anytime)\b/i },
];

const CHECKOUT_CTA_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(start\s+(my\s+|your\s+)?(free\s+)?trial|try\s+free|subscribe(\s+now)?|complete\s+(purchase|order)|pay\s+now|continue\s+to\s+payment|start\s+membership|mulai\s+uji\s+coba|langganan)\b/i,
];

const ZERO_DECIMAL_CURRENCIES = new Set(["JPY", "KRW", "VND", "CLP", "ISK", "IDR"]);
const THREE_DECIMAL_CURRENCIES = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);

function decimalPlacesForCurrency(currency: string): number {
  if (ZERO_DECIMAL_CURRENCIES.has(currency)) return 0;
  if (THREE_DECIMAL_CURRENCIES.has(currency)) return 3;
  return 2;
}

/**
 * Adds whole days to a UTC calendar date and formats it as `YYYY-MM-DD`.
 */
export function addDaysIsoDate(baseDate: Date, daysToAdd: number): string {
  const utcMidnight = Date.UTC(
    baseDate.getUTCFullYear(),
    baseDate.getUTCMonth(),
    baseDate.getUTCDate() + daysToAdd,
  );
  return new Date(utcMidnight).toISOString().slice(0, 10);
}

function parseAmountToMinorUnits(rawNumber: string, currency: string): number | null {
  let cleaned = rawNumber.trim().replace(/\s+/g, "");
  if (!cleaned) return null;

  const decimals = decimalPlacesForCurrency(currency);
  const commaCount = (cleaned.match(/,/g) ?? []).length;
  const dotCount = (cleaned.match(/\./g) ?? []).length;

  if (commaCount > 0 && dotCount > 0) {
    // Whichever separator appears last is the decimal separator (e.g., 1.299,00 vs 1,299.00).
    if (cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")) {
      cleaned = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      cleaned = cleaned.replace(/,/g, "");
    }
  } else if (commaCount > 0) {
    const parts = cleaned.split(",");
    const frac = parts[1];
    if (parts.length === 2 && frac !== undefined && frac.length <= 2 && decimals > 0) {
      cleaned = `${parts[0] ?? "0"}.${frac}`;
    } else {
      cleaned = cleaned.replace(/,/g, "");
    }
  } else if (dotCount > 1) {
    cleaned = cleaned.replace(/\./g, "");
  } else if (dotCount === 1 && decimals === 0) {
    const parts = cleaned.split(".");
    const frac = parts[1];
    if (frac !== undefined && frac.length === 3) {
      cleaned = cleaned.replace(/\./g, "");
    }
  }

  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }
  return Math.round(parsed * 10 ** decimals);
}

function unitToDays(count: number, unit: string): number {
  const lower = unit.toLowerCase();
  if (lower.startsWith("week") || lower.startsWith("minggu")) return count * 7;
  if (lower.startsWith("month") || lower.startsWith("bulan")) return count * 30;
  return count;
}

/**
 * Extracts trial duration, suggested trial-end date, price, currency, and billing cycle
 * from local page text without sending any data off-device.
 */
export function extractTrialDetails(
  text: string,
  referenceDate = new Date(),
): ExtractedTrialDetails {
  let trialDays: number | null = null;
  const durationRegexes = [
    /\b(\d{1,3})[\s-]*(day|days|week|weeks|month|months|hari|minggu|bulan)\s+(?:free\s+)?(?:trial|free|uji\s+coba)\b/i,
    /\b(?:free\s+(?:for|trial\s+for)|try\s+free\s+for|uji\s+coba\s+gratis\s+(?:selama)?)\s*(\d{1,3})\s*(day|days|week|weeks|month|months|hari|minggu|bulan)\b/i,
  ];

  for (const rx of durationRegexes) {
    const match = rx.exec(text);
    const rawCount = match?.[1];
    const unit = match?.[2];
    if (rawCount && unit) {
      const count = Number.parseInt(rawCount, 10);
      if (Number.isFinite(count) && count >= 1) {
        const days = Math.min(365, Math.max(1, unitToDays(count, unit)));
        trialDays = days;
        break;
      }
    }
  }

  const suggestedTrialEndsAt =
    trialDays !== null ? addDaysIsoDate(referenceDate, trialDays) : null;

  let suggestedAmountMinor: number | null = null;
  let suggestedCurrency: string | null = null;
  let suggestedBillingCycle: BillingCycleDto | null = null;

  const priceRegex =
    /(US\$|\$|€|£|¥|Rp\.?|IDR|USD|EUR|GBP|JPY)\s*([0-9][0-9.,]*)(?:\s*(?:\/|per\s+)?\s*(mo|month|yr|year|annually|wk|week|bulan|tahun))?/i;
  const priceMatch = priceRegex.exec(text);
  const rawPrefix = priceMatch?.[1];
  const rawNumber = priceMatch?.[2];
  if (rawPrefix && rawNumber) {
    const prefix = rawPrefix.toUpperCase().replace(".", "");
    const currencyMap: Record<string, string> = {
      $: "USD",
      US$: "USD",
      USD: "USD",
      "€": "EUR",
      EUR: "EUR",
      "£": "GBP",
      GBP: "GBP",
      "¥": "JPY",
      JPY: "JPY",
      RP: "IDR",
      IDR: "IDR",
    };
    const currency = currencyMap[prefix] ?? null;
    if (currency) {
      const minor = parseAmountToMinorUnits(rawNumber, currency);
      if (minor !== null) {
        suggestedAmountMinor = minor;
        suggestedCurrency = currency;
      }
    }
    const period = priceMatch[3]?.toLowerCase() ?? "";
    if (period === "mo" || period === "month" || period === "bulan") {
      suggestedBillingCycle = { type: "monthly" };
    } else if (period === "yr" || period === "year" || period === "annually" || period === "tahun") {
      suggestedBillingCycle = { type: "annual" };
    } else if (period === "wk" || period === "week") {
      suggestedBillingCycle = { type: "weekly" };
    }
  }

  return {
    trialDays,
    suggestedTrialEndsAt,
    suggestedAmountMinor,
    suggestedCurrency,
    suggestedBillingCycle,
  };
}

/**
 * Evaluates a browser page strictly locally against the cached vendor registry and
 * deterministic checkout / free-trial heuristics.
 */
export function detectCheckoutOrTrialPage(
  input: PageDetectionInput,
  vendors: readonly VendorPlaybook[],
  referenceDate = new Date(),
): PageDetectionResult {
  const hostname = extractHostnameFromUrl(input.url);
  if (!hostname) {
    return {
      isCheckoutOrTrial: false,
      isTrialPage: false,
      confidence: "none",
      score: 0,
      hostname: "",
      url: input.url,
      vendor: null,
      vendorMatchType: null,
      hasDarkPatterns: false,
      signals: [],
      extractedTrial: {
        trialDays: null,
        suggestedTrialEndsAt: null,
        suggestedAmountMinor: null,
        suggestedCurrency: null,
        suggestedBillingCycle: null,
      },
    };
  }

  const signals: string[] = [];
  let score = 0;

  const vendorMatch = matchVendorByHostname(hostname, vendors);
  if (vendorMatch) {
    signals.push(`vendor:${vendorMatch.matchType}:${vendorMatch.vendor.id}`);
    if (vendorMatch.matchType === "checkout_domain") {
      score += 35;
    }
  }

  if (KNOWN_PAYMENT_HOSTS.has(hostname)) {
    signals.push(`payment-host:${hostname}`);
    score += 40;
  }

  let parsedUrl: URL | null = null;
  try {
    parsedUrl = new URL(input.url);
  } catch {
    parsedUrl = null;
  }
  const urlPathAndQuery = parsedUrl ? `${parsedUrl.pathname}${parsedUrl.search}` : "";

  let hasUrlCheckout = false;
  for (const pattern of CHECKOUT_URL_PATTERNS) {
    if (pattern.regex.test(urlPathAndQuery)) {
      signals.push(pattern.label);
      hasUrlCheckout = true;
    }
  }
  if (hasUrlCheckout) {
    score += 30;
  }

  let hasUrlTrial = false;
  for (const pattern of TRIAL_URL_PATTERNS) {
    if (pattern.regex.test(urlPathAndQuery)) {
      signals.push(pattern.label);
      hasUrlTrial = true;
    }
  }
  if (hasUrlTrial) {
    score += 30;
  }

  if (input.hasPaymentInputs) {
    signals.push("dom:payment-inputs");
    score += 35;
  }

  const combinedText = [
    input.title ?? "",
    input.headingsText ?? "",
    (input.ctaTexts ?? []).join(" "),
    input.bodyTextSample ?? "",
  ]
    .join("\n")
    .trim();

  let trialKeywordHits = 0;
  for (const pattern of TRIAL_KEYWORD_PATTERNS) {
    if (pattern.regex.test(combinedText)) {
      signals.push(pattern.label);
      trialKeywordHits += 1;
    }
  }
  if (trialKeywordHits >= 2) {
    score += 35;
  } else if (trialKeywordHits === 1) {
    score += 25;
  }

  const ctaCorpus = [...(input.ctaTexts ?? []), input.title ?? ""].join(" ");
  if (CHECKOUT_CTA_PATTERNS.some((rx) => rx.test(ctaCorpus))) {
    signals.push("dom:checkout-cta");
    score += 20;
  }

  const extractedTrial = extractTrialDetails(combinedText, referenceDate);
  const isCheckoutOrTrial = score >= 45;
  const isTrialPage =
    isCheckoutOrTrial &&
    (trialKeywordHits > 0 || hasUrlTrial || extractedTrial.trialDays !== null);

  let confidence: DetectionConfidence = "none";
  if (score >= 70) {
    confidence = "high";
  } else if (score >= 45) {
    confidence = "medium";
  } else if (score >= 25) {
    confidence = "low";
  }

  const vendor = vendorMatch?.vendor ?? null;
  const hasDarkPatterns = Boolean(
    vendor &&
      (vendor.cancellation.difficulty === "hard" ||
        vendor.cancellation.dark_patterns.length > 0 ||
        vendor.cancellation.requires_support_contact),
  );

  return {
    isCheckoutOrTrial,
    isTrialPage,
    confidence,
    score,
    hostname,
    url: input.url,
    vendor,
    vendorMatchType: vendorMatch?.matchType ?? null,
    hasDarkPatterns,
    signals,
    extractedTrial,
  };
}
