# SubsSlayer Desktop UI Design Direction (`DESIGN.md`)

## Identity & Visual Language
- **Product:** SubsSlayer Desktop (Local-First Subscription & Dark-Pattern Guard)
- **Visual Language:** Precision Financial Ledger & Blade Craft. High-contrast obsidian ledger surfaces paired with decisive Ruby Red actions, referencing the official slashed infinity mark (`docs/logo/logo-8-recurring-infinity.svg`).
- **Dial:** `ENERGY 2 / RHYTHM 2 / MOTION 1`
  - **ENERGY 2 (Balanced):** Authoritative financial clarity with focused Ruby Red calls-to-action on key decisions ("Slay Subscription", "Unlock Local Vault", "Export Slay Card").
  - **RHYTHM 2 (Consistent with Deliberate Breaks):** Asymmetric primary dashboard split (dominant annual/monthly burn focal hero + upcoming renewals ledger alongside secondary anomaly alerts and currency breakdown), rather than uniform equal-height card grids.
  - **MOTION 1 (Restrained):** Crisp hover/active feedback, subtle drawer slide-in, and focus transitions; zero decorative floating, bounce, or continuous idle animations, and full `prefers-reduced-motion: reduce` compliance.

## Identity Motif & Purposeful Tactile Polish
- **The Ruby Slash CTA Sweep:** Primary Ruby Red CTA buttons (`Button` default variant) render a pure-CSS, GPU-composited `transform: translateX(...)` horizontal slash highlight on hover/press (240ms), echoing the tapered blade in `logo-8-recurring-infinity.svg` with zero JavaScript overhead.
- **Scoped Focal Spotlight:** Strictly capped at 2 focal elements (`R-13` compliant): the primary Annual Burn Summary panel and the Privacy-Safe Slay Card preview receive a subtle pointer-following Ruby radial highlight (`rAF`-throttled via `useSpotlight`).
- **State-Driven Edge Rules:** Left vertical indicators are reserved strictly for real state (`aria-current="page"` active nav item and the Dark Pattern warning box in `SlayPlaybookDrawer`), never generic decorative stripes.
- **Semantic Icons:** `Flame` represents recurring waste / Zombie Risk score, `Skull` represents slaying/cancelling a plan, and `AlertTriangle` represents >3% price-creep / dark-pattern warnings (`R-04`).
- **Tabular Financial Precision:** Every monetary figure, percentage delta, and renewal countdown uses `tabular-nums` alignment so ledger columns scan cleanly without jitter.

## Color Palette (Ruby Red + Obsidian Dark Primary, Alabaster Light Secondary)
Active palette uses **2 neutral/surface families + 1 primary brand color (`Ruby Red`) + 1 semantic alert set** (for real status distinction only):

### Dark Theme (Default)
| Token | Value | Role & Contrast Notes |
| --- | --- | --- |
| `--background` | `#08080A` | Obsidian void canvas |
| `--surface` | `#101014` | Primary card & drawer surface |
| `--surface-elevated` | `#18181E` | Interactive row hover, inputs, popovers |
| `--foreground` | `#F5F4F6` | Primary text (~16.2:1 on `#101014`) |
| `--muted-foreground` | `#A4A4B2` | Secondary labels (~7.1:1 on `#101014`) |
| `--primary` | `#9E1118` | Official Ruby Red solid CTA fill (`#FFFFFF` text = ~8.1:1) |
| `--primary-hover` | `#B8161F` | Ruby Red hover state |
| `--primary-text` | `#FB7185` | Luminous Ruby Rose for inline text/icons on dark (~6.3:1 on `#101014`) |
| `--border` | `#262630` | Hairline structural separator |
| `--success-text` | `#34D399` | Easy cancellation / active healthy status |
| `--warning-text` | `#FBBF24` | Medium difficulty / upcoming trial deadline |
| `--danger-text` | `#FB7185` | Hard dark pattern / >3% price creep alert |

### Light Theme (Toggleable)
| Token | Value | Role & Contrast Notes |
| --- | --- | --- |
| `--background` | `#FBF9F9` | Warm alabaster paper canvas |
| `--surface` | `#FFFFFF` | Primary card & drawer surface |
| `--surface-elevated` | `#F4EFEF` | Subtle tinted row / input fill |
| `--foreground` | `#141214` | Deep obsidian ink (~17.5:1 on `#FFFFFF`) |
| `--muted-foreground` | `#5C5458` | Secondary ink (~7.2:1 on `#FFFFFF`) |
| `--primary` | `#9E1118` | Official Ruby Red solid fill & accent text (~8.1:1 on `#FFFFFF`) |
| `--primary-hover` | `#7F0D13` | Deeper ruby hover state |
| `--primary-text` | `#9E1118` | High-contrast Ruby Red text on light surfaces |
| `--border` | `#E5DEDE` | Warm hairline border |
| `--success-text` | `#047857` | Deep emerald on light (~5.4:1) |
| `--warning-text` | `#92400E` | Deep ochre on light (~7.2:1) |
| `--danger-text` | `#9E1118` | Ruby red warning text on light (~8.1:1) |

## Typography & Hierarchy
- **UI Sans:** System geometric/humanist stack (`"Inter Variable", "Segoe UI", system-ui, -apple-system, sans-serif`) for instant zero-network local rendering and native Windows/macOS legibility.
- **Numeric & Code:** `"Cascadia Code", "JetBrains Mono", ui-monospace, SFMono-Regular, monospace` used strictly for currency codes, pairing tokens, and CSV column previews, with `font-variant-numeric: tabular-nums` on all prices and dates.
- **Scale:** Compact desktop density: `24px` view titles (`font-semibold tracking-tight`), `16px` section headers, `14px` body, `12px` metadata labels (`font-medium`), avoiding exaggerated uppercase wide-tracking headings.

## Layout, Spacing & Radius Discipline
- **Desktop Shell:** Collapsible/responsive navigation rail (`232px` on `>= 900px`, compact bottom/top nav below `900px`, zero horizontal overflow down to `380px` Tauri `minWidth`).
- **Base Radius:** `8px` (`0.5rem`) for cards/panels, `6px` (`0.375rem`) for buttons/inputs, `4px` for difficulty/category tags (avoiding universal pill-shape monotony).
- **Spacing:** `4px` base grid (`12px` / `16px` / `24px` internal rhythm) with structural whitespace separating the primary burn summary, renewals timeline, and alert panels.
- **Elevation:** Flat bordered surfaces (`1px solid var(--border)`) as the baseline; subtle elevation shadow reserved strictly for slide-over drawers (`Slay Playbook Drawer`) and modal dialogs (`Slay Card`, `Add/Edit Subscription`).

## Interactive & State Guarantees
- Every data-driven screen implements explicit **Loading**, **Empty**, and **Error** states with actionable recovery controls.
- Every modal and slide-over drawer traps/manages focus cleanly and closes on `Escape` or explicit close button.
- Every interactive control meets `>= 44px` comfortable hit height on compact/narrow layouts (`min-h-10` / `min-h-11` for primary actions and mobile nav) with visible `2px` Ruby focus rings (`focus-visible:ring-2`).
- Zero telemetry, zero cloud assumptions, zero fabricated numbers, and zero em-dash (`—`) characters in UI copy.
