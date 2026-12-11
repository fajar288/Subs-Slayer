import type { SubmitTrialResult } from "../bridge/offline-queue";
import type { PageDetectionResult } from "../detector/trial-detector";
import {
  defaultTrialEndDate,
  formatDarkPatternLabel,
  formatDifficultyLabel,
} from "../popup/format";
import type { TrackTrialRequest } from "../types/bridge";

export const BANNER_HOST_ATTR = "data-subsslayer-guard";
const DISMISS_STORAGE_PREFIX = "subsslayer:banner_dismissed:";

export interface BannerControllerOptions {
  onTrackTrial: (payload: TrackTrialRequest) => Promise<SubmitTrialResult>;
  onDismiss?: (hostname: string) => void;
}

const BANNER_STYLES = `
:host {
  all: initial;
  position: fixed;
  bottom: 20px;
  right: 20px;
  z-index: 2147483647;
  width: 380px;
  max-width: calc(100vw - 24px);
  font-family: "Inter Variable", "Segoe UI", system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
  color-scheme: dark;
}

*, *::before, *::after {
  box-sizing: border-box;
}

.ss-card {
  background-color: #101014;
  color: #f5f4f6;
  border: 1px solid #2e2e3a;
  border-left: 4px solid #9e1118;
  border-radius: 8px;
  padding: 14px 16px;
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.55);
  font-size: 13px;
  line-height: 1.45;
}

.ss-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.ss-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.ss-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ss-eyebrow {
  font-size: 11px;
  font-weight: 600;
  color: #fb7185;
}

.ss-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: #f5f4f6;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ss-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  border-radius: 6px;
  border: 1px solid #2e2e3a;
  background-color: #18181e;
  color: #e4e4ec;
  font-family: inherit;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  flex-shrink: 0;
}

.ss-close:hover {
  background-color: #24242e;
  color: #ffffff;
}

.ss-close:active {
  transform: translateY(1px);
  background-color: #2c2c38;
}

.ss-close:focus-visible,
.ss-primary-btn:focus-visible,
.ss-link:focus-visible {
  outline: 2px solid #fb7185;
  outline-offset: 2px;
}

.ss-meta-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.ss-tag {
  display: inline-flex;
  align-items: center;
  border-radius: 4px;
  padding: 2px 7px;
  font-size: 11px;
  font-weight: 500;
  border: 1px solid #353542;
  background-color: #18181e;
  color: #e4e4ec;
}

.ss-tag-danger {
  border-color: rgba(251, 113, 133, 0.45);
  background-color: rgba(136, 19, 55, 0.35);
  color: #fda4af;
}

.ss-notes {
  margin: 8px 0 0;
  font-size: 12px;
  color: #c2c2ce;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.ss-status {
  margin-top: 10px;
  border-radius: 6px;
  padding: 8px 10px;
  font-size: 12px;
  border: 1px solid rgba(52, 211, 153, 0.35);
  background-color: rgba(6, 78, 59, 0.32);
  color: #6ee7b7;
}

.ss-status-queued {
  border-color: rgba(251, 191, 36, 0.35);
  background-color: rgba(120, 53, 15, 0.3);
  color: #fcd34d;
}

.ss-status-error {
  border-color: rgba(251, 113, 133, 0.45);
  background-color: rgba(136, 19, 55, 0.35);
  color: #fda4af;
}

.ss-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}

.ss-primary-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 1 1 auto;
  min-height: 44px;
  padding: 0 14px;
  border: none;
  border-radius: 6px;
  background-color: #9e1118;
  color: #ffffff;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.ss-primary-btn:hover:not(:disabled) {
  background-color: #b8161f;
}

.ss-primary-btn:active:not(:disabled) {
  transform: translateY(1px);
  background-color: #7f0d13;
}

.ss-primary-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.ss-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 12px;
  border-radius: 6px;
  border: 1px solid #2e2e3a;
  background-color: #18181e;
  color: #fda4af;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  text-decoration: none;
}

.ss-link:hover {
  background-color: #24242e;
}

.ss-link:active {
  transform: translateY(1px);
  background-color: #2c2c38;
}

.ss-hint {
  margin: 8px 0 0;
  font-size: 11px;
  color: #9f9fae;
}

@media (max-width: 480px) {
  :host {
    bottom: 12px;
    right: 12px;
    left: 12px;
    width: auto;
    max-width: none;
  }

  .ss-close {
    min-width: 44px;
    min-height: 44px;
  }

  .ss-primary-btn,
  .ss-link {
    min-height: 44px;
  }
}

@media (prefers-reduced-motion: reduce) {
  * {
    transition: none !important;
    animation: none !important;
  }
}
`;

/**
 * Determines whether the non-intrusive Shadow DOM Dark-Pattern Warning Banner should
 * display for the current local page detection result.
 */
export function shouldShowDarkPatternBanner(detection: PageDetectionResult): boolean {
  return Boolean(
    detection.isCheckoutOrTrial &&
      detection.vendor !== null &&
      detection.hasDarkPatterns,
  );
}

export function isBannerDismissedForHost(hostname: string): boolean {
  if (!hostname) return false;
  try {
    return window.sessionStorage.getItem(`${DISMISS_STORAGE_PREFIX}${hostname}`) === "1";
  } catch {
    return false;
  }
}

export function markBannerDismissedForHost(hostname: string): void {
  if (!hostname) return;
  try {
    window.sessionStorage.setItem(`${DISMISS_STORAGE_PREFIX}${hostname}`, "1");
  } catch {
    // Ignore storage errors on sandboxed iframes/origins.
  }
}

function isSafeHttpUrl(rawUrl: string | null | undefined): rawUrl is string {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function createLogoSvg(doc: Document): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 600 600");
  svg.setAttribute("width", "22");
  svg.setAttribute("height", "22");
  svg.setAttribute("aria-hidden", "true");

  const path1 = doc.createElementNS(ns, "path");
  path1.setAttribute(
    "d",
    "M212 214 C156 214 116 252 116 300 C116 348 156 386 212 386 C258 386 282 354 300 328 C318 354 342 386 388 386 C444 386 484 348 484 300 C484 252 444 214 388 214 C342 214 318 246 300 272 C282 246 258 214 212 214 Z",
  );
  path1.setAttribute("fill", "none");
  path1.setAttribute("stroke", "#9E1118");
  path1.setAttribute("stroke-width", "44");
  path1.setAttribute("stroke-linejoin", "round");
  path1.setAttribute("stroke-linecap", "round");

  const slash = doc.createElementNS(ns, "path");
  slash.setAttribute("d", "M24 300 C150 285 450 285 576 300 C450 315 150 315 24 300 Z");
  slash.setAttribute("fill", "#e4e4ec");
  slash.setAttribute("stroke", "#050505");
  slash.setAttribute("stroke-width", "12");
  slash.setAttribute("stroke-linejoin", "round");

  svg.append(path1, slash);
  return svg;
}

/**
 * Mounts and manages the isolated Shadow DOM Dark-Pattern Warning Banner without causing
 * host-page layout shift or CSS collisions.
 */
export class ShadowDarkPatternBanner {
  private hostEl: HTMLDivElement | null = null;
  private activeKey = "";
  private keydownHandler: ((event: KeyboardEvent) => void) | null = null;
  private readonly options: BannerControllerOptions;

  constructor(options: BannerControllerOptions) {
    this.options = options;
  }

  update(detection: PageDetectionResult): void {
    if (!shouldShowDarkPatternBanner(detection)) {
      this.unmount();
      return;
    }
    if (isBannerDismissedForHost(detection.hostname)) {
      this.unmount();
      return;
    }

    const vendor = detection.vendor;
    if (!vendor) {
      this.unmount();
      return;
    }

    const nextKey = `${detection.hostname}:${vendor.id}`;
    if (this.hostEl && this.activeKey === nextKey) {
      return;
    }

    this.unmount();
    this.mount(detection);
  }

  dismiss(hostname?: string): void {
    const previouslyInside =
      this.hostEl !== null &&
      (document.activeElement === this.hostEl ||
        Boolean(this.hostEl.shadowRoot?.activeElement));
    if (hostname) {
      markBannerDismissedForHost(hostname);
      this.options.onDismiss?.(hostname);
    }
    this.unmount();
    if (previouslyInside && document.body && typeof document.body.focus === "function") {
      document.body.focus();
    }
  }

  unmount(): void {
    if (this.keydownHandler) {
      document.removeEventListener("keydown", this.keydownHandler, true);
      this.keydownHandler = null;
    }
    if (this.hostEl) {
      this.hostEl.remove();
      this.hostEl = null;
    }
    this.activeKey = "";
  }

  private mount(detection: PageDetectionResult): void {
    const vendor = detection.vendor;
    if (!vendor) return;

    const mountTarget = document.documentElement ?? document.body;
    if (!mountTarget) return;

    const host = document.createElement("div");
    host.setAttribute(BANNER_HOST_ATTR, "banner");
    const shadow = host.attachShadow({ mode: "open" });

    const styleEl = document.createElement("style");
    styleEl.textContent = BANNER_STYLES;
    shadow.appendChild(styleEl);

    const card = document.createElement("section");
    card.className = "ss-card";
    card.setAttribute("role", "region");
    card.setAttribute("aria-label", `SubsSlayer dark-pattern warning for ${vendor.name}`);

    const header = document.createElement("div");
    header.className = "ss-header";

    const brand = document.createElement("div");
    brand.className = "ss-brand";
    brand.appendChild(createLogoSvg(document));

    const titleWrap = document.createElement("div");
    titleWrap.className = "ss-title-wrap";

    const eyebrow = document.createElement("span");
    eyebrow.className = "ss-eyebrow";
    eyebrow.textContent = "Dark-pattern alert";

    const title = document.createElement("h2");
    title.className = "ss-title";
    title.textContent = vendor.name;

    titleWrap.append(eyebrow, title);
    brand.appendChild(titleWrap);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "ss-close";
    closeBtn.setAttribute("aria-label", "Dismiss dark-pattern warning");
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", () => {
      this.dismiss(detection.hostname);
    });

    header.append(brand, closeBtn);
    card.appendChild(header);

    const metaRow = document.createElement("div");
    metaRow.className = "ss-meta-row";

    const diffTag = document.createElement("span");
    diffTag.className =
      vendor.cancellation.difficulty === "hard" ? "ss-tag ss-tag-danger" : "ss-tag";
    diffTag.textContent = formatDifficultyLabel(vendor.cancellation.difficulty);
    metaRow.appendChild(diffTag);

    for (const pattern of vendor.cancellation.dark_patterns.slice(0, 3)) {
      const tag = document.createElement("span");
      tag.className = "ss-tag";
      tag.textContent = formatDarkPatternLabel(pattern);
      metaRow.appendChild(tag);
    }
    card.appendChild(metaRow);

    if (vendor.cancellation.notes) {
      const notes = document.createElement("p");
      notes.className = "ss-notes";
      notes.textContent = vendor.cancellation.notes;
      card.appendChild(notes);
    }

    const statusSlot = document.createElement("div");
    statusSlot.setAttribute("role", "status");
    statusSlot.hidden = true;
    card.appendChild(statusSlot);

    const actions = document.createElement("div");
    actions.className = "ss-actions";

    const trackBtn = document.createElement("button");
    trackBtn.type = "button";
    trackBtn.className = "ss-primary-btn";
    trackBtn.textContent = "Track Trial in SubsSlayer";
    trackBtn.addEventListener("click", () => {
      void this.handleTrackClick(detection, trackBtn, statusSlot);
    });
    actions.appendChild(trackBtn);

    if (isSafeHttpUrl(vendor.cancellation.direct_url)) {
      const cancelLink = document.createElement("a");
      cancelLink.className = "ss-link";
      cancelLink.href = vendor.cancellation.direct_url;
      cancelLink.target = "_blank";
      cancelLink.rel = "noopener noreferrer";
      cancelLink.textContent = "Cancel guide";
      actions.appendChild(cancelLink);
    }

    card.appendChild(actions);

    const hint = document.createElement("p");
    hint.className = "ss-hint";
    hint.textContent = "Local-only check. Press Esc to dismiss.";
    card.appendChild(hint);

    shadow.appendChild(card);
    mountTarget.appendChild(host);

    this.hostEl = host;
    this.activeKey = `${detection.hostname}:${vendor.id}`;
    this.keydownHandler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        this.dismiss(detection.hostname);
      }
    };
    document.addEventListener("keydown", this.keydownHandler, true);
  }

  private async handleTrackClick(
    detection: PageDetectionResult,
    button: HTMLButtonElement,
    statusSlot: HTMLDivElement,
  ): Promise<void> {
    const vendor = detection.vendor;
    if (!vendor) return;

    button.disabled = true;
    button.textContent = "Saving trial...";
    statusSlot.hidden = true;

    try {
      const trialEnd =
        detection.extractedTrial.suggestedTrialEndsAt ?? defaultTrialEndDate(7);
      const result = await this.options.onTrackTrial({
        vendor_id: vendor.id,
        display_name: vendor.name,
        category: vendor.category,
        amount_minor: detection.extractedTrial.suggestedAmountMinor ?? 0,
        currency: detection.extractedTrial.suggestedCurrency ?? "USD",
        billing_cycle: detection.extractedTrial.suggestedBillingCycle ?? {
          type: "monthly",
        },
        trial_ends_at: trialEnd,
        next_billing_date: trialEnd,
        checkout_url: detection.url,
        notes: null,
      });

      statusSlot.hidden = false;
      if (result.outcome === "synced") {
        statusSlot.className = "ss-status";
        statusSlot.textContent = `Saved ${result.subscription.display_name} to SubsSlayer Desktop.`;
        button.textContent = "Tracked in SubsSlayer";
      } else {
        statusSlot.className = "ss-status ss-status-queued";
        statusSlot.textContent =
          "Saved to extension offline queue. It will sync when SubsSlayer Desktop opens.";
        button.textContent = "Queued locally";
      }
    } catch (err) {
      statusSlot.hidden = false;
      statusSlot.className = "ss-status ss-status-error";
      statusSlot.textContent =
        err instanceof Error ? err.message : "Could not save trial.";
      button.disabled = false;
      button.textContent = "Retry Track Trial";
    }
  }
}
