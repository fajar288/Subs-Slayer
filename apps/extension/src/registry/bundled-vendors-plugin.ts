import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { Plugin } from "vite";
import { parse as parseYaml } from "yaml";
import type { VendorPlaybook } from "../types/vendor";

const VIRTUAL_ID = "virtual:subsslayer-vendors";
const RESOLVED_VIRTUAL_ID = "\0" + VIRTUAL_ID;

/**
 * Normalizes a parsed YAML document into a strict VendorPlaybook shape matching
 * `crates/subsslayer-core/src/domain/playbook.rs`.
 */
function normalizePlaybook(raw: Record<string, unknown>, fileName: string): VendorPlaybook {
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const category = typeof raw.category === "string" ? raw.category.trim() : "";
  const website = typeof raw.website === "string" ? raw.website.trim() : "";
  const cancellation =
    raw.cancellation && typeof raw.cancellation === "object"
      ? (raw.cancellation as Record<string, unknown>)
      : null;

  if (!id || !name || !category || !website || !cancellation) {
    throw new Error(`Invalid vendor YAML in ${fileName}: missing required fields`);
  }

  return {
    id,
    name,
    category: category as VendorPlaybook["category"],
    website,
    billing_descriptors: Array.isArray(raw.billing_descriptors)
      ? raw.billing_descriptors.map(String)
      : [],
    email_domains: Array.isArray(raw.email_domains) ? raw.email_domains.map(String) : [],
    checkout_domains: Array.isArray(raw.checkout_domains)
      ? raw.checkout_domains.map(String)
      : [],
    cancellation: {
      difficulty: (cancellation.difficulty as VendorPlaybook["cancellation"]["difficulty"]) ?? "medium",
      direct_url: typeof cancellation.direct_url === "string" ? cancellation.direct_url : null,
      requires_support_contact: Boolean(cancellation.requires_support_contact),
      dark_patterns: Array.isArray(cancellation.dark_patterns)
        ? (cancellation.dark_patterns.map(String) as VendorPlaybook["cancellation"]["dark_patterns"])
        : [],
      notes: typeof cancellation.notes === "string" ? cancellation.notes : null,
      steps: Array.isArray(cancellation.steps) ? cancellation.steps.map(String) : [],
      email_template:
        typeof cancellation.email_template === "string" ? cancellation.email_template : null,
    },
  };
}

export function loadVendorsFromRegistryDir(vendorsDir: string): {
  vendors: VendorPlaybook[];
  fingerprint: string;
} {
  if (!fs.existsSync(vendorsDir)) {
    return { vendors: [], fingerprint: "empty" };
  }

  const files = fs
    .readdirSync(vendorsDir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort((a, b) => a.localeCompare(b));

  const hash = crypto.createHash("sha256");
  const vendors: VendorPlaybook[] = [];

  for (const file of files) {
    const fullPath = path.join(vendorsDir, file);
    const content = fs.readFileSync(fullPath, "utf8");
    hash.update(file);
    hash.update(content);
    const parsed = parseYaml(content) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") {
      throw new Error(`Invalid YAML object in ${file}`);
    }
    vendors.push(normalizePlaybook(parsed, file));
  }

  return {
    vendors,
    fingerprint: hash.digest("hex").slice(0, 16),
  };
}

/**
 * Vite plugin that compiles `../../registry/vendors/*.yaml` at build time into
 * `virtual:subsslayer-vendors` so the extension ships with an offline vendor snapshot
 * without duplicating YAML files.
 */
export function bundledVendorsPlugin(extensionRootDir: string): Plugin {
  const vendorsDir = path.resolve(extensionRootDir, "../../registry/vendors");

  return {
    name: "subsslayer-bundled-vendors",
    resolveId(id) {
      if (id === VIRTUAL_ID) {
        return RESOLVED_VIRTUAL_ID;
      }
      return null;
    },
    load(id) {
      if (id !== RESOLVED_VIRTUAL_ID) {
        return null;
      }
      const snapshot = loadVendorsFromRegistryDir(vendorsDir);
      return `export const BUNDLED_VENDORS_SNAPSHOT = ${JSON.stringify(snapshot)};`;
    },
  };
}
