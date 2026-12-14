import type { BridgeEvent } from "../types/bridge";

export interface WsSubscriberCallbacks {
  onEvent: (event: BridgeEvent) => void;
  onConnected?: () => void;
  onDisconnected?: () => void;
}

/**
 * Maintains an authenticated WebSocket connection to `ws://127.0.0.1:<port>/v1/ws`
 * while the background worker is active, reacting immediately when the desktop vault
 * unlocks or community playbooks re-sync.
 */
export class BridgeWsSubscriber {
  private socket: WebSocket | null = null;
  private activeUrl: string | null = null;
  private activeToken: string | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectAttempt = 0;
  private stopped = false;
  private readonly callbacks: WsSubscriberCallbacks;

  constructor(callbacks: WsSubscriberCallbacks) {
    this.callbacks = callbacks;
  }

  connect(wsUrl: string, token: string): void {
    if (
      this.activeUrl === wsUrl &&
      this.activeToken === token &&
      this.socket &&
      this.socket.readyState <= WebSocket.OPEN
    ) {
      return;
    }
    this.disconnect();
    this.stopped = false;
    this.activeUrl = wsUrl;
    this.activeToken = token;
    this.openSocket(wsUrl, token);
  }

  disconnect(): void {
    this.stopped = true;
    this.activeUrl = null;
    this.activeToken = null;
    this.clearTimers();
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        // Ignore close errors during teardown.
      }
      this.socket = null;
    }
  }

  private openSocket(wsUrl: string, token: string): void {
    if (this.stopped) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.socket = ws;
    ws.addEventListener("open", () => {
      this.reconnectAttempt = 0;
      ws.send(JSON.stringify({ type: "auth", token }));
      this.callbacks.onConnected?.();
      this.startPing(ws);
    });

    ws.addEventListener("message", (msg) => {
      if (typeof msg.data !== "string" || msg.data === "pong") {
        return;
      }
      try {
        const parsed = JSON.parse(msg.data) as BridgeEvent;
        if (parsed && typeof parsed.event === "string") {
          this.callbacks.onEvent(parsed);
        }
      } catch {
        // Ignore malformed non-JSON messages.
      }
    });

    ws.addEventListener("close", () => {
      this.clearTimers();
      this.socket = null;
      this.callbacks.onDisconnected?.();
      if (!this.stopped) {
        this.scheduleReconnect();
      }
    });

    ws.addEventListener("error", () => {
      // `close` event follows and triggers reconnect.
    });
  }

  private startPing(ws: WebSocket): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send("ping");
      }
    }, 25_000);
  }

  private scheduleReconnect(): void {
    if (this.stopped || !this.activeUrl || !this.activeToken || this.reconnectTimer) {
      return;
    }
    const delayMs = Math.min(30_000, 2000 * 2 ** Math.min(this.reconnectAttempt, 4));
    this.reconnectAttempt += 1;
    const url = this.activeUrl;
    const token = this.activeToken;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket(url, token);
    }, delayMs);
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}
