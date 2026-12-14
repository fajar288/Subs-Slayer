#!/usr/bin/env node
/**
 * Read-only, zero-dependency SubsSlayer playbook lookup & YAML validation helper.
 * Safe for standalone use inside `skills/subsslayer` after `npx skills add`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SKILL_ROOT = path.resolve(__dirname, "..");
const BUNDLED_CATALOG_PATH = path.join(SKILL_ROOT, "references", "vendor-catalog.json");
const MAX_YAML_BYTES = 256 * 1024;

const ALLOWED_ROOT_KEYS = new Set([
  "id",
  "name",
  "category",
  "website",
  "billing_descriptors",
  "email_domains",
  "checkout_domains",
  "cancellation",
]);

const ALLOWED_CANCELLATION_KEYS = new Set([
  "difficulty",
  "direct_url",
  "requires_support_contact",
  "dark_patterns",
  "notes",
  "steps",
  "email_template",
]);

const ALLOWED_CATEGORIES = new Set([
  "ai-assistant",
  "cloud-storage",
  "communication",
  "design",
  "developer-tools",
  "ecommerce",
  "education",
  "finance",
  "fitness",
  "gaming",
  "music",
  "news-media",
  "productivity",
  "security",
  "streaming",
  "other",
]);

const ALLOWED_DIFFICULTIES = new Set(["easy", "medium", "hard"]);

const ALLOWED_DARK_PATTERNS = new Set([
  "hidden_cancel_button",
  "retention_discount_maze",
  "requires_phone_or_chat_support",
  "early_termination_fee",
  "forced_pause_instead_of_cancel",
  "no_email_confirmation",
  "app_store_billing_lock",
  "account_deletion_required",
  "cooling_off_delay",
]);

const DESCRIPTOR_PREFIXES = [
  "RECURRING ",
  "AUTOPAY ",
  "PURCHASE ",
  "DEBIT ",
  "CARD ",
  "POS ",
  "PAYPAL *",
  "PP*",
  "SQ *",
  "STRIPE *",
];

function assertSafeLocalPath(rawPath, { allowedExtensions = null, expectDirectory = false } = {}) {
  const trimmed = String(rawPath ?? "").trim();
  if (!trimmed) {
    throw new Error("Path cannot be empty.");
  }
  if (trimmed.includes("\0")) {
    throw new Error("Path contains invalid NUL byte.");
  }
  const normalizedSegments = trimmed.split(/[\\/]+/);
  if (normalizedSegments.includes("..")) {
    throw new Error("Parent directory traversal ('..') is not allowed.");
  }

  const resolved = path.resolve(trimmed);
  const stat = fs.lstatSync(resolved);
  if (stat.isSymbolicLink()) {
    throw new Error("Symbolic links are not permitted.");
  }
  if (expectDirectory) {
    if (!stat.isDirectory()) {
      throw new Error("Target path must be a directory.");
    }
    return resolved;
  }
  if (!stat.isFile()) {
    throw new Error("Target path must be a regular file.");
  }
  if (allowedExtensions) {
    const ext = path.extname(resolved).toLowerCase();
    if (!allowedExtensions.includes(ext)) {
      throw new Error(`Unsupported file extension '${ext}'. Allowed: ${allowedExtensions.join(", ")}`);
    }
  }
  if (stat.size > MAX_YAML_BYTES) {
    throw new Error(`File exceeds maximum allowed size (${MAX_YAML_BYTES} bytes).`);
  }
  return resolved;
}

function unquoteYamlScalar(raw) {
  const s = raw.trim();
  if (s === "null" || s === "~" || s === "") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  if (s === "[]") return [];
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return s
      .slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
      .replace(/\\\\/g, "\\");
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

function stripYamlInlineComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && line[i - 1] !== "\\") inDouble = !inDouble;
    else if (ch === "#" && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

/**
 * Minimal zero-dependency YAML parser tailored to SubsSlayer vendor playbooks
 * (root scalar keys, string lists, block scalars `|`/`>`, and nested `cancellation`).
 */
export function parseVendorPlaybookYaml(content) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const root = {};
  let currentSection = null;
  let currentListTarget = null;
  let blockScalar = null;

  function flushBlockScalar() {
    if (!blockScalar) return;
    const stripped = blockScalar.lines.join("\n").replace(/\n+$/, "");
    const folded = blockScalar.mode === ">" ? stripped.replace(/\n/g, " ") : stripped;
    blockScalar.target[blockScalar.key] =
      blockScalar.chomp === "-" || folded.length === 0 ? folded : `${folded}\n`;
    blockScalar = null;
  }

  for (let idx = 0; idx < lines.length; idx += 1) {
    const rawLine = lines[idx];

    if (blockScalar) {
      if (rawLine.trim() === "") {
        blockScalar.lines.push("");
        continue;
      }
      const indent = rawLine.match(/^\s*/)[0].length;
      if (indent > blockScalar.parentIndent) {
        if (blockScalar.contentIndent === null) {
          blockScalar.contentIndent = indent;
        }
        blockScalar.lines.push(rawLine.slice(Math.min(indent, blockScalar.contentIndent)));
        continue;
      }
      flushBlockScalar();
    }

    const uncommented = stripYamlInlineComment(rawLine);
    if (!uncommented.trim()) continue;

    const indent = uncommented.match(/^\s*/)[0].length;
    const trimmed = uncommented.trim();

    if (trimmed.startsWith("- ")) {
      if (!currentListTarget) {
        throw new Error(`Unexpected list item at line ${idx + 1}`);
      }
      const itemVal = unquoteYamlScalar(trimmed.slice(2));
      currentListTarget.push(itemVal);
      continue;
    }

    const colonIdx = trimmed.indexOf(":");
    if (colonIdx <= 0) {
      throw new Error(`Malformed YAML key-value line at ${idx + 1}: ${trimmed}`);
    }
    const key = trimmed.slice(0, colonIdx).trim();
    const rest = trimmed.slice(colonIdx + 1).trim();

    if (indent === 0) {
      currentSection = null;
      currentListTarget = null;
      if (key === "cancellation" && rest === "") {
        root.cancellation = {};
        currentSection = root.cancellation;
        continue;
      }
      if (rest === "" || rest === "[]") {
        root[key] = [];
        currentListTarget = rest === "[]" ? null : root[key];
      } else if (rest === "|" || rest === "|-" || rest === ">" || rest === ">-") {
        blockScalar = {
          target: root,
          key,
          mode: rest[0],
          chomp: rest[1] ?? "",
          parentIndent: indent,
          contentIndent: null,
          lines: [],
        };
      } else {
        root[key] = unquoteYamlScalar(rest);
      }
    } else if (currentSection) {
      currentListTarget = null;
      if (rest === "" || rest === "[]") {
        currentSection[key] = [];
        currentListTarget = rest === "[]" ? null : currentSection[key];
      } else if (rest === "|" || rest === "|-" || rest === ">" || rest === ">-") {
        blockScalar = {
          target: currentSection,
          key,
          mode: rest[0],
          chomp: rest[1] ?? "",
          parentIndent: indent,
          contentIndent: null,
          lines: [],
        };
      } else {
        currentSection[key] = unquoteYamlScalar(rest);
      }
    } else {
      throw new Error(`Unexpected indentation at line ${idx + 1}`);
    }
  }

  flushBlockScalar();
  return root;
}

function isSafeHttpUrl(raw) {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  try {
    const u = new URL(trimmed);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname.includes(".");
  } catch {
    return false;
  }
}

function isValidDomain(raw) {
  return typeof raw === "string" && /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(raw.trim());
}

export function validateVendorPlaybook(playbook, fileStem = null) {
  const errors = [];
  if (!playbook || typeof playbook !== "object" || Array.isArray(playbook)) {
    return ["Root YAML value must be an object."];
  }

  for (const key of Object.keys(playbook)) {
    if (!ALLOWED_ROOT_KEYS.has(key)) {
      errors.push(`Unknown root property '${key}'.`);
    }
  }

  if (typeof playbook.id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(playbook.id) || playbook.id.length < 2 || playbook.id.length > 80) {
    errors.push("Invalid 'id': must be 2-80 lowercase kebab-case characters.");
  } else if (fileStem && playbook.id !== fileStem) {
    errors.push(`Playbook id '${playbook.id}' must match filename stem '${fileStem}'.`);
  }

  if (typeof playbook.name !== "string" || playbook.name.trim().length < 1 || playbook.name.length > 120) {
    errors.push("Invalid 'name': must be 1-120 characters.");
  }
  if (!ALLOWED_CATEGORIES.has(playbook.category)) {
    errors.push(`Invalid 'category': '${String(playbook.category)}'.`);
  }
  if (!isSafeHttpUrl(playbook.website)) {
    errors.push(`Invalid 'website': must be a valid http(s) URL.`);
  }

  if (!Array.isArray(playbook.billing_descriptors) || playbook.billing_descriptors.length < 1) {
    errors.push("'billing_descriptors' must contain at least 1 entry.");
  } else {
    const seen = new Set();
    for (const d of playbook.billing_descriptors) {
      if (typeof d !== "string" || d.trim().length < 2) {
        errors.push(`Invalid billing_descriptor '${String(d)}' (min 2 chars).`);
      } else if (seen.has(d)) {
        errors.push(`Duplicate billing_descriptor '${d}'.`);
      }
      seen.add(d);
    }
  }

  if (!Array.isArray(playbook.email_domains) || playbook.email_domains.length < 1) {
    errors.push("'email_domains' must contain at least 1 domain.");
  } else {
    const seen = new Set();
    for (const d of playbook.email_domains) {
      if (!isValidDomain(d)) errors.push(`Invalid email_domain '${String(d)}'.`);
      if (seen.has(d)) errors.push(`Duplicate email_domain '${d}'.`);
      seen.add(d);
    }
  }

  if (playbook.checkout_domains !== undefined) {
    if (!Array.isArray(playbook.checkout_domains)) {
      errors.push("'checkout_domains' must be an array.");
    } else {
      const seen = new Set();
      for (const d of playbook.checkout_domains) {
        if (!isValidDomain(d)) errors.push(`Invalid checkout_domain '${String(d)}'.`);
        if (seen.has(d)) errors.push(`Duplicate checkout_domain '${d}'.`);
        seen.add(d);
      }
    }
  }

  const c = playbook.cancellation;
  if (!c || typeof c !== "object" || Array.isArray(c)) {
    errors.push("Missing required 'cancellation' object.");
  } else {
    for (const key of Object.keys(c)) {
      if (!ALLOWED_CANCELLATION_KEYS.has(key)) {
        errors.push(`Unknown cancellation property '${key}'.`);
      }
    }
    if (!ALLOWED_DIFFICULTIES.has(c.difficulty)) {
      errors.push(`Invalid cancellation.difficulty '${String(c.difficulty)}'.`);
    }
    if (typeof c.requires_support_contact !== "boolean") {
      errors.push("'cancellation.requires_support_contact' must be boolean.");
    }
    if (c.direct_url !== undefined && c.direct_url !== null && !isSafeHttpUrl(c.direct_url)) {
      errors.push("Invalid 'cancellation.direct_url': must be http(s) URL or null.");
    }
    if (!Array.isArray(c.steps) || c.steps.length < 1) {
      errors.push("'cancellation.steps' must contain at least 1 step.");
    } else {
      for (const step of c.steps) {
        if (typeof step !== "string" || step.trim().length < 3) {
          errors.push(`Invalid cancellation step '${String(step)}' (min 3 chars).`);
        }
      }
    }
    if (c.dark_patterns !== undefined) {
      if (!Array.isArray(c.dark_patterns)) {
        errors.push("'cancellation.dark_patterns' must be an array.");
      } else {
        const seen = new Set();
        for (const tag of c.dark_patterns) {
          if (!ALLOWED_DARK_PATTERNS.has(tag)) errors.push(`Invalid dark_pattern '${String(tag)}'.`);
          if (seen.has(tag)) errors.push(`Duplicate dark_pattern '${tag}'.`);
          seen.add(tag);
        }
      }
    }
  }

  return errors;
}

export function normalizeDescriptorQuery(rawQuery) {
  let cleaned = String(rawQuery ?? "").trim().toUpperCase();
  for (const prefix of DESCRIPTOR_PREFIXES) {
    if (cleaned.startsWith(prefix)) {
      cleaned = cleaned.slice(prefix.length).trim();
    }
  }
  return cleaned;
}

export function loadPlaybooks({ registryDir = null } = {}) {
  if (registryDir) {
    const safeDir = assertSafeLocalPath(registryDir, { expectDirectory: true });
    const files = fs
      .readdirSync(safeDir)
      .filter((name) => name.endsWith(".yaml") || name.endsWith(".yml"))
      .sort();
    return files.map((file) => {
      const safeFile = assertSafeLocalPath(path.join(safeDir, file), {
        allowedExtensions: [".yaml", ".yml"],
      });
      return parseVendorPlaybookYaml(fs.readFileSync(safeFile, "utf8"));
    });
  }

  const rawCatalog = fs.readFileSync(BUNDLED_CATALOG_PATH, "utf8");
  const parsed = JSON.parse(rawCatalog);
  return Array.isArray(parsed.vendors) ? parsed.vendors : [];
}

export function searchPlaybooks(playbooks, { query, id, category, difficulty, darkPattern } = {}) {
  if (id) {
    const needle = id.trim().toLowerCase();
    return playbooks.filter((p) => p.id.toLowerCase() === needle);
  }

  let results = playbooks;
  if (category) {
    const cat = category.trim().toLowerCase();
    results = results.filter((p) => p.category.toLowerCase() === cat);
  }
  if (difficulty) {
    const diff = difficulty.trim().toLowerCase();
    results = results.filter((p) => p.cancellation?.difficulty?.toLowerCase() === diff);
  }
  if (darkPattern) {
    const dp = darkPattern.trim().toLowerCase();
    results = results.filter((p) =>
      (p.cancellation?.dark_patterns ?? []).some((tag) => tag.toLowerCase() === dp),
    );
  }
  if (query) {
    const rawLower = query.trim().toLowerCase();
    const cleanedUpper = normalizeDescriptorQuery(query);
    const cleanedLower = cleanedUpper.toLowerCase();

    const scored = [];
    for (const p of results) {
      let score = 0;
      const descriptors = (p.billing_descriptors ?? []).map((d) => d.toLowerCase());
      const domains = [...(p.email_domains ?? []), ...(p.checkout_domains ?? [])].map((d) =>
        d.toLowerCase(),
      );

      if (p.id.toLowerCase() === rawLower || p.name.toLowerCase() === rawLower) score += 100;
      if (descriptors.some((d) => cleanedLower.startsWith(d) || rawLower.startsWith(d))) score += 90;
      if (descriptors.some((d) => d.includes(cleanedLower) || cleanedLower.includes(d))) score += 70;
      if (domains.some((d) => rawLower.includes(d) || d.includes(rawLower))) score += 65;
      if (p.id.toLowerCase().includes(rawLower) || p.name.toLowerCase().includes(rawLower)) {
        score += 50;
      }
      if (cleanedLower && p.name.toLowerCase().includes(cleanedLower)) score += 45;
      if (p.category.toLowerCase().includes(rawLower)) score += 20;

      if (score > 0) scored.push({ playbook: p, score });
    }
    scored.sort((a, b) => b.score - a.score || a.playbook.name.localeCompare(b.playbook.name));
    results = scored.map((entry) => entry.playbook);
  }

  return results;
}

function formatPlaybookText(p) {
  const c = p.cancellation ?? {};
  const patterns = (c.dark_patterns ?? []).length > 0 ? c.dark_patterns.join(", ") : "none";
  const lines = [
    `[${p.id}] ${p.name} (${p.category})`,
    `  Difficulty: ${c.difficulty ?? "unknown"} | Support required: ${Boolean(c.requires_support_contact)}`,
    `  Direct URL: ${c.direct_url ?? "N/A"}`,
    `  Dark Patterns: ${patterns}`,
    `  Descriptors: ${(p.billing_descriptors ?? []).join(", ")}`,
  ];
  if (c.notes) lines.push(`  Notes: ${c.notes}`);
  if (Array.isArray(c.steps) && c.steps.length > 0) {
    lines.push("  Steps:");
    c.steps.forEach((step, idx) => lines.push(`    ${idx + 1}. ${step}`));
  }
  if (c.email_template) {
    lines.push("  Email Template:");
    for (const row of String(c.email_template).split("\n")) {
      lines.push(`    ${row}`);
    }
  }
  return lines.join("\n");
}

function parseCliArgs(argv) {
  const opts = { json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") opts.json = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--query") opts.query = argv[++i];
    else if (arg === "--id") opts.id = argv[++i];
    else if (arg === "--category") opts.category = argv[++i];
    else if (arg === "--difficulty") opts.difficulty = argv[++i];
    else if (arg === "--dark-pattern") opts.darkPattern = argv[++i];
    else if (arg === "--registry-dir") opts.registryDir = argv[++i];
    else if (arg === "--validate-file") opts.validateFile = argv[++i];
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      "Usage: lookup-playbook.mjs [--query <text> | --id <slug> | --category <cat> | --difficulty <easy|medium|hard> | --dark-pattern <tag> | --validate-file <path.yaml>] [--registry-dir <dir>] [--json]",
    );
    return;
  }

  if (opts.validateFile) {
    const safePath = assertSafeLocalPath(opts.validateFile, {
      allowedExtensions: [".yaml", ".yml"],
    });
    const raw = fs.readFileSync(safePath, "utf8");
    const stem = path.basename(safePath).replace(/\.(yaml|yml)$/i, "");
    const parsed = parseVendorPlaybookYaml(raw);
    const errors = validateVendorPlaybook(parsed, stem);
    if (opts.json) {
      console.log(JSON.stringify({ valid: errors.length === 0, file: safePath, id: parsed.id ?? null, errors }, null, 2));
    } else if (errors.length === 0) {
      console.log(`VALID: ${path.basename(safePath)} (id: ${parsed.id})`);
    } else {
      console.error(`INVALID: ${path.basename(safePath)}`);
      for (const err of errors) console.error(`  - ${err}`);
    }
    if (errors.length > 0) process.exit(1);
    return;
  }

  const playbooks = loadPlaybooks({ registryDir: opts.registryDir ?? null });
  const matches = searchPlaybooks(playbooks, opts);
  if (opts.json) {
    console.log(JSON.stringify({ count: matches.length, playbooks: matches }, null, 2));
  } else if (matches.length === 0) {
    console.log("No matching vendor playbooks found.");
  } else {
    console.log(matches.map(formatPlaybookText).join("\n\n"));
  }
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectEntry) {
  try {
    main();
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
