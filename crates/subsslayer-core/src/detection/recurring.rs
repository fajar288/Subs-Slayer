use std::collections::{BTreeMap, HashMap};

use jiff::ToSpan;
use jiff::civil::Date;
use serde::{Deserialize, Serialize};

use crate::domain::{BillingCycle, Currency, Money, Transaction};
use crate::playbooks::PlaybookRegistry;

use super::normalizer::normalize_merchant;

/// Configuration thresholds for recurring billing cycle clustering.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecurringDetectionConfig {
    /// Minimum number of matching transactions required to infer a recurring subscription.
    pub min_occurrences: usize,
    /// Include positive (refund/credit) transactions instead of only outflows (`amount_minor < 0`).
    pub expenses_only: bool,
}

impl Default for RecurringDetectionConfig {
    fn default() -> Self {
        Self {
            min_occurrences: 2,
            expenses_only: true,
        }
    }
}

/// A recurring subscription candidate inferred from clustered historical transactions.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DetectedSubscription {
    pub vendor_id: Option<String>,
    pub display_name: String,
    pub category: String,
    pub normalized_key: String,
    pub billing_cycle: BillingCycle,
    pub latest_price: Money,
    pub average_price: Money,
    pub last_charged_at: Date,
    pub next_billing_date: Option<Date>,
    pub occurrence_count: usize,
    pub transaction_ids: Vec<String>,
    pub confidence: f64,
}

/// Detects recurring subscriptions from normalized transactions using interval clustering
/// with weekend and holiday drift tolerance.
#[must_use]
pub fn detect_recurring_subscriptions(
    transactions: &[Transaction],
    registry: &PlaybookRegistry,
    config: &RecurringDetectionConfig,
) -> Vec<DetectedSubscription> {
    #[derive(Clone)]
    struct TxEntry<'a> {
        tx: &'a Transaction,
        vendor_id: Option<String>,
        display_name: String,
        category: String,
    }

    let mut groups: BTreeMap<(String, Currency), Vec<TxEntry<'_>>> = BTreeMap::new();

    for tx in transactions {
        if config.expenses_only && tx.amount.amount_minor >= 0 {
            continue;
        }

        let norm = normalize_merchant(&tx.raw_description, registry);
        let group_key = if let Some(vid) = &norm.vendor_id {
            format!("vendor:{vid}")
        } else if let Some(existing) = &tx.normalized_merchant {
            let trimmed = existing.trim().to_ascii_uppercase();
            if trimmed.is_empty() {
                format!("merchant:{}", norm.cleaned_name)
            } else {
                format!("merchant:{trimmed}")
            }
        } else {
            format!("merchant:{}", norm.cleaned_name)
        };

        let category = norm
            .category
            .map(|c| c.as_str())
            .unwrap_or("other")
            .to_owned();

        groups
            .entry((group_key, tx.amount.currency.clone()))
            .or_default()
            .push(TxEntry {
                tx,
                vendor_id: norm.vendor_id,
                display_name: norm.display_name,
                category,
            });
    }

    let mut detected = Vec::new();

    for ((normalized_key, currency), mut entries) in groups {
        if entries.len() < config.min_occurrences {
            continue;
        }

        entries.sort_by_key(|e| (e.tx.booked_at, e.tx.created_at));

        // Collapse same-day duplicate charges? No — keep unique dates for interval calculation,
        // while still retaining all transaction IDs in the cluster.
        let mut unique_dates: Vec<Date> = Vec::with_capacity(entries.len());
        for entry in &entries {
            if unique_dates.last().copied() != Some(entry.tx.booked_at) {
                unique_dates.push(entry.tx.booked_at);
            }
        }
        if unique_dates.len() < config.min_occurrences {
            continue;
        }

        let intervals: Vec<i64> = unique_dates
            .windows(2)
            .filter_map(|w| w[0].until(w[1]).ok().map(|span| i64::from(span.get_days())))
            .collect();

        if intervals.is_empty() {
            continue;
        }

        let Some((cycle, interval_confidence)) = classify_billing_cycle(&intervals) else {
            continue;
        };

        let latest_entry = entries.last().expect("entries non-empty");
        let latest_abs = latest_entry.tx.amount.amount_minor.abs();
        let sum_abs: i128 = entries
            .iter()
            .map(|e| i128::from(e.tx.amount.amount_minor.abs()))
            .sum();
        let avg_abs = (sum_abs / entries.len() as i128) as i64;

        let next_billing_date = estimate_next_billing_date(latest_entry.tx.booked_at, cycle);

        // Pick most common vendor_id/display_name in cluster (all share the same group key).
        let vendor_id = latest_entry.vendor_id.clone();
        let display_name = latest_entry.display_name.clone();
        let category = latest_entry.category.clone();
        let transaction_ids = entries.iter().map(|e| e.tx.id.clone()).collect();

        let count_bonus = ((entries.len().min(6) as f64) - 2.0) * 0.03;
        let confidence = (interval_confidence + count_bonus).clamp(0.0, 1.0);

        detected.push(DetectedSubscription {
            vendor_id,
            display_name,
            category,
            normalized_key,
            billing_cycle: cycle,
            latest_price: Money::new(latest_abs, currency.clone()),
            average_price: Money::new(avg_abs, currency),
            last_charged_at: latest_entry.tx.booked_at,
            next_billing_date,
            occurrence_count: entries.len(),
            transaction_ids,
            confidence,
        });
    }

    detected.sort_by(|a, b| {
        b.confidence
            .partial_cmp(&a.confidence)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.display_name.cmp(&b.display_name))
    });
    detected
}

/// Classifies a sequence of day intervals between charges into a [`BillingCycle`]
/// with tolerance for weekend/bank-holiday posting drift.
#[must_use]
pub fn classify_billing_cycle(intervals_days: &[i64]) -> Option<(BillingCycle, f64)> {
    if intervals_days.is_empty() {
        return None;
    }

    let candidates: &[(BillingCycle, i64, i64)] = &[
        (BillingCycle::Weekly, 7, 2),
        (BillingCycle::Biweekly, 14, 3),
        (BillingCycle::Monthly, 30, 4), // Covers 28..=31 + ±3 day weekend/holiday drift
        (BillingCycle::Quarterly, 91, 6),
        (BillingCycle::Semiannual, 182, 8),
        (BillingCycle::Annual, 365, 7),
    ];

    let mut best: Option<(BillingCycle, f64)> = None;

    for &(cycle, target, tolerance) in candidates {
        let mut matched = 0usize;
        let mut total_err = 0.0f64;

        for &gap in intervals_days {
            // For monthly cycles, measure distance from [28, 31] natural month lengths first.
            let diff = if cycle == BillingCycle::Monthly {
                if (28..=31).contains(&gap) {
                    0
                } else if gap < 28 {
                    28 - gap
                } else {
                    gap - 31
                }
            } else {
                (gap - target).abs()
            };

            let effective_tol = if cycle == BillingCycle::Monthly {
                3
            } else {
                tolerance
            };

            if diff <= effective_tol {
                matched += 1;
                total_err += diff as f64 / (effective_tol.max(1) as f64);
            }
        }

        let match_ratio = matched as f64 / intervals_days.len() as f64;
        if match_ratio >= 0.70 {
            let avg_err = total_err / matched.max(1) as f64;
            let score = (match_ratio * 0.85) + ((1.0 - avg_err) * 0.15);
            if best.is_none_or(|(_, best_score)| score > best_score) {
                best = Some((cycle, score));
            }
        }
    }

    if best.is_some() {
        return best;
    }

    // Fallback for consistent custom day cadences (e.g., 45-day or 60-day billing).
    let mean = intervals_days.iter().sum::<i64>() as f64 / intervals_days.len() as f64;
    if (5.0..=400.0).contains(&mean) {
        let max_dev = intervals_days
            .iter()
            .map(|&d| (d as f64 - mean).abs())
            .fold(0.0f64, f64::max);
        if max_dev <= (mean * 0.12).max(2.0) {
            let days = mean.round().clamp(1.0, f64::from(u16::MAX)) as u16;
            return Some((BillingCycle::CustomDays(days), 0.72));
        }
    }

    None
}

/// Estimates the next expected billing date from the latest charge date and inferred cycle.
#[must_use]
pub fn estimate_next_billing_date(last_charged: Date, cycle: BillingCycle) -> Option<Date> {
    match cycle {
        BillingCycle::Weekly => last_charged.checked_add(7.days()).ok(),
        BillingCycle::Biweekly => last_charged.checked_add(14.days()).ok(),
        BillingCycle::Monthly => last_charged.checked_add(1.month()).ok(),
        BillingCycle::Quarterly => last_charged.checked_add(3.months()).ok(),
        BillingCycle::Semiannual => last_charged.checked_add(6.months()).ok(),
        BillingCycle::Annual => last_charged.checked_add(1.year()).ok(),
        BillingCycle::CustomDays(days) => last_charged.checked_add(i64::from(days).days()).ok(),
    }
}

/// Groups transaction counts by detected vendor id (helper for diagnostics).
#[must_use]
pub fn summarize_vendor_counts(detected: &[DetectedSubscription]) -> HashMap<String, usize> {
    let mut counts = HashMap::new();
    for item in detected {
        if let Some(vid) = &item.vendor_id {
            *counts.entry(vid.clone()).or_insert(0) += 1;
        }
    }
    counts
}

#[cfg(test)]
mod tests {
    use jiff::{Timestamp, civil::date};

    use super::*;
    use crate::domain::{Currency, Money, Transaction};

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
    fn detects_monthly_with_weekend_drift_and_annual_cycles() {
        let registry = load_test_registry();
        let usd = Currency::new("USD").unwrap();
        let now = Timestamp::now();

        let txs = vec![
            // Netflix monthly with weekend posting drift (Jan 31 -> Mar 02 -> Mar 31 -> May 01)
            Transaction::new(
                "src-1",
                "POS DEBIT NETFLIX.COM 866-579-7172",
                Money::new(-1549, usd.clone()),
                date(2026, 1, 31),
                now,
            )
            .unwrap(),
            Transaction::new(
                "src-1",
                "RECURRING NETFLIX *866",
                Money::new(-1549, usd.clone()),
                date(2026, 3, 2),
                now,
            )
            .unwrap(),
            Transaction::new(
                "src-1",
                "NETFLIX.COM",
                Money::new(-1549, usd.clone()),
                date(2026, 3, 31),
                now,
            )
            .unwrap(),
            Transaction::new(
                "src-1",
                "NETFLIX.COM",
                Money::new(-1799, usd.clone()),
                date(2026, 5, 1),
                now,
            )
            .unwrap(),
            // 1Password annual (365 days apart)
            Transaction::new(
                "src-1",
                "1PASSWORD.COM",
                Money::new(-3588, usd.clone()),
                date(2025, 4, 10),
                now,
            )
            .unwrap(),
            Transaction::new(
                "src-1",
                "1PASSWORD.COM",
                Money::new(-3588, usd.clone()),
                date(2026, 4, 10),
                now,
            )
            .unwrap(),
            // One-off noise (should NOT be flagged)
            Transaction::new(
                "src-1",
                "LOCAL COFFEE SHOP",
                Money::new(-450, usd),
                date(2026, 4, 15),
                now,
            )
            .unwrap(),
        ];

        let detected = detect_recurring_subscriptions(
            &txs,
            &registry,
            &RecurringDetectionConfig::default(),
        );

        assert_eq!(detected.len(), 2);
        let netflix = detected
            .iter()
            .find(|d| d.vendor_id.as_deref() == Some("netflix"))
            .expect("netflix detected");
        assert_eq!(netflix.billing_cycle, BillingCycle::Monthly);
        assert_eq!(netflix.occurrence_count, 4);
        assert_eq!(netflix.latest_price.amount_minor, 1799);
        assert_eq!(netflix.next_billing_date, Some(date(2026, 6, 1)));

        let one_pw = detected
            .iter()
            .find(|d| d.vendor_id.as_deref() == Some("1password"))
            .expect("1password detected");
        assert_eq!(one_pw.billing_cycle, BillingCycle::Annual);
        assert_eq!(one_pw.next_billing_date, Some(date(2027, 4, 10)));
    }

    #[test]
    fn detects_weekly_and_quarterly_cycles() {
        assert_eq!(
            classify_billing_cycle(&[7, 8, 6, 7]).map(|(c, _)| c),
            Some(BillingCycle::Weekly)
        );
        assert_eq!(
            classify_billing_cycle(&[90, 92, 91]).map(|(c, _)| c),
            Some(BillingCycle::Quarterly)
        );
    }
}
