import { describe, expect, it } from "vitest";
import {
  annualizedMinor,
  daysUntilDate,
  evaluateZombieSignals,
  formatMoney,
  minorToMajorInput,
  parseMajorToMinor,
} from "./format";
import type { DashboardAnalyticsDto, SubscriptionDto, VendorPlaybookDto } from "./ipc";

describe("format and zombie scoring helpers", () => {
  it("converts minor and major currency values without float drift", () => {
    expect(parseMajorToMinor("15.99", "USD")).toBe(1599);
    expect(parseMajorToMinor("150000", "IDR")).toBe(150000);
    expect(minorToMajorInput(1599, "USD")).toBe("15.99");
    expect(minorToMajorInput(150000, "IDR")).toBe("150000");
    expect(formatMoney({ amount_minor: 1599, currency: "USD" }, "en-US")).toBe("$15.99");
  });

  it("annualizes billing cycles accurately", () => {
    expect(annualizedMinor(1000, { type: "monthly" })).toBe(12000);
    expect(annualizedMinor(500, { type: "weekly" })).toBe(26000);
    expect(annualizedMinor(1000, { type: "quarterly" })).toBe(4000);
    expect(annualizedMinor(1000, { type: "annual" })).toBe(1000);
  });

  it("calculates days until ISO date", () => {
    const ref = new Date(2026, 11, 11);
    expect(daysUntilDate("2026-12-14", ref)).toBe(3);
    expect(daysUntilDate("2026-12-10", ref)).toBe(-1);
  });

  it("computes deterministic zombie risk signals from real vault alerts", () => {
    const sub: SubscriptionDto = {
      id: "sub-1",
      vendor_id: "adobe-creative-cloud",
      display_name: "Adobe CC",
      category: "productivity",
      price: { amount_minor: 5999, currency: "USD" },
      billing_cycle: { type: "monthly" },
      next_billing_date: "2026-12-13",
      is_trial: true,
      trial_ends_at: "2026-12-13",
      status: "active",
      slayed_at: null,
      notes: null,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    };

    const analytics: DashboardAnalyticsDto = {
      base_currency: "USD",
      active_count: 1,
      trial_count: 1,
      slayed_count: 0,
      monthly_by_currency: [{ amount_minor: 5999, currency: "USD" }],
      annual_by_currency: [{ amount_minor: 71988, currency: "USD" }],
      estimated_annual_total_base: { amount_minor: 71988, currency: "USD" },
      overlaps: [],
      price_creeps: [
        {
          subscription_id: "sub-1",
          vendor_id: "adobe-creative-cloud",
          display_name: "Adobe CC",
          previous_average: { amount_minor: 5299, currency: "USD" },
          latest_amount: { amount_minor: 5999, currency: "USD" },
          increase_minor: 700,
          increase_percent: 13.2,
          latest_charged_at: "2026-11-13",
        },
      ],
    };

    const playbook: VendorPlaybookDto = {
      id: "adobe-creative-cloud",
      name: "Adobe Creative Cloud",
      category: "productivity",
      website: "https://adobe.com",
      billing_descriptors: ["ADOBE"],
      email_domains: ["adobe.com"],
      checkout_domains: ["commerce.adobe.com"],
      cancellation: {
        difficulty: "hard",
        direct_url: "https://account.adobe.com/plans",
        requires_support_contact: false,
        dark_patterns: ["early_termination_fee"],
        notes: null,
        steps: ["Open account plans"],
        email_template: null,
      },
    };

    const result = evaluateZombieSignals(sub, analytics, playbook);
    expect(result.level).toBe("high");
    expect(result.reasons).toContain("price_creep");
    expect(result.reasons).toContain("hard_cancel");
  });
});
