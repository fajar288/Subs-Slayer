# SubsSlayer Vendor Playbook Schema Reference

Source of truth: `registry/schemas/vendor.schema.json` (JSON Schema Draft 2020-12).
Every file in `registry/vendors/<id>.yaml` must satisfy `additionalProperties: false` at both root and `cancellation` levels, and its filename stem must equal `id`.

## Required Root Fields

| Field | Type | Rules |
| :--- | :--- | :--- |
| `id` | string | Lowercase kebab-case slug `^[a-z0-9]+(?:-[a-z0-9]+)*$`, length 2-80, matches `<id>.yaml`. |
| `name` | string | Human-readable vendor/service name, length 1-120. |
| `category` | enum | One of the 16 allowed category slugs below. |
| `website` | string | Official homepage URL (`http://` or `https://`, no whitespace). |
| `billing_descriptors` | string[] | At least 1 unique descriptor prefix/pattern (>= 2 chars) as seen on bank statements. |
| `email_domains` | string[] | At least 1 unique sender domain (`^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$`). |
| `cancellation` | object | Cancellation metadata and checklist (see below). |

Optional root field:
- `checkout_domains` (`string[]`, unique valid domains): Checkout or billing portal domains monitored by the browser extension.

## Allowed `category` Values (16)

`ai-assistant`, `cloud-storage`, `communication`, `design`, `developer-tools`, `ecommerce`, `education`, `finance`, `fitness`, `gaming`, `music`, `news-media`, `productivity`, `security`, `streaming`, `other`

## `cancellation` Object

| Field | Required | Type / Rules |
| :--- | :--- | :--- |
| `difficulty` | Yes | `"easy"`, `"medium"`, or `"hard"` |
| `requires_support_contact` | Yes | `boolean` (true if phone call, live chat, or email ticket is mandatory) |
| `steps` | Yes | `string[]` with at least 1 step (each >= 3 chars) |
| `direct_url` | No | `string` (`http://` or `https://`) or `null` |
| `dark_patterns` | No | Unique array from the 9 allowed tags below |
| `notes` | No | `string` or `null` (caveats like third-party billing or ETF penalties) |
| `email_template` | No | `string` or `null` (ready-to-send cancellation request template) |

### Difficulty Rubric
- **`easy`**: Self-serve online cancel link (`<= 3` clicks), no mandatory retention maze or support contact.
- **`medium`**: Self-serve online, but involves retention offers, multi-step menus, or third-party billing caveats.
- **`hard`**: Requires phone/chat support, hides the cancel flow behind a multi-page retention maze, forces pause prompts, or imposes early termination fees.

### Allowed `dark_patterns` Tags (9)

| Tag | Meaning & User Guidance |
| :--- | :--- |
| `hidden_cancel_button` | Cancel button is buried under nested account/billing menus or low-contrast links. |
| `retention_discount_maze` | Multiple pages of discount/downgrade offers before final confirmation. |
| `requires_phone_or_chat_support` | No self-serve cancel button; user must call or chat with an agent. |
| `early_termination_fee` | Annual-billed-monthly contracts charge a penalty (often 50% of remaining balance) on early cancel. |
| `forced_pause_instead_of_cancel` | UI nudges "Pause membership" prominently while downplaying permanent cancellation. |
| `no_email_confirmation` | Vendor does not reliably send written confirmation; advise taking a screenshot with confirmation ID. |
| `app_store_billing_lock` | Subscriptions started via Apple App Store, Google Play, or carrier bundles must be cancelled on that platform. |
| `account_deletion_required` | Cancellation requires deleting the entire account rather than downgrading/cancelling billing. |
| `cooling_off_delay` | Cancellation does not take effect immediately or enforces a waiting/notice window before renewal cutoff. |

## Minimal Valid YAML Template

```yaml
id: example-service
name: Example Service
category: productivity
website: https://example.com
billing_descriptors:
  - "EXAMPLE *PRO"
  - "EXAMPLE.COM"
email_domains:
  - example.com
  - billing.example.com
checkout_domains:
  - app.example.com
cancellation:
  difficulty: medium
  direct_url: "https://app.example.com/settings/billing"
  requires_support_contact: false
  dark_patterns:
    - retention_discount_maze
  notes: "Decline the pause offer on step 2 to reach permanent cancellation."
  steps:
    - "Sign in at app.example.com/settings/billing."
    - "Select 'Manage plan' then 'Cancel subscription'."
    - "Decline the retention discount prompt and confirm cancellation."
```
