import { BUNDLED_VENDORS_SNAPSHOT } from "virtual:subsslayer-vendors";
import type { KeyValueStorage } from "../types/storage";
import type { VendorCacheState, VendorPlaybook } from "../types/vendor";

export const VENDOR_CACHE_STORAGE_KEY = "subsslayer:vendor_cache_v1";

export interface PlaybookSyncSource {
  fetchPlaybooks(): Promise<VendorPlaybook[]>;
}

function isValidVendorPlaybook(candidate: unknown): candidate is VendorPlaybook {
  if (!candidate || typeof candidate !== "object") {
    return false;
  }
  const v = candidate as Record<string, unknown>;
  return (
    typeof v.id === "string" &&
    v.id.length > 0 &&
    typeof v.name === "string" &&
    v.name.length > 0 &&
    typeof v.website === "string" &&
    typeof v.category === "string" &&
    v.cancellation !== null &&
    typeof v.cancellation === "object"
  );
}

/**
 * Ensures `browser.storage.local` holds an up-to-date local vendor cache seeded from
 * `registry/vendors/*.yaml`. Preserves a newer desktop-bridge-synced cache unless the
 * bundled snapshot fingerprint changed while still on `bundled`.
 */
export async function initVendorCache(
  storage: KeyValueStorage,
  nowIso = new Date().toISOString(),
): Promise<VendorCacheState> {
  const existing = await storage.get<VendorCacheState>(VENDOR_CACHE_STORAGE_KEY);
  if (
    existing &&
    Array.isArray(existing.vendors) &&
    existing.vendors.length > 0 &&
    (existing.source === "bridge" ||
      existing.bundledFingerprint === BUNDLED_VENDORS_SNAPSHOT.fingerprint)
  ) {
    return existing;
  }

  const seeded: VendorCacheState = {
    vendors: BUNDLED_VENDORS_SNAPSHOT.vendors,
    source: "bundled",
    bundledFingerprint: BUNDLED_VENDORS_SNAPSHOT.fingerprint,
    updatedAt: nowIso,
  };
  await storage.set(VENDOR_CACHE_STORAGE_KEY, seeded);
  return seeded;
}

/**
 * Reads the cached vendor playbooks from local storage, seeding from the bundled
 * registry snapshot on first run.
 */
export async function getCachedVendors(storage: KeyValueStorage): Promise<VendorCacheState> {
  const existing = await storage.get<VendorCacheState>(VENDOR_CACHE_STORAGE_KEY);
  if (existing && Array.isArray(existing.vendors) && existing.vendors.length > 0) {
    return existing;
  }
  return initVendorCache(storage);
}

/**
 * Refreshes the local extension cache from the paired `127.0.0.1` Desktop Bridge
 * (`GET /v1/playbooks`). Never sends any browser tab or history data.
 */
export async function syncVendorsFromBridge(
  storage: KeyValueStorage,
  client: PlaybookSyncSource,
  nowIso = new Date().toISOString(),
): Promise<VendorCacheState> {
  const remotePlaybooks = await client.fetchPlaybooks();
  const validated = remotePlaybooks.filter(isValidVendorPlaybook);
  if (validated.length === 0) {
    return getCachedVendors(storage);
  }

  const nextState: VendorCacheState = {
    vendors: validated,
    source: "bridge",
    bundledFingerprint: BUNDLED_VENDORS_SNAPSHOT.fingerprint,
    updatedAt: nowIso,
  };
  await storage.set(VENDOR_CACHE_STORAGE_KEY, nextState);
  return nextState;
}
