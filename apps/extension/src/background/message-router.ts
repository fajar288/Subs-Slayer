import type { ExtensionMessage } from "../messaging/protocol";
import type { ExtensionRuntime } from "./extension-runtime";

export interface MessageSenderInfo {
  id?: string;
  url?: string;
  tab?: { id?: number };
}

export interface TabMessagingAdapter {
  queryActiveTabId: () => Promise<number | undefined>;
  requestPageDetection: (tabId: number) => Promise<unknown>;
}

const PRIVILEGED_POPUP_ONLY_TYPES = new Set<ExtensionMessage["type"]>([
  "GET_ACTIVE_DETECTION",
  "GET_STATUS_SNAPSHOT",
  "SAVE_PAIRING_CONFIG",
  "CLEAR_PAIRING_CONFIG",
  "FLUSH_QUEUE",
  "REMOVE_QUEUED_TRIAL",
  "SYNC_VENDORS",
]);

/**
 * Validates message sender identity and privilege boundaries before dispatching
 * extension runtime actions. Rejects external senders (`sender.id !== runtimeId`)
 * and refuses privileged pairing/queue/snapshot actions from non-extension tab contexts
 * (content scripts on `http:` or `https:` pages).
 */
export async function routeExtensionMessage(
  runtime: ExtensionRuntime,
  ready: Promise<unknown>,
  message: ExtensionMessage,
  sender: MessageSenderInfo,
  expectedRuntimeId: string,
  tabs: TabMessagingAdapter,
  expectedExtensionOriginPrefix = "",
): Promise<unknown> {
  if (!expectedRuntimeId || sender.id !== expectedRuntimeId) {
    throw new Error("Unauthorized message sender");
  }

  const isTabSender = sender.tab !== undefined && sender.tab !== null;
  const isExtensionPageTab =
    isTabSender &&
    expectedExtensionOriginPrefix.length > 0 &&
    typeof sender.url === "string" &&
    sender.url.startsWith(expectedExtensionOriginPrefix);
  if (isTabSender && !isExtensionPageTab && PRIVILEGED_POPUP_ONLY_TYPES.has(message.type)) {
    throw new Error(`Forbidden privileged message '${message.type}' from tab context`);
  }

  await ready;

  switch (message.type) {
    case "DETECTION_REPORT": {
      if (typeof sender.tab?.id === "number") {
        runtime.setTabDetection(sender.tab.id, message.payload);
      }
      return { ok: true };
    }
    case "GET_ACTIVE_DETECTION": {
      let targetTabId = message.tabId;
      if (typeof targetTabId !== "number") {
        targetTabId = await tabs.queryActiveTabId();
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
        const response = (await tabs.requestPageDetection(targetTabId)) as
          | { ok: boolean; data?: unknown }
          | undefined;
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
