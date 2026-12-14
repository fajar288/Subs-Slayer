import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { subsslayerIpc, type SubscriptionDto, type VaultStatusDto } from "@/lib/ipc";

vi.mock("html-to-image", () => ({
  toPng: vi.fn().mockResolvedValue("data:image/png;base64,U3Vic1NsYXllcg=="),
}));

const samplePlaybook = {
  id: "adobe-creative-cloud",
  name: "Adobe Creative Cloud",
  category: "productivity",
  website: "https://www.adobe.com",
  billing_descriptors: ["ADOBE *CREATIVE"],
  email_domains: ["adobe.com"],
  checkout_domains: ["commerce.adobe.com"],
  cancellation: {
    difficulty: "hard" as const,
    direct_url: "https://account.adobe.com/plans",
    requires_support_contact: false,
    dark_patterns: ["early_termination_fee", "retention_discount_maze"],
    notes: "Watch out for early termination fee on annual billed monthly.",
    steps: ["Sign in to account.adobe.com/plans", "Click Manage plan", "Confirm cancellation"],
    email_template: "Please cancel my Adobe subscription.",
  },
};

describe("SubsSlayer Desktop UI Phase 3.2", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  function mockUnlockedVault(initialSubs: SubscriptionDto[] = []) {
    let subs = [...initialSubs];
    const vaultStatus: VaultStatusDto = {
      initialized: true,
      unlocked: true,
      base_currency: "USD",
      db_path: "C:/Users/test/vault.db",
      playbook_count: 38,
    };

    vi.spyOn(subsslayerIpc, "getVaultStatus").mockResolvedValue(vaultStatus);
    vi.spyOn(subsslayerIpc, "getPairingInfo").mockResolvedValue({
      host: "127.0.0.1",
      port: 47832,
      token: "0123456789abcdef0123456789abcdef",
      running: true,
    });
    vi.spyOn(subsslayerIpc, "listSubscriptions").mockImplementation(async () => subs);
    vi.spyOn(subsslayerIpc, "getDashboardAnalytics").mockImplementation(async () => ({
      base_currency: "USD",
      active_count: subs.filter((s) => s.status === "active").length,
      trial_count: subs.filter((s) => s.status === "active" && s.is_trial).length,
      slayed_count: subs.filter((s) => s.status === "slayed").length,
      monthly_by_currency:
        subs.length > 0 ? [{ amount_minor: 5999, currency: "USD" }] : [],
      annual_by_currency:
        subs.length > 0 ? [{ amount_minor: 71988, currency: "USD" }] : [],
      estimated_annual_total_base: {
        amount_minor: subs.filter((s) => s.status === "active").length * 71988,
        currency: "USD",
      },
      overlaps: [],
      price_creeps: [],
    }));
    vi.spyOn(subsslayerIpc, "listPlaybooks").mockResolvedValue([samplePlaybook]);
    vi.spyOn(subsslayerIpc, "listSources").mockResolvedValue([]);
    vi.spyOn(subsslayerIpc, "getCurrencyRates").mockResolvedValue({
      base_currency: "USD",
      rates: { EUR: 0.92 },
      updated_at: null,
    });
    vi.spyOn(subsslayerIpc, "listAlertRules").mockResolvedValue([
      {
        id: "rule-1",
        name: "Trial H-3",
        trigger_kind: "trial_ending",
        lead_days: 3,
        channels: ["desktop_notification"],
        enabled: true,
      },
    ]);
    vi.spyOn(subsslayerIpc, "upsertSubscription").mockImplementation(async (input) => {
      const created: SubscriptionDto = {
        id: "sub-new",
        vendor_id: input.vendor_id ?? null,
        display_name: input.display_name,
        category: input.category,
        price: { amount_minor: input.amount_minor, currency: input.currency },
        billing_cycle: input.billing_cycle,
        next_billing_date: input.next_billing_date ?? null,
        is_trial: input.is_trial,
        trial_ends_at: input.trial_ends_at ?? null,
        status: input.status ?? "active",
        slayed_at: null,
        notes: input.notes ?? null,
        created_at: "2026-12-11T00:00:00Z",
        updated_at: "2026-12-11T00:00:00Z",
      };
      subs = [created];
      return created;
    });
    vi.spyOn(subsslayerIpc, "slaySubscription").mockImplementation(async (id) => {
      subs = subs.map((s) => (s.id === id ? { ...s, status: "slayed" } : s));
      return subs[0];
    });
  }

  it("shows error state with retry when vault check fails, then recovers to onboarding", async () => {
    const spy = vi
      .spyOn(subsslayerIpc, "getVaultStatus")
      .mockRejectedValueOnce(new Error("Keychain locked"))
      .mockResolvedValueOnce({
        initialized: false,
        unlocked: false,
        base_currency: "USD",
        db_path: "vault.db",
        playbook_count: 38,
      });
    vi.spyOn(subsslayerIpc, "getPairingInfo").mockResolvedValue({
      host: "127.0.0.1",
      port: 47832,
      token: "token",
      running: true,
    });

    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Keychain locked");
    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByRole("heading", { name: "Initialize Your Encrypted Local Vault" }),
    ).toBeInTheDocument();
  });

  it("supports dark/light theme toggle, adding a subscription, playbook drawer, and slay card modal", async () => {
    mockUnlockedVault();
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    const user = userEvent.setup();
    render(<App />);

    // Default theme is dark
    expect(await screen.findByRole("heading", { name: "Subscription Ledger" })).toBeInTheDocument();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(screen.getByRole("link", { name: "Skip to main content" })).toHaveAttribute(
      "href",
      "#main-content",
    );

    // Empty state is rendered cleanly
    expect(screen.getByText("Your subscription ledger is empty")).toBeInTheDocument();

    // Toggle theme to light and back
    const themeBtns = screen.getAllByRole("button", { name: "Switch to Light Theme" });
    await user.click(themeBtns[0]);
    expect(document.documentElement.classList.contains("light")).toBe(true);

    // Open Add Subscription Modal and add Adobe Creative Cloud
    await user.click(screen.getAllByRole("button", { name: "Add Subscription" })[0]);
    await user.selectOptions(
      screen.getByLabelText("Matched Vendor Playbook (Optional)"),
      "adobe-creative-cloud",
    );
    const priceInput = screen.getByLabelText("Price *");
    await user.clear(priceInput);
    await user.type(priceInput, "59.99");
    await user.click(screen.getByRole("button", { name: "Save Subscription" }));

    expect(await screen.findByText("Adobe Creative Cloud")).toBeInTheDocument();

    // Open Slay Playbook Drawer, toggle checklist item, close with Escape
    await user.click(screen.getByRole("button", { name: "Slay Guide" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    const stepCheckbox = screen.getByRole("checkbox", {
      name: /1\. Sign in to account\.adobe\.com\/plans/i,
    });
    await user.click(stepCheckbox);
    expect(stepCheckbox).toBeChecked();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Mark subscription as Slayed and open Slay Card Modal
    await user.click(screen.getByRole("button", { name: "Slay" }));
    await user.click(screen.getByRole("button", { name: "Slay Card" }));
    expect(await screen.findByText("Privacy-Safe Slay Card")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Export PNG" }));
    expect(await screen.findByText("Downloaded subsslayer-slay-card.png")).toBeInTheDocument();
    expect(anchorClickSpy).toHaveBeenCalled();
    await user.keyboard("{Escape}");
  });

  it("navigates to Import Wizard, Playbooks, and Settings with i18n switching", async () => {
    mockUnlockedVault();
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Subscription Ledger" })).toBeInTheDocument();

    // Navigate to Import Wizard and switch tabs
    await user.click(screen.getAllByRole("button", { name: "Import Wizard" })[0]);
    expect(await screen.findByRole("heading", { name: "Import Wizard" })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Email Receipts & IMAP" }));
    expect(
      screen.getByRole("heading", { name: "Read-Only IMAP Connection (App Password)" }),
    ).toBeInTheDocument();

    // Navigate to Playbooks
    await user.click(screen.getAllByRole("button", { name: "Playbooks" })[0]);
    expect(
      await screen.findByRole("heading", { name: "Vendor Cancellation Playbooks" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Adobe Creative Cloud")).toBeInTheDocument();

    // Navigate to Settings and switch language to Bahasa Indonesia
    await user.click(screen.getAllByRole("button", { name: "Settings" })[0]);
    expect(
      await screen.findByRole("heading", { name: "Settings & Extension Pairing" }),
    ).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Interface Language"), "id");
    expect(
      await screen.findByRole("heading", { name: "Pengaturan & Pairing Ekstensi" }),
    ).toBeInTheDocument();
  });

  it("blocks unsafe javascript: direct_url in SlayPlaybookDrawer and requires plaintext export confirmation", async () => {
    mockUnlockedVault([
      {
        id: "sub-unsafe",
        vendor_id: "adobe-creative-cloud",
        display_name: "Adobe Creative Cloud",
        category: "productivity",
        price: { amount_minor: 5999, currency: "USD" },
        billing_cycle: { type: "monthly" },
        next_billing_date: "2026-12-20",
        is_trial: false,
        trial_ends_at: null,
        status: "active",
        slayed_at: null,
        notes: null,
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
      },
    ]);
    vi.spyOn(subsslayerIpc, "listPlaybooks").mockResolvedValue([
      {
        ...samplePlaybook,
        cancellation: {
          ...samplePlaybook.cancellation,
          direct_url: "javascript:alert(1)",
        },
      },
    ]);
    const exportSpy = vi
      .spyOn(subsslayerIpc, "exportVaultBackupJson")
      .mockResolvedValue('{"ok":true}');

    const user = userEvent.setup();
    render(<App />);

    await screen.findByRole("button", { name: "Slay Guide" });
    await user.click(screen.getByRole("button", { name: "Slay Guide" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Open Cancellation Page/i })).toBeNull();
    await user.keyboard("{Escape}");

    await user.click(screen.getAllByRole("button", { name: "Settings" })[0]);
    expect(
      await screen.findByText(/JSON snapshot is exported in plaintext/i),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Export JSON Snapshot" }));
    expect(exportSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Confirm Plaintext Export" }));
    expect(exportSpy).toHaveBeenCalledTimes(1);
  });
});
