use subsslayer_core::domain::playbook::{CancellationDifficulty, DarkPattern, VendorPlaybook};
use subsslayer_core::domain::{BillingCycle, Money, Subscription, SubscriptionStatus};

/// Validates that a URL strictly uses `http://` or `https://` and contains no control characters.
#[must_use]
pub fn is_safe_http_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed
            .chars()
            .any(|c| c.is_control() || c.is_whitespace())
    {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    let rest = if let Some(r) = lower.strip_prefix("https://") {
        r
    } else if let Some(r) = lower.strip_prefix("http://") {
        r
    } else {
        return false;
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    !host.is_empty() && !host.starts_with('.')
}

#[must_use]
pub fn sanitize_http_url(raw: Option<&str>) -> Option<String> {
    raw.map(str::trim)
        .filter(|u| is_safe_http_url(u))
        .map(str::to_owned)
}

/// Redacts card numbers, IBANs, SSNs, email addresses, explicit account identifiers,
/// and long numeric identifiers (`>= 7` digits) from arbitrary text before returning to an LLM.
#[must_use]
pub fn redact_sensitive_text(input: &str) -> String {
    let step1 = redact_emails(input);
    let step2 = redact_labeled_accounts(&step1);
    let step3 = redact_ibans(&step2);
    redact_digit_sequences(&step3)
}

fn is_email_token_byte(b: u8) -> bool {
    !b.is_ascii_whitespace() && !matches!(b, b'<' | b'>' | b'"' | b',' | b';' | b')' | b'(')
}

fn redact_emails(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let bytes = input.as_bytes();
    while i < bytes.len() {
        if is_email_token_byte(bytes[i]) {
            let start = i;
            while i < bytes.len() && is_email_token_byte(bytes[i]) {
                i += 1;
            }
            let token = &input[start..i];
            if is_email_like(token) {
                out.push_str("[REDACTED_EMAIL]");
            } else {
                out.push_str(token);
            }
        } else {
            let ch = input[i..].chars().next().unwrap_or(' ');
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

fn is_email_like(token: &str) -> bool {
    let Some((local, domain)) = token.split_once('@') else {
        return false;
    };
    if local.is_empty() || domain.is_empty() || domain.contains('@') {
        return false;
    }
    let Some((host, tld)) = domain.rsplit_once('.') else {
        return false;
    };
    !host.is_empty() && tld.len() >= 2 && tld.chars().all(|c| c.is_ascii_alphabetic())
}

fn redact_labeled_accounts(input: &str) -> String {
    const LABELS: &[&str] = &[
        "account", "acct", "card", "routing", "iban", "pan", "ssn", "cif", "rekening",
    ];
    let mut out = String::with_capacity(input.len());
    let tokens: Vec<&str> = input.split_inclusive(char::is_whitespace).collect();
    let mut idx = 0;
    while idx < tokens.len() {
        let token = tokens[idx];
        let trimmed = token.trim_end();
        let ws = &token[trimmed.len()..];
        let lower = trimmed.to_ascii_lowercase();

        // Inline separator like `ACCT#123456` or `CARD:4111` or `ACCT=998877`
        if let Some((prefix, suffix)) = split_inline_label(trimmed, LABELS)
            && suffix.chars().any(|c| c.is_ascii_digit() || c == '*')
        {
            out.push_str(prefix);
            out.push_str("[REDACTED_ACCOUNT]");
            out.push_str(ws);
            idx += 1;
            continue;
        }

        // Two-token pattern like `ACCT 12345678` or `CARD ****1234`
        let clean_label = lower.trim_matches(|c: char| !c.is_ascii_alphanumeric());
        if LABELS.contains(&clean_label) && idx + 1 < tokens.len() {
            let next_trimmed = tokens[idx + 1].trim_end();
            let next_ws = &tokens[idx + 1][next_trimmed.len()..];
            if looks_like_masked_or_numeric_id(next_trimmed) {
                out.push_str(trimmed);
                out.push_str(ws);
                out.push_str("[REDACTED_ACCOUNT]");
                out.push_str(next_ws);
                idx += 2;
                continue;
            }
        }

        out.push_str(token);
        idx += 1;
    }
    out
}

fn split_inline_label<'a>(token: &'a str, labels: &[&str]) -> Option<(&'a str, &'a str)> {
    let lower = token.to_ascii_lowercase();
    for label in labels {
        if let Some(rest) = lower.strip_prefix(label)
            && let Some(first_sep) = rest.chars().next()
            && matches!(first_sep, '#' | ':' | '=' | '-' | '/')
        {
            let prefix_len = label.len() + first_sep.len_utf8();
            return Some((&token[..prefix_len], &token[prefix_len..]));
        }
    }
    None
}

fn looks_like_masked_or_numeric_id(token: &str) -> bool {
    let core = token.trim_matches(|c: char| matches!(c, ',' | '.' | ';' | ')' | '('));
    if core.is_empty() {
        return false;
    }
    let digit_count = core.chars().filter(char::is_ascii_digit).count();
    let mask_count = core.chars().filter(|&c| c == '*' || c == 'x' || c == 'X').count();
    digit_count >= 4
        && core
            .chars()
            .all(|c| c.is_ascii_digit() || matches!(c, '*' | 'x' | 'X' | '-' | '#'))
        || (mask_count >= 2 && digit_count >= 2)
}

fn redact_ibans(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for part in input.split_inclusive(char::is_whitespace) {
        let trimmed = part.trim_end();
        let ws = &part[trimmed.len()..];
        let clean = trimmed.trim_matches(|c: char| !c.is_ascii_alphanumeric());
        if is_iban_like(clean) {
            out.push_str("[REDACTED_IBAN]");
        } else {
            out.push_str(trimmed);
        }
        out.push_str(ws);
    }
    out
}

fn is_iban_like(s: &str) -> bool {
    let bytes = s.as_bytes();
    if !(15..=34).contains(&bytes.len()) {
        return false;
    }
    bytes[0].is_ascii_uppercase()
        && bytes[1].is_ascii_uppercase()
        && bytes[2].is_ascii_digit()
        && bytes[3].is_ascii_digit()
        && bytes[4..].iter().all(u8::is_ascii_alphanumeric)
        && bytes[4..].iter().filter(|b| b.is_ascii_digit()).count() >= 6
}

fn redact_digit_sequences(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;

    while i < chars.len() {
        // Preserve ISO dates (YYYY-MM-DD) when not embedded in a longer numeric run.
        if i + 10 <= chars.len()
            && (i == 0 || !chars[i - 1].is_ascii_alphanumeric())
            && (i + 10 == chars.len() || (!chars[i + 10].is_ascii_digit() && chars[i + 10] != '-'))
        {
            let slice: String = chars[i..i + 10].iter().collect();
            if is_iso_date(&slice) {
                out.push_str(&slice);
                i += 10;
                continue;
            }
        }

        // Redact SSN patterns (DDD-DD-DDDD).
        if i + 11 <= chars.len()
            && (i == 0 || !chars[i - 1].is_ascii_alphanumeric())
            && (i + 11 == chars.len() || (!chars[i + 11].is_ascii_digit() && chars[i + 11] != '-'))
        {
            let slice: String = chars[i..i + 11].iter().collect();
            if is_ssn_pattern(&slice) {
                out.push_str("[REDACTED_ID]");
                i += 11;
                continue;
            }
        }

        // Redact masked card patterns like `****5678` or `****-****-****-5678`.
        if chars[i] == '*'
            && i + 1 < chars.len()
            && chars[i + 1] == '*'
            && (i == 0 || !chars[i - 1].is_ascii_alphanumeric())
            && let Some(end) = scan_masked_card(&chars, i)
        {
            out.push_str("[REDACTED_CARD]");
            i = end;
            continue;
        }

        if chars[i].is_ascii_digit() {
            let prev_alpha = i > 0 && chars[i - 1].is_ascii_alphabetic();
            if prev_alpha {
                out.push(chars[i]);
                i += 1;
                continue;
            }

            if let Some(end) = scan_card_number(&chars, i) {
                out.push_str("[REDACTED_CARD]");
                i = end;
                continue;
            }

            // Contiguous or hyphen-grouped numeric identifier (>= 7 digits, e.g. account/phone/ref).
            let (digit_count, end) = scan_numeric_run(&chars, i);
            if digit_count >= 7 {
                out.push_str("[REDACTED_NUM]");
                i = end;
                continue;
            }

            let span: String = chars[i..end].iter().collect();
            out.push_str(&span);
            i = end;
            continue;
        }

        out.push(chars[i]);
        i += 1;
    }

    out
}

fn scan_masked_card(chars: &[char], start: usize) -> Option<usize> {
    let mut j = start;
    let mut stars = 0usize;
    let mut digits = 0usize;
    let mut last_end = start;
    let mut sep: Option<char> = None;

    while j < chars.len() {
        if chars[j] == '*' {
            stars += 1;
            j += 1;
            last_end = j;
        } else if chars[j].is_ascii_digit() {
            digits += 1;
            j += 1;
            last_end = j;
        } else if matches!(chars[j], '-' | ' ')
            && digits == 0
            && j + 1 < chars.len()
            && (chars[j + 1] == '*' || chars[j + 1].is_ascii_digit())
        {
            match sep {
                None => sep = Some(chars[j]),
                Some(s) if s == chars[j] => {}
                _ => break,
            }
            j += 1;
        } else {
            break;
        }
    }

    if stars >= 3 && digits >= 4 {
        Some(last_end)
    } else {
        None
    }
}

fn scan_card_number(chars: &[char], start: usize) -> Option<usize> {
    let mut j = start;
    let mut digits = 0usize;
    let mut group_len = 0usize;
    let mut sep: Option<char> = None;
    let mut last_end = start;

    while j < chars.len() {
        if chars[j].is_ascii_digit() {
            digits += 1;
            group_len += 1;
            j += 1;
            last_end = j;
            if digits > 19 {
                return None;
            }
        } else if matches!(chars[j], '-' | ' ')
            && j + 1 < chars.len()
            && chars[j + 1].is_ascii_digit()
            && (2..=6).contains(&group_len)
        {
            match sep {
                None => sep = Some(chars[j]),
                Some(s) if s == chars[j] => {}
                _ => break,
            }
            group_len = 0;
            j += 1;
        } else {
            break;
        }
    }

    if (13..=19).contains(&digits)
        && (last_end == chars.len() || !chars[last_end].is_ascii_alphanumeric())
    {
        Some(last_end)
    } else {
        None
    }
}

fn scan_numeric_run(chars: &[char], start: usize) -> (usize, usize) {
    let mut j = start;
    let mut digits = 0usize;
    let mut last_end = start;
    while j < chars.len() {
        if chars[j].is_ascii_digit() {
            digits += 1;
            j += 1;
            last_end = j;
        } else if chars[j] == '-' && j + 1 < chars.len() && chars[j + 1].is_ascii_digit() {
            j += 1;
        } else {
            break;
        }
    }
    (digits, last_end)
}

fn is_iso_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b[0..4].iter().all(u8::is_ascii_digit)
        && b[4] == b'-'
        && b[5..7].iter().all(u8::is_ascii_digit)
        && b[7] == b'-'
        && b[8..10].iter().all(u8::is_ascii_digit)
}

fn is_ssn_pattern(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 11
        && b[0..3].iter().all(u8::is_ascii_digit)
        && b[3] == b'-'
        && b[4..6].iter().all(u8::is_ascii_digit)
        && b[6] == b'-'
        && b[7..11].iter().all(u8::is_ascii_digit)
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct PlaybookSummaryDto {
    pub id: String,
    pub name: String,
    pub category: String,
    pub website: Option<String>,
    pub difficulty: CancellationDifficulty,
    pub requires_support_contact: bool,
    pub dark_patterns: Vec<DarkPattern>,
    pub direct_url: Option<String>,
    pub billing_descriptors: Vec<String>,
}

impl PlaybookSummaryDto {
    #[must_use]
    pub fn from_playbook(pb: &VendorPlaybook) -> Self {
        Self {
            id: pb.id.clone(),
            name: pb.name.clone(),
            category: pb.category.as_str().to_owned(),
            website: sanitize_http_url(Some(&pb.website)),
            difficulty: pb.cancellation.difficulty,
            requires_support_contact: pb.cancellation.requires_support_contact,
            dark_patterns: pb.cancellation.dark_patterns.clone(),
            direct_url: sanitize_http_url(pb.cancellation.direct_url.as_deref()),
            billing_descriptors: pb.billing_descriptors.clone(),
        }
    }
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct CancellationGuideDto {
    pub id: String,
    pub name: String,
    pub category: String,
    pub website: Option<String>,
    pub difficulty: CancellationDifficulty,
    pub requires_support_contact: bool,
    pub dark_patterns: Vec<DarkPattern>,
    pub direct_url: Option<String>,
    pub notes: Option<String>,
    pub steps: Vec<String>,
    pub email_template: Option<String>,
}

impl CancellationGuideDto {
    #[must_use]
    pub fn from_playbook(pb: &VendorPlaybook) -> Self {
        Self {
            id: pb.id.clone(),
            name: pb.name.clone(),
            category: pb.category.as_str().to_owned(),
            website: sanitize_http_url(Some(&pb.website)),
            difficulty: pb.cancellation.difficulty,
            requires_support_contact: pb.cancellation.requires_support_contact,
            dark_patterns: pb.cancellation.dark_patterns.clone(),
            direct_url: sanitize_http_url(pb.cancellation.direct_url.as_deref()),
            notes: pb.cancellation.notes.clone(),
            steps: pb.cancellation.steps.clone(),
            email_template: pb.cancellation.email_template.clone(),
        }
    }
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct SubscriptionDto {
    pub id: String,
    pub vendor_id: Option<String>,
    pub display_name: String,
    pub category: String,
    pub price: Money,
    pub billing_cycle: BillingCycle,
    pub next_billing_date: Option<String>,
    pub is_trial: bool,
    pub trial_ends_at: Option<String>,
    pub status: SubscriptionStatus,
    pub notes_redacted: Option<String>,
    pub playbook_difficulty: Option<CancellationDifficulty>,
    pub dark_patterns: Vec<DarkPattern>,
    pub cancel_url: Option<String>,
}

impl SubscriptionDto {
    #[must_use]
    pub fn from_subscription(sub: &Subscription, playbook: Option<&VendorPlaybook>) -> Self {
        Self {
            id: sub.id.clone(),
            vendor_id: sub.vendor_id.clone(),
            display_name: redact_sensitive_text(&sub.display_name),
            category: sub.category.clone(),
            price: sub.price.clone(),
            billing_cycle: sub.billing_cycle,
            next_billing_date: sub.next_billing_date.map(|d| d.to_string()),
            is_trial: sub.is_trial,
            trial_ends_at: sub.trial_ends_at.map(|d| d.to_string()),
            status: sub.status,
            notes_redacted: sub.notes.as_deref().map(redact_sensitive_text),
            playbook_difficulty: playbook.map(|pb| pb.cancellation.difficulty),
            dark_patterns: playbook
                .map(|pb| pb.cancellation.dark_patterns.clone())
                .unwrap_or_default(),
            cancel_url: playbook.and_then(|pb| sanitize_http_url(pb.cancellation.direct_url.as_deref())),
        }
    }
}
