import type { VendorPlaybook } from "../types/vendor";

export type VendorMatchType = "checkout_domain" | "website_domain" | "email_domain";

export interface VendorMatchResult {
  vendor: VendorPlaybook;
  matchType: VendorMatchType;
  matchedDomain: string;
}

const MATCH_PRIORITY: Record<VendorMatchType, number> = {
  checkout_domain: 3,
  website_domain: 2,
  email_domain: 1,
};

/**
 * Normalizes a hostname for deterministic domain comparison (lowercase, no trailing dot,
 * strips leading `www.`).
 */
export function normalizeHostname(rawHost: string): string {
  return rawHost
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "")
    .replace(/^www\./, "");
}

/**
 * Extracts an HTTP/HTTPS hostname from a URL string, returning `null` for internal
 * browser schemes (`chrome://`, `about:`, `edge://`, `moz-extension://`, `file://`).
 */
export function extractHostnameFromUrl(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (!parsed.hostname) {
    return null;
  }
  return normalizeHostname(parsed.hostname);
}

function domainMatchesHost(hostname: string, candidateDomain: string): boolean {
  const candidate = normalizeHostname(candidateDomain);
  if (!candidate) {
    return false;
  }
  return hostname === candidate || hostname.endsWith(`.${candidate}`);
}

/**
 * Matches an active page hostname against the local vendor registry cache.
 * Zero browsing history is transmitted; matching runs 100% locally.
 */
export function matchVendorByHostname(
  rawHostname: string,
  vendors: readonly VendorPlaybook[],
): VendorMatchResult | null {
  const hostname = normalizeHostname(rawHostname);
  if (!hostname) {
    return null;
  }

  let best: VendorMatchResult | null = null;
  let bestScore = -1;

  const consider = (
    vendor: VendorPlaybook,
    matchType: VendorMatchType,
    candidate: string,
  ) => {
    const normalizedCandidate = normalizeHostname(candidate);
    if (!domainMatchesHost(hostname, normalizedCandidate)) {
      return;
    }
    const score = MATCH_PRIORITY[matchType] * 1000 + normalizedCandidate.length;
    if (score > bestScore) {
      bestScore = score;
      best = {
        vendor,
        matchType,
        matchedDomain: normalizedCandidate,
      };
    }
  };

  for (const vendor of vendors) {
    for (const domain of vendor.checkout_domains) {
      consider(vendor, "checkout_domain", domain);
    }
    const websiteHost = extractHostnameFromUrl(vendor.website);
    if (websiteHost) {
      consider(vendor, "website_domain", websiteHost);
    }
    for (const domain of vendor.email_domains) {
      consider(vendor, "email_domain", domain);
    }
  }

  return best;
}
