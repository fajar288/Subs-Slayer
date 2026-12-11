use serde::{Deserialize, Serialize};
use strsim::{jaro_winkler, normalized_levenshtein};

use crate::domain::VendorCategory;
use crate::playbooks::PlaybookRegistry;

/// How a raw bank descriptor was matched to a community [`crate::domain::VendorPlaybook`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MatchKind {
    ExactDescriptor,
    DescriptorPrefix,
    DescriptorSubstring,
    FuzzyJaroWinkler,
    FuzzyLevenshtein,
    Unmatched,
}

/// Result of cleaning and matching a bank statement merchant descriptor.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NormalizedMerchant {
    pub vendor_id: Option<String>,
    pub display_name: String,
    pub cleaned_name: String,
    pub category: Option<VendorCategory>,
    pub match_kind: MatchKind,
    pub score: f64,
}

const NOISE_PREFIXES: &[&str] = &[
    "POS DEBIT ",
    "POS PURCHASE ",
    "DEBIT CARD PURCHASE ",
    "DEBIT CARD ",
    "CREDIT CARD ",
    "RECURRING PAYMENT ",
    "RECURRING ",
    "AUTOPAY ",
    "AUTO PAY ",
    "ONLINE PAYMENT ",
    "DIRECT DEBIT ",
    "CARD PURCHASE ",
    "PURCHASE ",
    "PAYPAL *",
    "PAYPAL*",
    "STRIPE *",
    "STRIPE*",
    "SQ *",
    "POS ",
    "ACH ",
    "VISA ",
    "MASTERCARD ",
    "PEMBAYARAN ",
];

const NOISE_STANDALONE_TOKENS: &[&str] = &[
    "POS",
    "DEBIT",
    "CREDIT",
    "PURCHASE",
    "RECURRING",
    "AUTOPAY",
    "PAYMENT",
    "PMT",
    "VISA",
    "MC",
    "MASTERCARD",
    "ACH",
    "TRF",
    "CARD",
];

/// Strips banking noise (transaction prefixes, masked card numbers, phone numbers, and
/// long reference IDs) from a raw statement descriptor while keeping service identifiers intact.
#[must_use]
pub fn clean_merchant_descriptor(raw: &str) -> String {
    let mut upper = raw
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_uppercase();

    // Strip leading payment-rail/noise prefixes iteratively.
    loop {
        let mut changed = false;
        for prefix in NOISE_PREFIXES {
            if let Some(rest) = upper.strip_prefix(prefix) {
                upper = rest.trim_start().to_owned();
                changed = true;
                break;
            }
        }
        if !changed {
            break;
        }
    }

    let mut kept = Vec::new();
    for token in upper.split_whitespace() {
        let trimmed = token.trim_matches(|c: char| matches!(c, ',' | ';' | ':'));
        if trimmed.is_empty() {
            continue;
        }
        if NOISE_STANDALONE_TOKENS.contains(&trimmed) {
            continue;
        }
        if is_noise_token(trimmed) {
            continue;
        }
        kept.push(trimmed);
    }

    if kept.is_empty() {
        upper
    } else {
        kept.join(" ")
    }
}

fn is_noise_token(token: &str) -> bool {
    // Masked card number like XXXX1234 or ****1234
    if (token.starts_with("XXXX") || token.starts_with("****")) && token.len() >= 4 {
        return true;
    }
    // Reference id like #123456 or REF12345
    if let Some(rest) = token.strip_prefix('#')
        && !rest.is_empty()
        && rest.bytes().all(|b| b.is_ascii_alphanumeric())
    {
        return true;
    }
    // Phone numbers like 800-833-6687 or 866-579-7172
    let parts: Vec<&str> = token.split('-').collect();
    if parts.len() >= 2
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
        && token.len() >= 7
    {
        return true;
    }
    // Slash dates like 12/01 or 2026/12/01
    let date_parts: Vec<&str> = token.split('/').collect();
    if (date_parts.len() == 2 || date_parts.len() == 3)
        && date_parts
            .iter()
            .all(|p| !p.is_empty() && p.len() <= 4 && p.bytes().all(|b| b.is_ascii_digit()))
    {
        return true;
    }
    // Long purely numeric reference numbers (keep short numbers like 365 in Microsoft 365)
    if token.len() >= 5 && token.bytes().all(|b| b.is_ascii_digit()) {
        return true;
    }
    false
}

/// Normalizes a raw bank description and matches it against community `billing_descriptors`
/// using exact, prefix, substring, and `strsim` Jaro-Winkler / Levenshtein fuzzy similarity.
#[must_use]
pub fn normalize_merchant(raw_description: &str, registry: &PlaybookRegistry) -> NormalizedMerchant {
    let raw_upper = raw_description
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_uppercase();
    let cleaned = clean_merchant_descriptor(raw_description);
    let cleaned_alnum = flatten_alnum(&cleaned);

    let mut best_match: Option<NormalizedMerchant> = None;

    for pb in registry.all() {
        for desc in &pb.billing_descriptors {
            let desc_upper = desc.trim().to_ascii_uppercase();
            if desc_upper.is_empty() {
                continue;
            }
            let desc_clean = clean_merchant_descriptor(&desc_upper);
            let desc_alnum = flatten_alnum(&desc_clean);

            let candidate = if raw_upper == desc_upper || cleaned == desc_clean {
                Some((MatchKind::ExactDescriptor, 1.0))
            } else if raw_upper.starts_with(&desc_upper) || cleaned.starts_with(&desc_clean) {
                // Slightly prefer more specific (longer) descriptors on prefix ties.
                let specificity = (desc_clean.len().min(20) as f64) * 0.001;
                Some((MatchKind::DescriptorPrefix, 0.96 + specificity))
            } else if desc_upper.len() >= 4
                && (raw_upper.contains(&desc_upper) || cleaned.contains(&desc_clean))
            {
                let specificity = (desc_clean.len().min(20) as f64) * 0.001;
                Some((MatchKind::DescriptorSubstring, 0.92 + specificity))
            } else {
                fuzzy_descriptor_score(&cleaned, &cleaned_alnum, &desc_clean, &desc_alnum)
            };

            if let Some((kind, score)) = candidate
                && best_match.as_ref().is_none_or(|b| score > b.score)
            {
                best_match = Some(NormalizedMerchant {
                    vendor_id: Some(pb.id.clone()),
                    display_name: pb.name.clone(),
                    cleaned_name: cleaned.clone(),
                    category: Some(pb.category),
                    match_kind: kind,
                    score,
                });
            }
        }
    }

    best_match.unwrap_or_else(|| NormalizedMerchant {
        vendor_id: None,
        display_name: to_display_name(&cleaned),
        cleaned_name: cleaned,
        category: None,
        match_kind: MatchKind::Unmatched,
        score: 0.0,
    })
}

fn fuzzy_descriptor_score(
    cleaned: &str,
    cleaned_alnum: &str,
    desc_clean: &str,
    desc_alnum: &str,
) -> Option<(MatchKind, f64)> {
    if cleaned_alnum.len() < 3 || desc_alnum.len() < 3 {
        return None;
    }

    // Compare against full cleaned text as well as leading 1..=3 word windows so
    // trailing city/state suffixes don't penalize similarity.
    let words: Vec<&str> = cleaned.split_whitespace().collect();
    let mut windows = vec![cleaned.to_owned(), cleaned_alnum.to_owned()];
    for count in 1..=words.len().min(3) {
        let joined = words[..count].join(" ");
        windows.push(flatten_alnum(&joined));
        windows.push(joined);
    }

    let mut best_jw = 0.0f64;
    let mut best_lev = 0.0f64;
    for candidate in windows {
        best_jw = best_jw.max(jaro_winkler(&candidate, desc_clean));
        best_jw = best_jw.max(jaro_winkler(&candidate, desc_alnum));
        best_lev = best_lev.max(normalized_levenshtein(&candidate, desc_clean));
        best_lev = best_lev.max(normalized_levenshtein(&candidate, desc_alnum));
    }

    if best_jw >= 0.88 {
        Some((MatchKind::FuzzyJaroWinkler, best_jw * 0.90))
    } else if best_lev >= 0.80 && best_jw >= 0.82 {
        Some((MatchKind::FuzzyLevenshtein, best_lev * 0.88))
    } else {
        None
    }
}

fn flatten_alnum(input: &str) -> String {
    input
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn to_display_name(cleaned: &str) -> String {
    cleaned
        .split_whitespace()
        .map(|word| {
            let mut chars = word.chars();
            match chars.next() {
                None => String::new(),
                Some(first) => {
                    let rest: String = chars.as_str().to_ascii_lowercase();
                    format!("{}{}", first.to_ascii_uppercase(), rest)
                }
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn load_test_registry() -> PlaybookRegistry {
        let vendors_dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .join("registry")
            .join("vendors");
        PlaybookRegistry::load_from_dir(&vendors_dir).unwrap()
    }

    #[test]
    fn cleans_banking_noise_while_preserving_brand_tokens() {
        assert_eq!(
            clean_merchant_descriptor("POS DEBIT PAYPAL *ADOBE *CREATIVE 800-833-6687 XXXX1234"),
            "ADOBE *CREATIVE"
        );
        assert_eq!(
            clean_merchant_descriptor("RECURRING MICROSOFT 365 987654321"),
            "MICROSOFT 365"
        );
        assert_eq!(
            clean_merchant_descriptor("CARD PURCHASE 1PASSWORD #991827"),
            "1PASSWORD"
        );
    }

    #[test]
    fn matches_exact_prefix_substring_and_fuzzy_descriptors() {
        let registry = load_test_registry();

        let adobe = normalize_merchant("POS DEBIT ADOBE *CREATIVE 800-833-6687 CA", &registry);
        assert_eq!(adobe.vendor_id.as_deref(), Some("adobe-creative-cloud"));
        assert!(matches!(
            adobe.match_kind,
            MatchKind::ExactDescriptor | MatchKind::DescriptorPrefix | MatchKind::DescriptorSubstring
        ));

        let fuzzy = normalize_merchant("RECURRING NOTION LAB SAN FRANCISCO", &registry);
        assert_eq!(fuzzy.vendor_id.as_deref(), Some("notion"));
        assert!(matches!(
            fuzzy.match_kind,
            MatchKind::FuzzyJaroWinkler | MatchKind::FuzzyLevenshtein
        ));

        let unknown = normalize_merchant("POS DEBIT WARUNG KOPI NUSANTARA", &registry);
        assert_eq!(unknown.vendor_id, None);
        assert_eq!(unknown.match_kind, MatchKind::Unmatched);
        assert_eq!(unknown.display_name, "Warung Kopi Nusantara");
    }
}
