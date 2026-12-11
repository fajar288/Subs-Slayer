import { expect, test } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

test.describe("SubsSlayer Desktop UI E2E", () => {
  test("recovers from vault error, completes onboarding, tracks subscription, opens playbook drawer & slay card", async ({
    page,
  }) => {
    await installTauriMock(page, {
      initialized: false,
      unlocked: false,
      failFirstVaultCheck: true,
    });

    await page.goto("/");

    // Error recovery on initial keychain check
    await expect(page.getByRole("alert")).toContainText("OS Keychain temporarily locked");
    await page.getByRole("button", { name: "Retry" }).click();

    // Onboarding screen
    await expect(
      page.getByRole("heading", { name: "Initialize Your Encrypted Local Vault" }),
    ).toBeVisible();
    await page.getByLabel("Primary Display Currency").selectOption("USD");
    await page.getByRole("button", { name: "Create Encrypted Vault" }).click();

    // Dashboard loaded (empty state first)
    await expect(
      page.getByRole("heading", { name: "Subscription Ledger", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Your subscription ledger is empty")).toBeVisible();

    // Add a subscription via modal
    await page.getByRole("button", { name: "Add Subscription" }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page
      .getByLabel("Matched Vendor Playbook (Optional)")
      .selectOption("adobe-creative-cloud");
    await page.getByLabel("Price *").fill("59.99");
    await page.getByRole("button", { name: "Save Subscription" }).click();

    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("Adobe Creative Cloud")).toBeVisible();

    // Open Slay Playbook Drawer from subscription row
    await page.getByRole("button", { name: "Slay Guide" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByText("Known Dark Patterns & Warnings")).toBeVisible();
    await expect(page.getByText("early termination fee", { exact: true })).toBeVisible();

    // Mark as slayed directly from drawer
    await page.getByRole("button", { name: "Slay: Adobe Creative Cloud" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Open Privacy-Safe Slay Card Modal
    await page.getByRole("button", { name: "Slay Card" }).first().click();
    await expect(
      page.getByRole("heading", { name: "Privacy-Safe Slay Card" }),
    ).toBeVisible();
    await expect(page.getByText("1", { exact: true }).first()).toBeVisible();

    // Verify merchant name is never leaked inside the exportable Slay Card modal
    const slayDialog = page.getByRole("dialog");
    await expect(slayDialog).not.toContainText("Adobe");

    // Close modal via Escape
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("navigates Import Wizard, Playbooks explorer, Settings (theme + i18n), and keeps narrow viewport overflow-free", async ({
    page,
  }) => {
    await installTauriMock(page, {
      initialized: true,
      unlocked: true,
      initialSubscriptions: [
        {
          id: "sub-1",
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
        {
          id: "sub-2",
          vendor_id: "notion",
          display_name: "Notion Plus",
          category: "productivity",
          price: { amount_minor: 1000, currency: "USD" },
          billing_cycle: { type: "monthly" },
          next_billing_date: "2026-12-14",
          is_trial: true,
          trial_ends_at: "2026-12-14",
          status: "active",
          slayed_at: null,
          notes: null,
          created_at: "2026-12-01T00:00:00Z",
          updated_at: "2026-12-01T00:00:00Z",
        },
      ],
    });

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Subscription Ledger" })).toBeVisible();

    // Overlap detector should surface productivity overlap (Adobe + Notion)
    await expect(page.getByText("Overlap").first()).toBeVisible();

    // Navigate to Import Wizard and switch to Email Receipts & IMAP tab
    await page.getByRole("button", { name: "Import Wizard" }).first().click();
    await expect(page.getByRole("heading", { name: "Import Wizard" })).toBeVisible();
    await page.getByRole("tab", { name: "Email Receipts & IMAP" }).click();
    await expect(page.getByText("Read-Only IMAP Connection (App Password)")).toBeVisible();

    // Navigate to Playbooks explorer and search across all 38 loaded community playbooks
    await page.getByRole("button", { name: "Playbooks" }).first().click();
    await expect(
      page.getByRole("heading", { name: "Vendor Cancellation Playbooks" }),
    ).toBeVisible();
    await page.getByLabel("Search Vendors").fill("Netflix");
    await expect(page.getByText("Netflix")).toBeVisible();

    // Navigate to Settings, toggle theme and switch locale to Indonesian
    await page.getByRole("button", { name: "Settings" }).first().click();
    await expect(page.getByRole("heading", { name: "Settings & Extension Pairing" })).toBeVisible();

    await page.getByRole("button", { name: "Switch to Light Theme" }).first().click();
    await expect(page.locator("html")).not.toHaveClass(/dark/);

    await page.getByLabel("Interface Language").selectOption("id");
    await expect(page.getByRole("heading", { name: "Pengaturan & Pairing Ekstensi" })).toBeVisible();

    // Narrow viewport check (390px) for zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    const hasHorizontalOverflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > document.documentElement.clientWidth;
    });
    expect(hasHorizontalOverflow).toBe(false);
  });
});
