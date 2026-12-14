import {
  normalizeBridgePort,
  normalizeLoopbackHost,
  type HealthResponse,
  type PairingConfig,
  type TrackTrialRequest,
  type TrackTrialResponse,
} from "../types/bridge";
import type { VendorPlaybook } from "../types/vendor";

export class BridgeOfflineError extends Error {
  constructor(message = "SubsSlayer Desktop bridge is unreachable") {
    super(message);
    this.name = "BridgeOfflineError";
  }
}

export class BridgeAuthError extends Error {
  constructor(message = "Invalid or expired pairing token") {
    super(message);
    this.name = "BridgeAuthError";
  }
}

export class BridgeVaultLockedError extends Error {
  constructor(message = "SubsSlayer Desktop vault is currently locked") {
    super(message);
    this.name = "BridgeVaultLockedError";
  }
}

export class BridgeHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "BridgeHttpError";
    this.status = status;
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const DEFAULT_TIMEOUT_MS = 4000;

/**
 * Authenticated HTTP client for the `127.0.0.1` Tauri Local Pairing Bridge.
 * Refuses non-loopback targets and strictly sends requests only to localhost.
 */
export class BridgeClient {
  readonly baseUrl: string;
  readonly wsUrl: string;
  private readonly token: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;

  constructor(
    config: Pick<PairingConfig, "host" | "port" | "token">,
    options?: { fetchImpl?: FetchLike; timeoutMs?: number },
  ) {
    const safeHost = normalizeLoopbackHost(config.host);
    const safePort = normalizeBridgePort(config.port);
    this.baseUrl = `http://${safeHost}:${safePort}`;
    this.wsUrl = `ws://${safeHost}:${safePort}/v1/ws`;
    this.token = config.token;
    this.fetchImpl = options?.fetchImpl ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  get wsToken(): string {
    return this.token;
  }

  /**
   * Probes `GET /health` without requiring a pairing token.
   */
  async checkHealth(): Promise<HealthResponse> {
    const res = await this.request("/health", { method: "GET" }, false);
    return (await res.json()) as HealthResponse;
  }

  /**
   * Fetches the user's synced vendor playbooks from `GET /v1/playbooks`.
   */
  async fetchPlaybooks(): Promise<VendorPlaybook[]> {
    const res = await this.request("/v1/playbooks", { method: "GET" }, true);
    return (await res.json()) as VendorPlaybook[];
  }

  /**
   * Sends a tracked free trial to `POST /v1/trials/track`.
   */
  async trackTrial(payload: TrackTrialRequest): Promise<TrackTrialResponse> {
    const res = await this.request(
      "/v1/trials/track",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      true,
    );
    return (await res.json()) as TrackTrialResponse;
  }

  private async request(
    path: string,
    init: RequestInit,
    authenticated: boolean,
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    const headers = new Headers(init.headers);
    if (authenticated) {
      if (!this.token) {
        clearTimeout(timer);
        throw new BridgeAuthError("Pairing token is missing");
      }
      headers.set("Authorization", `Bearer ${this.token}`);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers,
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      const reason = err instanceof Error ? err.message : String(err);
      throw new BridgeOfflineError(`Bridge unreachable: ${reason}`);
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 401) {
      throw new BridgeAuthError(await readErrorBody(response, "Invalid or missing pairing token"));
    }
    if (response.status === 423) {
      throw new BridgeVaultLockedError(await readErrorBody(response, "Desktop vault is locked"));
    }
    if (!response.ok) {
      throw new BridgeHttpError(
        response.status,
        await readErrorBody(response, `Bridge returned HTTP ${response.status}`),
      );
    }

    return response;
  }
}

async function readErrorBody(response: Response, fallback: string): Promise<string> {
  try {
    const text = (await response.text()).trim();
    return text || fallback;
  } catch {
    return fallback;
  }
}
