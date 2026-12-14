import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  CHECKSUM_FILENAME,
  defaultCacheDir,
  ensureBinary,
  findLocalRepoBinary,
  isAllowedDownloadUrl,
  parseSha256Sums,
  resolveTarget,
  runCli,
  validateArchiveEntries,
  verifySha256,
} from "../src/index.mjs";

test("resolveTarget maps supported platforms and rejects unsupported targets", () => {
  assert.equal(resolveTarget("win32", "x64").archiveName, "subsslayer-mcp-win32-x64.zip");
  assert.equal(resolveTarget("darwin", "arm64").archiveName, "subsslayer-mcp-darwin-arm64.tar.gz");
  assert.equal(resolveTarget("darwin", "x64").archiveName, "subsslayer-mcp-darwin-x64.tar.gz");
  assert.equal(resolveTarget("linux", "x64").archiveName, "subsslayer-mcp-linux-x64.tar.gz");
  assert.throws(() => resolveTarget("freebsd", "x64"), /Unsupported platform/);
});

test("parseSha256Sums and verifySha256 validate digests strictly", () => {
  const payload = Buffer.from("subsslayer-binary-bytes");
  const digest = crypto.createHash("sha256").update(payload).digest("hex");
  const sums = parseSha256Sums(
    `${digest}  subsslayer-mcp-linux-x64.tar.gz\n` +
      "0".repeat(64) +
      " *subsslayer-mcp-win32-x64.zip\n"
  );
  assert.equal(sums.get("subsslayer-mcp-linux-x64.tar.gz"), digest);
  assert.equal(verifySha256(payload, digest), true);
  assert.equal(verifySha256(payload, "f".repeat(64)), false);
  assert.equal(verifySha256(payload, "not-hex"), false);
});

test("isAllowedDownloadUrl and validateArchiveEntries block unsafe URLs and traversal", () => {
  assert.equal(isAllowedDownloadUrl("https://github.com/fajar288/Subs-Slayer/releases"), true);
  assert.equal(isAllowedDownloadUrl("http://github.com/evil.zip", false), false);
  assert.equal(isAllowedDownloadUrl("http://127.0.0.1:8080/a.tar.gz", true), true);
  assert.equal(isAllowedDownloadUrl("http://evil.example/a.tar.gz", true), false);

  assert.doesNotThrow(() => validateArchiveEntries(["subsslayer-mcp", "registry/vendors/netflix.yaml"]));
  assert.throws(() => validateArchiveEntries(["../evil"]), /unsafe archive entry/);
  assert.throws(() => validateArchiveEntries(["/etc/passwd"]), /unsafe archive entry/);
  assert.throws(() => validateArchiveEntries(["C:\\Windows\\evil.exe"]), /unsafe archive entry/);
});

test("defaultCacheDir and findLocalRepoBinary resolve expected paths", () => {
  const winDir = defaultCacheDir({
    version: "0.1.0",
    targetId: "win32-x64",
    env: { LOCALAPPDATA: "C:\\Users\\Test\\AppData\\Local" },
    platform: "win32",
    homeDir: "C:\\Users\\Test",
  });
  assert.equal(winDir, path.join("C:\\Users\\Test\\AppData\\Local", "subsslayer-mcp", "v0.1.0", "win32-x64"));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "subsslayer-repo-"));
  try {
    const binPath = path.join(tmp, "target", "release", "subsslayer-mcp");
    fs.mkdirSync(path.dirname(binPath), { recursive: true });
    fs.writeFileSync(binPath, "bin");
    const nested = path.join(tmp, "packages", "mcp-wrapper");
    fs.mkdirSync(nested, { recursive: true });
    assert.equal(findLocalRepoBinary(nested, "subsslayer-mcp"), binPath);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("ensureBinary downloads, verifies SHA-256, caches archive, and rejects tampered payload", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "subsslayer-dl-"));
  const target = resolveTarget(process.platform, process.arch);

  try {
    // Create a genuine tiny archive containing a mock executable for the current host OS.
    const stageDir = path.join(tmp, "stage");
    fs.mkdirSync(path.join(stageDir, "registry", "vendors"), { recursive: true });
    const mockBinPath = path.join(stageDir, target.binaryName);
    fs.writeFileSync(mockBinPath, "mock-binary-content");
    fs.writeFileSync(path.join(stageDir, "registry", "vendors", "netflix.yaml"), "id: netflix\n");

    const archivePath = path.join(tmp, target.archiveName);
    if (target.format === "zip") {
      execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Compress-Archive -Path (Join-Path $env:STAGE '*') -DestinationPath $env:OUT -Force",
        ],
        { env: { ...process.env, STAGE: stageDir, OUT: archivePath } }
      );
    } else {
      execFileSync("tar", ["-czf", archivePath, "-C", stageDir, "."]);
    }

    const archiveBytes = fs.readFileSync(archivePath);
    const validSha = crypto.createHash("sha256").update(archiveBytes).digest("hex");
    let serveTampered = false;

    const server = http.createServer((req, res) => {
      if (req.url === `/${CHECKSUM_FILENAME}`) {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end(`${validSha}  ${target.archiveName}\n`);
        return;
      }
      if (req.url === `/${target.archiveName}`) {
        res.writeHead(200, { "Content-Type": "application/octet-stream" });
        res.end(serveTampered ? Buffer.from("tampered-bytes") : archiveBytes);
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const cacheRoot = path.join(tmp, "cache");
      const baseEnv = {
        ...process.env,
        SUBSSLAYER_MCP_BIN: "",
        SUBSSLAYER_MCP_IGNORE_REPO: "1",
        SUBSSLAYER_MCP_CACHE_DIR: cacheRoot,
        SUBSSLAYER_MCP_BASE_URL: baseUrl,
      };

      // 1. Tampered archive must fail SHA-256 check
      serveTampered = true;
      await assert.rejects(
        () => ensureBinary({ env: baseEnv, cwd: tmp, version: "0.1.0", log: () => {} }),
        /SHA-256 verification failed/
      );

      // 2. Valid archive succeeds, extracts binary + playbooks, then reuses cache
      serveTampered = false;
      const first = await ensureBinary({ env: baseEnv, cwd: tmp, version: "0.1.0", log: () => {} });
      assert.equal(first.source, "downloaded");
      assert.equal(fs.existsSync(first.binaryPath), true);

      const second = await ensureBinary({ env: baseEnv, cwd: tmp, version: "0.1.0", log: () => {} });
      assert.equal(second.source, "cache");
      assert.equal(second.binaryPath, first.binaryPath);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("runCli executes local workspace subsslayer-mcp binary with --version cleanly", async () => {
  const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
  const target = resolveTarget(process.platform, process.arch);
  const repoBin = findLocalRepoBinary(repoRoot, target.binaryName);
  if (!repoBin) {
    // Skip if Rust binary hasn't been compiled yet on a clean JS-only CI runner.
    return;
  }

  const exitCode = await runCli(["--version"], {
    env: { ...process.env, SUBSSLAYER_MCP_BIN: repoBin },
  });
  assert.equal(exitCode, 0);
});
