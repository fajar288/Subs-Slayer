import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Link2,
  Lock,
  Moon,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sun,
  WifiOff,
} from "lucide-react";
import { browser } from "wxt/browser";
import { SubsSlayerMark } from "../../src/components/SubsSlayerMark";
import type { QueueFlushSummary, SubmitTrialResult } from "../../src/bridge/offline-queue";
import type { PageDetectionResult } from "../../src/detector/trial-detector";
import { sendExtensionMessage } from "../../src/messaging/client";
import type { ExtensionStatusSnapshot } from "../../src/messaging/protocol";
import { PairingPanel } from "../../src/popup/PairingPanel";
import { QueuePanel } from "../../src/popup/QueuePanel";
import { ExtensionThemeProvider } from "../../src/popup/ThemeContext";
import { TrackTrialForm } from "../../src/popup/TrackTrialForm";
import type { BridgeStatusSnapshot, TrackTrialRequest } from "../../src/types/bridge";

export interface PopupBridgeApi {
  getStatusSnapshot: () => Promise<ExtensionStatusSnapshot>;
  getActiveDetection: () => Promise<PageDetectionResult | null>;
  savePairing: (rawInput: string, host?: string, port?: number) => Promise<ExtensionStatusSnapshot>;
  clearPairing: () => Promise<ExtensionStatusSnapshot>;
  syncVendors: () => Promise<ExtensionStatusSnapshot>;
  trackTrial: (payload: TrackTrialRequest) => Promise<SubmitTrialResult>;
  flushQueue: () => Promise<{ summary: QueueFlushSummary; status: ExtensionStatusSnapshot }>;
  removeQueuedTrial: (queueId: string) => Promise<{ status: ExtensionStatusSnapshot }>;
}

const defaultPopupApi: PopupBridgeApi = {
  getStatusSnapshot: () => sendExtensionMessage({ type: "GET_STATUS_SNAPSHOT" }),
  getActiveDetection: async () => {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (typeof tab?.id !== "number") return null;
    return sendExtensionMessage({ type: "GET_ACTIVE_DETECTION", tabId: tab.id });
  },
  savePairing: (rawInput, host, port) =>
    sendExtensionMessage({
      type: "SAVE_PAIRING_CONFIG",
      payload: { rawInput, host, port },
    }),
  clearPairing: () => sendExtensionMessage({ type: "CLEAR_PAIRING_CONFIG" }),
  syncVendors: () => sendExtensionMessage({ type: "SYNC_VENDORS" }),
  trackTrial: (payload) => sendExtensionMessage({ type: "TRACK_TRIAL", payload }),
  flushQueue: () => sendExtensionMessage({ type: "FLUSH_QUEUE" }),
  removeQueuedTrial: (queueId) =>
    sendExtensionMessage({ type: "REMOVE_QUEUED_TRIAL", queueId }),
};

function ConnectionBadge({ bridge }: { bridge: BridgeStatusSnapshot }) {
  if (bridge.authError) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-[var(--danger-border)] bg-[var(--danger-bg)] px-2 py-0.5 text-xs font-medium text-[var(--danger-text)]">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Auth Error</span>
      </span>
    );
  }
  if (!bridge.paired) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-0.5 text-xs font-medium text-[var(--muted-foreground)]">
        <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Unpaired</span>
      </span>
    );
  }
  if (!bridge.connected) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-[var(--warning-border)] bg-[var(--warning-bg)] px-2 py-0.5 text-xs font-medium text-[var(--warning-text)]">
        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Desktop Offline</span>
      </span>
    );
  }
  if (!bridge.vaultUnlocked) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-[var(--warning-border)] bg-[var(--warning-bg)] px-2 py-0.5 text-xs font-medium text-[var(--warning-text)]">
        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Vault Locked</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-[var(--success-border)] bg-[var(--success-bg)] px-2 py-0.5 text-xs font-medium text-[var(--success-text)]">
      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Connected</span>
    </span>
  );
}

interface AppProps {
  api?: PopupBridgeApi;
}

export default function App({ api = defaultPopupApi }: AppProps) {
  const [view, setView] = useState<"tracker" | "pairing">("tracker");
  const [status, setStatus] = useState<ExtensionStatusSnapshot | null>(null);
  const [detection, setDetection] = useState<PageDetectionResult | null>(null);
  const [showManualForm, setShowManualForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queueFeedback, setQueueFeedback] = useState<string | null>(null);

  const loadInitialState = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [snapshot, activeDetection] = await Promise.all([
        api.getStatusSnapshot(),
        api.getActiveDetection(),
      ]);
      setStatus(snapshot);
      setDetection(activeDetection);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadInitialState();
  }, [loadInitialState]);

  async function handleTrackTrial(payload: TrackTrialRequest) {
    const result = await api.trackTrial(payload);
    const nextStatus = await api.getStatusSnapshot();
    setStatus(nextStatus);
    return result;
  }

  async function handleFlushQueue() {
    setBusy(true);
    setError(null);
    setQueueFeedback(null);
    try {
      const res = await api.flushQueue();
      setStatus(res.status);
      if (res.summary.sentCount > 0 && res.summary.remainingCount === 0) {
        setQueueFeedback(`Synced ${res.summary.sentCount} queued trial(s) to Desktop vault.`);
      } else if (res.summary.stoppedReason === "desktop_offline") {
        setQueueFeedback("SubsSlayer Desktop is closed. Open the Desktop app to sync queued trials.");
      } else if (res.summary.stoppedReason === "vault_locked") {
        setQueueFeedback("Desktop vault is locked. Unlock it to complete sync.");
      } else if (res.summary.stoppedReason === "auth_error") {
        setQueueFeedback("Pairing token rejected. Re-pair with Desktop Settings.");
      } else if (res.summary.stoppedReason === "not_paired") {
        setQueueFeedback("Pair with SubsSlayer Desktop first to sync queued trials.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveQueuedTrial(queueId: string) {
    setBusy(true);
    try {
      const res = await api.removeQueuedTrial(queueId);
      setStatus(res.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePairing(rawInput: string, host?: string, port?: number) {
    setBusy(true);
    try {
      const next = await api.savePairing(rawInput, host, port);
      setStatus(next);
    } finally {
      setBusy(false);
    }
  }

  async function handleClearPairing() {
    setBusy(true);
    try {
      const next = await api.clearPairing();
      setStatus(next);
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncVendors() {
    setBusy(true);
    try {
      const next = await api.syncVendors();
      setStatus(next);
    } finally {
      setBusy(false);
    }
  }

  const pageHasRelevantVendorOrCheckout = Boolean(
    detection && (detection.isCheckoutOrTrial || detection.vendor !== null),
  );

  return (
    <ExtensionThemeProvider>
      {({ theme, toggleTheme }) => (
        <div className="min-h-[280px] w-full bg-[var(--background)] text-[var(--foreground)]">
          <header className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <SubsSlayerMark size={24} />
              <div className="flex flex-col">
                <h1 className="text-sm font-semibold leading-tight tracking-tight text-[var(--foreground)]">
                  SubsSlayer
                </h1>
                {status && <ConnectionBadge bridge={status.bridge} />}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--foreground)] hover:bg-[var(--muted)]"
              >
                {theme === "dark" ? (
                  <Sun className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Moon className="h-4 w-4" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setView((v) => (v === "tracker" ? "pairing" : "tracker"))}
                aria-pressed={view === "pairing"}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)]"
              >
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{view === "pairing" ? "Tracker" : "Pair"}</span>
              </button>
            </div>
          </header>

          <main id="popup-main" className="flex min-w-0 flex-col gap-3 p-3.5">
            {loading && (
              <div
                role="status"
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-xs text-[var(--muted-foreground)]"
              >
                Checking local SubsSlayer bridge and active page...
              </div>
            )}

            {!loading && error && (
              <div
                role="alert"
                className="flex flex-col gap-2 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-bg)] p-3.5 text-xs text-[var(--danger-text)]"
              >
                <p>{error}</p>
                <button
                  type="button"
                  onClick={() => void loadInitialState()}
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 self-start rounded-md border border-[var(--danger-border)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--foreground)]"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry</span>
                </button>
              </div>
            )}

            {!loading && status && view === "pairing" && (
              <PairingPanel
                status={status}
                busy={busy}
                onSavePairing={handleSavePairing}
                onClearPairing={handleClearPairing}
                onSyncVendors={handleSyncVendors}
                onBack={() => setView("tracker")}
              />
            )}

            {!loading && status && view === "tracker" && (
              <>
                {!status.bridge.paired && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-xs">
                    <span className="min-w-0 text-[var(--muted-foreground)]">
                      Pair with SubsSlayer Desktop to sync trials automatically.
                    </span>
                    <button
                      type="button"
                      onClick={() => setView("pairing")}
                      className="inline-flex min-h-11 shrink-0 items-center rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-xs font-medium text-[var(--primary-text)] hover:bg-[var(--muted)]"
                    >
                      Pair now
                    </button>
                  </div>
                )}

                {pageHasRelevantVendorOrCheckout || showManualForm ? (
                  <TrackTrialForm
                    detection={detection}
                    onSubmitTrial={handleTrackTrial}
                  />
                ) : (
                  <section
                    aria-label="Active page guard status"
                    className="flex flex-col gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4"
                  >
                    <div className="flex items-center gap-2">
                      <ShieldCheck
                        className="h-4 w-4 shrink-0 text-[var(--success-text)]"
                        aria-hidden="true"
                      />
                      <h2 className="text-sm font-semibold text-[var(--foreground)]">
                        No checkout or trial detected
                      </h2>
                    </div>
                    <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
                      {detection?.hostname
                        ? `Checked ${detection.hostname} locally against ${status.vendorCache.count} vendor playbooks. Zero browsing data leaves your device.`
                        : `Local guard is active with ${status.vendorCache.count} vendor playbooks. Open a checkout or free-trial page to track it in one click.`}
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowManualForm(true)}
                      className="inline-flex min-h-11 items-center justify-center gap-1.5 self-start rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)]"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Track Trial Manually</span>
                    </button>
                  </section>
                )}

                <QueuePanel
                  queue={status.queue}
                  busy={busy}
                  feedback={queueFeedback}
                  onFlushQueue={handleFlushQueue}
                  onRemoveEntry={handleRemoveQueuedTrial}
                />
              </>
            )}
          </main>
        </div>
      )}
    </ExtensionThemeProvider>
  );
}
