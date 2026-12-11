import { useMemo, useRef, useState, type PointerEvent } from "react";
import {
  AlertTriangle,
  Calendar,
  Copy,
  FileUp,
  Flame,
  Pencil,
  Plus,
  Skull,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nContext";
import {
  annualizedMinor,
  daysUntilDate,
  evaluateZombieSignals,
  formatBillingCycle,
  formatMoney,
  getCurrencyDecimalPlaces,
} from "@/lib/format";
import {
  subsslayerIpc,
  type DashboardAnalyticsDto,
  type SubscriptionDto,
  type SubscriptionStatusDto,
  type VendorPlaybookDto,
} from "@/lib/ipc";
import { isTauriRuntime, pickSaveFile, triggerBrowserDownload } from "@/lib/tauri-runtime";

interface DashboardViewProps {
  analytics: DashboardAnalyticsDto | null;
  subscriptions: SubscriptionDto[];
  playbooks: VendorPlaybookDto[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onRefresh: () => Promise<void>;
  onOpenAddSubscription: () => void;
  onEditSubscription: (sub: SubscriptionDto) => void;
  onOpenPlaybook: (playbook: VendorPlaybookDto, subscription: SubscriptionDto | null) => void;
  onOpenSlayCard: () => void;
  onGoToImport: () => void;
}

type ZombieFilter = "all" | "high" | "trials" | "creep" | "overlaps";

export function DashboardView({
  analytics,
  subscriptions,
  playbooks,
  loading,
  error,
  onRetry,
  onRefresh,
  onOpenAddSubscription,
  onEditSubscription,
  onOpenPlaybook,
  onOpenSlayCard,
  onGoToImport,
}: DashboardViewProps) {
  const { t, locale } = useI18n();
  const numberLocale = locale === "id" ? "id-ID" : "en-US";

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<SubscriptionStatusDto | "all">("all");
  const [zombieFilter, setZombieFilter] = useState<ZombieFilter>("all");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const burnCardRef = useRef<HTMLDivElement | null>(null);
  const spotFrameRef = useRef<number | null>(null);

  function handleBurnCardPointerMove(event: PointerEvent<HTMLDivElement>) {
    const el = burnCardRef.current;
    if (!el) return;
    if (spotFrameRef.current !== null) return;
    const clientX = event.clientX;
    const clientY = event.clientY;
    spotFrameRef.current = window.requestAnimationFrame(() => {
      spotFrameRef.current = null;
      const rect = el.getBoundingClientRect();
      el.style.setProperty("--spot-x", `${clientX - rect.left}px`);
      el.style.setProperty("--spot-y", `${clientY - rect.top}px`);
    });
  }

  const playbookById = useMemo(() => {
    const map = new Map<string, VendorPlaybookDto>();
    for (const pb of playbooks) {
      map.set(pb.id, pb);
    }
    return map;
  }, [playbooks]);

  const upcomingItems = useMemo(() => {
    return subscriptions
      .filter((sub) => sub.status === "active" && (sub.trial_ends_at || sub.next_billing_date))
      .map((sub) => {
        const targetDate = sub.is_trial
          ? (sub.trial_ends_at ?? sub.next_billing_date)
          : sub.next_billing_date;
        const days = daysUntilDate(targetDate);
        return { sub, targetDate, days };
      })
      .sort((a, b) => (a.targetDate ?? "").localeCompare(b.targetDate ?? ""))
      .slice(0, 6);
  }, [subscriptions]);

  const currencyBreakdown = useMemo(() => {
    if (!analytics || analytics.annual_by_currency.length === 0) return [];
    const normalized = analytics.annual_by_currency.map((item) => {
      const decimals = getCurrencyDecimalPlaces(item.currency);
      const major = item.amount_minor / 10 ** decimals;
      return { item, major };
    });
    const maxMajor = Math.max(...normalized.map((n) => n.major), 1);
    return normalized.map((n) => ({
      ...n,
      widthPercent: Math.max(8, Math.round((n.major / maxMajor) * 100)),
    }));
  }, [analytics]);

  const filteredSubscriptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return subscriptions.filter((sub) => {
      if (statusFilter !== "all" && sub.status !== statusFilter) return false;
      if (q) {
        const matchName = sub.display_name.toLowerCase().includes(q);
        const matchCat = sub.category.toLowerCase().includes(q);
        if (!matchName && !matchCat) return false;
      }

      const pb = sub.vendor_id ? (playbookById.get(sub.vendor_id) ?? null) : null;
      const zombie = evaluateZombieSignals(sub, analytics, pb);

      switch (zombieFilter) {
        case "high":
          return zombie.level === "high";
        case "trials":
          return sub.is_trial && sub.status === "active";
        case "creep":
          return zombie.reasons.includes("price_creep");
        case "overlaps":
          return zombie.reasons.includes("category_overlap");
        case "all":
          return true;
      }
    });
  }, [subscriptions, statusFilter, search, zombieFilter, analytics, playbookById]);

  async function handleExportIcs() {
    setActionError(null);
    setActionMessage(null);
    try {
      if (isTauriRuntime()) {
        const path = await pickSaveFile("Export Renewal Calendar", "subsslayer-renewals.ics", [
          "ics",
        ]);
        if (!path) return;
        await subsslayerIpc.exportIcsCalendar(path, false);
        setActionMessage(`Exported calendar reminders to ${path}`);
      } else {
        const ics = await subsslayerIpc.exportIcsCalendar(null, false);
        triggerBrowserDownload("subsslayer-renewals.ics", ics, "text/calendar;charset=utf-8");
        setActionMessage("Downloaded subsslayer-renewals.ics");
      }
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleSlaySubscription(sub: SubscriptionDto) {
    setActionError(null);
    try {
      await subsslayerIpc.slaySubscription(sub.id);
      setActionMessage(`${sub.display_name} marked as Slayed.`);
      await onRefresh();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDeleteSubscription(id: string) {
    setActionError(null);
    try {
      await subsslayerIpc.deleteSubscription(id);
      setConfirmDeleteId(null);
      await onRefresh();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }

  if (loading && !analytics) {
    return (
      <div className="flex flex-col gap-4">
        <div className="h-28 animate-pulse rounded-lg border border-[var(--border)] bg-[var(--surface)]" />
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="h-56 animate-pulse rounded-lg border border-[var(--border)] bg-[var(--surface)]" />
          <div className="h-56 animate-pulse rounded-lg border border-[var(--border)] bg-[var(--surface)]" />
        </div>
      </div>
    );
  }

  if (error && !analytics) {
    return (
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-bg)] p-5 text-sm text-[var(--danger-text)]"
      >
        <p>{error}</p>
        <div>
          <Button variant="outline" onClick={onRetry}>
            {t.retryBtn}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t.dashboardTitle}</h1>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">{t.dashboardSubtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={onOpenAddSubscription}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{t.addSubscriptionBtn}</span>
          </Button>
          <Button variant="outline" onClick={onGoToImport}>
            <FileUp className="h-4 w-4" aria-hidden="true" />
            <span>{t.importDataBtn}</span>
          </Button>
          <Button variant="outline" onClick={handleExportIcs}>
            <Calendar className="h-4 w-4" aria-hidden="true" />
            <span>{t.exportIcsBtn}</span>
          </Button>
          <Button variant="outline" onClick={onOpenSlayCard}>
            <Skull className="h-4 w-4" aria-hidden="true" />
            <span>{t.generateSlayCardBtn}</span>
          </Button>
        </div>
      </header>

      {(actionMessage || actionError) && (
        <div
          role={actionError ? "alert" : "status"}
          className={
            actionError
              ? "rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-3 text-sm text-[var(--danger-text)]"
              : "rounded-md border border-[var(--success-border)] bg-[var(--success-bg)] px-4 py-3 text-sm text-[var(--success-text)]"
          }
        >
          {actionError ?? actionMessage}
        </div>
      )}

      {/* Focal Asymmetric Burn Summary */}
      <section className="grid gap-4 lg:grid-cols-12">
        <div
          ref={burnCardRef}
          onPointerMove={handleBurnCardPointerMove}
          className="focal-burn-spotlight flex flex-col justify-between gap-4 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 lg:col-span-6"
        >
          <div>
            <div className="text-xs font-medium text-[var(--muted-foreground)]">
              {t.annualBurnLabel} ({analytics?.base_currency ?? "USD"})
            </div>
            <div className="tabular-nums mt-1.5 text-3xl font-semibold tracking-tight sm:text-4xl">
              {analytics?.estimated_annual_total_base
                ? formatMoney(analytics.estimated_annual_total_base, numberLocale)
                : t.ratesHintMissing}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3">
            <span className="text-xs font-medium text-[var(--muted-foreground)]">
              {t.monthlyBurnLabel}:
            </span>
            {analytics && analytics.monthly_by_currency.length > 0 ? (
              analytics.monthly_by_currency.map((m) => (
                <span
                  key={m.currency}
                  className="tabular-nums rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1 text-xs font-medium"
                >
                  {formatMoney(m, numberLocale)} / mo
                </span>
              ))
            ) : (
              <span className="tabular-nums text-xs text-[var(--muted-foreground)]">0</span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 lg:col-span-6">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="text-xs font-medium text-[var(--muted-foreground)]">
              {t.activePlansLabel}
            </div>
            <div className="tabular-nums mt-2 text-2xl font-semibold">
              {analytics?.active_count ?? 0}
            </div>
          </div>

          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="text-xs font-medium text-[var(--muted-foreground)]">
              {t.activeTrialsLabel}
            </div>
            <div className="tabular-nums mt-2 text-2xl font-semibold text-[var(--warning-text)]">
              {analytics?.trial_count ?? 0}
            </div>
          </div>

          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="text-xs font-medium text-[var(--muted-foreground)]">
              {t.slayedPlansLabel}
            </div>
            <div className="tabular-nums mt-2 text-2xl font-semibold text-[var(--primary-text)]">
              {analytics?.slayed_count ?? 0}
            </div>
          </div>
        </div>
      </section>

      {/* Secondary Row: Upcoming Renewals + Anomalies & Multi-Currency Chart */}
      <section className="grid gap-4 lg:grid-cols-12">
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 lg:col-span-5">
          <h2 className="text-base font-semibold tracking-tight">{t.upcomingRenewalsTitle}</h2>
          {upcomingItems.length === 0 ? (
            <p className="mt-4 text-sm text-[var(--muted-foreground)]">
              {t.upcomingRenewalsEmpty}
            </p>
          ) : (
            <ul className="mt-4 flex flex-col gap-2.5">
              {upcomingItems.map(({ sub, targetDate, days }) => {
                const urgent = days !== null && days <= 3;
                return (
                  <li
                    key={sub.id}
                    className="flex items-center justify-between gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2.5 text-sm"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">{sub.display_name}</div>
                      <div className="tabular-nums text-xs text-[var(--muted-foreground)]">
                        {sub.is_trial ? "Trial ends " : "Renews "}
                        {targetDate}
                        {days !== null ? ` (${days >= 0 ? `in ${days}d` : `${Math.abs(days)}d ago`})` : ""}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {urgent && (
                        <span className="rounded border border-[var(--warning-border)] bg-[var(--warning-bg)] px-2 py-0.5 text-xs font-medium text-[var(--warning-text)]">
                          Urgent
                        </span>
                      )}
                      <span className="tabular-nums font-medium">
                        {formatMoney(sub.price, numberLocale)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-4 lg:col-span-7">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <h2 className="text-base font-semibold tracking-tight">{t.anomaliesTitle}</h2>
            {(!analytics ||
              (analytics.price_creeps.length === 0 && analytics.overlaps.length === 0)) ? (
              <p className="mt-3 text-sm text-[var(--muted-foreground)]">{t.noAnomalies}</p>
            ) : (
              <div className="mt-3 flex flex-col gap-2.5">
                {analytics.price_creeps.map((creep) => (
                  <div
                    key={`${creep.display_name}-${creep.latest_charged_at}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-sm text-[var(--danger-text)]"
                  >
                    <div className="flex items-center gap-2 font-medium">
                      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>
                        {t.priceCreepBadge}: {creep.display_name} (+
                        {creep.increase_percent.toFixed(1)}%)
                      </span>
                    </div>
                    <span className="tabular-nums text-xs">
                      {formatMoney(creep.previous_average, numberLocale)} to{" "}
                      {formatMoney(creep.latest_amount, numberLocale)}
                    </span>
                  </div>
                ))}

                {analytics.overlaps.map((ov) => (
                  <div
                    key={ov.category}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3.5 py-2.5 text-sm text-[var(--warning-text)]"
                  >
                    <div className="flex items-center gap-2 font-medium">
                      <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>
                        {t.overlapBadge} ({ov.category}):{" "}
                        {ov.subscriptions.map((s) => s.display_name).join(", ")}
                      </span>
                    </div>
                    <span className="tabular-nums text-xs">
                      {ov.total_annual_by_currency
                        .map((m) => formatMoney(m, numberLocale))
                        .join(" + ")}{" "}
                      / yr
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <h2 className="text-base font-semibold tracking-tight">{t.currencyBreakdownTitle}</h2>
            {currencyBreakdown.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--muted-foreground)]">
                {t.currencyBreakdownEmpty}
              </p>
            ) : (
              <div
                className="mt-3 flex flex-col gap-3"
                role="img"
                aria-label="Annual spend by currency"
              >
                {currencyBreakdown.map(({ item, widthPercent }) => (
                  <div key={item.currency} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold">{item.currency}</span>
                      <span className="tabular-nums text-[var(--muted-foreground)]">
                        {formatMoney(item, numberLocale)} / yr
                      </span>
                    </div>
                    <svg
                      viewBox="0 0 100 6"
                      preserveAspectRatio="none"
                      className="h-2.5 w-full overflow-hidden rounded bg-[var(--surface-elevated)]"
                      aria-hidden="true"
                    >
                      <rect
                        x="0"
                        y="0"
                        width={widthPercent}
                        height="6"
                        rx="1"
                        fill="var(--primary)"
                      />
                    </svg>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Main Subscriptions Ledger */}
      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-base font-semibold tracking-tight">{t.ledgerTitle}</h2>
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="ledger-search" className="text-xs font-medium text-[var(--muted-foreground)]">
                {t.filterSearchLabel}
              </label>
              <input
                id="ledger-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t.searchPlaceholder}
                className="min-h-11 w-full rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm sm:w-52"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="ledger-status-filter" className="text-xs font-medium text-[var(--muted-foreground)]">
                {t.filterStatusLabel}
              </label>
              <select
                id="ledger-status-filter"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as SubscriptionStatusDto | "all")}
                className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
              >
                <option value="all">{t.filterStatusAll}</option>
                <option value="active">{t.filterStatusActive}</option>
                <option value="paused">{t.filterStatusPaused}</option>
                <option value="slayed">{t.filterStatusSlayed}</option>
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="ledger-zombie-filter" className="text-xs font-medium text-[var(--muted-foreground)]">
                {t.filterRiskLabel}
              </label>
              <select
                id="ledger-zombie-filter"
                value={zombieFilter}
                onChange={(e) => setZombieFilter(e.target.value as ZombieFilter)}
                className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
              >
                <option value="all">{t.filterZombieAll}</option>
                <option value="high">{t.filterZombieHigh}</option>
                <option value="trials">{t.filterZombieTrials}</option>
                <option value="creep">{t.filterZombieCreep}</option>
                <option value="overlaps">{t.filterZombieOverlaps}</option>
              </select>
            </div>
          </div>
        </div>

        {subscriptions.length === 0 ? (
          <div className="mt-6 flex flex-col items-start gap-3 rounded-md border border-dashed border-[var(--border)] bg-[var(--surface-elevated)] p-6">
            <h3 className="text-base font-semibold">{t.emptySubscriptionsTitle}</h3>
            <p className="max-w-xl text-sm text-[var(--muted-foreground)]">
              {t.emptySubscriptionsBody}
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button onClick={onGoToImport}>
                <FileUp className="h-4 w-4" aria-hidden="true" />
                <span>{t.importDataBtn}</span>
              </Button>
              <Button variant="outline" onClick={onOpenAddSubscription}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{t.addSubscriptionBtn}</span>
              </Button>
            </div>
          </div>
        ) : filteredSubscriptions.length === 0 ? (
          <p className="mt-6 text-sm text-[var(--muted-foreground)]">
            No subscriptions match the active filters.
          </p>
        ) : (
          <div className="mt-4 flex flex-col gap-2.5">
            {filteredSubscriptions.map((sub) => {
              const matchedPlaybook = sub.vendor_id
                ? (playbookById.get(sub.vendor_id) ?? null)
                : null;
              const zombie = evaluateZombieSignals(sub, analytics, matchedPlaybook);
              const annualEstimate = annualizedMinor(sub.price.amount_minor, sub.billing_cycle);

              return (
                <article
                  key={sub.id}
                  className="flex flex-col justify-between gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-4 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold tracking-tight">{sub.display_name}</h3>
                      <span className="rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-xs text-[var(--muted-foreground)]">
                        {sub.category}
                      </span>
                      {sub.is_trial && sub.status === "active" && (
                        <span className="rounded border border-[var(--warning-border)] bg-[var(--warning-bg)] px-2 py-0.5 text-xs font-medium text-[var(--warning-text)]">
                          Trial
                        </span>
                      )}
                      {sub.status === "slayed" && (
                        <span className="rounded border border-[var(--primary)] bg-[var(--primary-soft)] px-2 py-0.5 text-xs font-medium text-[var(--primary-text)]">
                          Slayed
                        </span>
                      )}
                      {zombie.level === "high" && (
                        <span className="inline-flex items-center gap-1 rounded border border-[var(--danger-border)] bg-[var(--danger-bg)] px-2 py-0.5 text-xs font-medium text-[var(--danger-text)]">
                          <Flame className="h-3 w-3" aria-hidden="true" />
                          <span>Zombie Score {zombie.score}</span>
                        </span>
                      )}
                    </div>

                    <div className="tabular-nums mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--muted-foreground)]">
                      <span>
                        {formatMoney(sub.price, numberLocale)} ({formatBillingCycle(sub.billing_cycle)})
                      </span>
                      <span>
                        {formatMoney(
                          { amount_minor: annualEstimate, currency: sub.price.currency },
                          numberLocale,
                        )}{" "}
                        / yr
                      </span>
                      {sub.next_billing_date && <span>Next: {sub.next_billing_date}</span>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {matchedPlaybook && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onOpenPlaybook(matchedPlaybook, sub)}
                      >
                        <span>{t.slayGuideBtn}</span>
                      </Button>
                    )}

                    {sub.status !== "slayed" && (
                      <Button size="sm" onClick={() => handleSlaySubscription(sub)}>
                        <Skull className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t.markSlayedBtn}</span>
                      </Button>
                    )}

                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onEditSubscription(sub)}
                      aria-label={`${t.editBtn} ${sub.display_name}`}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t.editBtn}</span>
                    </Button>

                    {confirmDeleteId === sub.id ? (
                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => handleDeleteSubscription(sub.id)}
                        >
                          {t.confirmDeleteBtn}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          {t.cancelBtn}
                        </Button>
                      </div>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setConfirmDeleteId(sub.id)}
                        aria-label={`${t.deleteBtn} ${sub.display_name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
