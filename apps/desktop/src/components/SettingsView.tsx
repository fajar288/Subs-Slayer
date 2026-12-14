import { useState, type FormEvent } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  Bell,
  Calendar,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Lock,
  Moon,
  RefreshCw,
  Sun,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/context/ThemeContext";
import { useI18n } from "@/i18n/I18nContext";
import { POPULAR_CURRENCIES } from "@/lib/format";
import {
  subsslayerIpc,
  type AlertRuleDto,
  type AlertTriggerKindDto,
  type CurrencyRatesDto,
  type PairingInfoDto,
  type VaultStatusDto,
} from "@/lib/ipc";
import { isTauriRuntime, pickSaveFile, triggerBrowserDownload } from "@/lib/tauri-runtime";

interface SettingsViewProps {
  status: VaultStatusDto;
  pairing: PairingInfoDto | null;
  currencyRates: CurrencyRatesDto | null;
  alertRules: AlertRuleDto[];
  onRefreshAll: () => Promise<void>;
  onLocked: (next: VaultStatusDto) => void;
}

export function SettingsView({
  status,
  pairing,
  currencyRates,
  alertRules,
  onRefreshAll,
  onLocked,
}: SettingsViewProps) {
  const { t, locale, setLocale } = useI18n();
  const { theme, setTheme } = useTheme();

  const [baseCurrency, setBaseCurrency] = useState(status.base_currency);
  const [rateCode, setRateCode] = useState("EUR");
  const [rateValue, setRateValue] = useState("0.92");
  const [ruleName, setRuleName] = useState("Trial Reminder (H-2)");
  const [ruleKind, setRuleKind] = useState<AlertTriggerKindDto>("trial_ending");
  const [ruleLeadDays, setRuleLeadDays] = useState("2");

  const [showToken, setShowToken] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [confirmPlaintextBackup, setConfirmPlaintextBackup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pairingUri = pairing
    ? `subsslayer://pair?host=${pairing.host}&port=${pairing.port}&token=${pairing.token}`
    : "";

  async function handleBaseCurrencyChange(next: string) {
    setBaseCurrency(next);
    setError(null);
    setMessage(null);
    try {
      await subsslayerIpc.setBaseCurrency(next);
      await onRefreshAll();
      setMessage(`Base currency updated to ${next}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleFetchRates() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await subsslayerIpc.updateCurrencyRatesOnline();
      await onRefreshAll();
      setMessage("Updated exchange rates from Frankfurter.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveManualRate(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    const parsed = Number(rateValue);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError("Exchange rate must be a positive number.");
      return;
    }
    try {
      await subsslayerIpc.setManualCurrencyRate(rateCode, parsed);
      await onRefreshAll();
      setMessage(`Saved manual rate for ${rateCode.toUpperCase()}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleToggleAlertRule(rule: AlertRuleDto) {
    setError(null);
    try {
      await subsslayerIpc.upsertAlertRule({ ...rule, enabled: !rule.enabled });
      await onRefreshAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleCreateAlertRule(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const days = Number.parseInt(ruleLeadDays, 10);
    if (!ruleName.trim() || !Number.isFinite(days) || days < 0) {
      setError("Provide a valid rule name and non-negative lead days.");
      return;
    }
    try {
      await subsslayerIpc.upsertAlertRule({
        id: `custom-${Date.now()}`,
        name: ruleName.trim(),
        trigger_kind: ruleKind,
        lead_days: days,
        channels: ["desktop_notification", "in_app"],
        enabled: true,
      });
      await onRefreshAll();
      setMessage("Alert rule saved.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleRunAlertCheck() {
    setError(null);
    setMessage(null);
    try {
      const sent = await subsslayerIpc.runAlertCheck();
      setMessage(`Alert check completed (${sent} desktop notifications dispatched).`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleExportIcs() {
    setError(null);
    try {
      if (isTauriRuntime()) {
        const path = await pickSaveFile("Export Renewal Calendar", "subsslayer-renewals.ics", [
          "ics",
        ]);
        if (!path) return;
        await subsslayerIpc.exportIcsCalendar(path, false);
        setMessage(`Exported calendar file to ${path}`);
      } else {
        const ics = await subsslayerIpc.exportIcsCalendar(null, false);
        triggerBrowserDownload("subsslayer-renewals.ics", ics, "text/calendar;charset=utf-8");
        setMessage("Downloaded subsslayer-renewals.ics");
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleCopyToken() {
    if (!pairing?.token) return;
    try {
      await navigator.clipboard.writeText(pairing.token);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 2000);
    } catch {
      // Clipboard blocked.
    }
  }

  async function handleRotateToken() {
    setBusy(true);
    setError(null);
    try {
      await subsslayerIpc.regeneratePairingToken();
      await onRefreshAll();
      setMessage("Rotated browser extension pairing token.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleExportBackup() {
    setError(null);
    setMessage(null);
    try {
      if (isTauriRuntime()) {
        const path = await pickSaveFile(
          "Export SubsSlayer JSON Backup",
          "subsslayer-backup.json",
          ["json"],
        );
        if (!path) return;
        await subsslayerIpc.exportVaultBackupJson(path);
        setMessage(`Exported unencrypted JSON backup to ${path}`);
      } else {
        const json = await subsslayerIpc.exportVaultBackupJson(null);
        triggerBrowserDownload("subsslayer-backup.json", json, "application/json;charset=utf-8");
        setMessage("Downloaded unencrypted subsslayer-backup.json");
      }
      setConfirmPlaintextBackup(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleLockVault() {
    const next = await subsslayerIpc.lockVault();
    onLocked(next);
  }

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t.settingsTitle}</h1>
        <p className="mt-1 text-sm text-[var(--muted-foreground)]">{t.settingsSubtitle}</p>
      </header>

      {(message || error) && (
        <div
          role={error ? "alert" : "status"}
          className={
            error
              ? "rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-3 text-sm text-[var(--danger-text)]"
              : "rounded-md border border-[var(--success-border)] bg-[var(--success-bg)] px-4 py-3 text-sm text-[var(--success-text)]"
          }
        >
          {error ?? message}
        </div>
      )}

      {/* Appearance & Language */}
      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="text-base font-semibold">{t.settingsAppearanceTitle}</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Theme Mode</span>
            <div className="flex flex-wrap gap-2">
              <Button
                variant={theme === "dark" ? "default" : "outline"}
                onClick={() => setTheme("dark")}
              >
                <Moon className="h-4 w-4" aria-hidden="true" />
                <span>{t.themeDark}</span>
              </Button>
              <Button
                variant={theme === "light" ? "default" : "outline"}
                onClick={() => setTheme("light")}
              >
                <Sun className="h-4 w-4" aria-hidden="true" />
                <span>{t.themeLight}</span>
              </Button>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="settings-locale" className="text-sm font-medium">
              {t.languageLabel}
            </label>
            <select
              id="settings-locale"
              value={locale}
              onChange={(e) => setLocale(e.target.value as "en" | "id")}
              className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
            >
              <option value="en">English (EN)</option>
              <option value="id">Bahasa Indonesia (ID)</option>
            </select>
          </div>
        </div>
      </section>

      {/* Currency & Rates */}
      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold">{t.settingsCurrencyTitle}</h2>
          <Button size="sm" variant="outline" onClick={handleFetchRates} disabled={busy}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.updateRatesOnlineBtn}</span>
          </Button>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="settings-base-currency" className="text-sm font-medium">
              {t.baseCurrencyLabel}
            </label>
            <select
              id="settings-base-currency"
              value={baseCurrency}
              onChange={(e) => handleBaseCurrencyChange(e.target.value)}
              className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
            >
              {POPULAR_CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>

          <form onSubmit={handleSaveManualRate} className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="manual-rate-code" className="text-xs font-medium">
                Target Currency
              </label>
              <select
                id="manual-rate-code"
                value={rateCode}
                onChange={(e) => setRateCode(e.target.value)}
                className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
              >
                {POPULAR_CURRENCIES.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-1 flex-col gap-1.5">
              <label htmlFor="manual-rate-val" className="text-xs font-medium">
                1 {baseCurrency} =
              </label>
              <input
                id="manual-rate-val"
                type="text"
                inputMode="decimal"
                value={rateValue}
                onChange={(e) => setRateValue(e.target.value)}
                className="tabular-nums min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
              />
            </div>
            <Button type="submit" variant="outline">
              Save Rate
            </Button>
          </form>
        </div>

        {currencyRates && Object.keys(currencyRates.rates).length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {Object.entries(currencyRates.rates).map(([code, val]) => (
              <span
                key={code}
                className="tabular-nums rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1 font-mono text-xs"
              >
                1 {currencyRates.base_currency} = {val} {code}
              </span>
            ))}
          </div>
        )}
      </section>

      {/* Alert Rules & Calendar */}
      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{t.settingsAlertsTitle}</h2>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={handleRunAlertCheck}>
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.runAlertCheckBtn}</span>
            </Button>
            <Button size="sm" variant="outline" onClick={handleExportIcs}>
              <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.exportIcsBtn}</span>
            </Button>
          </div>
        </div>

        {alertRules.length > 0 && (
          <ul className="mt-4 flex flex-col gap-2">
            {alertRules.map((rule) => (
              <li
                key={rule.id}
                className="flex items-center justify-between gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2.5 text-sm"
              >
                <div>
                  <div className="font-medium">{rule.name}</div>
                  <div className="tabular-nums text-xs text-[var(--muted-foreground)]">
                    Trigger: {rule.trigger_kind.replaceAll("_", " ")} | H-{rule.lead_days}
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    onChange={() => handleToggleAlertRule(rule)}
                    className="h-4 w-4 accent-[var(--primary)]"
                  />
                  <span>{rule.enabled ? "Enabled" : "Muted"}</span>
                </label>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={handleCreateAlertRule} className="mt-4 flex flex-wrap items-end gap-2">
          <div className="flex flex-1 flex-col gap-1.5">
            <label htmlFor="new-rule-name" className="text-xs font-medium">
              Rule Name
            </label>
            <input
              id="new-rule-name"
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
              className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="new-rule-kind" className="text-xs font-medium">
              Trigger
            </label>
            <select
              id="new-rule-kind"
              value={ruleKind}
              onChange={(e) => setRuleKind(e.target.value as AlertTriggerKindDto)}
              className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
            >
              <option value="trial_ending">Trial Ending</option>
              <option value="renewal_upcoming">Renewal Upcoming</option>
              <option value="price_creep">Price Creep</option>
              <option value="overlap_detected">Category Overlap</option>
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="new-rule-days" className="text-xs font-medium">
              Lead Days
            </label>
            <input
              id="new-rule-days"
              type="number"
              min={0}
              value={ruleLeadDays}
              onChange={(e) => setRuleLeadDays(e.target.value)}
              className="tabular-nums min-h-11 w-24 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
            />
          </div>
          <Button type="submit" variant="outline">
            Add Rule
          </Button>
        </form>
      </section>

      {/* Extension Pairing */}
      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="text-base font-semibold">{t.settingsPairingTitle}</h2>
        {pairing ? (
          <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-1 flex-col gap-3">
              <div className="tabular-nums text-sm">
                Endpoint:{" "}
                <span className="font-mono font-medium">
                  {pairing.host}:{pairing.port}
                </span>{" "}
                ({pairing.running ? "Active" : "Stopped"})
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 font-mono text-xs break-all">
                  {showToken ? pairing.token : `${pairing.token.slice(0, 8)}••••••••••••••••`}
                </code>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShowToken((prev) => !prev)}
                  aria-label={showToken ? "Hide pairing token" : "Reveal pairing token"}
                >
                  {showToken ? (
                    <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </Button>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={handleCopyToken}>
                  {copiedToken ? (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedToken ? t.copiedLabel : t.copyTokenBtn}</span>
                </Button>
                <Button size="sm" variant="outline" onClick={handleRotateToken} disabled={busy}>
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.rotateTokenBtn}</span>
                </Button>
              </div>
            </div>

            <div className="flex shrink-0 flex-col items-center gap-2 rounded-md border border-[var(--border)] bg-white p-3">
              <QRCodeSVG value={pairingUri} size={112} level="M" />
              <span className="text-[11px] font-medium text-[#141214]">Scan to Pair</span>
            </div>
          </div>
        ) : (
          <p className="mt-3 text-sm text-[var(--muted-foreground)]">
            Pairing bridge unavailable outside Tauri runtime.
          </p>
        )}
      </section>

      {/* Local Backup & Vault Security */}
      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="text-base font-semibold">{t.settingsBackupTitle}</h2>
        <p className="mt-1 font-mono text-xs text-[var(--muted-foreground)] break-all">
          Vault path: {status.db_path}
        </p>
        <p className="mt-3 rounded-md border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--warning-text)]">
          {t.exportBackupPlaintextWarning}
        </p>
        {confirmPlaintextBackup ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={handleExportBackup}>
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>{t.confirmPlaintextExportBtn}</span>
            </Button>
            <Button variant="outline" onClick={() => setConfirmPlaintextBackup(false)}>
              <span>{t.cancelBtn}</span>
            </Button>
            <Button variant="danger" onClick={handleLockVault}>
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>{t.lockVault}</span>
            </Button>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setConfirmPlaintextBackup(true)}>
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>{t.exportBackupBtn}</span>
            </Button>
            <Button variant="danger" onClick={handleLockVault}>
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>{t.lockVault}</span>
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
