import crypto from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_JSON_PATH = path.resolve(__dirname, "..", "package.json");

export const DEFAULT_GITHUB_REPO = "fajar288/Subs-Slayer";
export const CHECKSUM_FILENAME = "subsslayer-mcp-SHA256SUMS.txt";
const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;
const MAX_REDIRECTS = 5;

const TARGETS = new Map([
  [
    "win32-x64",
    {
      id: "win32-x64",
      rustTarget: "x86_64-pc-windows-msvc",
      binaryName: "subsslayer-mcp.exe",
      archiveName: "subsslayer-mcp-win32-x64.zip",
      format: "zip",
    },
  ],
  [
    "darwin-arm64",
    {
      id: "darwin-arm64",
      rustTarget: "aarch64-apple-darwin",
      binaryName: "subsslayer-mcp",
      archiveName: "subsslayer-mcp-darwin-arm64.tar.gz",
      format: "tar.gz",
    },
  ],
  [
    "darwin-x64",
    {
      id: "darwin-x64",
      rustTarget: "x86_64-apple-darwin",
      binaryName: "subsslayer-mcp",
      archiveName: "subsslayer-mcp-darwin-x64.tar.gz",
      format: "tar.gz",
    },
  ],
  [
    "linux-x64",
    {
      id: "linux-x64",
      rustTarget: "x86_64-unknown-linux-gnu",
      binaryName: "subsslayer-mcp",
      archiveName: "subsslayer-mcp-linux-x64.tar.gz",
      format: "tar.gz",
    },
  ],
]);

export function readPackageVersion() {
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, "utf8"));
  return String(pkg.version || "0.1.0");
}

export function resolveTarget(platform = process.platform, arch = process.arch) {
  const key = `${platform}-${arch}`;
  const target = TARGETS.get(key);
  if (!target) {
    throw new Error(
      `Unsupported platform '${key}'. Prebuilt subsslayer-mcp binaries support: ${Array.from(TARGETS.keys()).join(", ")}. You can build from source with 'cargo build --release -p subsslayer-mcp' and set SUBSSLAYER_MCP_BIN.`
    );
  }
  return target;
}

export function defaultCacheDir({
  version = readPackageVersion(),
  targetId,
  env = process.env,
  platform = process.platform,
  homeDir = os.homedir(),
}) {
  if (env.SUBSSLAYER_MCP_CACHE_DIR && env.SUBSSLAYER_MCP_CACHE_DIR.trim() !== "") {
    return path.join(env.SUBSSLAYER_MCP_CACHE_DIR.trim(), `v${version}`, targetId);
  }

  if (platform === "win32") {
    const localAppData =
      env.LOCALAPPDATA && env.LOCALAPPDATA.trim() !== ""
        ? env.LOCALAPPDATA.trim()
        : path.join(homeDir, "AppData", "Local");
    return path.join(localAppData, "subsslayer-mcp", `v${version}`, targetId);
  }

  const xdgCache =
    env.XDG_CACHE_HOME && env.XDG_CACHE_HOME.trim() !== ""
      ? env.XDG_CACHE_HOME.trim()
      : path.join(homeDir, ".cache");
  return path.join(xdgCache, "subsslayer-mcp", `v${version}`, targetId);
}

export function findLocalRepoBinary(startDir, binaryName) {
  let cursor = path.resolve(startDir);
  for (let depth = 0; depth < 5; depth += 1) {
    for (const profile of ["release", "debug"]) {
      const candidate = path.join(cursor, "target", profile, binaryName);
      if (isRegularFile(candidate)) {
        return candidate;
      }
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      break;
    }
    cursor = parent;
  }
  return null;
}

function isRegularFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function parseSha256Sums(content) {
  const map = new Map();
  for (const rawLine of String(content).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line);
    if (match) {
      const digest = match[1].toLowerCase();
      const fileName = path.posix.basename(match[2].trim().replaceAll("\\", "/"));
      map.set(fileName, digest);
    }
  }
  return map;
}

export function verifySha256(buffer, expectedHex) {
  if (!/^[a-fA-F0-9]{64}$/.test(expectedHex)) {
    return false;
  }
  const actualHex = crypto.createHash("sha256").update(buffer).digest("hex");
  const actualBuf = Buffer.from(actualHex, "hex");
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), "hex");
  return (
    actualBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(actualBuf, expectedBuf)
  );
}

export function isAllowedDownloadUrl(rawUrl, allowLocalHttp = false) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol === "https:") {
    return true;
  }
  if (
    allowLocalHttp &&
    parsed.protocol === "http:" &&
    (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "::1")
  ) {
    return true;
  }
  return false;
}

export function validateArchiveEntries(entries) {
  for (const rawEntry of entries) {
    const entry = rawEntry.trim();
    if (!entry) {
      continue;
    }
    const normalized = entry.replaceAll("\\", "/");
    if (
      normalized.startsWith("/") ||
      /^[a-zA-Z]:/.test(normalized) ||
      normalized.split("/").includes("..")
    ) {
      throw new Error(`Refusing unsafe archive entry path: '${entry}'`);
    }
  }
}

function listAndExtractArchive(archivePath, format, destDir, platform = process.platform) {
  if (format === "tar.gz") {
    const listing = execFileSync("tar", ["-tzf", archivePath], { encoding: "utf8" });
    validateArchiveEntries(listing.split(/\r?\n/));
    execFileSync("tar", ["-xzf", archivePath, "-C", destDir]);
    return;
  }

  if (format === "zip") {
    if (platform === "win32") {
      try {
        const listing = execFileSync("tar", ["-tf", archivePath], { encoding: "utf8" });
        validateArchiveEntries(listing.split(/\r?\n/));
        execFileSync("tar", ["-xf", archivePath, "-C", destDir]);
        return;
      } catch (err) {
        if (err && typeof err.message === "string" && err.message.includes("Refusing unsafe archive")) {
          throw err;
        }
        // Fallback to PowerShell Expand-Archive if Windows bsdtar fails on this zip.
        const psScript = [
          "Add-Type -AssemblyName System.IO.Compression.FileSystem;",
          "$z = [System.IO.Compression.ZipFile]::OpenRead($env:SUBSSLAYER_ZIP);",
          "try { $z.Entries | ForEach-Object { $_.FullName } } finally { $z.Dispose() }",
        ].join(" ");
        const listing = execFileSync(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", psScript],
          {
            encoding: "utf8",
            env: { ...process.env, SUBSSLAYER_ZIP: archivePath },
          }
        );
        validateArchiveEntries(listing.split(/\r?\n/));
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Expand-Archive -LiteralPath $env:SUBSSLAYER_ZIP -DestinationPath $env:SUBSSLAYER_DEST -Force",
          ],
          {
            env: { ...process.env, SUBSSLAYER_ZIP: archivePath, SUBSSLAYER_DEST: destDir },
          }
        );
        return;
      }
    }

    const listing = execFileSync("unzip", ["-Z1", archivePath], { encoding: "utf8" });
    validateArchiveEntries(listing.split(/\r?\n/));
    execFileSync("unzip", ["-oq", archivePath, "-d", destDir]);
    return;
  }

  throw new Error(`Unsupported archive format '${format}'`);
}

function downloadBuffer(urlStr, allowLocalHttp, redirectsRemaining = MAX_REDIRECTS) {
  if (!isAllowedDownloadUrl(urlStr, allowLocalHttp)) {
    return Promise.reject(
      new Error(`Blocked non-HTTPS download URL: ${urlStr}`)
    );
  }

  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const client = parsed.protocol === "https:" ? https : http;
    const req = client.get(
      parsed,
      {
        headers: {
          "User-Agent": "subsslayer-mcp-wrapper",
          Accept: "application/octet-stream, text/plain, */*",
        },
        timeout: 30_000,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (redirectsRemaining <= 0) {
            reject(new Error(`Too many redirects fetching ${urlStr}`));
            return;
          }
          const nextUrl = new URL(res.headers.location, parsed).toString();
          downloadBuffer(nextUrl, allowLocalHttp, redirectsRemaining - 1).then(
            resolve,
            reject
          );
          return;
        }

        if (status < 200 || status >= 300) {
          res.resume();
          reject(new Error(`HTTP ${status} fetching ${urlStr}`));
          return;
        }

        const chunks = [];
        let total = 0;
        res.on("data", (chunk) => {
          total += chunk.length;
          if (total > MAX_DOWNLOAD_BYTES) {
            req.destroy();
            reject(
              new Error(`Download exceeded maximum allowed size (${MAX_DOWNLOAD_BYTES} bytes)`)
            );
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve(Buffer.concat(chunks)));
        res.on("error", reject);
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error(`Timed out fetching ${urlStr}`));
    });
    req.on("error", reject);
  });
}

function findExtractedBinary(rootDir, binaryName) {
  const direct = path.join(rootDir, binaryName);
  if (isRegularFile(direct)) {
    return direct;
  }
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const nested = path.join(rootDir, entry.name, binaryName);
      if (isRegularFile(nested)) {
        return nested;
      }
    }
  }
  return null;
}

export async function ensureBinary({
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  cwd = process.cwd(),
  version = readPackageVersion(),
  log = (msg) => process.stderr.write(`${msg}\n`),
} = {}) {
  const target = resolveTarget(platform, arch);

  if (env.SUBSSLAYER_MCP_BIN && env.SUBSSLAYER_MCP_BIN.trim() !== "") {
    const explicit = path.resolve(env.SUBSSLAYER_MCP_BIN.trim());
    if (!isRegularFile(explicit)) {
      throw new Error(`SUBSSLAYER_MCP_BIN points to missing file: '${explicit}'`);
    }
    return { binaryPath: explicit, source: "env", target };
  }

  if (env.SUBSSLAYER_MCP_IGNORE_REPO !== "1") {
    const repoBin =
      findLocalRepoBinary(cwd, target.binaryName) ??
      findLocalRepoBinary(path.resolve(__dirname, "..", "..", ".."), target.binaryName);
    if (repoBin) {
      return { binaryPath: repoBin, source: "workspace", target };
    }
  }

  const cacheDir = defaultCacheDir({ version, targetId: target.id, env, platform });
  const cachedBin = path.join(cacheDir, target.binaryName);
  if (isRegularFile(cachedBin)) {
    return { binaryPath: cachedBin, source: "cache", target };
  }

  const customBaseUrl = env.SUBSSLAYER_MCP_BASE_URL?.trim();
  const baseUrl = (
    customBaseUrl && customBaseUrl.length > 0
      ? customBaseUrl.replace(/\/+$/, "")
      : `https://github.com/${DEFAULT_GITHUB_REPO}/releases/download/v${version}`
  );
  const allowLocalHttp = Boolean(customBaseUrl && customBaseUrl.length > 0);

  const archiveUrl = `${baseUrl}/${target.archiveName}`;
  const sumsUrl = `${baseUrl}/${CHECKSUM_FILENAME}`;

  log(`@subsslayer/mcp: downloading ${target.archiveName} (v${version})...`);
  const [sumsBytes, archiveBytes] = await Promise.all([
    downloadBuffer(sumsUrl, allowLocalHttp),
    downloadBuffer(archiveUrl, allowLocalHttp),
  ]);

  const checksums = parseSha256Sums(sumsBytes.toString("utf8"));
  const expectedDigest = checksums.get(target.archiveName);
  if (!expectedDigest) {
    throw new Error(
      `Missing SHA-256 entry for '${target.archiveName}' in ${CHECKSUM_FILENAME}`
    );
  }
  if (!verifySha256(archiveBytes, expectedDigest)) {
    throw new Error(
      `SHA-256 verification failed for '${target.archiveName}'. Aborting installation.`
    );
  }

  fs.mkdirSync(path.dirname(cacheDir), { recursive: true });
  const tempStage = fs.mkdtempSync(path.join(path.dirname(cacheDir), ".stage-"));
  const archiveFile = path.join(tempStage, target.archiveName);
  const extractDir = path.join(tempStage, "extract");
  fs.mkdirSync(extractDir, { recursive: true });

  try {
    fs.writeFileSync(archiveFile, archiveBytes);
    listAndExtractArchive(archiveFile, target.format, extractDir, platform);

    const extractedBin = findExtractedBinary(extractDir, target.binaryName);
    if (!extractedBin) {
      throw new Error(
        `Archive '${target.archiveName}' did not contain '${target.binaryName}'`
      );
    }

    const extractRoot = path.dirname(extractedBin);
    fs.rmSync(cacheDir, { recursive: true, force: true });
    fs.renameSync(extractRoot, cacheDir);

    const finalBin = path.join(cacheDir, target.binaryName);
    if (platform !== "win32") {
      fs.chmodSync(finalBin, 0o755);
    }
    log(`@subsslayer/mcp: verified SHA-256 and cached binary at ${finalBin}`);
    return { binaryPath: finalBin, source: "downloaded", target };
  } finally {
    fs.rmSync(tempStage, { recursive: true, force: true });
  }
}

export async function runCli(argv = [], options = {}) {
  try {
    const { binaryPath } = await ensureBinary(options);
    return await new Promise((resolve) => {
      const child = spawn(binaryPath, argv, {
        stdio: "inherit",
        env: options.env ?? process.env,
      });

      const forwardSignal = (sig) => {
        if (!child.killed) {
          child.kill(sig);
        }
      };
      process.on("SIGINT", forwardSignal);
      process.on("SIGTERM", forwardSignal);

      child.on("error", (err) => {
        process.off("SIGINT", forwardSignal);
        process.off("SIGTERM", forwardSignal);
        process.stderr.write(`@subsslayer/mcp error launching binary: ${err.message}\n`);
        resolve(1);
      });

      child.on("exit", (code, signal) => {
        process.off("SIGINT", forwardSignal);
        process.off("SIGTERM", forwardSignal);
        if (signal) {
          resolve(1);
          return;
        }
        resolve(code ?? 0);
      });
    });
  } catch (err) {
    process.stderr.write(`@subsslayer/mcp error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}
