import { useEffect, useState } from "react";
import { AlertTriangle, Check, Copy, ExternalLink, Mail, Skull } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog";
import { useI18n } from "@/i18n/I18nContext";
import { isSafeHttpUrl } from "@/lib/format";
import type { SubscriptionDto, VendorPlaybookDto } from "@/lib/ipc";

interface SlayPlaybookDrawerProps {
  open: boolean;
  onClose: () => void;
  playbook: VendorPlaybookDto | null;
  subscription: SubscriptionDto | null;
  onMarkSlayed?: (subscriptionId: string) => Promise<void>;
}

const CHECKLIST_STORAGE_PREFIX = "subsslayer_checklist_";

function difficultyStyles(difficulty: VendorPlaybookDto["cancellation"]["difficulty"]): string {
  switch (difficulty) {
    case "easy":
      return "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-text)]";
    case "medium":
      return "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-text)]";
    case "hard":
      return "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-text)]";
  }
}

function formatDarkPatternLabel(tag: string): string {
  return tag.replaceAll("_", " ");
}

export function SlayPlaybookDrawer({
  open,
  onClose,
  playbook,
  subscription,
  onMarkSlayed,
}: SlayPlaybookDrawerProps) {
  const { t } = useI18n();
  const [checkedSteps, setCheckedSteps] = useState<Record<number, boolean>>({});
  const [emailDraft, setEmailDraft] = useState("");
  const [copiedField, setCopiedField] = useState<"url" | "email" | null>(null);
  const [slaying, setSlaying] = useState(false);

  const storageKey = playbook ? `${CHECKLIST_STORAGE_PREFIX}${playbook.id}` : "";
  const safeDirectUrl =
    playbook?.cancellation.direct_url && isSafeHttpUrl(playbook.cancellation.direct_url)
      ? playbook.cancellation.direct_url.trim()
      : null;

  useEffect(() => {
    if (!open || !playbook) return;
    setCopiedField(null);
    setEmailDraft(
      playbook.cancellation.email_template ??
        `Subject: Subscription Cancellation Request (${playbook.name})\n\nHello Support Team,\n\nPlease cancel my ${playbook.name} subscription immediately and disable any automatic renewal. Kindly send written confirmation once completed.\n\nThank you.`,
    );
    try {
      const saved = window.localStorage.getItem(`${CHECKLIST_STORAGE_PREFIX}${playbook.id}`);
      if (saved) {
        setCheckedSteps(JSON.parse(saved) as Record<number, boolean>);
      } else {
        setCheckedSteps({});
      }
    } catch {
      setCheckedSteps({});
    }
  }, [open, playbook]);

  function toggleStep(index: number) {
    setCheckedSteps((prev) => {
      const next = { ...prev, [index]: !prev[index] };
      if (storageKey) {
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          // Ignore storage error.
        }
      }
      return next;
    });
  }

  async function copyText(text: string, field: "url" | "email") {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // Fallback ignored if clipboard blocked.
    }
  }

  async function handleSlayNow() {
    if (!subscription || !onMarkSlayed) return;
    setSlaying(true);
    try {
      await onMarkSlayed(subscription.id);
      onClose();
    } finally {
      setSlaying(false);
    }
  }

  return (
    <DialogFrame
      open={open && Boolean(playbook)}
      onClose={onClose}
      titleId="playbook-drawer-title"
      title={playbook ? playbook.name : ""}
      subtitle={playbook ? `${playbook.category} | ${playbook.website}` : undefined}
      variant="drawer"
      maxWidthClass="max-w-xl"
    >
      {playbook && (
        <div className="flex flex-col gap-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded px-2.5 py-1 text-xs font-semibold capitalize ${difficultyStyles(
                  playbook.cancellation.difficulty,
                )}`}
              >
                Difficulty: {playbook.cancellation.difficulty}
              </span>
              {playbook.cancellation.requires_support_contact && (
                <span className="rounded border border-[var(--warning-border)] bg-[var(--warning-bg)] px-2.5 py-1 text-xs font-medium text-[var(--warning-text)]">
                  Support Contact Required
                </span>
              )}
            </div>

            {safeDirectUrl && (
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={safeDirectUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[var(--primary)] px-3.5 py-2 text-xs font-medium text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)]"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.drawerOpenCancelUrl}</span>
                </a>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => copyText(safeDirectUrl, "url")}
                >
                  {copiedField === "url" ? (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedField === "url" ? t.copiedLabel : t.drawerCopyUrl}</span>
                </Button>
              </div>
            )}
          </div>

          {playbook.cancellation.requires_support_contact && (
            <div className="rounded-md border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning-text)]">
              {t.supportRequiredNotice}
            </div>
          )}

          {(playbook.cancellation.dark_patterns.length > 0 || playbook.cancellation.notes) && (
            <section className="flex flex-col gap-2.5 rounded-md border border-[var(--border)] border-l-2 border-l-[var(--danger-text)] bg-[var(--surface-elevated)] p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--danger-text)]">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t.drawerDarkPatternsTitle}</span>
              </h3>
              {playbook.cancellation.dark_patterns.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {playbook.cancellation.dark_patterns.map((pattern) => (
                    <span
                      key={pattern}
                      className="rounded border border-[var(--danger-border)] bg-[var(--danger-bg)] px-2.5 py-1 text-xs font-medium capitalize text-[var(--danger-text)]"
                    >
                      {formatDarkPatternLabel(pattern)}
                    </span>
                  ))}
                </div>
              )}
              {playbook.cancellation.notes && (
                <p className="text-sm text-[var(--foreground)]">{playbook.cancellation.notes}</p>
              )}
            </section>
          )}

          <section className="flex flex-col gap-3">
            <h3 className="text-sm font-semibold">{t.drawerStepsTitle}</h3>
            {playbook.cancellation.steps.length === 0 ? (
              <p className="text-sm text-[var(--muted-foreground)]">
                No step-by-step instructions documented yet for this vendor.
              </p>
            ) : (
              <ol className="flex flex-col gap-2">
                {playbook.cancellation.steps.map((step, index) => {
                  const isDone = Boolean(checkedSteps[index]);
                  return (
                    <li key={step}>
                      <label className="flex items-start gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-sm">
                        <input
                          type="checkbox"
                          checked={isDone}
                          onChange={() => toggleStep(index)}
                          className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--primary)]"
                        />
                        <span className={isDone ? "line-through text-[var(--muted-foreground)]" : ""}>
                          {index + 1}. {step}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <section className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="playbook-email-template"
                className="flex items-center gap-2 text-sm font-semibold"
              >
                <Mail className="h-4 w-4 text-[var(--primary-text)]" aria-hidden="true" />
                <span>{t.drawerEmailTemplateTitle}</span>
              </label>
              <Button
                size="sm"
                variant="outline"
                onClick={() => copyText(emailDraft, "email")}
              >
                {copiedField === "email" ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{copiedField === "email" ? t.copiedLabel : t.drawerCopyEmail}</span>
              </Button>
            </div>
            <textarea
              id="playbook-email-template"
              rows={6}
              value={emailDraft}
              onChange={(e) => setEmailDraft(e.target.value)}
              className="rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-3 font-mono text-xs leading-relaxed text-[var(--foreground)]"
            />
          </section>

          {subscription && subscription.status !== "slayed" && onMarkSlayed && (
            <div className="flex items-center justify-end gap-3 border-t border-[var(--border)] pt-4">
              <Button onClick={handleSlayNow} disabled={slaying}>
                <Skull className="h-4 w-4" aria-hidden="true" />
                <span>
                  {t.markSlayedBtn}: {subscription.display_name}
                </span>
              </Button>
            </div>
          )}
        </div>
      )}
    </DialogFrame>
  );
}
