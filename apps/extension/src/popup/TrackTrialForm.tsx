import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, CheckCircle2, Clock, ExternalLink, ShieldAlert } from "lucide-react";
import type { SubmitTrialResult } from "../bridge/offline-queue";
import type { PageDetectionResult } from "../detector/trial-detector";
import type { TrackTrialRequest } from "../types/bridge";
import {
  billingCycleToSelectValue,
  defaultTrialEndDate,
  formatDarkPatternLabel,
  formatDifficultyLabel,
  inputStringToMinorUnits,
  isSafeHttpUrl,
  minorUnitsToInputString,
  POPULAR_CURRENCIES,
  selectValueToBillingCycle,
  VENDOR_CATEGORIES,
} from "./format";

interface TrackTrialFormProps {
  detection: PageDetectionResult | null;
  onSubmitTrial: (payload: TrackTrialRequest) => Promise<SubmitTrialResult>;
}

export function TrackTrialForm({ detection, onSubmitTrial }: TrackTrialFormProps) {
  const vendor = detection?.vendor ?? null;
  const extracted = detection?.extractedTrial;

  const initialCurrency = extracted?.suggestedCurrency ?? "USD";
  const [displayName, setDisplayName] = useState(
    vendor?.name ?? (detection?.hostname ? detection.hostname : ""),
  );
  const [trialEndsAt, setTrialEndsAt] = useState(
    extracted?.suggestedTrialEndsAt ?? defaultTrialEndDate(7),
  );
  const [amountInput, setAmountInput] = useState(
    minorUnitsToInputString(extracted?.suggestedAmountMinor ?? null, initialCurrency),
  );
  const [currency, setCurrency] = useState(initialCurrency);
  const [billingCycle, setBillingCycle] = useState(
    billingCycleToSelectValue(extracted?.suggestedBillingCycle),
  );
  const [category, setCategory] = useState<string>(vendor?.category ?? "other");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitResult, setSubmitResult] = useState<SubmitTrialResult | null>(null);

  useEffect(() => {
    const nextCurrency = detection?.extractedTrial.suggestedCurrency ?? "USD";
    setDisplayName(
      detection?.vendor?.name ?? (detection?.hostname ? detection.hostname : ""),
    );
    setTrialEndsAt(
      detection?.extractedTrial.suggestedTrialEndsAt ?? defaultTrialEndDate(7),
    );
    setCurrency(nextCurrency);
    setAmountInput(
      minorUnitsToInputString(
        detection?.extractedTrial.suggestedAmountMinor ?? null,
        nextCurrency,
      ),
    );
    setBillingCycle(
      billingCycleToSelectValue(detection?.extractedTrial.suggestedBillingCycle),
    );
    setCategory(detection?.vendor?.category ?? "other");
    setFormError(null);
    setSubmitResult(null);
  }, [detection]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    setSubmitResult(null);

    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setFormError("Service name is required.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trialEndsAt)) {
      setFormError("Enter a valid trial end date (YYYY-MM-DD).");
      return;
    }
    const amountMinor = inputStringToMinorUnits(amountInput, currency);
    if (amountMinor === null) {
      setFormError("Enter a valid non-negative price after trial.");
      return;
    }

    setSubmitting(true);
    try {
      const payload: TrackTrialRequest = {
        vendor_id: vendor?.id ?? null,
        display_name: trimmedName,
        category,
        amount_minor: amountMinor,
        currency: currency.toUpperCase(),
        billing_cycle: selectValueToBillingCycle(billingCycle),
        trial_ends_at: trialEndsAt,
        next_billing_date: trialEndsAt,
        checkout_url: detection?.url || null,
        notes: notes.trim() || null,
      };
      const outcome = await onSubmitTrial(payload);
      setSubmitResult(outcome);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {vendor && (
        <section
          aria-label="Vendor cancellation intelligence"
          className={
            detection?.hasDarkPatterns
              ? "rounded-lg border border-[var(--danger-border)] border-l-4 border-l-[var(--primary)] bg-[var(--danger-bg)] p-3"
              : "rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3"
          }
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              {detection?.hasDarkPatterns ? (
                <AlertTriangle
                  className="h-4 w-4 shrink-0 text-[var(--danger-text)]"
                  aria-hidden="true"
                />
              ) : (
                <ShieldAlert
                  className="h-4 w-4 shrink-0 text-[var(--primary-text)]"
                  aria-hidden="true"
                />
              )}
              <span className="text-sm font-semibold text-[var(--foreground)]">
                {vendor.name}
              </span>
            </div>
            <span
              className={
                vendor.cancellation.difficulty === "hard"
                  ? "rounded border border-[var(--danger-border)] bg-[var(--surface)] px-2 py-0.5 text-xs font-medium text-[var(--danger-text)]"
                  : vendor.cancellation.difficulty === "medium"
                    ? "rounded border border-[var(--warning-border)] bg-[var(--warning-bg)] px-2 py-0.5 text-xs font-medium text-[var(--warning-text)]"
                    : "rounded border border-[var(--success-border)] bg-[var(--success-bg)] px-2 py-0.5 text-xs font-medium text-[var(--success-text)]"
              }
            >
              {formatDifficultyLabel(vendor.cancellation.difficulty)}
            </span>
          </div>

          {vendor.cancellation.dark_patterns.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Reported dark patterns">
              {vendor.cancellation.dark_patterns.map((pattern) => (
                <li
                  key={pattern}
                  className="rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-xs text-[var(--foreground)]"
                >
                  {formatDarkPatternLabel(pattern)}
                </li>
              ))}
            </ul>
          )}

          {vendor.cancellation.notes && (
            <p className="mt-2 text-xs leading-relaxed text-[var(--foreground)]">
              {vendor.cancellation.notes}
            </p>
          )}

          {isSafeHttpUrl(vendor.cancellation.direct_url) && (
            <a
              href={vendor.cancellation.direct_url.trim()}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-[var(--primary-text)] underline underline-offset-2 hover:opacity-85"
            >
              <span>Open vendor cancellation page</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )}
        </section>
      )}

      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[var(--foreground)]">
            Track Free Trial
          </h2>
          {detection?.extractedTrial.trialDays && (
            <span className="tabular-nums rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-0.5 text-xs text-[var(--muted-foreground)]">
              {detection.extractedTrial.trialDays}-day trial detected
            </span>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <label
            htmlFor="trial-display-name"
            className="text-xs font-medium text-[var(--muted-foreground)]"
          >
            Service name
          </label>
          <input
            id="trial-display-name"
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="e.g. Adobe Creative Cloud"
            className="min-h-11 min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]"
            required
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="flex min-w-0 flex-col gap-1">
            <label
              htmlFor="trial-ends-at"
              className="text-xs font-medium text-[var(--muted-foreground)]"
            >
              Trial ends on
            </label>
            <input
              id="trial-ends-at"
              type="date"
              value={trialEndsAt}
              onChange={(e) => setTrialEndsAt(e.target.value)}
              className="tabular-nums min-h-11 min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 text-sm text-[var(--foreground)]"
              required
            />
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <label
              htmlFor="trial-billing-cycle"
              className="text-xs font-medium text-[var(--muted-foreground)]"
            >
              Cycle after trial
            </label>
            <select
              id="trial-billing-cycle"
              value={billingCycle}
              onChange={(e) => setBillingCycle(e.target.value)}
              className="min-h-11 min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 text-sm text-[var(--foreground)]"
            >
              <option value="weekly">Weekly</option>
              <option value="biweekly">Biweekly</option>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="semiannual">Semiannual</option>
              <option value="annual">Annual</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div className="flex min-w-0 flex-col gap-1">
            <label
              htmlFor="trial-currency"
              className="text-xs font-medium text-[var(--muted-foreground)]"
            >
              Currency
            </label>
            <select
              id="trial-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="min-h-11 min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2 font-mono text-sm text-[var(--foreground)]"
            >
              {POPULAR_CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>

          <div className="col-span-2 flex min-w-0 flex-col gap-1">
            <label
              htmlFor="trial-amount"
              className="text-xs font-medium text-[var(--muted-foreground)]"
            >
              Price after trial
            </label>
            <input
              id="trial-amount"
              type="text"
              inputMode="decimal"
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              placeholder="0.00"
              className="tabular-nums min-h-11 min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="flex min-w-0 flex-col gap-1">
            <label
              htmlFor="trial-category"
              className="text-xs font-medium text-[var(--muted-foreground)]"
            >
              Category
            </label>
            <select
              id="trial-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="min-h-11 min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2 text-sm text-[var(--foreground)]"
            >
              {VENDOR_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <label
              htmlFor="trial-notes"
              className="text-xs font-medium text-[var(--muted-foreground)]"
            >
              Reminder note
            </label>
            <input
              id="trial-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional note"
              className="min-h-11 min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]"
            />
          </div>
        </div>

        {formError && (
          <div
            role="alert"
            className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger-text)]"
          >
            {formError}
          </div>
        )}

        {submitResult && (
          <div
            role="status"
            className={
              submitResult.outcome === "synced"
                ? "flex items-start gap-2 rounded-md border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-xs text-[var(--success-text)]"
                : "flex items-start gap-2 rounded-md border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-2 text-xs text-[var(--warning-text)]"
            }
          >
            {submitResult.outcome === "synced" ? (
              <>
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Saved <strong>{submitResult.subscription.display_name}</strong> to SubsSlayer Desktop vault.
                </span>
              </>
            ) : (
              <>
                <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Queued locally in browser storage. It will sync automatically when SubsSlayer Desktop is open and unlocked.
                </span>
              </>
            )}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="btn-ruby-slash inline-flex min-h-11 w-full items-center justify-center rounded-md bg-[var(--primary)] px-4 text-sm font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary-hover)] disabled:opacity-50"
        >
          {submitting ? "Saving trial..." : "Track Trial in SubsSlayer"}
        </button>
      </form>
    </div>
  );
}
