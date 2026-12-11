import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, expect, test } from "@playwright/test";

const extensionDist = path.resolve(
  process.cwd(),
  "apps",
  "extension",
  ".output",
  "chrome-mv3",
);

test.describe("SubsSlayer Browser Extension E2E (MV3)", () => {
  test.skip(
    !fs.existsSync(extensionDist),
    "Built extension directory apps/extension/.output/chrome-mv3 not found; run pnpm run extension:build first.",
  );

  test("injects Shadow DOM dark-pattern banner on vendor checkout page, dismisses on Escape, and renders popup", async () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "subsslayer-ext-e2e-"));

    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: "chromium",
      headless: true,
      args: [
        `--disable-extensions-except=${extensionDist}`,
        `--load-extension=${extensionDist}`,
      ],
    });

    try {
      let [serviceWorker] = context.serviceWorkers();
      if (!serviceWorker) {
        serviceWorker = await context.waitForEvent("serviceworker", { timeout: 15_000 });
      }
      const extensionId = new URL(serviceWorker.url()).host;
      expect(extensionId.length).toBeGreaterThan(0);

      // Route a synthetic checkout page under Adobe's checkout domain without any external network call
      await context.route("https://account.adobe.com/**", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "text/html",
          body: `<!doctype html>
<html lang="en">
  <head><title>Adobe Creative Cloud Plans</title></head>
  <body>
    <main>
      <h1>Creative Cloud All Apps</h1>
      <p>Start your 7-day free trial today, then $59.99/mo automatically renews.</p>
      <input type="text" autocomplete="cc-number" placeholder="Card number" />
      <button type="button">Start free trial</button>
    </main>
  </body>
</html>`,
        });
      });

      const page = await context.newPage();
      await page.goto("https://account.adobe.com/plans", { waitUntil: "domcontentloaded" });

      const bannerHost = page.locator("[data-subsslayer-guard='banner']");
      await expect(bannerHost).toBeVisible({ timeout: 10_000 });
      await expect(bannerHost).toContainText("Adobe Creative Cloud");
      await expect(bannerHost).toContainText("Track Trial in SubsSlayer");

      // Keyboard Escape dismisses the Shadow DOM banner cleanly
      await page.keyboard.press("Escape");
      await expect(bannerHost).toHaveCount(0);

      // Verify compiled extension popup loads cleanly with zero uncaught page errors
      const popupPage = await context.newPage();
      const pageErrors: string[] = [];
      popupPage.on("pageerror", (err) => pageErrors.push(err.message));

      await popupPage.goto(`chrome-extension://${extensionId}/popup.html`, {
        waitUntil: "domcontentloaded",
      });

      await expect(popupPage.getByRole("heading", { name: "SubsSlayer", exact: true })).toBeVisible();
      await expect(popupPage.getByRole("button", { name: "Pair now" })).toBeVisible();
      await expect(popupPage.getByRole("button", { name: "Track Trial Manually" })).toBeVisible();
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
