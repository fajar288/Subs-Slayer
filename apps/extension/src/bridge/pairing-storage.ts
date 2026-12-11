import {
  DEFAULT_BRIDGE_HOST,
  DEFAULT_BRIDGE_PORT,
  type BridgeStatusSnapshot,
  type PairingConfig,
  type QueuedTrialEntry,
} from "../types/bridge";
import type { KeyValueStorage } from "../types/storage";

export const PAIRING_CONFIG_STORAGE_KEY = "subsslayer:pairing_config_v1";
export const TRIAL_QUEUE_STORAGE_KEY = "subsslayer:trial_queue_v1";
export const BRIDGE_STATUS_STORAGE_KEY = "subsslayer:bridge_status_v1";

export async function getPairingConfig(storage: KeyValueStorage): Promise<PairingConfig | null> {
  return storage.get<PairingConfig>(PAIRING_CONFIG_STORAGE_KEY);
}

export async function savePairingConfig(
  storage: KeyValueStorage,
  config: PairingConfig,
): Promise<void> {
  await storage.set(PAIRING_CONFIG_STORAGE_KEY, config);
}

export async function clearPairingConfig(storage: KeyValueStorage): Promise<void> {
  await storage.remove(PAIRING_CONFIG_STORAGE_KEY);
}

export async function getQueuedTrials(storage: KeyValueStorage): Promise<QueuedTrialEntry[]> {
  const items = await storage.get<QueuedTrialEntry[]>(TRIAL_QUEUE_STORAGE_KEY);
  return Array.isArray(items) ? items : [];
}

export async function saveQueuedTrials(
  storage: KeyValueStorage,
  items: QueuedTrialEntry[],
): Promise<void> {
  await storage.set(TRIAL_QUEUE_STORAGE_KEY, items);
}

export async function getBridgeStatusSnapshot(
  storage: KeyValueStorage,
): Promise<BridgeStatusSnapshot> {
  const existing = await storage.get<BridgeStatusSnapshot>(BRIDGE_STATUS_STORAGE_KEY);
  if (existing) {
    return existing;
  }
  return {
    paired: false,
    connected: false,
    vaultUnlocked: false,
    desktopVersion: null,
    host: DEFAULT_BRIDGE_HOST,
    port: DEFAULT_BRIDGE_PORT,
    authError: false,
    lastCheckedAt: null,
    lastError: null,
  };
}

export async function saveBridgeStatusSnapshot(
  storage: KeyValueStorage,
  snapshot: BridgeStatusSnapshot,
): Promise<void> {
  await storage.set(BRIDGE_STATUS_STORAGE_KEY, snapshot);
}
