import { useState, type FormEvent } from "react";
import { CheckCircle2, Link2, RefreshCw, Unplug } from "lucide-react";
import type { ExtensionStatusSnapshot } from "../messaging/protocol";
import { DEFAULT_BRIDGE_HOST, DEFAULT_BRIDGE_PORT } from "../types/bridge";

interface PairingPanelProps {
  status: ExtensionStatusSnapshot;
  busy: boolean;
  onSavePairing: (rawInput: string, host?: string, port?: number) => Promise<void>;
  onClearPairing: () => Promise<void>;
  onSyncVendors: () => Promise<void>;
  onBack: () => void;
}

export function PairingPanel({
  status,
  busy,
  onSavePairing,
  onClearPairing,
  onSyncVendors,
  onBack,
}: PairingPanelProps) {
  const [pairingInput, setPairingInput] = useState("");
  const [host, setHost] = useState(status.bridge.host || DEFAULT_BRIDGE_HOST);
  const [port, setPort] = useState(String(status.bridge.port || DEFAULT_BRIDGE_PORT));
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function handlePairSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);

    const parsedPort = Number.parseInt(port, 10);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      setError("Bridge port must be between 1 and 65535.");
      return;
    }

    try {
      await onSavePairing(pairingInput, host, parsedPort);
      setPairingInput("");
      setMessage("Pairing details saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleSyncClick() {
    setError(null);
    setMessage(null);
    try {
      await onSyncVendors();
      setMessage("Vendor playbooks refreshed from local registry.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleUnpairClick() {
    setError(null);
    setMessage(null);
    try {
      await onClearPairing();
      setMessage("Disconnected pairing token.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-[var(--foreground)]">
          Desktop Bridge & Local Cache
        </h2>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-11 items-center rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-elevated)]"
        >
          Back to Tracker
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger-text)]"
        >
          {error}
        </div>
      )}

      {message && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-xs text-[var(--success-text)]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{message}</span>
        </div>
      )}

      <form
        onSubmit={handlePairSubmit}
        className="flex flex-col gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3.5"
      >
        <div className="text-xs text-[var(--muted-foreground)]">
          Copy the pairing token or URI from SubsSlayer Desktop Settings. Communication stays strictly on{" "}
          <span className="font-mono text-[var(--foreground)]">127.0.0.1</span>.
        </div>

        <div className="flex flex-col gap-1">
          <label
            htmlFor="pairing-token-input"
            className="text-xs font-medium text-[var(--muted-foreground)]"
          >
            Pairing URI or token
          </label>
          <input
            id="pairing-token-input"
            type="password"
            value={pairingInput}
            onChange={(e) => setPairingInput(e.target.value)}
            placeholder="subsslayer://pair?host=127.0.0.1&port=47832&token=..."
            className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]"
            required
          />
        </div>

        <div>
          <button
            type="button"
            onClick={() => setShowAdvanced((prev) => !prev)}
            className="inline-flex min-h-11 items-center text-xs font-medium text-[var(--primary-text)] underline underline-offset-2"
          >
            {showAdvanced ? "Hide host & port settings" : "Edit loopback host & port"}
          </button>
        </div>

        {showAdvanced && (
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2 flex flex-col gap-1">
              <label
                htmlFor="pairing-host-input"
                className="text-xs font-medium text-[var(--muted-foreground)]"
              >
                Loopback host
              </label>
              <input
                id="pairing-host-input"
                type="text"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 font-mono text-xs text-[var(--foreground)]"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label
                htmlFor="pairing-port-input"
                className="text-xs font-medium text-[var(--muted-foreground)]"
              >
                Port
              </label>
              <input
                id="pairing-port-input"
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="tabular-nums min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 font-mono text-xs text-[var(--foreground)]"
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={busy}
            className="btn-ruby-slash inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-md bg-[var(--primary)] px-3 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50"
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{status.bridge.paired ? "Update Pairing" : "Pair with Desktop"}</span>
          </button>

          {status.bridge.paired && (
            <button
              type="button"
              onClick={() => void handleUnpairClick()}
              disabled={busy}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 text-xs font-medium text-[var(--danger-text)] hover:opacity-90 disabled:opacity-50"
            >
              <Unplug className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Unpair</span>
            </button>
          )}
        </div>
      </form>

      <section
        aria-label="Local vendor playbook cache"
        className="flex flex-col gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-[var(--foreground)]">
              Vendor Playbooks Cached
            </div>
            <div className="tabular-nums mt-0.5 text-xs text-[var(--muted-foreground)]">
              {status.vendorCache.count} vendors ({status.vendorCache.source} cache)
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleSyncClick()}
            disabled={busy}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sync Playbooks</span>
          </button>
        </div>
        <div className="tabular-nums font-mono text-[11px] text-[var(--muted-foreground)]">
          Endpoint: {status.bridge.host}:{status.bridge.port}
          {status.bridge.desktopVersion ? ` (v${status.bridge.desktopVersion})` : ""}
        </div>
      </section>
    </div>
  );
}
