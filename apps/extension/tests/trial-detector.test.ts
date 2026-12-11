import { describe, expect, it } from "vitest";
import { BUNDLED_VENDORS_SNAPSHOT } from "virtual:subsslayer-vendors";
import { scanDocumentForDetection } from "../src/detector/dom-scanner";
import {
  addDaysIsoDate,
  detectCheckoutOrTrialPage,
  extractTrialDetails,
} from "../src/detector/trial-detector";

const REF_DATE = new Date("2026-12-11T10:00:00.000Z");

describe("checkout and free-trial detector", () => {
  it("flags known hard-to-cancel vendor checkout pages with dark pattern metadata", () => {
    const result = detectCheckoutOrTrialPage(
      {
        url: "https://account.adobe.com/plans",
        title: "Choose your Creative Cloud plan",
        ctaTexts: ["Start free trial", "Continue to payment"],
        bodyTextSample: "Start your 7-day free trial. $59.99/mo after trial.",
        hasPaymentInputs: true,
      },
      BUNDLED_VENDORS_SNAPSHOT.vendors,
      REF_DATE,
    );

    expect(result.isCheckoutOrTrial).toBe(true);
    expect(result.isTrialPage).toBe(true);
    expect(result.confidence).toBe("high");
    expect(result.vendor?.id).toBe("adobe-creative-cloud");
    expect(result.vendorMatchType).toBe("checkout_domain");
    expect(result.hasDarkPatterns).toBe(true);
    expect(result.extractedTrial).toEqual({
      trialDays: 7,
      suggestedTrialEndsAt: "2026-12-18",
      suggestedAmountMinor: 5999,
      suggestedCurrency: "USD",
      suggestedBillingCycle: { type: "monthly" },
    });
  });

  it("extracts Indonesian trial durations and IDR integer minor units accurately", () => {
    const details = extractTrialDetails(
      "Uji coba gratis 14 hari, lalu Rp 99.000/bulan. Perpanjang otomatis.",
      REF_DATE,
    );
    expect(details.trialDays).toBe(14);
    expect(details.suggestedTrialEndsAt).toBe(addDaysIsoDate(REF_DATE, 14));
    expect(details.suggestedAmountMinor).toBe(99000);
    expect(details.suggestedCurrency).toBe("IDR");
    expect(details.suggestedBillingCycle).toEqual({ type: "monthly" });
  });

  it("detects third-party Stripe hosted checkout pages even without vendor domain match", () => {
    const result = detectCheckoutOrTrialPage(
      {
        url: "https://checkout.stripe.com/c/pay/cs_test_a1b2c3",
        title: "Acme SaaS Pro",
        ctaTexts: ["Start trial"],
        bodyTextSample: "14-day free trial then €19.00 per month",
        hasPaymentInputs: true,
      },
      BUNDLED_VENDORS_SNAPSHOT.vendors,
      REF_DATE,
    );

    expect(result.isCheckoutOrTrial).toBe(true);
    expect(result.isTrialPage).toBe(true);
    expect(result.confidence).toBe("high");
    expect(result.vendor).toBeNull();
    expect(result.extractedTrial.suggestedAmountMinor).toBe(1900);
    expect(result.extractedTrial.suggestedCurrency).toBe("EUR");
  });

  it("avoids false positives on regular homepages and support articles", () => {
    const home = detectCheckoutOrTrialPage(
      {
        url: "https://www.netflix.com/",
        title: "Netflix - Watch TV Shows Online",
        ctaTexts: ["Sign In"],
        bodyTextSample: "Unlimited movies, TV shows, and more.",
        hasPaymentInputs: false,
      },
      BUNDLED_VENDORS_SNAPSHOT.vendors,
      REF_DATE,
    );
    expect(home.isCheckoutOrTrial).toBe(false);

    const blog = detectCheckoutOrTrialPage(
      {
        url: "https://helpx.adobe.com/manage-account/kb/how-free-trial-works.html",
        title: "How a free trial works",
        ctaTexts: ["Learn more"],
        bodyTextSample: "This guide explains how a free trial works in general.",
        hasPaymentInputs: false,
      },
      BUNDLED_VENDORS_SNAPSHOT.vendors,
      REF_DATE,
    );
    expect(blog.isCheckoutOrTrial).toBe(false);
  });

  it("scans DOM safely without ever capturing sensitive input values", () => {
    document.title = "Notion Plus Checkout";
    document.body.innerHTML = `
      <h1>Start your 14-day free trial</h1>
      <form>
        <input autocomplete="cc-number" value="4111111111111111" />
        <button type="submit">Start free trial</button>
      </form>
      <p>Then $10.00/mo billed monthly.</p>
    `;

    const input = scanDocumentForDetection(document, "https://www.notion.so/checkout");
    expect(input.hasPaymentInputs).toBe(true);
    expect(input.ctaTexts).toContain("Start free trial");
    expect(input.bodyTextSample).not.toContain("4111111111111111");

    const detection = detectCheckoutOrTrialPage(
      input,
      BUNDLED_VENDORS_SNAPSHOT.vendors,
      REF_DATE,
    );
    expect(detection.isCheckoutOrTrial).toBe(true);
    expect(detection.vendor?.id).toBe("notion");
  });
});
