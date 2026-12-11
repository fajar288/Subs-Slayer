import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import type { Page } from "@playwright/test";

const vendorsDir = path.resolve(process.cwd(), "registry", "vendors");

export interface MockPlaybook {
  id: string;
  name: string;
  category: string;
  website: string;
  billing_descriptors: string[];
  email_domains: string[];
  checkout_domains?: string[];
  cancellation: {
    difficulty: "easy" | "medium" | "hard";
    direct_url?: string | null;
    requires_support_contact: boolean;
    dark_patterns?: string[];
    notes?: string | null;
    steps: string[];
    email_template?: string | null;
  };
}

export function loadRealPlaybooks(): MockPlaybook[] {
  const files = fs
    .readdirSync(vendorsDir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort();
  return files.map((file) => {
    const raw = fs.readFileSync(path.join(vendorsDir, file), "utf8");
    const parsed = YAML.parse(raw) as MockPlaybook;
    return {
      ...parsed,
      checkout_domains: parsed.checkout_domains ?? [],
      cancellation: {
        ...parsed.cancellation,
        direct_url: parsed.cancellation.direct_url ?? null,
        dark_patterns: parsed.cancellation.dark_patterns ?? [],
        notes: parsed.cancellation.notes ?? null,
        email_template: parsed.cancellation.email_template ?? null,
      },
    };
  });
}

export interface TauriMockOptions {
  initialized?: boolean;
  unlocked?: boolean;
  baseCurrency?: string;
  failFirstVaultCheck?: boolean;
  initialSubscriptions?: Array<Record<string, unknown>>;
  priceCreeps?: Array<Record<string, unknown>>;
}

export async function installTauriMock(page: Page, options: TauriMockOptions = {}) {
  const playbooks = loadRealPlaybooks();
  const config = {
    initialized: options.initialized ?? false,
    unlocked: options.unlocked ?? false,
    baseCurrency: options.baseCurrency ?? "USD",
    failFirstVaultCheck: options.failFirstVaultCheck ?? false,
    initialSubscriptions: options.initialSubscriptions ?? [],
    priceCreeps: options.priceCreeps ?? [],
    playbooks,
  };

  await page.addInitScript((init) => {
    let vaultStatus = {
      initialized: init.initialized,
      unlocked: init.unlocked,
      base_currency: init.baseCurrency,
      db_path: "local-encrypted://subsslayer/vault.db",
      playbook_count: init.playbooks.length,
    };
    let pairingInfo = {
      host: "127.0.0.1",
      port: 47832,
      token: "subsslayer-demo-pairing-token-9f4c",
      running: true,
    };
    let subs = [...init.initialSubscriptions];
    let sources: Array<Record<string, unknown>> = [];
    let currencyRates = {
      base_currency: init.baseCurrency,
      rates: { EUR: 0.92, GBP: 0.79, IDR: 15800, JPY: 152 },
      updated_at: "2026-12-11T09:00:00Z",
    };
    let alertRules = [
      {
        id: "rule-trial-h3",
        name: "Trial Ending (H-3)",
        trigger_kind: "trial_ending",
        lead_days: 3,
        channels: ["desktop_notification", "calendar_ics"],
        enabled: true,
      },
      {
        id: "rule-renewal-h1",
        name: "Renewal Notice (H-1)",
        trigger_kind: "renewal_upcoming",
        lead_days: 1,
        channels: ["desktop_notification"],
        enabled: true,
      },
    ];
    let vaultStatusCalls = 0;
    let nextCallbackId = 1;
    const callbacks = new Map<number, (payload: unknown) => void>();

    function annualMultiplier(cycle: { type: string; days?: number }): number {
      switch (cycle?.type) {
        case "weekly":
          return 52;
        case "biweekly":
          return 26;
        case "monthly":
          return 12;
        case "quarterly":
          return 4;
        case "semiannual":
          return 2;
        case "annual":
          return 1;
        case "custom_days":
          return 365 / Math.max(1, cycle.days ?? 30);
        default:
          return 12;
      }
    }

    function computeAnalytics() {
      const activeSubs = subs.filter((s) => s.status === "active");
      const trialCount = activeSubs.filter((s) => Boolean(s.is_trial)).length;
      const slayedCount = subs.filter((s) => s.status === "slayed").length;

      const annualMap = new Map<string, number>();
      const monthlyMap = new Map<string, number>();
      for (const s of activeSubs) {
        const price = s.price as { amount_minor: number; currency: string };
        const cycle = s.billing_cycle as { type: string; days?: number };
        const annual = Math.round(price.amount_minor * annualMultiplier(cycle));
        const monthly = Math.round(annual / 12);
        annualMap.set(price.currency, (annualMap.get(price.currency) ?? 0) + annual);
        monthlyMap.set(price.currency, (monthlyMap.get(price.currency) ?? 0) + monthly);
      }

      let estimatedBaseMinor = 0;
      for (const [currency, amount] of annualMap.entries()) {
        if (currency === vaultStatus.base_currency) {
          estimatedBaseMinor += amount;
        } else {
          const rate = (currencyRates.rates as Record<string, number>)[currency];
          if (rate && rate > 0) {
            estimatedBaseMinor += Math.round(amount / rate);
          }
        }
      }

      const byCat = new Map<string, Array<Record<string, unknown>>>();
      for (const s of activeSubs) {
        const cat = String(s.category || "other");
        const arr = byCat.get(cat) ?? [];
        arr.push(s);
        byCat.set(cat, arr);
      }

      const overlaps = Array.from(byCat.entries())
        .filter(([, group]) => group.length >= 2)
        .map(([category, group]) => {
          const totals = new Map<string, number>();
          for (const g of group) {
            const p = g.price as { amount_minor: number; currency: string };
            const c = g.billing_cycle as { type: string; days?: number };
            const annual = Math.round(p.amount_minor * annualMultiplier(c));
            totals.set(p.currency, (totals.get(p.currency) ?? 0) + annual);
          }
          return {
            category,
            subscriptions: group,
            total_annual_by_currency: Array.from(totals.entries()).map(
              ([currency, amount_minor]) => ({ currency, amount_minor }),
            ),
          };
        });

      return {
        base_currency: vaultStatus.base_currency,
        active_count: activeSubs.length,
        trial_count: trialCount,
        slayed_count: slayedCount,
        monthly_by_currency: Array.from(monthlyMap.entries()).map(([currency, amount_minor]) => ({
          currency,
          amount_minor,
        })),
        annual_by_currency: Array.from(annualMap.entries()).map(([currency, amount_minor]) => ({
          currency,
          amount_minor,
        })),
        estimated_annual_total_base: {
          amount_minor: estimatedBaseMinor,
          currency: vaultStatus.base_currency,
        },
        overlaps,
        price_creeps: init.priceCreeps,
      };
    }

    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      transformCallback(callback: (payload: unknown) => void) {
        const id = nextCallbackId++;
        callbacks.set(id, callback);
        return id;
      },
      unregisterCallback(id: number) {
        callbacks.delete(id);
      },
      async invoke(cmd: string, args: Record<string, unknown> = {}) {
        if (cmd.startsWith("plugin:event|")) {
          return 1;
        }
        switch (cmd) {
          case "get_vault_status": {
            vaultStatusCalls += 1;
            // React StrictMode double-invokes mount effects in Vite dev mode;
            // fail both initial mount checks so the error+Retry state renders cleanly.
            if (init.failFirstVaultCheck && vaultStatusCalls <= 2) {
              throw new Error("OS Keychain temporarily locked");
            }
            return vaultStatus;
          }
          case "complete_onboarding": {
            const baseCurrency = String(args.baseCurrency || "USD");
            vaultStatus = {
              ...vaultStatus,
              initialized: true,
              unlocked: true,
              base_currency: baseCurrency,
            };
            currencyRates = { ...currencyRates, base_currency: baseCurrency };
            return vaultStatus;
          }
          case "unlock_vault": {
            vaultStatus = { ...vaultStatus, unlocked: true };
            return vaultStatus;
          }
          case "lock_vault": {
            vaultStatus = { ...vaultStatus, unlocked: false };
            return vaultStatus;
          }
          case "set_base_currency": {
            const baseCurrency = String(args.baseCurrency || "USD");
            vaultStatus = { ...vaultStatus, base_currency: baseCurrency };
            currencyRates = { ...currencyRates, base_currency: baseCurrency };
            return vaultStatus;
          }
          case "list_subscriptions": {
            const statusFilter = args.status as string | null | undefined;
            return statusFilter ? subs.filter((s) => s.status === statusFilter) : subs;
          }
          case "upsert_subscription": {
            const input = args.input as Record<string, unknown>;
            const existingId = input.id as string | null | undefined;
            const now = "2026-12-11T09:30:00Z";
            if (existingId) {
              subs = subs.map((s) =>
                s.id === existingId
                  ? {
                      ...s,
                      vendor_id: input.vendor_id ?? null,
                      display_name: input.display_name,
                      category: input.category,
                      price: {
                        amount_minor: input.amount_minor,
                        currency: input.currency,
                      },
                      billing_cycle: input.billing_cycle,
                      next_billing_date: input.next_billing_date ?? null,
                      is_trial: input.is_trial,
                      trial_ends_at: input.trial_ends_at ?? null,
                      status: input.status ?? s.status,
                      notes: input.notes ?? null,
                      updated_at: now,
                    }
                  : s,
              );
              return subs.find((s) => s.id === existingId);
            }
            const created = {
              id: `sub-${subs.length + 1}`,
              vendor_id: input.vendor_id ?? null,
              display_name: input.display_name,
              category: input.category,
              price: {
                amount_minor: input.amount_minor,
                currency: input.currency,
              },
              billing_cycle: input.billing_cycle,
              next_billing_date: input.next_billing_date ?? null,
              is_trial: input.is_trial,
              trial_ends_at: input.trial_ends_at ?? null,
              status: input.status ?? "active",
              slayed_at: null,
              notes: input.notes ?? null,
              created_at: now,
              updated_at: now,
            };
            subs = [...subs, created];
            return created;
          }
          case "slay_subscription": {
            const id = String(args.id);
            const now = "2026-12-11T10:00:00Z";
            subs = subs.map((s) =>
              s.id === id ? { ...s, status: "slayed", slayed_at: now, updated_at: now } : s,
            );
            return subs.find((s) => s.id === id);
          }
          case "delete_subscription": {
            const id = String(args.id);
            const prevLen = subs.length;
            subs = subs.filter((s) => s.id !== id);
            return subs.length < prevLen;
          }
          case "get_dashboard_analytics":
            return computeAnalytics();
          case "list_playbooks": {
            const category = args.category as string | null | undefined;
            const search = (args.search as string | null | undefined)?.toLowerCase() ?? "";
            return init.playbooks.filter((pb: MockPlaybook) => {
              if (category && pb.category !== category) return false;
              if (search && !pb.name.toLowerCase().includes(search)) return false;
              return true;
            });
          }
          case "get_playbook":
            return init.playbooks.find((pb: MockPlaybook) => pb.id === args.id) ?? null;
          case "list_sources":
            return sources;
          case "inspect_csv_bytes":
            return ["Date", "Description", "Amount", "Currency"];
          case "import_csv_bytes": {
            const dryRun = Boolean(args.dryRun);
            if (!dryRun) {
              sources = [
                ...sources,
                {
                  id: `src-${sources.length + 1}`,
                  kind: "csv_profile",
                  label: String(args.sourceLabel || "Bank Statement"),
                  config_json: args.profile ?? null,
                  last_synced_at: "2026-12-11T09:15:00Z",
                  created_at: "2026-12-11T09:15:00Z",
                },
              ];
            }
            return {
              source_id: dryRun ? null : `src-${sources.length}`,
              parsed_count: 6,
              inserted_count: dryRun ? 0 : 6,
              duplicates_skipped: 0,
              detected_subscriptions: [
                {
                  vendor_id: "adobe-creative-cloud",
                  display_name: "Adobe Creative Cloud",
                  category: "productivity",
                  normalized_key: "adobe creative cloud",
                  billing_cycle: { type: "monthly" },
                  latest_price: { amount_minor: 5999, currency: "USD" },
                  average_price: { amount_minor: 5999, currency: "USD" },
                  last_charged_at: "2026-12-01",
                  next_billing_date: "2027-01-01",
                  occurrence_count: 3,
                  transaction_ids: ["tx-1", "tx-2", "tx-3"],
                  confidence: 0.96,
                },
              ],
              price_creeps: [],
            };
          }
          case "scan_local_email_bytes":
            return [
              {
                message_id: "<msg-1@openai.com>",
                sender_address: "billing@openai.com",
                sender_domain: "openai.com",
                subject: "Your ChatGPT Plus free trial ends soon",
                received_at: "2026-12-10",
                matched_vendor_id: "openai-chatgpt",
                vendor_name: "ChatGPT Plus",
                kind: "trial_confirmation",
                is_trial: true,
                trial_ends_at: "2026-12-16",
                next_billing_date: "2026-12-16",
                amount: { amount_minor: 2000, currency: "USD" },
                billing_cycle: { type: "monthly" },
                confidence: 0.92,
              },
            ];
          case "list_alert_rules":
            return alertRules;
          case "upsert_alert_rule": {
            const rule = args.rule as Record<string, unknown>;
            const idx = alertRules.findIndex((r) => r.id === rule.id);
            if (idx >= 0) {
              alertRules[idx] = rule as (typeof alertRules)[number];
            } else {
              alertRules = [...alertRules, rule as (typeof alertRules)[number]];
            }
            return rule;
          }
          case "run_alert_check":
            return alertRules.filter((r) => r.enabled).length;
          case "export_ics_calendar":
            return "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//SubsSlayer//EN\r\nEND:VCALENDAR\r\n";
          case "get_currency_rates":
            return currencyRates;
          case "set_manual_currency_rate": {
            const code = String(args.currencyCode).toUpperCase();
            const rate = Number(args.rateToBase);
            currencyRates = {
              ...currencyRates,
              rates: { ...currencyRates.rates, [code]: rate },
              updated_at: "2026-12-11T09:45:00Z",
            };
            return currencyRates;
          }
          case "update_currency_rates_online":
            return currencyRates;
          case "get_pairing_info":
            return pairingInfo;
          case "regenerate_pairing_token":
            pairingInfo = {
              ...pairingInfo,
              token: "rotated-pairing-token-2026-subsslayer",
            };
            return pairingInfo;
          case "export_vault_backup_json":
            return JSON.stringify({ version: 1, subscriptions: subs }, null, 2);
          case "write_binary_file":
            return null;
          default:
            throw new Error(`Unhandled mock Tauri IPC command: ${cmd}`);
        }
      },
    };
  }, config);
}
