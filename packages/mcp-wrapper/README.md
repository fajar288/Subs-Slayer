# `@subsslayer/mcp`

Zero-dependency `npx` launcher for the **SubsSlayer** local headless MCP server (`subsslayer-mcp`) over `stdio`.

- **100% Local-First:** Downloads (with SHA-256 verification against `subsslayer-mcp-SHA256SUMS.txt`) and caches the native Rust `subsslayer-mcp` binary for `win32-x64`, `darwin-arm64`, `darwin-x64`, and `linux-x64` without requiring a Rust toolchain.
- **Strict `stdio` Framing:** All launcher logs are written exclusively to `stderr` so MCP JSON-RPC 2.0 traffic on `stdout` stays clean.
- **Environment Overrides:**
  - `SUBSSLAYER_MCP_BIN`: Path to a custom local `subsslayer-mcp` binary.
  - `SUBSSLAYER_DB_PATH`: Override the encrypted `vault.db` path (or pass `--db <path>`).
  - `SUBSSLAYER_PLAYBOOKS_DIR`: Override the vendor playbooks directory (or pass `--playbooks <dir>`).
  - `SUBSSLAYER_MCP_CACHE_DIR`: Override the binary cache directory.

## Quick Start

```bash
npx -y @subsslayer/mcp --help
```

See the [SubsSlayer README](../../README.md) for copy-paste MCP client configurations (Claude Desktop, Claude Code, Cursor, Antigravity, and VS Code).
