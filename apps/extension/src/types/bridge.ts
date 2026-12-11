export const DEFAULT_BRIDGE_HOST = "127.0.0.1";
export const DEFAULT_BRIDGE_PORT = 47832;

const ALLOWED_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export type BillingCycleDto =
  | { type: "weekly" }
  | { type: "biweekly" }
  | { type: "monthly" }
  | { type: "quarterly" }
  | { type: "semiannual" }
  | { type: "annual" }
  | { type: "custom_days"; days: number };

export interface MoneyDto {
  amount_minor: number;
  currency: string;
}

export interface SubscriptionDto {
  id: string;
  vendor_id: string | null;
  display_name: string;
  category: string;
  price: MoneyDto;
  billing_cycle: BillingCycleDto;
  next_billing_date: string | null;
  is_trial: boolean;
  trial_ends_at: string | null;
  status: "active" | "paused" | "slayed";
  slayed_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface TrackTrialRequest {
  vendor_id?: string | null;
  display_name: string;
  category?: string | null;
  amount_minor?: number | null;
  currency?: string | null;
  billing_cycle?: BillingCycleDto | null;
  /** ISO date formatted as YYYY-MM-DD (matches `jiff::civil::Date`). */
  trial_ends_at: string;
  next_billing_date?: string | null;
  checkout_url?: string | null;
  notes?: string | null;
}

export interface TrackTrialResponse {
  subscription: SubscriptionDto;
}

export interface HealthResponse {
  app: string;
  version: string;
  vault_unlocked: boolean;
}

export type BridgeEvent =
  | { event: "bridge_ready"; payload: { port: number } }
  | { event: "vault_state_changed"; payload: { unlocked: boolean } }
  | { event: "trial_tracked"; payload: { subscription_id: string; display_name: string } }
  | { event: "playbooks_synced"; payload: { count: number } };

export interface PairingConfig {
  host: string;
  port: number;
  token: string;
  pairedAt: string;
}

export interface BridgeStatusSnapshot {
  paired: boolean;
  connected: boolean;
  vaultUnlocked: boolean;
  desktopVersion: string | null;
  host: string;
  port: number;
  authError: boolean;
  lastCheckedAt: string | null;
  lastError: string | null;
}

export type QueuedTrialStatus = "pending" | "awaiting_unlock" | "auth_error";

export interface QueuedTrialEntry {
  queueId: string;
  payload: TrackTrialRequest;
  queuedAt: string;
  attempts: number;
  lastError: string | null;
  status: QueuedTrialStatus;
}

/**
 * Validates that a bridge host is strictly local loopback so pairing tokens can never
 * be transmitted off-device.
 */
export function normalizeLoopbackHost(host: string): string {
  const normalized = host.trim().toLowerCase();
  if (!ALLOWED_LOOPBACK_HOSTS.has(normalized)) {
    throw new Error(
      `Refusing non-loopback bridge host '${host}'. Only 127.0.0.1 or localhost is permitted.`,
    );
  }
  return normalized === "[::1]" ? "127.0.0.1" : normalized;
}

/**
 * Validates and normalizes an explicit port number.
 */
export function normalizeBridgePort(port: number | string): number {
  const parsed = typeof port === "number" ? port : Number.parseInt(port, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid bridge port '${String(port)}'`);
  }
  return parsed;
}

/**
 * Parses either a `subsslayer://pair?host=...&port=...&token=...` URI (from the Desktop
 * Settings QR code) or a raw pairing token paired with optional host/port overrides.
 */
export function parsePairingInput(
  rawInput: string,
  fallbackHost = DEFAULT_BRIDGE_HOST,
  fallbackPort = DEFAULT_BRIDGE_PORT,
): Omit<PairingConfig, "pairedAt"> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error("Pairing token or URI cannot be empty.");
  }

  if (trimmed.toLowerCase().startsWith("subsslayer://")) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(trimmed);
    } catch {
      throw new Error("Malformed subsslayer:// pairing URI.");
    }
    if (parsedUrl.hostname !== "pair") {
      throw new Error("Unsupported pairing URI action; expected subsslayer://pair.");
    }
    const token = parsedUrl.searchParams.get("token")?.trim() ?? "";
    if (!token) {
      throw new Error("Pairing URI is missing the token parameter.");
    }
    const hostParam = parsedUrl.searchParams.get("host")?.trim() || fallbackHost;
    const portParam = parsedUrl.searchParams.get("port")?.trim() || String(fallbackPort);

    return {
      host: normalizeLoopbackHost(hostParam),
      port: normalizeBridgePort(portParam),
      token,
    };
  }

  return {
    host: normalizeLoopbackHost(fallbackHost),
    port: normalizeBridgePort(fallbackPort),
    token: trimmed,
  };
}
