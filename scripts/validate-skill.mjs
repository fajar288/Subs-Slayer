import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import {
  loadPlaybooks,
  parseVendorPlaybookYaml,
  searchPlaybooks,
  validateVendorPlaybook,
} from "../skills/subsslayer/scripts/lookup-playbook.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const skillDir = path.join(repoRoot, "skills", "subsslayer");
const skillMdPath = path.join(skillDir, "SKILL.md");
const catalogPath = path.join(skillDir, "references", "vendor-catalog.json");
const vendorsDir = path.join(repoRoot, "registry", "vendors");

// 1. Validate SKILL.md frontmatter according to open Agent Skills spec
const skillRaw = fs.readFileSync(skillMdPath, "utf8");
const fmMatch = skillRaw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
assert.ok(fmMatch, "skills/subsslayer/SKILL.md must begin with YAML frontmatter");
const frontmatter = YAML.parse(fmMatch[1]);
assert.equal(frontmatter.name, "subsslayer", "SKILL.md frontmatter name must match folder name 'subsslayer'");
assert.match(frontmatter.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, "SKILL.md name must be lowercase kebab-case");
assert.equal(typeof frontmatter.description, "string", "SKILL.md description must be a string");
assert.ok(
  frontmatter.description.trim().length >= 30 && frontmatter.description.length <= 1024,
  "SKILL.md description must be 30-1024 chars",
);

// 2. Verify required reference files exist
for (const rel of [
  "references/vendor-schema.md",
  "references/playbook-lookup.md",
  "references/vendor-catalog.json",
  "scripts/lookup-playbook.mjs",
]) {
  assert.ok(fs.existsSync(path.join(skillDir, rel)), `Missing skill file: ${rel}`);
}

// 3. Verify vendor-catalog.json matches registry/vendors/*.yaml exactly
const yamlFiles = fs
  .readdirSync(vendorsDir)
  .filter((name) => name.endsWith(".yaml") || name.endsWith(".yml"))
  .sort();
const canonicalVendors = yamlFiles.map((file) =>
  YAML.parse(fs.readFileSync(path.join(vendorsDir, file), "utf8")),
);
const bundledCatalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
assert.equal(bundledCatalog.count, canonicalVendors.length, "vendor-catalog.json count mismatch");
assert.deepEqual(
  bundledCatalog.vendors,
  canonicalVendors,
  "vendor-catalog.json must stay synced with registry/vendors/*.yaml (run generator)",
);

// 4. Verify zero-dependency YAML parser + validator against all 38 YAML files
for (const file of yamlFiles) {
  const stem = file.replace(/\.(yaml|yml)$/i, "");
  const raw = fs.readFileSync(path.join(vendorsDir, file), "utf8");
  const parsedZeroDep = parseVendorPlaybookYaml(raw);
  const canonical = YAML.parse(raw);
  assert.deepEqual(parsedZeroDep, canonical, `Zero-dep YAML parser diverged on ${file}`);
  const errs = validateVendorPlaybook(parsedZeroDep, stem);
  assert.deepEqual(errs, [], `Playbook validation errors in ${file}: ${errs.join("; ")}`);
}

// 5. Verify descriptor lookup queries & repository YAML loading
const bundledPlaybooks = loadPlaybooks();
const repoPlaybooks = loadPlaybooks({ registryDir: vendorsDir });
assert.equal(bundledPlaybooks.length, repoPlaybooks.length);

const adobeMatches = searchPlaybooks(bundledPlaybooks, { query: "RECURRING ADOBE *800-833" });
assert.equal(adobeMatches[0]?.id, "adobe-creative-cloud");

const hardMatches = searchPlaybooks(bundledPlaybooks, { difficulty: "hard" });
assert.ok(hardMatches.some((p) => p.id === "nytimes"));

const etfMatches = searchPlaybooks(bundledPlaybooks, { darkPattern: "early_termination_fee" });
assert.ok(etfMatches.some((p) => p.id === "adobe-creative-cloud"));

// 6. Verify path-safety guardrails refuse parent traversal and non-YAML files
assert.throws(
  () => loadPlaybooks({ registryDir: "registry/vendors/../vendors" }),
  /traversal/i,
);
assert.ok(
  validateVendorPlaybook(
    { id: "bad", name: "Bad", category: "unknown", website: "javascript:alert(1)" },
    "other",
  ).length > 0,
  "Invalid playbook should return validation errors",
);

console.log(
  `Validated skills/subsslayer (${bundledPlaybooks.length} bundled playbooks, zero-dep parser parity, and safety checks).`,
);
