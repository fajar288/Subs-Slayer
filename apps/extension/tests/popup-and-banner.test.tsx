import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUNDLED_VENDORS_SNAPSHOT } from "virtual:subsslayer-vendors";
import App, { type PopupBridgeApi } from "../entrypoints/popup/App";
import {
  BANNER_HOST_ATTR,
  ShadowDarkPatternBanner,
} from "../src/banner/dark-pattern-banner";
import type { PageDetectionResult } from "../src/detector/trial-detector";
import type { ExtensionStatusSnapshot } from "../src/messaging/protocol";
import type { SubscriptionDto, TrackTrialRequest } from "../src/types/bridge";

vi.mock("wxt/browser", () => ({
  browser: {
    storage: {
      local: {
        get: async () => ({}),
        set: async () => {},
        remove: async () => {},
      },
    },
    tabs: {
      query: async () => [],
    },
    runtime: {
      sendMessage: async () => ({ ok: true, data: null }),
    },
  },
}));

const ADOBE_VENDOR = BUNDLED_VENDORS_SNAPSHOT.vendors.find(
  (v) => v.id === "adobe-creative-cloud",
)!;

function makeAdobeDetection(): PageDetectionResult {
  return {
    isCheckoutOrTrial: true,
    isTrialPage: true,
    confidence: "high",
    score: 95,
    hostname: "account.adobe.com",
    url: "https://account.adobe.com/plans",
    vendor: ADOBE_VENDOR,
    vendorMatchType: "checkout_domain",
    hasDarkPatterns: true,
    signals: ["vendor:checkout_domain:adobe-creative-cloud", "url:subscribe"],
    extractedTrial: {
      trialDays: 7,
      suggestedTrialEndsAt: "2026-12-18",
      suggestedAmountMinor: 5999,
      suggestedCurrency: "USD",
      suggestedBillingCycle: { type: "monthly" },
    },
  };
}

function makeStatus(overrides?: Partial<ExtensionStatusSnapshot>): ExtensionStatusSnapshot {
  return {
    bridge: {
      paired: true,
      connected: true,
      vaultUnlocked: true,
      desktopVersion: "0.1.0",
      host: "127.0.0.1",
      port: 47832,
      authError: false,
      lastCheckedAt: "2026-12-11T08:00:00Z",
      lastError: null,
    },
    queue: [],
    vendorCache: {
      count: BUNDLED_VENDORS_SNAPSHOT.vendors.length,
      source: "bundled",
      updatedAt: "2026-12-11T08:00:00Z",
    },
    ...overrides,
  };
}

function makeSubscription(req: TrackTrialRequest): SubscriptionDto {
  return {
    id: "sub-ui-1",
    vendor_id: req.vendor_id ?? null,
    display_name: req.display_name,
    category: req.category ?? "other",
    price: { amount_minor: req.amount_minor ?? 0, currency: req.currency ?? "USD" },
    billing_cycle: req.billing_cycle ?? { type: "monthly" },
    next_billing_date: req.trial_ends_at,
    is_trial: true,
    trial_ends_at: req.trial_ends_at,
    status: "active",
    slayed_at: null,
    notes: req.notes ?? null,
    created_at: "2026-12-11T08:00:00Z",
    updated_at: "2026-12-11T08:00:00Z",
  };
}

describe("Popup UI and Shadow DOM Dark-Pattern Banner", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    document.body.innerHTML = "";
    document
      .querySelectorAll(`[${BANNER_HOST_ATTR}]`)
      .forEach((el) => el.remove());
  });

  afterEach(() => {
    cleanup();
    document
      .querySelectorAll(`[${BANNER_HOST_ATTR}]`)
      .forEach((el) => el.remove());
  });

  it("shows error state with Retry and recovers to passive page state with manual option", async () => {
    let attempts = 0;
    const api: PopupBridgeApi = {
      getStatusSnapshot: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error("Background worker unavailable");
        }
        return makeStatus();
      },
      getActiveDetection: async () => null,
      savePairing: async () => makeStatus(),
      clearPairing: async () => makeStatus(),
      syncVendors: async () => makeStatus(),
      trackTrial: async (payload) => ({
        outcome: "synced",
        subscription: makeSubscription(payload),
      }),
      flushQueue: async () => ({
        summary: { sentCount: 0, remainingCount: 0, stoppedReason: "empty" },
        status: makeStatus(),
      }),
      removeQueuedTrial: async () => ({ removed: false, status: makeStatus() }),
    };

    render(<App api={api} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Background worker unavailable");
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));

    expect(await screen.findByText("No checkout or trial detected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /track trial manually/i }));
    expect(screen.getByLabelText("Service name")).toBeInTheDocument();
  });

  it("pre-fills detected dark-pattern vendor trial, toggles theme, and tracks in 1 click", async () => {
    const trackedPayloads: TrackTrialRequest[] = [];
    const api: PopupBridgeApi = {
      getStatusSnapshot: async () => makeStatus(),
      getActiveDetection: async () => makeAdobeDetection(),
      savePairing: async () => makeStatus(),
      clearPairing: async () => makeStatus(),
      syncVendors: async () => makeStatus(),
      trackTrial: async (payload) => {
        trackedPayloads.push(payload);
        return { outcome: "synced", subscription: makeSubscription(payload) };
      },
      flushQueue: async () => ({
        summary: { sentCount: 0, remainingCount: 0, stoppedReason: "empty" },
        status: makeStatus(),
      }),
      removeQueuedTrial: async () => ({ removed: false, status: makeStatus() }),
    };

    render(<App api={api} />);

    expect(await screen.findByText("Adobe Creative Cloud")).toBeInTheDocument();
    expect(screen.getByText("Early termination fee")).toBeInTheDocument();
    expect(screen.getByLabelText("Service name")).toHaveValue("Adobe Creative Cloud");
    expect(screen.getByLabelText("Trial ends on")).toHaveValue("2026-12-18");
    expect(screen.getByLabelText("Price after trial")).toHaveValue("59.99");

    // Theme toggle switches root class cleanly
    const themeBtn = screen.getByRole("button", { name: /switch to light theme/i });
    fireEvent.click(themeBtn);
    expect(document.documentElement.classList.contains("light")).toBe(true);

    // 1-click track trial
    fireEvent.click(screen.getByRole("button", { name: /track trial in subsslayer/i }));
    await waitFor(() => {
      expect(trackedPayloads).toHaveLength(1);
    });
    expect(trackedPayloads[0]).toMatchObject({
      vendor_id: "adobe-creative-cloud",
      display_name: "Adobe Creative Cloud",
      amount_minor: 5999,
      currency: "USD",
      trial_ends_at: "2026-12-18",
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      /Saved Adobe Creative Cloud to SubsSlayer Desktop vault/i,
    );
  });

  it("displays pending queue sync feedback and updates pairing configuration", async () => {
    const initialStatus = makeStatus({
      bridge: {
        paired: true,
        connected: false,
        vaultUnlocked: false,
        desktopVersion: null,
        host: "127.0.0.1",
        port: 47832,
        authError: false,
        lastCheckedAt: null,
        lastError: "Bridge unreachable",
      },
      queue: [
        {
          queueId: "q-1",
          payload: {
            vendor_id: "adobe-creative-cloud",
            display_name: "Adobe Creative Cloud",
            amount_minor: 5999,
            currency: "USD",
            trial_ends_at: "2026-12-18",
          },
          queuedAt: "2026-12-11T08:00:00Z",
          attempts: 0,
          lastError: null,
          status: "pending",
        },
      ],
    });

    const savePairingSpy = vi.fn(async () => makeStatus());
    const api: PopupBridgeApi = {
      getStatusSnapshot: async () => initialStatus,
      getActiveDetection: async () => null,
      savePairing: savePairingSpy,
      clearPairing: async () => makeStatus(),
      syncVendors: async () => makeStatus(),
      trackTrial: async (payload) => ({
        outcome: "synced",
        subscription: makeSubscription(payload),
      }),
      flushQueue: async () => ({
        summary: { sentCount: 0, remainingCount: 1, stoppedReason: "desktop_offline" },
        status: initialStatus,
      }),
      removeQueuedTrial: async () => ({
        removed: true,
        status: { ...initialStatus, queue: [] },
      }),
    };

    render(<App api={api} />);

    expect(await screen.findByText("Pending Sync Queue (1)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /sync now/i }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      /SubsSlayer Desktop is closed/i,
    );

    fireEvent.click(screen.getByRole("button", { name: /^pair$/i }));
    const tokenInput = await screen.findByLabelText("Pairing URI or token");
    fireEvent.change(tokenInput, {
      target: { value: "subsslayer://pair?host=127.0.0.1&port=47832&token=deadbeef" },
    });
    fireEvent.click(screen.getByRole("button", { name: /update pairing/i }));

    await waitFor(() => {
      expect(savePairingSpy).toHaveBeenCalledWith(
        "subsslayer://pair?host=127.0.0.1&port=47832&token=deadbeef",
        "127.0.0.1",
        47832,
      );
    });
  });

  it("renders Shadow DOM Dark-Pattern Banner on hard checkouts, tracks offline, and dismisses with Escape", async () => {
    const onTrackTrial = vi.fn(async (payload: TrackTrialRequest) => ({
      outcome: "queued" as const,
      reason: "desktop_offline" as const,
      entry: {
        queueId: "q-shadow-1",
        payload,
        queuedAt: "2026-12-11T08:00:00Z",
        attempts: 0,
        lastError: "Desktop offline",
        status: "pending" as const,
      },
    }));

    const banner = new ShadowDarkPatternBanner({ onTrackTrial });

    // 1. Non-checkout page does not mount banner
    banner.update({
      ...makeAdobeDetection(),
      isCheckoutOrTrial: false,
    });
    expect(document.querySelector(`[${BANNER_HOST_ATTR}]`)).toBeNull();

    // 2. Hard dark-pattern checkout page mounts Shadow DOM banner
    banner.update(makeAdobeDetection());
    const host = document.querySelector(`[${BANNER_HOST_ATTR}]`);
    expect(host).not.toBeNull();
    const shadow = host!.shadowRoot!;
    expect(shadow.textContent).toContain("Adobe Creative Cloud");
    expect(shadow.textContent).toContain("Early termination fee");

    const cancelLink = shadow.querySelector("a.ss-link") as HTMLAnchorElement;
    expect(cancelLink.href).toBe("https://account.adobe.com/plans");

    // 3. 1-click Track Trial inside Shadow DOM
    const trackBtn = shadow.querySelector("button.ss-primary-btn") as HTMLButtonElement;
    fireEvent.click(trackBtn);
    await waitFor(() => {
      expect(onTrackTrial).toHaveBeenCalledTimes(1);
      expect(trackBtn.textContent).toBe("Queued locally");
    });

    // 4. Escape dismisses banner and remembers host dismissal for the session
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.querySelector(`[${BANNER_HOST_ATTR}]`)).toBeNull();

    // Re-evaluating same hostname remains dismissed in session
    banner.update(makeAdobeDetection());
    expect(document.querySelector(`[${BANNER_HOST_ATTR}]`)).toBeNull();
  });

  it("omits unsafe javascript: direct_url links in TrackTrialForm", async () => {
    const unsafeDetection = makeAdobeDetection();
    unsafeDetection.vendor = {
      ...ADOBE_VENDOR,
      cancellation: {
        ...ADOBE_VENDOR.cancellation,
        direct_url: "javascript:alert(1)",
      },
    };
    const api: PopupBridgeApi = {
      getStatusSnapshot: async () => makeStatus(),
      getActiveDetection: async () => unsafeDetection,
      savePairing: async () => makeStatus(),
      clearPairing: async () => makeStatus(),
      trackTrial: async (payload) => ({
        outcome: "synced",
        subscription: makeSubscription(payload),
      }),
      flushQueue: async () => ({
        summary: { sentCount: 0, remainingCount: 0, stoppedReason: "empty" },
        status: makeStatus(),
      }),
      removeQueuedTrial: async () => ({ removed: true, status: makeStatus() }),
      syncVendors: async () => makeStatus(),
    };

    render(<App api={api} />);
    await screen.findByText("Track Free Trial");
    expect(screen.queryByRole("link", { name: /Open vendor cancellation page/i })).toBeNull();
  });
});
