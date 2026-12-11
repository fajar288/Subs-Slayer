import type { PageDetectionInput } from "./trial-detector";

const MAX_HEADINGS_CHARS = 1200;
const MAX_BODY_CHARS = 5000;
const MAX_CTA_ITEMS = 40;

const PAYMENT_IFRAME_SELECTOR =
  'iframe[src*="stripe.com"], iframe[src*="braintree"], iframe[src*="adyen"], iframe[src*="paddle"], iframe[name*="card"], iframe[title*="card" i]';

const PAYMENT_INPUT_SELECTOR =
  'input[autocomplete*="cc-"], input[name*="cardnumber" i], input[name*="card_number" i], input[name*="cvv" i], input[name*="cvc" i], input[data-stripe]';

/**
 * Extracts a bounded, non-invasive snapshot of the current DOM for local checkout and
 * free-trial detection. Never captures credit-card or form input values.
 */
export function scanDocumentForDetection(doc: Document, url: string): PageDetectionInput {
  const headings: string[] = [];
  for (const el of Array.from(doc.querySelectorAll("h1, h2, h3"))) {
    const text = el.textContent?.trim();
    if (text) {
      headings.push(text);
    }
    if (headings.join(" ").length >= MAX_HEADINGS_CHARS) {
      break;
    }
  }

  const ctaSet = new Set<string>();
  const ctaElements = doc.querySelectorAll(
    'button, a[role="button"], input[type="submit"], input[type="button"], [data-testid*="checkout" i], [data-testid*="trial" i]',
  );
  for (const el of Array.from(ctaElements)) {
    if (ctaSet.size >= MAX_CTA_ITEMS) {
      break;
    }
    const raw =
      el instanceof HTMLInputElement
        ? el.value.trim()
        : el.textContent?.replace(/\s+/g, " ").trim() ?? "";
    if (raw.length >= 2 && raw.length <= 80) {
      ctaSet.add(raw);
    }
  }

  const hasPaymentInputs = Boolean(
    doc.querySelector(PAYMENT_INPUT_SELECTOR) || doc.querySelector(PAYMENT_IFRAME_SELECTOR),
  );

  const bodyRaw = doc.body?.innerText ?? doc.body?.textContent ?? "";
  const bodyTextSample = bodyRaw.replace(/\s+/g, " ").trim().slice(0, MAX_BODY_CHARS);

  return {
    url,
    title: doc.title?.trim() ?? "",
    headingsText: headings.join(" | ").slice(0, MAX_HEADINGS_CHARS),
    ctaTexts: Array.from(ctaSet),
    bodyTextSample,
    hasPaymentInputs,
  };
}
