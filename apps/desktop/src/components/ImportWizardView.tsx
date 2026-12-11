import { useEffect, useMemo, useState, type DragEvent, type FormEvent } from "react";
import { CheckCircle2, FileSpreadsheet, FileUp, Mail, RefreshCw, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nContext";
import { formatBillingCycle, formatMoney, POPULAR_CURRENCIES } from "@/lib/format";
import {
  subsslayerIpc,
  type CsvBankProfileDto,
  type DateFormatDto,
  type DecimalSeparatorDto,
  type DetectedSubscriptionDto,
  type ExtractedEmailFindingDto,
  type SourceDto,
  type StatementImportResultDto,
} from "@/lib/ipc";
import { isTauriRuntime, listenWindowFileDrop, pickLocalFile } from "@/lib/tauri-runtime";

interface ImportWizardViewProps {
  baseCurrency: string;
  sources: SourceDto[];
  onRefreshVault: () => Promise<void>;
}

type SelectedFileRef =
  | { mode: "path"; path: string; name: string }
  | { mode: "bytes"; bytes: number[]; name: string };

const DELIMITER_OPTIONS = [
  { label: "Comma (,)", value: 44 },
  { label: "Semicolon (;)", value: 59 },
  { label: "Tab (\\t)", value: 9 },
  { label: "Pipe (|)", value: 124 },
];

export function ImportWizardView({
  baseCurrency,
  sources,
  onRefreshVault,
}: ImportWizardViewProps) {
  const { t, locale } = useI18n();
  const numberLocale = locale === "id" ? "id-ID" : "en-US";

  const [activeTab, setActiveTab] = useState<"bank" | "email">("bank");

  // Bank CSV / OFX state
  const [bankFile, setBankFile] = useState<SelectedFileRef | null>(null);
  const [sourceLabel, setSourceLabel] = useState("Main Bank Statement");
  const [delimiter, setDelimiter] = useState<number>(44);
  const [skipRows, setSkipRows] = useState<number>(0);
  const [dateFormat, setDateFormat] = useState<DateFormatDto>("auto");
  const [decimalSep, setDecimalSep] = useState<DecimalSeparatorDto>("auto");
  const [invertSign, setInvertSign] = useState(false);
  const [defaultCurrency, setDefaultCurrency] = useState(baseCurrency);
  const [headers, setHeaders] = useState<string[]>([]);

  const [dateCol, setDateCol] = useState("Date");
  const [descCol, setDescCol] = useState("Description");
  const [amountMode, setAmountMode] = useState<
    "single_signed" | "amount_with_type" | "separate_debit_credit"
  >("single_signed");
  const [amountCol, setAmountCol] = useState("Amount");
  const [typeCol, setTypeCol] = useState("Type");
  const [debitValues, setDebitValues] = useState("DR,DEBIT,OUT");
  const [creditValues, setCreditValues] = useState("CR,CREDIT,IN");
  const [debitCol, setDebitCol] = useState("Debit");
  const [creditCol, setCreditCol] = useState("Credit");
  const [currencyCol, setCurrencyCol] = useState("");

  const [bankBusy, setBankBusy] = useState(false);
  const [bankError, setBankError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<StatementImportResultDto | null>(null);

  // Email local & IMAP state
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailFindings, setEmailFindings] = useState<ExtractedEmailFindingDto[]>([]);

  const [imapLabel, setImapLabel] = useState("Personal Inbox");
  const [imapHost, setImapHost] = useState("imap.gmail.com");
  const [imapPort, setImapPort] = useState(993);
  const [imapUser, setImapUser] = useState("");
  const [imapPassword, setImapPassword] = useState("");
  const [imapMailbox, setImapMailbox] = useState("INBOX");
  const [imapKeywords, setImapKeywords] = useState("trial, receipt, invoice, renewal, subscription");
  const [imapSince, setImapSince] = useState("");

  const [trackedKeys, setTrackedKeys] = useState<Record<string, boolean>>({});

  const savedCsvProfiles = useMemo(() => {
    return sources.filter((src) => src.kind === "csv_profile" && src.config_json);
  }, [sources]);

  const savedImapSources = useMemo(() => {
    return sources.filter((src) => src.kind === "imap_account");
  }, [sources]);

  const isOfxSelected = useMemo(() => {
    if (!bankFile) return false;
    const lower = bankFile.name.toLowerCase();
    return lower.endsWith(".ofx") || lower.endsWith(".qfx");
  }, [bankFile]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listenWindowFileDrop((paths) => {
      const firstPath = paths[0];
      if (!firstPath) return;
      const fileName = firstPath.split(/[\\/]/).pop() ?? firstPath;
      const lower = fileName.toLowerCase();
      if (lower.endsWith(".eml") || lower.endsWith(".mbox")) {
        setActiveTab("email");
        void handleScanEmailPath(firstPath);
      } else if (
        lower.endsWith(".csv") ||
        lower.endsWith(".ofx") ||
        lower.endsWith(".qfx") ||
        lower.endsWith(".txt")
      ) {
        setActiveTab("bank");
        void loadBankPath(firstPath, fileName);
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [delimiter, skipRows]);

  async function inspectCsvFile(ref: SelectedFileRef, delim: number, skip: number) {
    if (ref.name.toLowerCase().endsWith(".ofx") || ref.name.toLowerCase().endsWith(".qfx")) {
      setHeaders([]);
      return;
    }
    try {
      const cols =
        ref.mode === "path"
          ? await subsslayerIpc.inspectCsvHeaders(ref.path, delim, skip)
          : await subsslayerIpc.inspectCsvBytes(ref.bytes, delim, skip);
      setHeaders(cols);
      if (cols.length > 0) {
        const findCol = (patterns: string[]) =>
          cols.find((c) => patterns.some((p) => c.toLowerCase().includes(p)));
        setDateCol(findCol(["date", "tanggal", "booked", "posted"]) ?? cols[0]);
        setDescCol(findCol(["desc", "merchant", "memo", "payee", "uraian", "narrative"]) ?? cols[Math.min(1, cols.length - 1)]);
        setAmountCol(findCol(["amount", "nominal", "value", "total"]) ?? cols[Math.min(2, cols.length - 1)]);
      }
    } catch (err: unknown) {
      setBankError(err instanceof Error ? err.message : String(err));
    }
  }

  async function loadBankPath(path: string, name: string) {
    setBankError(null);
    setImportResult(null);
    const ref: SelectedFileRef = { mode: "path", path, name };
    setBankFile(ref);
    await inspectCsvFile(ref, delimiter, skipRows);
  }

  async function handleChooseBankFile() {
    setBankError(null);
    if (isTauriRuntime()) {
      const picked = await pickLocalFile("Select Bank Statement", ["csv", "ofx", "qfx", "txt"]);
      if (picked) {
        const name = picked.split(/[\\/]/).pop() ?? picked;
        await loadBankPath(picked, name);
      }
    }
  }

  async function handleBrowserBankFile(file: File) {
    setBankError(null);
    setImportResult(null);
    const buffer = await file.arrayBuffer();
    const ref: SelectedFileRef = {
      mode: "bytes",
      bytes: Array.from(new Uint8Array(buffer)),
      name: file.name,
    };
    setBankFile(ref);
    await inspectCsvFile(ref, delimiter, skipRows);
  }

  function applySavedProfile(source: SourceDto) {
    const cfg = source.config_json as unknown as CsvBankProfileDto | null;
    if (!cfg) return;
    setSourceLabel(source.label);
    setDelimiter(cfg.delimiter ?? 44);
    setSkipRows(cfg.skip_rows ?? 0);
    setDateFormat(cfg.date_format ?? "auto");
    setDecimalSep(cfg.decimal_separator ?? "auto");
    setInvertSign(Boolean(cfg.invert_sign));
    if (cfg.mapping) {
      setDefaultCurrency(cfg.mapping.default_currency ?? baseCurrency);
      if (cfg.mapping.date?.by === "name") setDateCol(cfg.mapping.date.value);
      if (cfg.mapping.description?.by === "name") setDescCol(cfg.mapping.description.value);
      if (cfg.mapping.currency?.by === "name") {
        setCurrencyCol(cfg.mapping.currency.value);
      } else {
        setCurrencyCol("");
      }
      if (cfg.mapping.amount_mode?.mode === "single_signed") {
        setAmountMode("single_signed");
        if (cfg.mapping.amount_mode.amount.by === "name") {
          setAmountCol(cfg.mapping.amount_mode.amount.value);
        }
      } else if (cfg.mapping.amount_mode?.mode === "amount_with_type") {
        setAmountMode("amount_with_type");
        if (cfg.mapping.amount_mode.amount.by === "name") {
          setAmountCol(cfg.mapping.amount_mode.amount.value);
        }
        if (cfg.mapping.amount_mode.type_column.by === "name") {
          setTypeCol(cfg.mapping.amount_mode.type_column.value);
        }
        setDebitValues(cfg.mapping.amount_mode.debit_values.join(","));
        setCreditValues(cfg.mapping.amount_mode.credit_values.join(","));
      } else if (cfg.mapping.amount_mode?.mode === "separate_debit_credit") {
        setAmountMode("separate_debit_credit");
        if (cfg.mapping.amount_mode.debit.by === "name") {
          setDebitCol(cfg.mapping.amount_mode.debit.value);
        }
        if (cfg.mapping.amount_mode.credit.by === "name") {
          setCreditCol(cfg.mapping.amount_mode.credit.value);
        }
      }
    }
  }

  function buildCsvProfile(): CsvBankProfileDto {
    const amountModeDto =
      amountMode === "single_signed"
        ? ({ mode: "single_signed", amount: { by: "name", value: amountCol } } as const)
        : amountMode === "amount_with_type"
          ? ({
              mode: "amount_with_type",
              amount: { by: "name", value: amountCol },
              type_column: { by: "name", value: typeCol },
              debit_values: debitValues
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
              credit_values: creditValues
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
            } as const)
          : ({
              mode: "separate_debit_credit",
              debit: { by: "name", value: debitCol },
              credit: { by: "name", value: creditCol },
            } as const);

    return {
      id: sourceLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "csv-profile",
      name: sourceLabel.trim() || "Bank CSV",
      delimiter,
      has_header: true,
      skip_rows: skipRows,
      date_format: dateFormat,
      day_first_fallback: true,
      decimal_separator: decimalSep,
      invert_sign: invertSign,
      mapping: {
        date: { by: "name", value: dateCol },
        description: { by: "name", value: descCol },
        amount_mode: amountModeDto,
        currency: currencyCol.trim() ? { by: "name", value: currencyCol.trim() } : null,
        default_currency: defaultCurrency.trim().toUpperCase() || baseCurrency,
      },
    };
  }

  async function runBankImport(dryRun: boolean) {
    if (!bankFile) {
      setBankError("Select a CSV, OFX, or QFX file first.");
      return;
    }
    setBankBusy(true);
    setBankError(null);
    try {
      let res: StatementImportResultDto;
      if (isOfxSelected) {
        res =
          bankFile.mode === "path"
            ? await subsslayerIpc.importOfxTransactions(
                sourceLabel,
                bankFile.path,
                defaultCurrency,
                dryRun,
              )
            : await subsslayerIpc.importOfxBytes(
                sourceLabel,
                bankFile.bytes,
                defaultCurrency,
                dryRun,
              );
      } else {
        const profile = buildCsvProfile();
        res =
          bankFile.mode === "path"
            ? await subsslayerIpc.importCsvTransactions(
                sourceLabel,
                bankFile.path,
                profile,
                dryRun,
              )
            : await subsslayerIpc.importCsvBytes(
                sourceLabel,
                bankFile.bytes,
                profile,
                dryRun,
              );
      }
      setImportResult(res);
      if (!dryRun) {
        await onRefreshVault();
      }
    } catch (err: unknown) {
      setBankError(err instanceof Error ? err.message : String(err));
    } finally {
      setBankBusy(false);
    }
  }

  async function handleScanEmailPath(path: string) {
    setEmailBusy(true);
    setEmailError(null);
    try {
      const findings = await subsslayerIpc.scanLocalEmailFile(path);
      setEmailFindings(findings);
    } catch (err: unknown) {
      setEmailError(err instanceof Error ? err.message : String(err));
    } finally {
      setEmailBusy(false);
    }
  }

  async function handleChooseEmailFile() {
    if (isTauriRuntime()) {
      const picked = await pickLocalFile("Select Email Receipt or Archive", ["eml", "mbox"]);
      if (picked) {
        await handleScanEmailPath(picked);
      }
    }
  }

  async function handleBrowserEmailFile(file: File) {
    setEmailBusy(true);
    setEmailError(null);
    try {
      const buffer = await file.arrayBuffer();
      const findings = await subsslayerIpc.scanLocalEmailBytes(
        file.name,
        Array.from(new Uint8Array(buffer)),
      );
      setEmailFindings(findings);
    } catch (err: unknown) {
      setEmailError(err instanceof Error ? err.message : String(err));
    } finally {
      setEmailBusy(false);
    }
  }

  async function handleSaveAndScanImap(event: FormEvent) {
    event.preventDefault();
    setEmailBusy(true);
    setEmailError(null);
    try {
      const keywords = imapKeywords
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean);
      const saved = await subsslayerIpc.saveImapSource(
        imapLabel.trim() || imapUser.trim(),
        {
          host: imapHost.trim(),
          port: Number(imapPort) || 993,
          username: imapUser.trim(),
          mailbox: imapMailbox.trim() || "INBOX",
          keywords,
          since: imapSince.trim() ? imapSince.trim() : null,
          max_messages: 100,
        },
        imapPassword,
      );
      setImapPassword("");
      const findings = await subsslayerIpc.scanImapSource(saved.id);
      setEmailFindings(findings);
      await onRefreshVault();
    } catch (err: unknown) {
      setEmailError(err instanceof Error ? err.message : String(err));
    } finally {
      setEmailBusy(false);
    }
  }

  async function handleRescanImap(sourceId: string) {
    setEmailBusy(true);
    setEmailError(null);
    try {
      const findings = await subsslayerIpc.scanImapSource(sourceId);
      setEmailFindings(findings);
      await onRefreshVault();
    } catch (err: unknown) {
      setEmailError(err instanceof Error ? err.message : String(err));
    } finally {
      setEmailBusy(false);
    }
  }

  async function trackDetectedCandidate(candidate: DetectedSubscriptionDto) {
    const key = `bank:${candidate.normalized_key}`;
    await subsslayerIpc.upsertSubscription({
      vendor_id: candidate.vendor_id,
      display_name: candidate.display_name,
      category: candidate.category || "other",
      amount_minor: candidate.latest_price.amount_minor,
      currency: candidate.latest_price.currency,
      billing_cycle: candidate.billing_cycle,
      next_billing_date: candidate.next_billing_date,
      is_trial: false,
      trial_ends_at: null,
      status: "active",
      notes: `Detected across ${candidate.occurrence_count} transactions`,
    });
    setTrackedKeys((prev) => ({ ...prev, [key]: true }));
    await onRefreshVault();
  }

  async function trackEmailCandidate(finding: ExtractedEmailFindingDto, idx: number) {
    const key = `email:${finding.message_id ?? idx}`;
    const displayName = finding.vendor_name ?? finding.sender_domain ?? finding.subject;
    await subsslayerIpc.upsertSubscription({
      vendor_id: finding.matched_vendor_id,
      display_name: displayName,
      category: "other",
      amount_minor: finding.amount?.amount_minor ?? 0,
      currency: finding.amount?.currency ?? baseCurrency,
      billing_cycle: finding.billing_cycle ?? { type: "monthly" },
      next_billing_date: finding.next_billing_date ?? finding.trial_ends_at,
      is_trial: finding.is_trial,
      trial_ends_at: finding.trial_ends_at,
      status: "active",
      notes: `Extracted from email: ${finding.subject}`,
    });
    setTrackedKeys((prev) => ({ ...prev, [key]: true }));
    await onRefreshVault();
  }

  function handleDropHtml(event: DragEvent<HTMLDivElement>, mode: "bank" | "email") {
    event.preventDefault();
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    if (mode === "bank") {
      void handleBrowserBankFile(file);
    } else {
      void handleBrowserEmailFile(file);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t.importTitle}</h1>
        <p className="mt-1 text-sm text-[var(--muted-foreground)]">{t.importSubtitle}</p>
      </header>

      <div role="tablist" aria-label="Import modes" className="flex flex-wrap gap-2">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "bank"}
          onClick={() => setActiveTab("bank")}
          className={`inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium ${
            activeTab === "bank"
              ? "border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]"
              : "border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-elevated)]"
          }`}
        >
          <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
          <span>{t.tabBankCsv}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "email"}
          onClick={() => setActiveTab("email")}
          className={`inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium ${
            activeTab === "email"
              ? "border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]"
              : "border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-elevated)]"
          }`}
        >
          <Mail className="h-4 w-4" aria-hidden="true" />
          <span>{t.tabEmailScan}</span>
        </button>
      </div>

      {activeTab === "bank" ? (
        <div className="flex flex-col gap-5">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => handleDropHtml(e, "bank")}
            className="flex flex-col items-start justify-between gap-4 rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface)] p-6 sm:flex-row sm:items-center"
          >
            <div>
              <h2 className="text-base font-semibold">{t.dropBankFileTitle}</h2>
              <p className="mt-1 text-sm text-[var(--muted-foreground)]">{t.dropBankFileHint}</p>
              {bankFile && (
                <p className="mt-2 font-mono text-xs text-[var(--primary-text)]">
                  Selected: {bankFile.name}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isTauriRuntime() ? (
                <Button onClick={handleChooseBankFile}>
                  <FileUp className="h-4 w-4" aria-hidden="true" />
                  <span>{t.chooseFileBtn}</span>
                </Button>
              ) : (
                <label className="inline-flex min-h-11 items-center gap-2 rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)]">
                  <FileUp className="h-4 w-4" aria-hidden="true" />
                  <span>{t.chooseFileBtn}</span>
                  <input
                    type="file"
                    accept=".csv,.ofx,.qfx,.txt"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleBrowserBankFile(f);
                    }}
                  />
                </label>
              )}
            </div>
          </div>

          {savedCsvProfiles.length > 0 && (
            <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="text-xs font-medium text-[var(--muted-foreground)]">
                {t.savedProfilesLabel}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {savedCsvProfiles.map((profile) => (
                  <Button
                    key={profile.id}
                    size="sm"
                    variant="outline"
                    onClick={() => applySavedProfile(profile)}
                  >
                    {profile.label}
                  </Button>
                ))}
              </div>
            </section>
          )}

          <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="bank-source-label" className="text-sm font-medium">
                  {t.sourceLabelInput}
                </label>
                <input
                  id="bank-source-label"
                  type="text"
                  value={sourceLabel}
                  onChange={(e) => setSourceLabel(e.target.value)}
                  className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="bank-default-curr" className="text-sm font-medium">
                  Default Currency
                </label>
                <select
                  id="bank-default-curr"
                  value={defaultCurrency}
                  onChange={(e) => setDefaultCurrency(e.target.value)}
                  className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                >
                  {POPULAR_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              {!isOfxSelected && (
                <>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="csv-delimiter" className="text-sm font-medium">
                      {t.delimiterLabel}
                    </label>
                    <select
                      id="csv-delimiter"
                      value={delimiter}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        setDelimiter(next);
                        if (bankFile) void inspectCsvFile(bankFile, next, skipRows);
                      }}
                      className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                    >
                      {DELIMITER_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="csv-skip" className="text-sm font-medium">
                      {t.skipRowsLabel}
                    </label>
                    <input
                      id="csv-skip"
                      type="number"
                      min={0}
                      value={skipRows}
                      onChange={(e) => {
                        const next = Math.max(0, Number(e.target.value) || 0);
                        setSkipRows(next);
                        if (bankFile) void inspectCsvFile(bankFile, delimiter, next);
                      }}
                      className="tabular-nums min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="csv-date-fmt" className="text-sm font-medium">
                      {t.dateFormatLabel}
                    </label>
                    <select
                      id="csv-date-fmt"
                      value={dateFormat}
                      onChange={(e) => setDateFormat(e.target.value as DateFormatDto)}
                      className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                    >
                      <option value="auto">Auto Detect</option>
                      <option value="iso_ymd">YYYY-MM-DD</option>
                      <option value="dmy">DD/MM/YYYY</option>
                      <option value="mdy">MM/DD/YYYY</option>
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="csv-decimal-sep" className="text-sm font-medium">
                      {t.decimalSepLabel}
                    </label>
                    <select
                      id="csv-decimal-sep"
                      value={decimalSep}
                      onChange={(e) => setDecimalSep(e.target.value as DecimalSeparatorDto)}
                      className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                    >
                      <option value="auto">Auto Detect</option>
                      <option value="dot">Dot (1,234.56)</option>
                      <option value="comma">Comma (1.234,56)</option>
                    </select>
                  </div>
                </>
              )}
            </div>

            {!isOfxSelected && (
              <div className="mt-5 flex flex-col gap-4 border-t border-[var(--border)] pt-5">
                <h3 className="text-sm font-semibold">Visual Column Mapper</h3>
                {headers.length > 0 && (
                  <p className="font-mono text-xs text-[var(--muted-foreground)]">
                    Detected columns: {headers.join(" | ")}
                  </p>
                )}

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="map-date-col" className="text-xs font-medium">
                      Date Column
                    </label>
                    <input
                      id="map-date-col"
                      list="csv-headers-list"
                      value={dateCol}
                      onChange={(e) => setDateCol(e.target.value)}
                      className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="map-desc-col" className="text-xs font-medium">
                      Description Column
                    </label>
                    <input
                      id="map-desc-col"
                      list="csv-headers-list"
                      value={descCol}
                      onChange={(e) => setDescCol(e.target.value)}
                      className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="map-amount-mode" className="text-xs font-medium">
                      Amount Layout
                    </label>
                    <select
                      id="map-amount-mode"
                      value={amountMode}
                      onChange={(e) =>
                        setAmountMode(
                          e.target.value as
                            | "single_signed"
                            | "amount_with_type"
                            | "separate_debit_credit",
                        )
                      }
                      className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                    >
                      <option value="single_signed">Single Amount Column</option>
                      <option value="amount_with_type">Amount + DR/CR Column</option>
                      <option value="separate_debit_credit">Separate Debit &amp; Credit</option>
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="map-currency-col" className="text-xs font-medium">
                      Currency Column (Optional)
                    </label>
                    <input
                      id="map-currency-col"
                      list="csv-headers-list"
                      value={currencyCol}
                      onChange={(e) => setCurrencyCol(e.target.value)}
                      placeholder="Blank uses default"
                      className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                    />
                  </div>
                </div>

                <datalist id="csv-headers-list">
                  {headers.map((h) => (
                    <option key={h} value={h} />
                  ))}
                </datalist>

                {amountMode === "single_signed" && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="map-amount-col" className="text-xs font-medium">
                        Amount Column
                      </label>
                      <input
                        id="map-amount-col"
                        list="csv-headers-list"
                        value={amountCol}
                        onChange={(e) => setAmountCol(e.target.value)}
                        className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                      />
                    </div>
                    <label className="flex items-center gap-2.5 pt-5 text-sm">
                      <input
                        type="checkbox"
                        checked={invertSign}
                        onChange={(e) => setInvertSign(e.target.checked)}
                        className="h-4 w-4 accent-[var(--primary)]"
                      />
                      <span>{t.invertSignLabel}</span>
                    </label>
                  </div>
                )}

                {amountMode === "amount_with_type" && (
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="map-awt-amount" className="text-xs font-medium">
                        Amount Column
                      </label>
                      <input
                        id="map-awt-amount"
                        list="csv-headers-list"
                        value={amountCol}
                        onChange={(e) => setAmountCol(e.target.value)}
                        className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="map-awt-type" className="text-xs font-medium">
                        Type Column
                      </label>
                      <input
                        id="map-awt-type"
                        list="csv-headers-list"
                        value={typeCol}
                        onChange={(e) => setTypeCol(e.target.value)}
                        className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="map-awt-debit" className="text-xs font-medium">
                        Debit Markers
                      </label>
                      <input
                        id="map-awt-debit"
                        value={debitValues}
                        onChange={(e) => setDebitValues(e.target.value)}
                        className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="map-awt-credit" className="text-xs font-medium">
                        Credit Markers
                      </label>
                      <input
                        id="map-awt-credit"
                        value={creditValues}
                        onChange={(e) => setCreditValues(e.target.value)}
                        className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                      />
                    </div>
                  </div>
                )}

                {amountMode === "separate_debit_credit" && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="map-dc-debit" className="text-xs font-medium">
                        Debit / Outflow Column
                      </label>
                      <input
                        id="map-dc-debit"
                        list="csv-headers-list"
                        value={debitCol}
                        onChange={(e) => setDebitCol(e.target.value)}
                        className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="map-dc-credit" className="text-xs font-medium">
                        Credit / Inflow Column
                      </label>
                      <input
                        id="map-dc-credit"
                        list="csv-headers-list"
                        value={creditCol}
                        onChange={(e) => setCreditCol(e.target.value)}
                        className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {bankError && (
              <div
                role="alert"
                className="mt-4 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-3 text-sm text-[var(--danger-text)]"
              >
                {bankError}
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center gap-2">
              <Button variant="outline" onClick={() => runBankImport(true)} disabled={bankBusy}>
                {t.previewImportBtn}
              </Button>
              <Button onClick={() => runBankImport(false)} disabled={bankBusy}>
                {t.commitImportBtn}
              </Button>
            </div>
          </section>

          {importResult && (
            <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
              <h3 className="text-base font-semibold">{t.reviewCandidatesTitle}</h3>
              <p className="tabular-nums mt-1 text-sm text-[var(--muted-foreground)]">
                Parsed: {importResult.parsed_count} | Inserted: {importResult.inserted_count} |
                Duplicates skipped: {importResult.duplicates_skipped}
              </p>

              {importResult.detected_subscriptions.length === 0 ? (
                <p className="mt-3 text-sm text-[var(--muted-foreground)]">
                  No recurring patterns detected in this statement yet.
                </p>
              ) : (
                <div className="mt-4 flex flex-col gap-2.5">
                  {importResult.detected_subscriptions.map((cand) => {
                    const key = `bank:${cand.normalized_key}`;
                    const isTracked = Boolean(trackedKeys[key]);
                    return (
                      <div
                        key={key}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 text-sm"
                      >
                        <div>
                          <div className="font-semibold">{cand.display_name}</div>
                          <div className="tabular-nums text-xs text-[var(--muted-foreground)]">
                            {formatMoney(cand.latest_price, numberLocale)} (
                            {formatBillingCycle(cand.billing_cycle)}) | {cand.occurrence_count}{" "}
                            charges | Confidence {Math.round(cand.confidence * 100)}%
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant={isTracked ? "outline" : "default"}
                          disabled={isTracked}
                          onClick={() => trackDetectedCandidate(cand)}
                        >
                          {isTracked ? (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{t.trackedLabel}</span>
                            </>
                          ) : (
                            <span>{t.trackSubscriptionBtn}</span>
                          )}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => handleDropHtml(e, "email")}
            className="flex flex-col items-start justify-between gap-4 rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface)] p-6 sm:flex-row sm:items-center"
          >
            <div>
              <h2 className="text-base font-semibold">{t.dropEmailTitle}</h2>
              <p className="mt-1 text-sm text-[var(--muted-foreground)]">{t.dropEmailHint}</p>
            </div>
            <div>
              {isTauriRuntime() ? (
                <Button onClick={handleChooseEmailFile} disabled={emailBusy}>
                  <FileUp className="h-4 w-4" aria-hidden="true" />
                  <span>{t.chooseFileBtn}</span>
                </Button>
              ) : (
                <label className="inline-flex min-h-11 items-center gap-2 rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)]">
                  <FileUp className="h-4 w-4" aria-hidden="true" />
                  <span>{t.chooseFileBtn}</span>
                  <input
                    type="file"
                    accept=".eml,.mbox"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleBrowserEmailFile(f);
                    }}
                  />
                </label>
              )}
            </div>
          </div>

          <form
            onSubmit={handleSaveAndScanImap}
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5"
          >
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-[var(--primary-text)]" aria-hidden="true" />
              <h2 className="text-base font-semibold">{t.imapSetupTitle}</h2>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="imap-label" className="text-xs font-medium">
                  Account Label
                </label>
                <input
                  id="imap-label"
                  required
                  value={imapLabel}
                  onChange={(e) => setImapLabel(e.target.value)}
                  className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="imap-host" className="text-xs font-medium">
                  {t.imapHostLabel}
                </label>
                <input
                  id="imap-host"
                  required
                  value={imapHost}
                  onChange={(e) => setImapHost(e.target.value)}
                  className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="imap-port" className="text-xs font-medium">
                  {t.imapPortLabel}
                </label>
                <input
                  id="imap-port"
                  type="number"
                  required
                  value={imapPort}
                  onChange={(e) => setImapPort(Number(e.target.value) || 993)}
                  className="tabular-nums min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="imap-user" className="text-xs font-medium">
                  {t.imapUserLabel}
                </label>
                <input
                  id="imap-user"
                  type="email"
                  required
                  value={imapUser}
                  onChange={(e) => setImapUser(e.target.value)}
                  className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="imap-pass" className="text-xs font-medium">
                  {t.imapPasswordLabel}
                </label>
                <input
                  id="imap-pass"
                  type="password"
                  required
                  value={imapPassword}
                  onChange={(e) => setImapPassword(e.target.value)}
                  className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="imap-mailbox" className="text-xs font-medium">
                  {t.imapMailboxLabel}
                </label>
                <input
                  id="imap-mailbox"
                  value={imapMailbox}
                  onChange={(e) => setImapMailbox(e.target.value)}
                  className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                />
              </div>

              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <label htmlFor="imap-keywords" className="text-xs font-medium">
                  {t.imapKeywordsLabel}
                </label>
                <input
                  id="imap-keywords"
                  value={imapKeywords}
                  onChange={(e) => setImapKeywords(e.target.value)}
                  className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="imap-since" className="text-xs font-medium">
                  Since Date (Optional)
                </label>
                <input
                  id="imap-since"
                  type="date"
                  value={imapSince}
                  onChange={(e) => setImapSince(e.target.value)}
                  className="tabular-nums min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
                />
              </div>
            </div>

            {emailError && (
              <div
                role="alert"
                className="mt-4 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-3 text-sm text-[var(--danger-text)]"
              >
                {emailError}
              </div>
            )}

            <div className="mt-4">
              <Button type="submit" disabled={emailBusy}>
                {t.saveAndScanImapBtn}
              </Button>
            </div>
          </form>

          {savedImapSources.length > 0 && (
            <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
              <h3 className="text-sm font-semibold">{t.savedImapSourcesTitle}</h3>
              <ul className="mt-3 flex flex-col gap-2">
                {savedImapSources.map((src) => (
                  <li
                    key={src.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2.5 text-sm"
                  >
                    <div>
                      <span className="font-medium">{src.label}</span>
                      {src.last_synced_at && (
                        <span className="ml-3 text-xs text-[var(--muted-foreground)]">
                          Last scanned: {src.last_synced_at.slice(0, 10)}
                        </span>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={emailBusy}
                      onClick={() => handleRescanImap(src.id)}
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t.scanNowBtn}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {emailFindings.length > 0 && (
            <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
              <h3 className="text-base font-semibold">{t.reviewCandidatesTitle}</h3>
              <div className="mt-3 flex flex-col gap-2.5">
                {emailFindings.map((finding, idx) => {
                  const key = `email:${finding.message_id ?? idx}`;
                  const isTracked = Boolean(trackedKeys[key]);
                  return (
                    <div
                      key={key}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold">
                          {finding.vendor_name ?? finding.sender_domain ?? "Detected Service"}:{" "}
                          {finding.subject}
                        </div>
                        <div className="tabular-nums text-xs text-[var(--muted-foreground)]">
                          Kind: {finding.kind.replaceAll("_", " ")}
                          {finding.amount ? ` | ${formatMoney(finding.amount, numberLocale)}` : ""}
                          {finding.trial_ends_at ? ` | Trial ends: ${finding.trial_ends_at}` : ""}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant={isTracked ? "outline" : "default"}
                        disabled={isTracked}
                        onClick={() => trackEmailCandidate(finding, idx)}
                      >
                        {isTracked ? t.trackedLabel : t.trackSubscriptionBtn}
                      </Button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
