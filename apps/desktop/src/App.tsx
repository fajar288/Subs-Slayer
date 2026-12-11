import { useCallback, useEffect, useState } from "react";
import {
  BookOpen,
  FileUp,
  LayoutDashboard,
  Lock,
  Moon,
  Settings,
  Sun,
} from "lucide-react";
import logoUrl from "@/assets/logo.svg";
import { DashboardView } from "@/components/DashboardView";
import { ImportWizardView } from "@/components/ImportWizardView";
import { OnboardingVaultView } from "@/components/OnboardingVaultView";
import { PlaybooksView } from "@/components/PlaybooksView";
import { SettingsView } from "@/components/SettingsView";
import { SlayCardModal } from "@/components/SlayCardModal";
import { SlayPlaybookDrawer } from "@/components/SlayPlaybookDrawer";
import { SubscriptionModal } from "@/components/SubscriptionModal";
import { Button } from "@/components/ui/button";
import { ThemeProvider, useTheme } from "@/context/ThemeContext";
import { I18nProvider, useI18n } from "@/i18n/I18nContext";
import {
  subsslayerIpc,
  type AlertRuleDto,
  type CurrencyRatesDto,
  type DashboardAnalyticsDto,
  type PairingInfoDto,
  type SourceDto,
  type SubscriptionDto,
  type VaultStatusDto,
  type VendorPlaybookDto,
} from "@/lib/ipc";
import { listenBridgeEvents } from "@/lib/tauri-runtime";

type ActivePage = "dashboard" | "import" | "playbooks" | "settings";

function SubsSlayerShell() {
  const { t } = useI18n();
  const { theme, toggleTheme } = useTheme();

  const [status, setStatus] = useState<VaultStatusDto | null>(null);
  const [pairing, setPairing] = useState<PairingInfoDto | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const [activePage, setActivePage] = useState<ActivePage>("dashboard");

  const [vaultLoading, setVaultLoading] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<DashboardAnalyticsDto | null>(null);
  const [subscriptions, setSubscriptions] = useState<SubscriptionDto[]>([]);
  const [playbooks, setPlaybooks] = useState<VendorPlaybookDto[]>([]);
  const [sources, setSources] = useState<SourceDto[]>([]);
  const [currencyRates, setCurrencyRates] = useState<CurrencyRatesDto | null>(null);
  const [alertRules, setAlertRules] = useState<AlertRuleDto[]>([]);

  const [subModalOpen, setSubModalOpen] = useState(false);
  const [editingSub, setEditingSub] = useState<SubscriptionDto | null>(null);
  const [presetPlaybook, setPresetPlaybook] = useState<VendorPlaybookDto | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerPlaybook, setDrawerPlaybook] = useState<VendorPlaybookDto | null>(null);
  const [drawerSub, setDrawerSub] = useState<SubscriptionDto | null>(null);

  const [slayCardOpen, setSlayCardOpen] = useState(false);

  const loadVaultData = useCallback(async () => {
    setVaultLoading(true);
    setVaultError(null);
    try {
      const [nextAnalytics, nextSubs, nextPlaybooks, nextSources, nextRates, nextRules, nextPairing] =
        await Promise.all([
          subsslayerIpc.getDashboardAnalytics(),
          subsslayerIpc.listSubscriptions(null),
          subsslayerIpc.listPlaybooks(null, null),
          subsslayerIpc.listSources(),
          subsslayerIpc.getCurrencyRates(),
          subsslayerIpc.listAlertRules(),
          subsslayerIpc.getPairingInfo(),
        ]);
      setAnalytics(nextAnalytics);
      setSubscriptions(nextSubs);
      setPlaybooks(nextPlaybooks);
      setSources(nextSources);
      setCurrencyRates(nextRates);
      setAlertRules(nextRules);
      setPairing(nextPairing);
    } catch (err: unknown) {
      setVaultError(err instanceof Error ? err.message : String(err));
    } finally {
      setVaultLoading(false);
    }
  }, []);

  const bootstrapVault = useCallback(async () => {
    setBootLoading(true);
    setBootError(null);
    try {
      const [vaultStatus, pairingInfo] = await Promise.all([
        subsslayerIpc.getVaultStatus(),
        subsslayerIpc.getPairingInfo().catch(() => null),
      ]);
      setStatus(vaultStatus);
      setPairing(pairingInfo);
      if (vaultStatus.unlocked) {
        await loadVaultData();
      }
    } catch (err: unknown) {
      setBootError(err instanceof Error ? err.message : String(err));
    } finally {
      setBootLoading(false);
    }
  }, [loadVaultData]);

  useEffect(() => {
    void bootstrapVault();
  }, [bootstrapVault]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listenBridgeEvents(() => {
      if (status?.unlocked) {
        void loadVaultData();
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [status?.unlocked, loadVaultData]);

  async function handleUnlocked(nextStatus: VaultStatusDto) {
    setStatus(nextStatus);
    if (nextStatus.unlocked) {
      await loadVaultData();
    }
  }

  async function handleLockVault() {
    const next = await subsslayerIpc.lockVault();
    setStatus(next);
    setAnalytics(null);
    setSubscriptions([]);
  }

  if (!status || !status.unlocked) {
    return (
      <OnboardingVaultView
        status={status}
        loading={bootLoading}
        error={bootError}
        onRetry={() => void bootstrapVault()}
        onUnlocked={(next) => void handleUnlocked(next)}
      />
    );
  }

  const navItems: Array<{ id: ActivePage; label: string; icon: typeof LayoutDashboard }> = [
    { id: "dashboard", label: t.navDashboard, icon: LayoutDashboard },
    { id: "import", label: t.navImport, icon: FileUp },
    { id: "playbooks", label: t.navPlaybooks, icon: BookOpen },
    { id: "settings", label: t.navSettings, icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)] flex flex-col md:flex-row">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-[var(--primary)] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-[var(--primary-foreground)]"
      >
        Skip to main content
      </a>
      {/* Desktop Left Navigation Rail */}
      <aside className="hidden md:sticky md:top-0 md:flex md:h-screen md:w-60 md:shrink-0 md:flex-col md:justify-between border-r border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-3 px-1">
            <img
              src={logoUrl}
              alt="SubsSlayer logo"
              width={36}
              height={36}
              className="h-9 w-9 shrink-0"
            />
            <div className="min-w-0">
              <div className="truncate text-base font-semibold tracking-tight">SubsSlayer</div>
              <div className="truncate text-xs text-[var(--muted-foreground)]">
                {status.base_currency} Vault
              </div>
            </div>
          </div>

          <nav aria-label="Main navigation" className="flex flex-col gap-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActivePage(item.id)}
                  aria-current={isActive ? "page" : undefined}
                  className={`flex min-h-11 items-center gap-3 rounded-md px-3 text-left text-sm font-medium transition-colors ${
                    isActive
                      ? "border-l-2 border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--foreground)]"
                      : "text-[var(--muted-foreground)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isActive ? "text-[var(--primary-text)]" : ""
                    }`}
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-col gap-2 border-t border-[var(--border)] pt-4">
          <Button
            variant="outline"
            size="sm"
            onClick={toggleTheme}
            className="justify-start"
            aria-label={theme === "dark" ? t.switchToLight : t.switchToDark}
          >
            {theme === "dark" ? (
              <Sun className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{theme === "dark" ? t.themeLight : t.themeDark}</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void handleLockVault()}
            className="justify-start text-[var(--muted-foreground)]"
          >
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t.lockVault}</span>
          </Button>
        </div>
      </aside>

      {/* Narrow / Mobile Header & Navigation */}
      <header className="flex flex-col border-b border-[var(--border)] bg-[var(--surface)] md:hidden">
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <img
              src={logoUrl}
              alt="SubsSlayer logo"
              width={32}
              height={32}
              className="h-8 w-8 shrink-0"
            />
            <span className="text-base font-semibold tracking-tight">SubsSlayer</span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              onClick={toggleTheme}
              aria-label={theme === "dark" ? t.switchToLight : t.switchToDark}
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void handleLockVault()}
              aria-label={t.lockVault}
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>

        <nav
          aria-label="Mobile navigation"
          className="grid grid-cols-4 gap-1 border-t border-[var(--border)] px-2 py-1.5"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActivePage(item.id)}
                aria-current={isActive ? "page" : undefined}
                className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded px-1 text-[11px] font-medium ${
                  isActive
                    ? "bg-[var(--primary-soft)] text-[var(--primary-text)]"
                    : "text-[var(--muted-foreground)]"
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span className="truncate max-w-full">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content Canvas */}
      <main id="main-content" tabIndex={-1} className="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto w-full max-w-6xl">
          {activePage === "dashboard" && (
            <DashboardView
              analytics={analytics}
              subscriptions={subscriptions}
              playbooks={playbooks}
              loading={vaultLoading}
              error={vaultError}
              onRetry={() => void loadVaultData()}
              onRefresh={loadVaultData}
              onOpenAddSubscription={() => {
                setEditingSub(null);
                setPresetPlaybook(null);
                setSubModalOpen(true);
              }}
              onEditSubscription={(sub) => {
                setEditingSub(sub);
                setPresetPlaybook(null);
                setSubModalOpen(true);
              }}
              onOpenPlaybook={(pb, sub) => {
                setDrawerPlaybook(pb);
                setDrawerSub(sub);
                setDrawerOpen(true);
              }}
              onOpenSlayCard={() => setSlayCardOpen(true)}
              onGoToImport={() => setActivePage("import")}
            />
          )}

          {activePage === "import" && (
            <ImportWizardView
              baseCurrency={status.base_currency}
              sources={sources}
              onRefreshVault={loadVaultData}
            />
          )}

          {activePage === "playbooks" && (
            <PlaybooksView
              playbooks={playbooks}
              loading={vaultLoading}
              onOpenPlaybook={(pb) => {
                setDrawerPlaybook(pb);
                setDrawerSub(null);
                setDrawerOpen(true);
              }}
              onTrackFromPlaybook={(pb) => {
                setEditingSub(null);
                setPresetPlaybook(pb);
                setSubModalOpen(true);
              }}
            />
          )}

          {activePage === "settings" && (
            <SettingsView
              status={status}
              pairing={pairing}
              currencyRates={currencyRates}
              alertRules={alertRules}
              onRefreshAll={async () => {
                const updatedStatus = await subsslayerIpc.getVaultStatus();
                setStatus(updatedStatus);
                await loadVaultData();
              }}
              onLocked={(next) => {
                setStatus(next);
                setAnalytics(null);
                setSubscriptions([]);
              }}
            />
          )}
        </div>
      </main>

      <SubscriptionModal
        open={subModalOpen}
        onClose={() => setSubModalOpen(false)}
        baseCurrency={status.base_currency}
        playbooks={playbooks}
        editing={editingSub}
        presetPlaybook={presetPlaybook}
        onSaved={loadVaultData}
      />

      <SlayPlaybookDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        playbook={drawerPlaybook}
        subscription={drawerSub}
        onMarkSlayed={async (subId) => {
          await subsslayerIpc.slaySubscription(subId);
          await loadVaultData();
        }}
      />

      <SlayCardModal
        open={slayCardOpen}
        onClose={() => setSlayCardOpen(false)}
        subscriptions={subscriptions}
        baseCurrency={status.base_currency}
        currencyRates={currencyRates?.rates ?? {}}
      />
    </div>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <I18nProvider>
        <SubsSlayerShell />
      </I18nProvider>
    </ThemeProvider>
  );
}

export default App;
