import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { ExtensionRuntime } from "../src/background/extension-runtime";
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

    void handleMessage(runtime, ready, message, sender.tab?.id)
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

async function handleMessage(
  runtime: ExtensionRuntime,
  ready: Promise<unknown>,
  message: ExtensionMessage,
  senderTabId?: number,
): Promise<unknown> {
  await ready;

  switch (message.type) {
    case "DETECTION_REPORT": {
      if (typeof senderTabId === "number") {
        runtime.setTabDetection(senderTabId, message.payload);
      }
      return { ok: true };
    }
    case "GET_ACTIVE_DETECTION": {
      let targetTabId = message.tabId;
      if (typeof targetTabId !== "number") {
        const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
        targetTabId = activeTab?.id;
      }
      if (typeof targetTabId !== "number") {
        return null;
      }
      const cached = runtime.getTabDetection(targetTabId);
      if (cached) {
        return cached;
      }
      // MV3 service workers can sleep and lose in-memory tab state; re-query the tab directly.
      try {
        const response = (await browser.tabs.sendMessage(targetTabId, {
          type: "REQUEST_PAGE_DETECTION",
        } satisfies ExtensionMessage)) as { ok: boolean; data?: unknown } | undefined;
        if (response?.ok && response.data) {
          const fresh = response.data as Parameters<typeof runtime.setTabDetection>[1];
          runtime.setTabDetection(targetTabId, fresh);
          return fresh;
        }
      } catch {
        // Tab may be a privileged browser page (chrome://, about:) with no content script.
      }
      return null;
    }
    case "GET_STATUS_SNAPSHOT":
      return runtime.getStatusSnapshot();
    case "SAVE_PAIRING_CONFIG":
      return runtime.savePairing(
        message.payload.rawInput,
        message.payload.host,
        message.payload.port,
      );
    case "CLEAR_PAIRING_CONFIG":
      return runtime.clearPairing();
    case "TRACK_TRIAL":
      return runtime.trackTrial(message.payload);
    case "FLUSH_QUEUE":
      return runtime.flushQueue();
    case "REMOVE_QUEUED_TRIAL":
      return runtime.removeQueuedTrial(message.queueId);
    case "SYNC_VENDORS":
      return runtime.syncVendorsNow();
    default:
      return null;
  }
}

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
