import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog";
import { useI18n } from "@/i18n/I18nContext";
import {
  minorToMajorInput,
  parseMajorToMinor,
  POPULAR_CURRENCIES,
} from "@/lib/format";
import {
  subsslayerIpc,
  type BillingCycleDto,
  type SubscriptionDto,
  type SubscriptionStatusDto,
  type VendorPlaybookDto,
} from "@/lib/ipc";

interface SubscriptionModalProps {
  open: boolean;
  onClose: () => void;
  baseCurrency: string;
  playbooks: VendorPlaybookDto[];
  editing: SubscriptionDto | null;
  presetPlaybook: VendorPlaybookDto | null;
  onSaved: () => Promise<void> | void;
}

const CYCLE_OPTIONS: Array<{ value: BillingCycleDto["type"]; label: string }> = [
  { value: "weekly", label: "Weekly" },
  { value: "biweekly", label: "Biweekly" },
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "semiannual", label: "Semiannual" },
  { value: "annual", label: "Annual" },
  { value: "custom_days", label: "Custom Days" },
];

export function SubscriptionModal({
  open,
  onClose,
  baseCurrency,
  playbooks,
  editing,
  presetPlaybook,
  onSaved,
}: SubscriptionModalProps) {
  const { t } = useI18n();
  const [vendorId, setVendorId] = useState<string>("");
  const [displayName, setDisplayName] = useState("");
  const [category, setCategory] = useState("other");
  const [currency, setCurrency] = useState(baseCurrency);
  const [amountInput, setAmountInput] = useState("9.99");
  const [cycleType, setCycleType] = useState<BillingCycleDto["type"]>("monthly");
  const [customDays, setCustomDays] = useState("30");
  const [nextBillingDate, setNextBillingDate] = useState("");
  const [isTrial, setIsTrial] = useState(false);
  const [trialEndsAt, setTrialEndsAt] = useState("");
  const [status, setStatus] = useState<SubscriptionStatusDto>("active");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editing) {
      setVendorId(editing.vendor_id ?? "");
      setDisplayName(editing.display_name);
      setCategory(editing.category || "other");
      setCurrency(editing.price.currency);
      setAmountInput(minorToMajorInput(editing.price.amount_minor, editing.price.currency));
      setCycleType(editing.billing_cycle.type);
      setCustomDays(
        editing.billing_cycle.type === "custom_days"
          ? String(editing.billing_cycle.days)
          : "30",
      );
      setNextBillingDate(editing.next_billing_date ?? "");
      setIsTrial(editing.is_trial);
      setTrialEndsAt(editing.trial_ends_at ?? "");
      setStatus(editing.status);
      setNotes(editing.notes ?? "");
    } else if (presetPlaybook) {
      setVendorId(presetPlaybook.id);
      setDisplayName(presetPlaybook.name);
      setCategory(presetPlaybook.category);
      setCurrency(baseCurrency);
      setAmountInput("0");
      setCycleType("monthly");
      setCustomDays("30");
      setNextBillingDate("");
      setIsTrial(false);
      setTrialEndsAt("");
      setStatus("active");
      setNotes("");
    } else {
      setVendorId("");
      setDisplayName("");
      setCategory("productivity");
      setCurrency(baseCurrency);
      setAmountInput("0");
      setCycleType("monthly");
      setCustomDays("30");
      setNextBillingDate("");
      setIsTrial(false);
      setTrialEndsAt("");
      setStatus("active");
      setNotes("");
    }
  }, [open, editing, presetPlaybook, baseCurrency]);

  function handlePlaybookChange(selectedId: string) {
    setVendorId(selectedId);
    const pb = playbooks.find((item) => item.id === selectedId);
    if (pb) {
      if (!displayName.trim()) {
        setDisplayName(pb.name);
      }
      setCategory(pb.category);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    if (!displayName.trim()) {
      setError("Subscription name is required.");
      return;
    }

    const amountMinor = parseMajorToMinor(amountInput, currency);
    if (amountMinor === null) {
      setError("Enter a valid non-negative price.");
      return;
    }

    let billingCycle: BillingCycleDto;
    if (cycleType === "custom_days") {
      const parsedDays = Number.parseInt(customDays, 10);
      if (!Number.isFinite(parsedDays) || parsedDays <= 0) {
        setError("Custom cycle days must be a positive integer.");
        return;
      }
      billingCycle = { type: "custom_days", days: parsedDays };
    } else {
      billingCycle = { type: cycleType };
    }

    setSubmitting(true);
    try {
      await subsslayerIpc.upsertSubscription({
        id: editing?.id ?? null,
        vendor_id: vendorId.trim() ? vendorId.trim() : null,
        display_name: displayName.trim(),
        category: category.trim() || "other",
        amount_minor: amountMinor,
        currency: currency.trim().toUpperCase(),
        billing_cycle: billingCycle,
        next_billing_date: nextBillingDate.trim() ? nextBillingDate.trim() : null,
        is_trial: isTrial,
        trial_ends_at: isTrial && trialEndsAt.trim() ? trialEndsAt.trim() : null,
        status: editing ? status : "active",
        notes: notes.trim() ? notes.trim() : null,
      });
      await onSaved();
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <DialogFrame
      open={open}
      onClose={onClose}
      titleId="sub-modal-title"
      title={editing ? `${t.editBtn}: ${editing.display_name}` : t.addSubscriptionBtn}
      maxWidthClass="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label htmlFor="sub-playbook" className="text-sm font-medium">
              Matched Vendor Playbook (Optional)
            </label>
            <select
              id="sub-playbook"
              value={vendorId}
              onChange={(e) => handlePlaybookChange(e.target.value)}
              className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
            >
              <option value="">Custom / Unlisted Vendor</option>
              {playbooks.map((pb) => (
                <option key={pb.id} value={pb.id}>
                  {pb.name} ({pb.category})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="sub-name" className="text-sm font-medium">
              Service Name *
            </label>
            <input
              id="sub-name"
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Adobe Creative Cloud"
              className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="sub-category" className="text-sm font-medium">
              Category
            </label>
            <input
              id="sub-category"
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="ai-assistant, streaming, cloud-storage"
              className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="sub-amount" className="text-sm font-medium">
              Price *
            </label>
            <input
              id="sub-amount"
              type="text"
              inputMode="decimal"
              required
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              className="tabular-nums min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="sub-currency" className="text-sm font-medium">
              Currency
            </label>
            <select
              id="sub-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
            >
              {POPULAR_CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="sub-cycle" className="text-sm font-medium">
              Billing Cycle
            </label>
            <select
              id="sub-cycle"
              value={cycleType}
              onChange={(e) => setCycleType(e.target.value as BillingCycleDto["type"])}
              className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
            >
              {CYCLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {cycleType === "custom_days" ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="sub-custom-days" className="text-sm font-medium">
                Cycle Interval (Days)
              </label>
              <input
                id="sub-custom-days"
                type="number"
                min={1}
                value={customDays}
                onChange={(e) => setCustomDays(e.target.value)}
                className="tabular-nums min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
              />
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="sub-next-date" className="text-sm font-medium">
                Next Billing Date
              </label>
              <input
                id="sub-next-date"
                type="date"
                value={nextBillingDate}
                onChange={(e) => setNextBillingDate(e.target.value)}
                className="tabular-nums min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
              />
            </div>
          )}

          {cycleType === "custom_days" && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="sub-next-date-custom" className="text-sm font-medium">
                Next Billing Date
              </label>
              <input
                id="sub-next-date-custom"
                type="date"
                value={nextBillingDate}
                onChange={(e) => setNextBillingDate(e.target.value)}
                className="tabular-nums min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
              />
            </div>
          )}

          {editing && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="sub-status" className="text-sm font-medium">
                Status
              </label>
              <select
                id="sub-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as SubscriptionStatusDto)}
                className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
              >
                <option value="active">Active</option>
                <option value="paused">Paused</option>
                <option value="slayed">Slayed</option>
              </select>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5">
          <label className="flex items-center gap-2.5 text-sm font-medium">
            <input
              type="checkbox"
              checked={isTrial}
              onChange={(e) => setIsTrial(e.target.checked)}
              className="h-4 w-4 accent-[var(--primary)]"
            />
            <span>This plan is currently on a Free Trial</span>
          </label>
          {isTrial && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="sub-trial-end" className="text-sm font-medium">
                Trial Ends At
              </label>
              <input
                id="sub-trial-end"
                type="date"
                value={trialEndsAt}
                onChange={(e) => setTrialEndsAt(e.target.value)}
                className="tabular-nums min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm"
              />
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="sub-notes" className="text-sm font-medium">
            Notes
          </label>
          <textarea
            id="sub-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Account email, seat count, or cancellation reminder..."
            className="rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-sm"
          />
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-sm text-[var(--danger-text)]"
          >
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose}>
            {t.cancelBtn}
          </Button>
          <Button type="submit" disabled={submitting}>
            {t.saveBtn}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}
