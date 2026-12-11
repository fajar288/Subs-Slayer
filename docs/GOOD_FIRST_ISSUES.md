# Good First Issue Vendor Playbook Backlog

This list tracks 15 popular global subscription services that do not yet have a community playbook in [`registry/vendors/`](../registry/vendors/). Each item is designed as a 5-minute `good first issue` PR for first-time contributors.

Every new playbook must match [`registry/schemas/vendor.schema.json`](../registry/schemas/vendor.schema.json) and pass `pnpm run validate:playbooks` (or `cargo test -p subsslayer-core`).

| # | Vendor ID (`filename.yaml`) | Service Name | Category | Official Website |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `proton-vpn` | Proton VPN / Proton Unlimited | `security` | `https://proton.me` |
| 2 | `bitwarden` | Bitwarden Premium | `security` | `https://bitwarden.com` |
| 3 | `linear` | Linear | `productivity` | `https://linear.app` |
| 4 | `raycast` | Raycast Pro | `productivity` | `https://www.raycast.com` |
| 5 | `todoist` | Todoist Pro | `productivity` | `https://todoist.com` |
| 6 | `nintendo-switch-online` | Nintendo Switch Online | `gaming` | `https://www.nintendo.com` |
| 7 | `ea-play` | EA Play | `gaming` | `https://www.ea.com/ea-play` |
| 8 | `paramount-plus` | Paramount+ | `streaming` | `https://www.paramountplus.com` |
| 9 | `apple-tv-plus` | Apple TV+ | `streaming` | `https://tv.apple.com` |
| 10 | `tidal` | TIDAL | `music` | `https://tidal.com` |
| 11 | `digitalocean` | DigitalOcean | `developer-tools` | `https://www.digitalocean.com` |
| 12 | `cloudflare` | Cloudflare Pro | `developer-tools` | `https://www.cloudflare.com` |
| 13 | `elevenlabs` | ElevenLabs | `ai-assistant` | `https://elevenlabs.io` |
| 14 | `suno` | Suno AI | `ai-assistant` | `https://suno.com` |
| 15 | `coursera-plus` | Coursera Plus | `education` | `https://www.coursera.org` |

## Publishing Issues to GitHub

If you have `GITHUB_TOKEN` (with `repo` or `public_repo` scope) or the `gh` CLI authenticated, run:

```powershell
# Option A: Using GitHub REST API via GITHUB_TOKEN
$env:GITHUB_TOKEN = "ghp_your_token_here"
.\scripts\create-good-first-issues.ps1

# Option B: Preview payloads without creating issues
.\scripts\create-good-first-issues.ps1 -DryRun
```
