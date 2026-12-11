import type {
  QueuedTrialEntry,
  SubscriptionDto,
  TrackTrialRequest,
  TrackTrialResponse,
} from "../types/bridge";
import type { KeyValueStorage } from "../types/storage";
import {
  BridgeAuthError,
  BridgeOfflineError,
  BridgeVaultLockedError,
} from "./bridge-client";
import { getQueuedTrials, saveQueuedTrials } from "./pairing-storage";

export interface TrialBridgeTransport {
  checkHealth(): Promise<{ vault_unlocked: boolean }>;
  trackTrial(payload: TrackTrialRequest): Promise<TrackTrialResponse>;
}

export type SubmitTrialResult =
  | {
      outcome: "synced";
      subscription: SubscriptionDto;
    }
  | {
      outcome: "queued";
      entry: QueuedTrialEntry;
      reason: "not_paired" | "desktop_offline" | "vault_locked" | "auth_error" | "bridge_error";
    };

export interface QueueFlushSummary {
  sentCount: number;
  remainingCount: number;
  stoppedReason:
    | "empty"
    | "completed"
    | "not_paired"
    | "desktop_offline"
    | "vault_locked"
    | "auth_error"
    | "bridge_error";
}

function generateQueueId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `q-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function isSameTrialIntent(a: TrackTrialRequest, b: TrackTrialRequest): boolean {
  return (
    (a.vendor_id ?? null) === (b.vendor_id ?? null) &&
    a.display_name.trim().toLowerCase() === b.display_name.trim().toLowerCase() &&
    a.trial_ends_at === b.trial_ends_at
  );
}

/**
 * Persists pending trials in `browser.storage.local` whenever the Tauri desktop app
 * is closed, unpaired, or locked, and flushes them in FIFO order once available.
 */
export class TrialQueueManager {
  private readonly storage: KeyValueStorage;

  constructor(storage: KeyValueStorage) {
    this.storage = storage;
  }

  async list(): Promise<QueuedTrialEntry[]> {
    return getQueuedTrials(this.storage);
  }

  async enqueue(
    payload: TrackTrialRequest,
    status: QueuedTrialEntry["status"] = "pending",
    lastError: string | null = null,
    nowIso = new Date().toISOString(),
  ): Promise<QueuedTrialEntry> {
    const queue = await getQueuedTrials(this.storage);
    const existingIdx = queue.findIndex((entry) => isSameTrialIntent(entry.payload, payload));
    const existingEntry = existingIdx >= 0 ? queue[existingIdx] : undefined;

    if (existingEntry) {
      const updated: QueuedTrialEntry = {
        ...existingEntry,
        payload,
        status,
        lastError,
      };
      queue[existingIdx] = updated;
      await saveQueuedTrials(this.storage, queue);
      return updated;
    }

    const entry: QueuedTrialEntry = {
      queueId: generateQueueId(),
      payload,
      queuedAt: nowIso,
      attempts: 0,
      lastError,
      status,
    };
    queue.push(entry);
    await saveQueuedTrials(this.storage, queue);
    return entry;
  }

  async remove(queueId: string): Promise<boolean> {
    const queue = await getQueuedTrials(this.storage);
    const next = queue.filter((item) => item.queueId !== queueId);
    if (next.length === queue.length) {
      return false;
    }
    await saveQueuedTrials(this.storage, next);
    return true;
  }

  async clear(): Promise<void> {
    await saveQueuedTrials(this.storage, []);
  }

  /**
   * Attempts immediate delivery to the local bridge; queues safely in
   * `browser.storage.local` if the desktop app is closed, locked, or unpaired.
   */
  async submitOrEnqueue(
    payload: TrackTrialRequest,
    transport: TrialBridgeTransport | null,
    nowIso = new Date().toISOString(),
  ): Promise<SubmitTrialResult> {
    if (!transport) {
      const entry = await this.enqueue(
        payload,
        "pending",
        "Desktop app is not paired yet",
        nowIso,
      );
      return { outcome: "queued", entry, reason: "not_paired" };
    }

    try {
      const res = await transport.trackTrial(payload);
      return { outcome: "synced", subscription: res.subscription };
    } catch (err) {
      if (err instanceof BridgeVaultLockedError) {
        const entry = await this.enqueue(payload, "awaiting_unlock", err.message, nowIso);
        return { outcome: "queued", entry, reason: "vault_locked" };
      }
      if (err instanceof BridgeAuthError) {
        const entry = await this.enqueue(payload, "auth_error", err.message, nowIso);
        return { outcome: "queued", entry, reason: "auth_error" };
      }
      if (err instanceof BridgeOfflineError) {
        const entry = await this.enqueue(payload, "pending", err.message, nowIso);
        return { outcome: "queued", entry, reason: "desktop_offline" };
      }
      const message = err instanceof Error ? err.message : String(err);
      const entry = await this.enqueue(payload, "pending", message, nowIso);
      return { outcome: "queued", entry, reason: "bridge_error" };
    }
  }

  /**
   * Flushes queued trial submissions in FIFO order when the desktop bridge is reachable
   * and the vault is unlocked.
   */
  async flush(transport: TrialBridgeTransport | null): Promise<QueueFlushSummary> {
    const queue = await getQueuedTrials(this.storage);
    if (queue.length === 0) {
      return { sentCount: 0, remainingCount: 0, stoppedReason: "empty" };
    }
    if (!transport) {
      return { sentCount: 0, remainingCount: queue.length, stoppedReason: "not_paired" };
    }

    try {
      const health = await transport.checkHealth();
      if (!health.vault_unlocked) {
        const updated = queue.map((item) => ({
          ...item,
          status: "awaiting_unlock" as const,
          lastError: "Desktop vault is locked",
        }));
        await saveQueuedTrials(this.storage, updated);
        return {
          sentCount: 0,
          remainingCount: updated.length,
          stoppedReason: "vault_locked",
        };
      }
    } catch (err) {
      if (err instanceof BridgeOfflineError) {
        return {
          sentCount: 0,
          remainingCount: queue.length,
          stoppedReason: "desktop_offline",
        };
      }
      return {
        sentCount: 0,
        remainingCount: queue.length,
        stoppedReason: "bridge_error",
      };
    }

    let sentCount = 0;
    const remaining = [...queue];

    while (remaining.length > 0) {
      const current = remaining[0];
      if (!current) break;
      try {
        await transport.trackTrial(current.payload);
        remaining.shift();
        sentCount += 1;
      } catch (err) {
        if (err instanceof BridgeVaultLockedError) {
          remaining[0] = {
            ...current,
            status: "awaiting_unlock",
            lastError: err.message,
          };
          await saveQueuedTrials(this.storage, remaining);
          return {
            sentCount,
            remainingCount: remaining.length,
            stoppedReason: "vault_locked",
          };
        }
        if (err instanceof BridgeAuthError) {
          remaining[0] = {
            ...current,
            status: "auth_error",
            attempts: current.attempts + 1,
            lastError: err.message,
          };
          await saveQueuedTrials(this.storage, remaining);
          return {
            sentCount,
            remainingCount: remaining.length,
            stoppedReason: "auth_error",
          };
        }
        if (err instanceof BridgeOfflineError) {
          remaining[0] = {
            ...current,
            status: "pending",
            lastError: err.message,
          };
          await saveQueuedTrials(this.storage, remaining);
          return {
            sentCount,
            remainingCount: remaining.length,
            stoppedReason: "desktop_offline",
          };
        }
        remaining[0] = {
          ...current,
          status: "pending",
          attempts: current.attempts + 1,
          lastError: err instanceof Error ? err.message : String(err),
        };
        await saveQueuedTrials(this.storage, remaining);
        return {
          sentCount,
          remainingCount: remaining.length,
          stoppedReason: "bridge_error",
        };
      }
    }

    await saveQueuedTrials(this.storage, []);
    return { sentCount, remainingCount: 0, stoppedReason: "completed" };
  }
}
