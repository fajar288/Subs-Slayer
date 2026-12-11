import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import YAML from "yaml";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const schemaPath = path.join(repoRoot, "registry", "schemas", "vendor.schema.json");
const vendorsDir = path.join(repoRoot, "registry", "vendors");

const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
const ajv = new Ajv2020({ allErrors: true, strict: false });
const validate = ajv.compile(schema);

const files = fs
  .readdirSync(vendorsDir)
  .filter((name) => name.endsWith(".yaml") || name.endsWith(".yml"))
  .sort();

if (files.length === 0) {
  console.error("No vendor playbook YAML files found in registry/vendors.");
  process.exit(1);
}

const seenIds = new Set();
let failed = 0;

for (const file of files) {
  const fullPath = path.join(vendorsDir, file);
  const raw = fs.readFileSync(fullPath, "utf8");
  let parsed;
  try {
    parsed = YAML.parse(raw);
  } catch (err) {
    console.error(`FAIL ${file}: invalid YAML (${err instanceof Error ? err.message : String(err)})`);
    failed += 1;
    continue;
  }

  const valid = validate(parsed);
  if (!valid) {
    console.error(`FAIL ${file}: schema validation errors:`);
    for (const error of validate.errors ?? []) {
      console.error(`  - ${error.instancePath || "/"} ${error.message}`);
    }
    failed += 1;
    continue;
  }

  const stem = file.replace(/\.(yaml|yml)$/i, "");
  if (parsed.id !== stem) {
    console.error(`FAIL ${file}: id "${parsed.id}" must match filename stem "${stem}"`);
    failed += 1;
    continue;
  }

  if (seenIds.has(parsed.id)) {
    console.error(`FAIL ${file}: duplicate vendor id "${parsed.id}"`);
    failed += 1;
    continue;
  }
  seenIds.add(parsed.id);
}

if (failed > 0) {
  console.error(`\nPlaybook validation failed (${failed} of ${files.length} files invalid).`);
  process.exit(1);
}

console.log(`Validated ${files.length} vendor playbooks against registry/schemas/vendor.schema.json.`);
