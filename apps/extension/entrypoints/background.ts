import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { ExtensionRuntime } from "../src/background/extension-runtime";
import { routeExtensionMessage } from "../src/background/message-router";
import type { ExtensionMessage } from "../src/messaging/protocol";
import { createBrowserStorageAdapter } from "../src/types/storage";

const BRIDGE_SYNC_ALARM = "subsslayer:bridge-sync";

export default defineBackground(() => {
  const storage = createBrowserStorageAdapter(browser.storage.local);
  const runtime = new ExtensionRuntime({
    storage,
    onStatusChanged: (snapshot) => {
      void updateActionBadge(snapshot.queue.length);
    },
  });

  const ready = runtime.initialize().then(async (snapshot) => {
    await updateActionBadge(snapshot.queue.length);
    return snapshot;
  });

  browser.alarms.create(BRIDGE_SYNC_ALARM, { periodInMinutes: 1 });
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === BRIDGE_SYNC_ALARM) {
      void ready.then(() => runtime.refreshBridgeState());
    }
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    runtime.clearTabDetection(tabId);
  });

  browser.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
    const message = rawMessage as ExtensionMessage | undefined;
    if (!message || typeof message.type !== "string") {
      return false;
    }

    void routeExtensionMessage(
      runtime,
      ready,
      message,
      { id: sender.id, url: sender.url, tab: sender.tab },
      browser.runtime.id,
      {
        queryActiveTabId: async () => {
          const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
          return activeTab?.id;
        },
        requestPageDetection: (tabId) =>
          browser.tabs.sendMessage(tabId, {
            type: "REQUEST_PAGE_DETECTION",
          } satisfies ExtensionMessage),
      },
      browser.runtime.getURL(""),
    )
      .then((result) => sendResponse({ ok: true, data: result }))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );

    return true;
  });
});

async function updateActionBadge(queueCount: number): Promise<void> {
  try {
    const text = queueCount > 0 ? String(queueCount) : "";
    await browser.action.setBadgeText({ text });
    if (queueCount > 0) {
      await browser.action.setBadgeBackgroundColor({ color: "#9E1118" });
    }
  } catch {
    // Ignore badge errors in headless/test environments.
  }
}
