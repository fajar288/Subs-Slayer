import { Clock, RefreshCw, Trash2 } from "lucide-react";
import type { QueuedTrialEntry } from "../types/bridge";
import { formatMoneyDisplay } from "./format";

interface QueuePanelProps {
  queue: QueuedTrialEntry[];
  busy: boolean;
  feedback?: string | null;
  onFlushQueue: () => Promise<void>;
  onRemoveEntry: (queueId: string) => Promise<void>;
}

function queueStatusText(status: QueuedTrialEntry["status"]): string {
  switch (status) {
    case "awaiting_unlock":
      return "Unlock Desktop vault to sync";
    case "auth_error":
      return "Token invalid, re-pair Desktop";
    default:
      return "Waiting for Desktop app";
  }
}

export function QueuePanel({
  queue,
  busy,
  feedback,
  onFlushQueue,
  onRemoveEntry,
}: QueuePanelProps) {
  if (queue.length === 0 && !feedback) {
    return null;
  }

  return (
    <section
      aria-label="Pending offline sync queue"
      className="flex flex-col gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Clock className="h-4 w-4 shrink-0 text-[var(--warning-text)]" aria-hidden="true" />
          <h2 className="truncate text-sm font-semibold text-[var(--foreground)]">
            Pending Sync Queue ({queue.length})
          </h2>
        </div>

        {queue.length > 0 && (
          <button
            type="button"
            onClick={() => void onFlushQueue()}
            disabled={busy}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sync Now</span>
          </button>
        )}
      </div>

      {feedback && (
        <div
          role="status"
          className="rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-xs text-[var(--foreground)]"
        >
          {feedback}
        </div>
      )}

      {queue.length > 0 && (
        <ul className="flex flex-col gap-2">
          {queue.map((entry) => {
            const amount = entry.payload.amount_minor ?? 0;
            const currency = entry.payload.currency ?? "USD";
            return (
              <li
                key={entry.queueId}
                className="flex items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-[var(--foreground)]">
                    {entry.payload.display_name}
                  </div>
                  <div className="tabular-nums mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                    Ends {entry.payload.trial_ends_at}
                    {amount > 0 ? ` | ${formatMoneyDisplay(amount, currency)}` : ""}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--warning-text)]">
                    {queueStatusText(entry.status)}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void onRemoveEntry(entry.queueId)}
                  disabled={busy}
                  aria-label={`Remove ${entry.payload.display_name} from queue`}
                  className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--muted-foreground)] hover:text-[var(--danger-text)] disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
