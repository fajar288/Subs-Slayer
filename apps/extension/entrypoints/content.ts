import { browser } from "wxt/browser";
import { defineContentScript } from "wxt/utils/define-content-script";
import { ShadowDarkPatternBanner } from "../src/banner/dark-pattern-banner";
import { scanDocumentForDetection } from "../src/detector/dom-scanner";
import {
  detectCheckoutOrTrialPage,
  type PageDetectionResult,
} from "../src/detector/trial-detector";
import { sendExtensionMessage } from "../src/messaging/client";
import type { ExtensionMessage } from "../src/messaging/protocol";
import { getCachedVendors } from "../src/registry/vendor-cache";
import { createBrowserStorageAdapter } from "../src/types/storage";

export default defineContentScript({
  matches: ["http://*/*", "https://*/*"],
  runAt: "document_idle",
  async main() {
    const storage = createBrowserStorageAdapter(browser.storage.local);
    const banner = new ShadowDarkPatternBanner({
      onTrackTrial: (payload) =>
        sendExtensionMessage({ type: "TRACK_TRIAL", payload }),
    });
    let lastEvaluatedUrl = "";
    let latestDetection: PageDetectionResult | null = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let sameUrlReevalCount = 0;

    const evaluateCurrentPage = async (force = false): Promise<PageDetectionResult> => {
      const currentUrl = window.location.href;
      if (!force && latestDetection && lastEvaluatedUrl === currentUrl) {
        return latestDetection;
      }
      if (currentUrl !== lastEvaluatedUrl) {
        sameUrlReevalCount = 0;
      }

      const cache = await getCachedVendors(storage);
      const snapshot = scanDocumentForDetection(document, currentUrl);
      const result = detectCheckoutOrTrialPage(snapshot, cache.vendors);

      lastEvaluatedUrl = currentUrl;
      latestDetection = result;
      banner.update(result);

      try {
        await browser.runtime.sendMessage({
          type: "DETECTION_REPORT",
          payload: result,
        } satisfies ExtensionMessage);
      } catch {
        // Background worker may be waking up; popup queries directly on open.
      }

      return result;
    };

    const scheduleEvaluation = (delayMs = 350) => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void evaluateCurrentPage(true);
      }, delayMs);
    };

    await evaluateCurrentPage(true);

    window.addEventListener("popstate", () => scheduleEvaluation(350));
    window.addEventListener("hashchange", () => scheduleEvaluation(350));

    // Observe SPA route transitions and async payment form mounts without polluting page globals.
    const observer = new MutationObserver(() => {
      if (window.location.href !== lastEvaluatedUrl) {
        scheduleEvaluation(350);
      } else if (!latestDetection?.isCheckoutOrTrial && sameUrlReevalCount < 3) {
        sameUrlReevalCount += 1;
        scheduleEvaluation(1200);
      }
    });
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }

    browser.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
      const message = rawMessage as ExtensionMessage | undefined;
      if (message?.type === "REQUEST_PAGE_DETECTION") {
        void evaluateCurrentPage(true)
          .then((result) => sendResponse({ ok: true, data: result }))
          .catch((err) =>
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        return true;
      }
      return false;
    });
  },
});
