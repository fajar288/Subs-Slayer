import { useMemo, useState } from "react";
import { toPng } from "html-to-image";
import { Download, ShieldCheck } from "lucide-react";
import logoUrl from "@/assets/logo.svg";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog";
import { useI18n } from "@/i18n/I18nContext";
import { annualizedMinor, formatMoney, getCurrencyDecimalPlaces } from "@/lib/format";
import { subsslayerIpc, type SubscriptionDto } from "@/lib/ipc";
import { isTauriRuntime, pickSaveFile, triggerDataUrlDownload } from "@/lib/tauri-runtime";
import { useSpotlight } from "@/lib/useSpotlight";

interface SlayCardModalProps {
  open: boolean;
  onClose: () => void;
  subscriptions: SubscriptionDto[];
  baseCurrency: string;
  currencyRates: Record<string, number>;
}

export function SlayCardModal({
  open,
  onClose,
  subscriptions,
  baseCurrency,
  currencyRates,
}: SlayCardModalProps) {
  const { t, locale } = useI18n();
  const { elementRef: cardRef, onPointerMove: handleCardPointerMove } = useSpotlight();
  const [hideAmounts, setHideAmounts] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const slayedSubs = useMemo(
    () => subscriptions.filter((sub) => sub.status === "slayed"),
    [subscriptions],
  );

  const estimatedAnnualSavings = useMemo(() => {
    if (slayedSubs.length === 0) {
      return { amount_minor: 0, currency: baseCurrency };
    }
    let totalBaseMajor = 0;
    let allConvertible = true;

    for (const sub of slayedSubs) {
      const annualMinor = annualizedMinor(sub.price.amount_minor, sub.billing_cycle);
      const subDecimals = getCurrencyDecimalPlaces(sub.price.currency);
      const major = annualMinor / 10 ** subDecimals;

      if (sub.price.currency.toUpperCase() === baseCurrency.toUpperCase()) {
        totalBaseMajor += major;
      } else {
        const rate = currencyRates[sub.price.currency.toUpperCase()];
        if (!rate || rate <= 0) {
          allConvertible = false;
        } else {
          totalBaseMajor += major / rate;
        }
      }
    }

    if (!allConvertible) return null;

    const baseDecimals = getCurrencyDecimalPlaces(baseCurrency);

    return {
      amount_minor: Math.round(totalBaseMajor * 10 ** baseDecimals),
      currency: baseCurrency,
    };
  }, [slayedSubs, baseCurrency, currencyRates]);

  async function handleExportPng() {
    if (!cardRef.current) return;
    setExporting(true);
    setError(null);
    setFeedback(null);
    try {
      const dataUrl = await toPng(cardRef.current, {
        cacheBust: true,
        pixelRatio: 2,
        backgroundColor: "#08080A",
      });

      if (isTauriRuntime()) {
        const path = await pickSaveFile(
          "Save SubsSlayer Slay Card",
          "subsslayer-slay-card.png",
          ["png"],
        );
        if (path) {
          await subsslayerIpc.writeBinaryFile(path, dataUrl);
          setFeedback(`Saved PNG to ${path}`);
        } else {
          setFeedback("Export cancelled.");
        }
      } else {
        triggerDataUrlDownload("subsslayer-slay-card.png", dataUrl);
        setFeedback("Downloaded subsslayer-slay-card.png");
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  }

  return (
    <DialogFrame
      open={open}
      onClose={onClose}
      titleId="slay-card-title"
      title={t.slayCardTitle}
      subtitle={t.slayCardSubtitle}
      maxWidthClass="max-w-xl"
    >
      <div className="flex flex-col gap-5">
        <div
          ref={cardRef}
          onPointerMove={handleCardPointerMove}
          className="focal-burn-spotlight rounded-lg border border-[#3a1216] bg-[#08080A] p-6 text-[#F5F4F6]"
        >
          <div className="flex items-center justify-between gap-4 border-b border-[#262630] pb-4">
            <div className="flex items-center gap-3">
              <img
                src={logoUrl}
                alt="SubsSlayer emblem"
                width={36}
                height={36}
                className="h-9 w-9 shrink-0"
              />
              <div>
                <div className="text-base font-semibold tracking-tight text-[#F5F4F6]">
                  SubsSlayer
                </div>
                <div className="text-xs text-[#A4A4B2]">github.com/fajar288/Subs-Slayer</div>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded border border-[#9E1118] bg-[#9E1118]/20 px-2.5 py-1 text-xs font-medium text-[#FB7185]">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Privacy-Safe</span>
            </span>
          </div>

          <div className="my-6 grid gap-4 sm:grid-cols-2">
            <div className="border-l-2 border-[#9E1118] pl-4">
              <div className="text-xs font-medium text-[#A4A4B2]">{t.slayCardSlayedUnit}</div>
              <div className="tabular-nums mt-1 text-4xl font-semibold text-[#F5F4F6]">
                {slayedSubs.length}
              </div>
            </div>

            <div className="border-l-2 border-[#9E1118] pl-4">
              <div className="text-xs font-medium text-[#A4A4B2]">{t.slayCardSavingsLabel}</div>
              <div className="tabular-nums mt-1 text-3xl font-semibold text-[#FB7185]">
                {hideAmounts
                  ? "Hidden"
                  : estimatedAnnualSavings
                    ? formatMoney(estimatedAnnualSavings, locale === "id" ? "id-ID" : "en-US")
                    : `${slayedSubs.length} plans`}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-[#262630] pt-3 text-xs text-[#A4A4B2]">
            <span>{t.slayCardPrivacyFootnote}</span>
          </div>
        </div>

        <label className="flex items-center gap-2.5 text-sm">
          <input
            type="checkbox"
            checked={hideAmounts}
            onChange={(e) => setHideAmounts(e.target.checked)}
            className="h-4 w-4 accent-[var(--primary)]"
          />
          <span>{t.slayCardHideAmounts}</span>
        </label>

        {feedback && (
          <div className="rounded-md border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-sm text-[var(--success-text)]">
            {feedback}
          </div>
        )}
        {error && (
          <div
            role="alert"
            className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-sm text-[var(--danger-text)]"
          >
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            {t.cancelBtn}
          </Button>
          <Button onClick={handleExportPng} disabled={exporting}>
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>{t.slayCardExportPngBtn}</span>
          </Button>
        </div>
      </div>
    </DialogFrame>
  );
}
