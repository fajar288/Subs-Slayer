import { describe, expect, it } from "vitest";
import { ExtensionRuntime } from "../src/background/extension-runtime";
import { routeExtensionMessage } from "../src/background/message-router";
import {
  BridgeAuthError,
  BridgeClient,
  BridgeOfflineError,
  BridgeVaultLockedError,
} from "../src/bridge/bridge-client";
import { BridgeWsSubscriber } from "../src/bridge/ws-subscriber";
import { TrialQueueManager } from "../src/bridge/offline-queue";
import {
  parsePairingInput,
  type SubscriptionDto,
  type TrackTrialRequest,
} from "../src/types/bridge";
import { createMemoryStorage } from "../src/types/storage";

const SAMPLE_TRIAL: TrackTrialRequest = {
  vendor_id: "adobe-creative-cloud",
  display_name: "Adobe Creative Cloud",
  category: "productivity",
  amount_minor: 5999,
  currency: "USD",
  billing_cycle: { type: "monthly" },
  trial_ends_at: "2026-12-25",
  checkout_url: "https://account.adobe.com/plans",
};

function makeSubscription(req: TrackTrialRequest): SubscriptionDto {
  return {
    id: "sub-1",
    vendor_id: req.vendor_id ?? null,
    display_name: req.display_name,
    category: req.category ?? "other",
    price: { amount_minor: req.amount_minor ?? 0, currency: req.currency ?? "USD" },
    billing_cycle: req.billing_cycle ?? { type: "monthly" },
    next_billing_date: req.trial_ends_at,
    is_trial: true,
    trial_ends_at: req.trial_ends_at,
    status: "active",
    slayed_at: null,
    notes: req.notes ?? null,
    created_at: "2026-12-11T00:00:00Z",
    updated_at: "2026-12-11T00:00:00Z",
  };
}

describe("pairing URI parser, bridge client, and offline queue", () => {
  it("parses pairing URIs and rejects non-loopback hosts", () => {
    const parsed = parsePairingInput(
      "subsslayer://pair?host=127.0.0.1&port=47833&token=abc123def",
    );
    expect(parsed).toEqual({
      host: "127.0.0.1",
      port: 47833,
      token: "abc123def",
    });

    const raw = parsePairingInput("deadbeef0102");
    expect(raw).toEqual({
      host: "127.0.0.1",
      port: 47832,
      token: "deadbeef0102",
    });

    expect(() =>
      parsePairingInput("subsslayer://pair?host=evil.attacker.com&port=47832&token=abc"),
    ).toThrow(/loopback/i);
    expect(() =>
      new BridgeClient({ host: "192.168.1.50", port: 47832, token: "abc" }),
    ).toThrow(/loopback/i);
  });

  it("maps HTTP 401, 423, and network failures to typed bridge errors", async () => {
    const client401 = new BridgeClient(
      { host: "127.0.0.1", port: 47832, token: "bad-token" },
      {
        fetchImpl: async () => new Response("invalid or missing pairing token", { status: 401 }),
      },
    );
    await expect(client401.fetchPlaybooks()).rejects.toBeInstanceOf(BridgeAuthError);

    const client423 = new BridgeClient(
      { host: "127.0.0.1", port: 47832, token: "good-token" },
      {
        fetchImpl: async () => new Response("Vault is locked", { status: 423 }),
      },
    );
    await expect(client423.trackTrial(SAMPLE_TRIAL)).rejects.toBeInstanceOf(BridgeVaultLockedError);

    const clientOffline = new BridgeClient(
      { host: "127.0.0.1", port: 47832, token: "good-token" },
      {
        fetchImpl: async () => {
          throw new Error("ECONNREFUSED");
        },
      },
    );
    await expect(clientOffline.checkHealth()).rejects.toBeInstanceOf(BridgeOfflineError);
  });

  it("queues trials offline, deduplicates intents, and flushes FIFO when desktop unlocks", async () => {
    const storage = createMemoryStorage();
    const queue = new TrialQueueManager(storage);

    // 1. Desktop closed -> queued locally
    const offlineTransport = {
      checkHealth: async () => {
        throw new BridgeOfflineError();
      },
      trackTrial: async () => {
        throw new BridgeOfflineError();
      },
    };
    const r1 = await queue.submitOrEnqueue(SAMPLE_TRIAL, offlineTransport);
    expect(r1.outcome).toBe("queued");
    if (r1.outcome === "queued") {
      expect(r1.reason).toBe("desktop_offline");
    }

    // Duplicate click updates rather than duplicating queue row
    await queue.submitOrEnqueue(SAMPLE_TRIAL, offlineTransport);
    expect((await queue.list()).length).toBe(1);

    // 2. Desktop opens, vault is locked -> stays queued as awaiting_unlock
    const lockedTransport = {
      checkHealth: async () => ({ vault_unlocked: false }),
      trackTrial: async () => {
        throw new BridgeVaultLockedError();
      },
    };
    const lockedFlush = await queue.flush(lockedTransport);
    expect(lockedFlush.stoppedReason).toBe("vault_locked");
    expect((await queue.list())[0]?.status).toBe("awaiting_unlock");

    // 3. Vault unlocks -> flushes cleanly
    const delivered: TrackTrialRequest[] = [];
    const unlockedTransport = {
      checkHealth: async () => ({ vault_unlocked: true }),
      trackTrial: async (payload: TrackTrialRequest) => {
        delivered.push(payload);
        return { subscription: makeSubscription(payload) };
      },
    };
    const okFlush = await queue.flush(unlockedTransport);
    expect(okFlush).toEqual({
      sentCount: 1,
      remainingCount: 0,
      stoppedReason: "completed",
    });
    expect(delivered).toHaveLength(1);
    expect(await queue.list()).toEqual([]);
  });

  it("coordinates runtime pairing, offline trial queuing, and flush on reconnect", async () => {
    const storage = createMemoryStorage();
    let desktopOnline = false;
    let vaultUnlocked = false;
    const expectedToken = "secret-pairing-token";
    const tracked: TrackTrialRequest[] = [];

    const runtime = new ExtensionRuntime({
      storage,
      enableWebSocket: false,
      fetchImpl: async (url, init) => {
        if (!desktopOnline) {
          throw new Error("ECONNREFUSED");
        }
        const path = new URL(url).pathname;
        if (path === "/health") {
          return new Response(
            JSON.stringify({ app: "subsslayer", version: "0.1.0", vault_unlocked: vaultUnlocked }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        const auth = new Headers(init?.headers).get("Authorization");
        if (auth !== `Bearer ${expectedToken}`) {
          return new Response("unauthorized", { status: 401 });
        }
        if (path === "/v1/playbooks") {
          return new Response("[]", { status: 200 });
        }
        if (path === "/v1/trials/track") {
          if (!vaultUnlocked) {
            return new Response("vault locked", { status: 423 });
          }
          const body = JSON.parse(String(init?.body)) as TrackTrialRequest;
          tracked.push(body);
          return new Response(
            JSON.stringify({ subscription: makeSubscription(body) }),
            { status: 201, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("not found", { status: 404 });
      },
    });

    await runtime.initialize();

    // User pairs while desktop is closed, then tracks a trial offline.
    await runtime.savePairing(`subsslayer://pair?host=127.0.0.1&port=47832&token=${expectedToken}`);
    const queuedResult = await runtime.trackTrial(SAMPLE_TRIAL);
    expect(queuedResult.outcome).toBe("queued");

    let status = await runtime.getStatusSnapshot();
    expect(status.bridge.paired).toBe(true);
    expect(status.bridge.connected).toBe(false);
    expect(status.queue).toHaveLength(1);

    // Desktop opens and unlocks -> refresh flushes queue automatically!
    desktopOnline = true;
    vaultUnlocked = true;
    status = await runtime.refreshBridgeState();
    expect(status.bridge.connected).toBe(true);
    expect(status.bridge.vaultUnlocked).toBe(true);
    expect(status.queue).toHaveLength(0);
    expect(tracked).toHaveLength(1);
    expect(tracked[0]?.vendor_id).toBe("adobe-creative-cloud");
  });

  it("omits token from wsUrl and authenticates WebSocket via first JSON frame", () => {
    const client = new BridgeClient({
      host: "127.0.0.1",
      port: 47832,
      token: "super-secret-token",
    });
    expect(client.wsUrl).toBe("ws://127.0.0.1:47832/v1/ws");
    expect(client.wsUrl).not.toContain("super-secret-token");

    const sentFrames: string[] = [];
    const listeners = new Map<string, Array<(ev?: unknown) => void>>();
    const OriginalWebSocket = globalThis.WebSocket;
    class MockWebSocket {
      static readonly OPEN = 1;
      readyState = 1;
      constructor(public readonly url: string) {
        queueMicrotask(() => {
          for (const cb of listeners.get("open") ?? []) cb();
        });
      }
      addEventListener(type: string, cb: (ev?: unknown) => void) {
        const list = listeners.get(type) ?? [];
        list.push(cb);
        listeners.set(type, list);
      }
      send(data: string) {
        sentFrames.push(data);
      }
      close() {}
    }

    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    try {
      const sub = new BridgeWsSubscriber({ onEvent: () => {} });
      sub.connect(client.wsUrl, client.wsToken);
      return new Promise<void>((resolve) => {
        setTimeout(() => {
          expect(sentFrames[0]).toBe(
            JSON.stringify({ type: "auth", token: "super-secret-token" }),
          );
          sub.disconnect();
          resolve();
        }, 10);
      });
    } finally {
      globalThis.WebSocket = OriginalWebSocket;
    }
  });

  it("enforces sender.id and blocks privileged messages from tab content scripts", async () => {
    const storage = createMemoryStorage();
    const runtime = new ExtensionRuntime({ storage, enableWebSocket: false });
    const ready = runtime.initialize();
    const tabs = {
      queryActiveTabId: async () => 1,
      requestPageDetection: async () => null,
    };

    await expect(
      routeExtensionMessage(
        runtime,
        ready,
        { type: "GET_STATUS_SNAPSHOT" },
        { id: "evil-other-extension" },
        "our-extension-id",
        tabs,
      ),
    ).rejects.toThrow(/Unauthorized/i);

    await expect(
      routeExtensionMessage(
        runtime,
        ready,
        {
          type: "SAVE_PAIRING_CONFIG",
          payload: { rawInput: "evil-token" },
        },
        { id: "our-extension-id", url: "https://evil.example/checkout", tab: { id: 42 } },
        "our-extension-id",
        tabs,
        "chrome-extension://our-extension-id/",
      ),
    ).rejects.toThrow(/Forbidden/i);

    await expect(
      routeExtensionMessage(
        runtime,
        ready,
        { type: "GET_STATUS_SNAPSHOT" },
        { id: "our-extension-id", url: "https://evil.example/checkout", tab: { id: 42 } },
        "our-extension-id",
        tabs,
        "chrome-extension://our-extension-id/",
      ),
    ).rejects.toThrow(/Forbidden/i);

    // Extension popup opened inside a chrome-extension:// tab is permitted.
    const tabPopupSnapshot = await routeExtensionMessage(
      runtime,
      ready,
      { type: "GET_STATUS_SNAPSHOT" },
      {
        id: "our-extension-id",
        url: "chrome-extension://our-extension-id/popup.html",
        tab: { id: 43 },
      },
      "our-extension-id",
      tabs,
      "chrome-extension://our-extension-id/",
    );
    expect(tabPopupSnapshot).toBeTruthy();

    // Popup sender (no sender.tab) with matching runtime ID is permitted.
    const snapshot = await routeExtensionMessage(
      runtime,
      ready,
      { type: "GET_STATUS_SNAPSHOT" },
      { id: "our-extension-id" },
      "our-extension-id",
      tabs,
    );
    expect(snapshot).toBeTruthy();
  });
});
