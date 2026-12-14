import {
  BridgeAuthError,
  BridgeClient,
  BridgeOfflineError,
  type FetchLike,
} from "../bridge/bridge-client";
import {
  TrialQueueManager,
  type QueueFlushSummary,
  type SubmitTrialResult,
} from "../bridge/offline-queue";
import {
  clearPairingConfig,
  getBridgeStatusSnapshot,
  getPairingConfig,
  saveBridgeStatusSnapshot,
  savePairingConfig,
} from "../bridge/pairing-storage";
import { BridgeWsSubscriber } from "../bridge/ws-subscriber";
import type { PageDetectionResult } from "../detector/trial-detector";
import type { ExtensionStatusSnapshot } from "../messaging/protocol";
import {
  getCachedVendors,
  initVendorCache,
  syncVendorsFromBridge,
} from "../registry/vendor-cache";
import {
  DEFAULT_BRIDGE_HOST,
  DEFAULT_BRIDGE_PORT,
  parsePairingInput,
  type BridgeEvent,
  type BridgeStatusSnapshot,
  type PairingConfig,
  type TrackTrialRequest,
} from "../types/bridge";
import type { KeyValueStorage } from "../types/storage";

export interface RuntimeOptions {
  storage: KeyValueStorage;
  fetchImpl?: FetchLike;
  enableWebSocket?: boolean;
  onStatusChanged?: (snapshot: ExtensionStatusSnapshot) => void;
}

/**
 * Pure, testable coordinator for the browser extension background worker:
 * manages local vendor registry caching, localhost pairing, offline trial queue,
 * and ephemeral per-tab detection state (never persisted to browsing history).
 */
export class ExtensionRuntime {
  readonly storage: KeyValueStorage;
  readonly queue: TrialQueueManager;
  private readonly fetchImpl?: FetchLike;
  private readonly enableWebSocket: boolean;
  private readonly onStatusChanged?: (snapshot: ExtensionStatusSnapshot) => void;
  private readonly tabDetections = new Map<number, PageDetectionResult>();
  private readonly wsSubscriber: BridgeWsSubscriber;

  constructor(options: RuntimeOptions) {
    this.storage = options.storage;
    this.fetchImpl = options.fetchImpl;
    this.enableWebSocket = options.enableWebSocket ?? typeof WebSocket !== "undefined";
    this.onStatusChanged = options.onStatusChanged;
    this.queue = new TrialQueueManager(this.storage);
    this.wsSubscriber = new BridgeWsSubscriber({
      onEvent: (event) => {
        void this.handleBridgeEvent(event);
      },
    });
  }

  async initialize(): Promise<ExtensionStatusSnapshot> {
    await initVendorCache(this.storage);
    return this.refreshBridgeState();
  }

  setTabDetection(tabId: number, detection: PageDetectionResult): void {
    this.tabDetections.set(tabId, detection);
  }

  getTabDetection(tabId: number): PageDetectionResult | null {
    return this.tabDetections.get(tabId) ?? null;
  }

  clearTabDetection(tabId: number): void {
    this.tabDetections.delete(tabId);
  }

  async getStatusSnapshot(): Promise<ExtensionStatusSnapshot> {
    const [bridge, queue, vendorCache] = await Promise.all([
      getBridgeStatusSnapshot(this.storage),
      this.queue.list(),
      getCachedVendors(this.storage),
    ]);

    return {
      bridge,
      queue,
      vendorCache: {
        count: vendorCache.vendors.length,
        source: vendorCache.source,
        updatedAt: vendorCache.updatedAt,
      },
    };
  }

  async savePairing(
    rawInput: string,
    fallbackHost = DEFAULT_BRIDGE_HOST,
    fallbackPort = DEFAULT_BRIDGE_PORT,
  ): Promise<ExtensionStatusSnapshot> {
    const parsed = parsePairingInput(rawInput, fallbackHost, fallbackPort);
    const config: PairingConfig = {
      ...parsed,
      pairedAt: new Date().toISOString(),
    };

    const client = this.createClient(config);
    // Validate token immediately if the desktop app is running.
    try {
      const health = await client.checkHealth();
      await client.fetchPlaybooks();
      await savePairingConfig(this.storage, config);
      await this.updateBridgeSnapshot({
        paired: true,
        connected: true,
        vaultUnlocked: health.vault_unlocked,
        desktopVersion: health.version,
        host: config.host,
        port: config.port,
        authError: false,
        lastCheckedAt: new Date().toISOString(),
        lastError: null,
      });
      await syncVendorsFromBridge(this.storage, client);
      if (health.vault_unlocked) {
        await this.queue.flush(client);
      }
      if (this.enableWebSocket) {
        this.wsSubscriber.connect(client.wsUrl, client.wsToken);
      }
    } catch (err) {
      if (err instanceof BridgeAuthError) {
        await this.updateBridgeSnapshot({
          paired: false,
          connected: true,
          vaultUnlocked: false,
          desktopVersion: null,
          host: config.host,
          port: config.port,
          authError: true,
          lastCheckedAt: new Date().toISOString(),
          lastError: err.message,
        });
        throw err;
      }
      if (err instanceof BridgeOfflineError) {
        // Save pairing details even when desktop app is closed so queue & sync work once opened.
        await savePairingConfig(this.storage, config);
        await this.updateBridgeSnapshot({
          paired: true,
          connected: false,
          vaultUnlocked: false,
          desktopVersion: null,
          host: config.host,
          port: config.port,
          authError: false,
          lastCheckedAt: new Date().toISOString(),
          lastError: err.message,
        });
      } else {
        throw err;
      }
    }

    const snapshot = await this.getStatusSnapshot();
    this.onStatusChanged?.(snapshot);
    return snapshot;
  }

  async clearPairing(): Promise<ExtensionStatusSnapshot> {
    this.wsSubscriber.disconnect();
    await clearPairingConfig(this.storage);
    await this.updateBridgeSnapshot({
      paired: false,
      connected: false,
      vaultUnlocked: false,
      desktopVersion: null,
      host: DEFAULT_BRIDGE_HOST,
      port: DEFAULT_BRIDGE_PORT,
      authError: false,
      lastCheckedAt: new Date().toISOString(),
      lastError: null,
    });
    const snapshot = await this.getStatusSnapshot();
    this.onStatusChanged?.(snapshot);
    return snapshot;
  }

  async refreshBridgeState(): Promise<ExtensionStatusSnapshot> {
    const config = await getPairingConfig(this.storage);
    if (!config) {
      this.wsSubscriber.disconnect();
      await this.updateBridgeSnapshot({
        paired: false,
        connected: false,
        vaultUnlocked: false,
        desktopVersion: null,
        host: DEFAULT_BRIDGE_HOST,
        port: DEFAULT_BRIDGE_PORT,
        authError: false,
        lastCheckedAt: new Date().toISOString(),
        lastError: null,
      });
      return this.getStatusSnapshot();
    }

    const client = this.createClient(config);
    try {
      const health = await client.checkHealth();
      await this.updateBridgeSnapshot({
        paired: true,
        connected: true,
        vaultUnlocked: health.vault_unlocked,
        desktopVersion: health.version,
        host: config.host,
        port: config.port,
        authError: false,
        lastCheckedAt: new Date().toISOString(),
        lastError: null,
      });

      if (this.enableWebSocket) {
        this.wsSubscriber.connect(client.wsUrl, client.wsToken);
      }

      if (health.vault_unlocked) {
        await this.queue.flush(client);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.updateBridgeSnapshot({
        paired: true,
        connected: false,
        vaultUnlocked: false,
        desktopVersion: null,
        host: config.host,
        port: config.port,
        authError: err instanceof BridgeAuthError,
        lastCheckedAt: new Date().toISOString(),
        lastError: message,
      });
    }

    const snapshot = await this.getStatusSnapshot();
    this.onStatusChanged?.(snapshot);
    return snapshot;
  }

  async syncVendorsNow(): Promise<ExtensionStatusSnapshot> {
    const config = await getPairingConfig(this.storage);
    if (!config) {
      await initVendorCache(this.storage);
      return this.getStatusSnapshot();
    }

    const client = this.createClient(config);
    try {
      await syncVendorsFromBridge(this.storage, client);
      const current = await getBridgeStatusSnapshot(this.storage);
      await this.updateBridgeSnapshot({
        ...current,
        connected: true,
        authError: false,
        lastCheckedAt: new Date().toISOString(),
        lastError: null,
      });
    } catch (err) {
      if (err instanceof BridgeAuthError) {
        const current = await getBridgeStatusSnapshot(this.storage);
        await this.updateBridgeSnapshot({
          ...current,
          authError: true,
          lastCheckedAt: new Date().toISOString(),
          lastError: err.message,
        });
      }
      throw err;
    }

    const snapshot = await this.getStatusSnapshot();
    this.onStatusChanged?.(snapshot);
    return snapshot;
  }

  async trackTrial(payload: TrackTrialRequest): Promise<SubmitTrialResult> {
    const config = await getPairingConfig(this.storage);
    const client = config ? this.createClient(config) : null;
    const result = await this.queue.submitOrEnqueue(payload, client);

    if (result.outcome === "queued" && result.reason === "auth_error" && config) {
      const current = await getBridgeStatusSnapshot(this.storage);
      await this.updateBridgeSnapshot({
        ...current,
        authError: true,
        lastCheckedAt: new Date().toISOString(),
        lastError: result.entry.lastError,
      });
    } else if (result.outcome === "queued" && result.reason === "desktop_offline" && config) {
      const current = await getBridgeStatusSnapshot(this.storage);
      await this.updateBridgeSnapshot({
        ...current,
        connected: false,
        lastCheckedAt: new Date().toISOString(),
        lastError: result.entry.lastError,
      });
    }

    const snapshot = await this.getStatusSnapshot();
    this.onStatusChanged?.(snapshot);
    return result;
  }

  async flushQueue(): Promise<{
    summary: QueueFlushSummary;
    status: ExtensionStatusSnapshot;
  }> {
    const config = await getPairingConfig(this.storage);
    const client = config ? this.createClient(config) : null;
    const summary = await this.queue.flush(client);
    const status = await this.refreshBridgeState();
    return { summary, status };
  }

  async removeQueuedTrial(queueId: string): Promise<{
    removed: boolean;
    status: ExtensionStatusSnapshot;
  }> {
    const removed = await this.queue.remove(queueId);
    const status = await this.getStatusSnapshot();
    this.onStatusChanged?.(snapshotOrStatus(status));
    return { removed, status };
  }

  dispose(): void {
    this.wsSubscriber.disconnect();
    this.tabDetections.clear();
  }

  private async handleBridgeEvent(event: BridgeEvent): Promise<void> {
    if (event.event === "vault_state_changed") {
      const current = await getBridgeStatusSnapshot(this.storage);
      await this.updateBridgeSnapshot({
        ...current,
        connected: true,
        vaultUnlocked: event.payload.unlocked,
        lastCheckedAt: new Date().toISOString(),
      });
      if (event.payload.unlocked) {
        const config = await getPairingConfig(this.storage);
        if (config) {
          await this.queue.flush(this.createClient(config));
        }
      }
      this.onStatusChanged?.(await this.getStatusSnapshot());
    } else if (event.event === "playbooks_synced") {
      try {
        await this.syncVendorsNow();
      } catch {
        // Ignore transient sync errors on push notification.
      }
    }
  }

  private createClient(config: PairingConfig): BridgeClient {
    return new BridgeClient(config, { fetchImpl: this.fetchImpl });
  }

  private async updateBridgeSnapshot(snapshot: BridgeStatusSnapshot): Promise<void> {
    await saveBridgeStatusSnapshot(this.storage, snapshot);
  }
}

function snapshotOrStatus(status: ExtensionStatusSnapshot): ExtensionStatusSnapshot {
  return status;
}
