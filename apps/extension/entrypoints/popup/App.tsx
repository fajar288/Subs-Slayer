import { useEffect, useState } from "react";
import { browser } from "wxt/browser";
import type { PageDetectionResult } from "../../src/detector/trial-detector";
import { sendExtensionMessage } from "../../src/messaging/client";
import type { ExtensionStatusSnapshot } from "../../src/messaging/protocol";

export default function App() {
  const [status, setStatus] = useState<ExtensionStatusSnapshot | null>(null);
  const [detection, setDetection] = useState<PageDetectionResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const snapshot = await sendExtensionMessage({ type: "GET_STATUS_SNAPSHOT" });
        if (!active) return;
        setStatus(snapshot);

        const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
        if (typeof tab?.id === "number") {
          const fromBg = await sendExtensionMessage({
            type: "GET_ACTIVE_DETECTION",
            tabId: tab.id,
          });
          if (active) setDetection(fromBg);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="flex flex-col gap-3 p-4 text-sm">
      <header className="flex items-center justify-between border-b border-white/10 pb-2">
        <span className="font-semibold tracking-tight text-white">SubsSlayer</span>
        <span className="text-xs text-zinc-400">
          {status?.bridge.connected
            ? status.bridge.vaultUnlocked
              ? "Connected"
              : "Vault Locked"
            : status?.bridge.paired
              ? "Desktop Offline"
              : "Unpaired"}
        </span>
      </header>

      {error && <p className="rounded bg-red-950/60 p-2 text-xs text-red-200">{error}</p>}

      {status && (
        <section className="flex flex-col gap-1 text-xs text-zinc-300">
          <div>
            Cached Vendors: <strong className="text-white">{status.vendorCache.count}</strong> (
            {status.vendorCache.source})
          </div>
          <div>
            Pending Offline Queue: <strong className="text-white">{status.queue.length}</strong>
          </div>
        </section>
      )}

      {detection && (
        <section className="rounded border border-white/10 bg-white/5 p-2.5 text-xs">
          <div className="font-medium text-white">
            {detection.vendor ? detection.vendor.name : detection.hostname}
          </div>
          <div className="mt-1 text-zinc-400">
            Checkout/Trial: {detection.isCheckoutOrTrial ? "Detected" : "None"} (
            {detection.confidence})
          </div>
        </section>
      )}
    </main>
  );
}
