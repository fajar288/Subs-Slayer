import { describe, expect, it } from "vitest";
import { BUNDLED_VENDORS_SNAPSHOT } from "virtual:subsslayer-vendors";
import {
  getCachedVendors,
  initVendorCache,
  syncVendorsFromBridge,
} from "../src/registry/vendor-cache";
import {
  extractHostnameFromUrl,
  matchVendorByHostname,
  normalizeHostname,
} from "../src/registry/vendor-matcher";
import { createMemoryStorage } from "../src/types/storage";
import type { VendorPlaybook } from "../src/types/vendor";

describe("bundled vendor registry & local cache", () => {
  it("bundles real YAML playbooks from registry/vendors without duplication", () => {
    expect(BUNDLED_VENDORS_SNAPSHOT.vendors.length).toBeGreaterThanOrEqual(30);
    const ids = new Set(BUNDLED_VENDORS_SNAPSHOT.vendors.map((v) => v.id));
    expect(ids.has("adobe-creative-cloud")).toBe(true);
    expect(ids.has("netflix")).toBe(true);
    expect(ids.has("spotify")).toBe(true);
    expect(ids.has("openai-chatgpt")).toBe(true);
    expect(ids.has("anthropic-claude")).toBe(true);
  });

  it("seeds storage on init and syncs from local bridge without touching history", async () => {
    const storage = createMemoryStorage();
    const initial = await initVendorCache(storage, "2026-12-11T00:00:00.000Z");

    expect(initial.source).toBe("bundled");
    expect(initial.vendors.length).toBe(BUNDLED_VENDORS_SNAPSHOT.vendors.length);

    const customVendor: VendorPlaybook = {
      id: "acme-cloud",
      name: "Acme Cloud",
      category: "cloud-storage",
      website: "https://acmecloud.example",
      billing_descriptors: ["ACME*CLOUD"],
      email_domains: ["acmecloud.example"],
      checkout_domains: ["pay.acmecloud.example"],
      cancellation: {
        difficulty: "hard",
        direct_url: "https://pay.acmecloud.example/cancel",
        requires_support_contact: true,
        dark_patterns: ["requires_phone_or_chat_support"],
        notes: "Requires chat",
        steps: ["Open live chat and request cancellation."],
        email_template: null,
      },
    };

    const synced = await syncVendorsFromBridge(
      storage,
      {
        fetchPlaybooks: async () => [...BUNDLED_VENDORS_SNAPSHOT.vendors, customVendor],
      },
      "2026-12-11T01:00:00.000Z",
    );

    expect(synced.source).toBe("bridge");
    expect(synced.vendors.some((v) => v.id === "acme-cloud")).toBe(true);

    // Subsequent init should preserve bridge-synced cache instead of overwriting with bundled.
    const afterInit = await initVendorCache(storage);
    expect(afterInit.source).toBe("bridge");
    expect((await getCachedVendors(storage)).vendors.length).toBe(synced.vendors.length);
  });

  it("matches hostnames safely without substring false positives", () => {
    const vendors = BUNDLED_VENDORS_SNAPSHOT.vendors;

    expect(normalizeHostname("WWW.Account.Adobe.COM.")).toBe("account.adobe.com");
    expect(extractHostnameFromUrl("chrome://extensions")).toBeNull();
    expect(extractHostnameFromUrl("about:blank")).toBeNull();
    expect(extractHostnameFromUrl("https://www.netflix.com/signup")).toBe("netflix.com");

    const adobeCheckout = matchVendorByHostname("account.adobe.com", vendors);
    expect(adobeCheckout?.vendor.id).toBe("adobe-creative-cloud");
    expect(adobeCheckout?.matchType).toBe("checkout_domain");

    const adobeSubdomain = matchVendorByHostname("pay.account.adobe.com", vendors);
    expect(adobeSubdomain?.vendor.id).toBe("adobe-creative-cloud");

    // Must not match unrelated lookalike domain ending in adobe.com without a dot boundary.
    expect(matchVendorByHostname("notadobe.com", vendors)).toBeNull();
    expect(matchVendorByHostname("fake-netflix.org", vendors)).toBeNull();
  });
});
