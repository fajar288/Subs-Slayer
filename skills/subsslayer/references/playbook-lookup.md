# Billing Descriptor Normalization & Playbook Lookup Guide

This reference mirrors SubsSlayer Core's matching heuristics (`crates/subsslayer-core/src/detection/normalizer.rs` and `crates/subsslayer-core/src/playbooks/mod.rs`) so AI agents can resolve cryptic bank charges offline.

## 1. Merchant Descriptor Cleaning Order

Bank and card statements wrap vendor names with payment-processor noise. Strip common prefixes and suffixes before comparing against `billing_descriptors`:

1. **Payment gateway / card-network prefixes:** `POS `, `DEBIT `, `CARD `, `PURCHASE `, `RECURRING `, `AUTOPAY `, `PAYPAL *`, `PP*`, `SQ *`, `STRIPE *`, `GOOGLE *`, `APPLE.COM/BILL`.
   - Note: Keep `GOOGLE *` or `APPLE.COM/BILL` as secondary clues because several playbooks match them directly (`youtube-premium`, `google-one`, `apple-icloud`, `apple-music`).
2. **Trailing noise:** Store numbers, phone numbers (`800-833`, `866-...`), city/country codes (`CA`, `US`, `IE`, `NL`, `SGP`), dates, and reference hashes.
3. **Match priority:**
   - **Exact or prefix match** against `billing_descriptors` (case-insensitive), e.g. `ADOBE *CREATIVE` or `SPOTIFY USA`.
   - **Email sender domain match** against `email_domains` (e.g. `noreply@tm.openai.com` -> `openai-chatgpt`, `info@mailer.netflix.com` -> `netflix`).
   - **Checkout/portal domain match** against `checkout_domains` (e.g. `commerce.adobe.com` -> `adobe-creative-cloud`).
   - **Fuzzy similarity** against normalized vendor names or descriptors when partial truncation occurred.

## 2. Handling Shared Aggregator Descriptors

Some descriptors map to multiple vendors or third-party app stores:

- **`APPLE.COM/BILL` / `ITUNES.COM/BILL`**: Could be `apple-icloud`, `apple-music`, or any third-party app billed via Apple App Store (`app_store_billing_lock`). Ask the user to check `Settings -> [Apple ID] -> Subscriptions` on iOS/macOS or check receipt emails for the exact app name.
- **`GOOGLE *...`**: Check whether the suffix names `YOUTUBE`, `GOOGLE ONE`, or an Android Play Store app (`play.google.com/store/account/subscriptions`).
- **`PAYPAL *...`**: Look at the text immediately following `PAYPAL *` and remind the user to verify automatic payments inside PayPal (`Settings -> Payments -> Manage automatic payments`) in addition to the vendor portal.

## 3. Lookup Script Commands

Run the read-only helper script from either the repository root or the installed skill directory:

```bash
# Search by cryptic bank descriptor, domain, or vendor name
node skills/subsslayer/scripts/lookup-playbook.mjs --query "ANYSHERE"
node skills/subsslayer/scripts/lookup-playbook.mjs --query "NYT*NEW YORK TIMES"

# Fetch exact playbook by ID
node skills/subsslayer/scripts/lookup-playbook.mjs --id adobe-creative-cloud

# Filter hard-to-cancel vendors or a specific dark pattern
node skills/subsslayer/scripts/lookup-playbook.mjs --difficulty hard
node skills/subsslayer/scripts/lookup-playbook.mjs --dark-pattern early_termination_fee

# Validate a newly authored vendor YAML file (read-only)
node skills/subsslayer/scripts/lookup-playbook.mjs --validate-file registry/vendors/netflix.yaml
```
