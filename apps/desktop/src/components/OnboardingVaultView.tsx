import { useState } from "react";
import { KeyRound, Lock, ShieldCheck, Sun, Moon } from "lucide-react";
import logoUrl from "@/assets/logo.svg";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/context/ThemeContext";
import { useI18n } from "@/i18n/I18nContext";
import { POPULAR_CURRENCIES } from "@/lib/format";
import { subsslayerIpc, type VaultStatusDto } from "@/lib/ipc";

interface OnboardingVaultViewProps {
  status: VaultStatusDto | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onUnlocked: (nextStatus: VaultStatusDto) => void;
}

export function OnboardingVaultView({
  status,
  loading,
  error,
  onRetry,
  onUnlocked,
}: OnboardingVaultViewProps) {
  const { t, locale, setLocale } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [baseCurrency, setBaseCurrency] = useState<string>(status?.base_currency || "USD");
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const isInitialized = Boolean(status?.initialized);

  async function handleSubmit() {
    setSubmitting(true);
    setActionError(null);
    try {
      const next = isInitialized
        ? await subsslayerIpc.unlockVault()
        : await subsslayerIpc.completeOnboarding(baseCurrency, true);
      onUnlocked(next);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)] flex flex-col justify-between px-4 py-6 sm:px-8">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <img
            src={logoUrl}
            alt="SubsSlayer logo"
            width={40}
            height={40}
            className="h-10 w-10 shrink-0"
          />
          <div>
            <div className="text-base font-semibold tracking-tight">SubsSlayer</div>
            <div className="text-xs text-[var(--muted-foreground)]">{t.appTagline}</div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="onboarding-locale" className="text-xs font-medium text-[var(--muted-foreground)]">
            {t.languageLabel}
          </label>
          <select
            id="onboarding-locale"
            value={locale}
            onChange={(e) => setLocale(e.target.value as "en" | "id")}
            className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--foreground)]"
          >
            <option value="en">EN</option>
            <option value="id">ID</option>
          </select>

          <Button
            variant="outline"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? t.switchToLight : t.switchToDark}
          >
            {theme === "dark" ? (
              <Sun className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {theme === "dark" ? t.themeLight : t.themeDark}
            </span>
          </Button>
        </div>
      </header>

      <main className="mx-auto my-8 w-full max-w-2xl">
        <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8">
          <div className="flex items-center gap-4">
            <img
              src={logoUrl}
              alt="SubsSlayer emblem"
              width={56}
              height={56}
              className="h-14 w-14 shrink-0"
            />
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">
                {isInitialized ? t.onboardingUnlockTitle : t.onboardingTitle}
              </h1>
              <p className="mt-1 text-sm text-[var(--muted-foreground)]">{t.onboardingLead}</p>
            </div>
          </div>

          {loading ? (
            <div className="mt-6 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-5 text-sm text-[var(--muted-foreground)]">
              {t.vaultLoading}
            </div>
          ) : error && !status ? (
            <div
              role="alert"
              className="mt-6 flex flex-col gap-3 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] p-4 text-sm text-[var(--danger-text)]"
            >
              <p>{error}</p>
              <div>
                <Button variant="outline" onClick={onRetry}>
                  {t.retryBtn}
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-6 flex flex-col gap-6">
              <ul className="grid gap-3 text-sm">
                <li className="flex items-start gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />
                  <span>{t.onboardingPrivacyPoint1}</span>
                </li>
                <li className="flex items-start gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5">
                  <ShieldCheck
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--primary-text)]"
                    aria-hidden="true"
                  />
                  <span>{t.onboardingPrivacyPoint2}</span>
                </li>
                <li className="flex items-start gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5">
                  <KeyRound
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--primary-text)]"
                    aria-hidden="true"
                  />
                  <span>{t.onboardingPrivacyPoint3}</span>
                </li>
              </ul>

              {!isInitialized && (
                <div className="flex flex-col gap-2">
                  <label htmlFor="onboarding-currency" className="text-sm font-medium">
                    {t.baseCurrencyLabel}
                  </label>
                  <select
                    id="onboarding-currency"
                    value={baseCurrency}
                    onChange={(e) => setBaseCurrency(e.target.value)}
                    className="min-h-11 w-full rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--foreground)]"
                  >
                    {POPULAR_CURRENCIES.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {(actionError || error) && (
                <div
                  role="alert"
                  className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-3 text-sm text-[var(--danger-text)]"
                >
                  {actionError ?? error}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <span className="font-mono text-xs text-[var(--muted-foreground)]">
                  {status ? `${status.playbook_count} playbooks ready locally` : ""}
                </span>
                <Button onClick={handleSubmit} disabled={submitting}>
                  {submitting
                    ? t.vaultLoading
                    : isInitialized
                      ? t.unlockVaultBtn
                      : t.initializeVaultBtn}
                </Button>
              </div>
            </div>
          )}
        </section>
      </main>

      <footer className="mx-auto w-full max-w-3xl text-center text-xs text-[var(--muted-foreground)]">
        SubsSlayer v0.1.0 (Apache-2.0) | Local SQLCipher + OS Keychain
      </footer>
    </div>
  );
}
