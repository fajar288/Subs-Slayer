import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  subsslayerIpc,
  type PairingInfoDto,
  type VaultStatusDto,
} from "@/lib/ipc";

export function App() {
  const [status, setStatus] = useState<VaultStatusDto | null>(null);
  const [pairing, setPairing] = useState<PairingInfoDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([subsslayerIpc.getVaultStatus(), subsslayerIpc.getPairingInfo()])
      .then(([vaultStatus, pairingInfo]) => {
        if (!active) return;
        setStatus(vaultStatus);
        setPairing(pairingInfo);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleUnlockOrSetup() {
    setError(null);
    try {
      const next = status?.initialized
        ? await subsslayerIpc.unlockVault()
        : await subsslayerIpc.completeOnboarding("USD", true);
      setStatus(next);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <main className="min-h-screen p-8 flex flex-col gap-6 max-w-2xl mx-auto">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          SubsSlayer Desktop Shell
        </h1>
        <p className="text-sm text-[var(--muted-foreground)]">
          Phase 3.1 IPC &amp; Local Bridge Bootstrap (Full UI implemented in Phase 3.2)
        </p>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm"
        >
          {error}
        </div>
      )}

      <section className="rounded-lg border border-[var(--border)] p-5 flex flex-col gap-3">
        <div className="text-sm font-medium">Encrypted Vault Status</div>
        {status ? (
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt className="text-[var(--muted-foreground)]">Initialized</dt>
            <dd>{status.initialized ? "Yes" : "No"}</dd>
            <dt className="text-[var(--muted-foreground)]">Unlocked</dt>
            <dd>{status.unlocked ? "Yes" : "No"}</dd>
            <dt className="text-[var(--muted-foreground)]">Base Currency</dt>
            <dd>{status.base_currency}</dd>
            <dt className="text-[var(--muted-foreground)]">Vendor Playbooks</dt>
            <dd>{status.playbook_count}</dd>
          </dl>
        ) : (
          <p className="text-sm text-[var(--muted-foreground)]">
            Waiting for Tauri runtime...
          </p>
        )}

        {status && !status.unlocked && (
          <div>
            <Button onClick={handleUnlockOrSetup}>
              {status.initialized ? "Unlock Vault" : "Initialize Local Vault (USD)"}
            </Button>
          </div>
        )}
      </section>

      <section className="rounded-lg border border-[var(--border)] p-5 flex flex-col gap-2">
        <div className="text-sm font-medium">Local Extension Pairing Bridge</div>
        {pairing ? (
          <p className="text-sm text-[var(--muted-foreground)]">
            Listening on {pairing.host}:{pairing.port} ({pairing.running ? "Active" : "Stopped"})
          </p>
        ) : (
          <p className="text-sm text-[var(--muted-foreground)]">Unavailable outside Tauri shell.</p>
        )}
      </section>
    </main>
  );
}

export default App;
