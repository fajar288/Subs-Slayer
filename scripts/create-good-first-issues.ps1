param(
    [string]$Repo = "fajar288/Subs-Slayer",
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"

$vendors = @(
    @{ id = "proton-vpn"; name = "Proton VPN / Proton Unlimited"; category = "security"; website = "https://proton.me"; focus = "Swiss billing descriptors (PROTON AG), web vs App Store billing lock, and direct dashboard cancel steps" },
    @{ id = "bitwarden"; name = "Bitwarden Premium"; category = "security"; website = "https://bitwarden.com"; focus = "Bank descriptors (BITWARDEN), web vault subscription page URL, and renewal reminder email domains" },
    @{ id = "linear"; name = "Linear"; category = "productivity"; website = "https://linear.app"; focus = "Workspace billing descriptors (LINEAR.APP), seat-based downgrade steps, and Stripe billing portal notes" },
    @{ id = "raycast"; name = "Raycast Pro"; category = "productivity"; website = "https://www.raycast.com"; focus = "Billing descriptors (RAYCAST / PADDLE), account billing portal URL, and AI add-on cancellation steps" },
    @{ id = "todoist"; name = "Todoist Pro"; category = "productivity"; website = "https://todoist.com"; focus = "Direct web vs Apple/Google Play billing lock warnings and Doist receipt email domains" },
    @{ id = "nintendo-switch-online"; name = "Nintendo Switch Online"; category = "gaming"; website = "https://www.nintendo.com"; focus = "Auto-renewal disable steps on accounts.nintendo.com and regional descriptors" },
    @{ id = "ea-play"; name = "EA Play"; category = "gaming"; website = "https://www.ea.com/ea-play"; focus = "EA.com vs Steam vs PlayStation/Xbox billing lock warnings and retention flow notes" },
    @{ id = "paramount-plus"; name = "Paramount+"; category = "streaming"; website = "https://www.paramountplus.com"; focus = "Retention discount maze steps, bundle lock warnings (Amazon Channels / Apple), and cancellation confirmation checks" },
    @{ id = "apple-tv-plus"; name = "Apple TV+"; category = "streaming"; website = "https://tv.apple.com"; focus = "APPLE.COM/BILL descriptors, Apple ID subscription portal URL, and immediate vs end-of-cycle access note" },
    @{ id = "tidal"; name = "TIDAL"; category = "music"; website = "https://tidal.com"; focus = "Account portal cancel URL, hi-fi tier downgrade trap, and mobile store billing lock note" },
    @{ id = "digitalocean"; name = "DigitalOcean"; category = "developer-tools"; website = "https://www.digitalocean.com"; focus = "Droplet/managed DB teardown warning before account close (stopping billing requires destroying resources, not just logging out)" },
    @{ id = "cloudflare"; name = "Cloudflare Pro"; category = "developer-tools"; website = "https://www.cloudflare.com"; focus = "Per-zone plan downgrade steps vs Workers/R2 usage billing descriptors" },
    @{ id = "elevenlabs"; name = "ElevenLabs"; category = "ai-assistant"; website = "https://elevenlabs.io"; focus = "Stripe billing descriptors (ELEVENLABS), unused credit expiry warning, and direct billing portal steps" },
    @{ id = "suno"; name = "Suno AI"; category = "ai-assistant"; website = "https://suno.com"; focus = "Credit rollover loss warning on cancel, web vs mobile billing lock, and checkout domain matching" },
    @{ id = "coursera-plus"; name = "Coursera Plus"; category = "education"; website = "https://www.coursera.org"; focus = "7-day free trial conversion warnings, My Purchases cancel flow, and retention prompts" }
)

$hasGh = $null -ne (Get-Command gh -ErrorAction SilentlyContinue)
$token = $env:GITHUB_TOKEN
if (-not $token) { $token = $env:GH_TOKEN }

if (-not $DryRun -and -not $hasGh -and -not $token) {
    throw "Set `$env:GITHUB_TOKEN (or authenticate `gh`) before running without -DryRun."
}

foreach ($v in $vendors) {
    $title = "[Vendor]: Add cancellation playbook for $($v.name)"
    $body = @"
### Goal
Add a community cancellation playbook for **$($v.name)** (`registry/vendors/$($v.id).yaml`) so SubsSlayer users can detect its charges and cancel without dark-pattern surprises.

### Checklist
- [ ] Create ``registry/vendors/$($v.id).yaml`` with ``id: $($v.id)`` and ``category: $($v.category)``
- [ ] Official website: $($v.website)
- [ ] Document $($v.focus)
- [ ] Verify against ``registry/schemas/vendor.schema.json`` by running:
  ``````bash
  pnpm run validate:playbooks
  ``````

### References
- Schema: [vendor.schema.json](https://github.com/$Repo/blob/main/registry/schemas/vendor.schema.json)
- Contributor guide: [CONTRIBUTING.md](https://github.com/$Repo/blob/main/CONTRIBUTING.md)
- Example playbook: [adobe-creative-cloud.yaml](https://github.com/$Repo/blob/main/registry/vendors/adobe-creative-cloud.yaml)
"@

    if ($DryRun) {
        Write-Host "[DRY-RUN] $title"
        continue
    }

    if ($token) {
        $payload = @{
            title  = $title
            body   = $body
            labels = @("good first issue", "vendor-playbook")
        } | ConvertTo-Json -Depth 4

        $headers = @{
            Authorization          = "Bearer $token"
            Accept                 = "application/vnd.github+json"
            "X-GitHub-Api-Version" = "2022-11-28"
            "User-Agent"           = "SubsSlayer-Issue-Seeder"
        }

        $resp = Invoke-RestMethod -Method Post -Uri "https://api.github.com/repos/$Repo/issues" -Headers $headers -Body $payload -ContentType "application/json"
        Write-Host "Created #$($resp.number): $($resp.html_url)"
    }
    elseif ($hasGh) {
        gh issue create --repo $Repo --title $title --body $body --label "good first issue" --label "vendor-playbook"
    }
}
