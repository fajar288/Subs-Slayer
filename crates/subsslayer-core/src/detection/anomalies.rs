use std::collections::BTreeMap;

use jiff::civil::Date;
use serde::{Deserialize, Serialize};

use crate::domain::{Currency, Money, Subscription, SubscriptionStatus, Transaction};

/// Default minimum relative increase required to flag a price-creep alert (`> 3%`).
pub const DEFAULT_PRICE_CREEP_THRESHOLD_PERCENT: f64 = 3.0;

/// Detected silent price increase against historical charges for a recurring service.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PriceCreepFinding {
    pub subscription_id: Option<String>,
    pub vendor_id: Option<String>,
    pub display_name: String,
    pub previous_average: Money,
    pub latest_amount: Money,
    pub increase_minor: i64,
    pub increase_percent: f64,
    pub latest_charged_at: Date,
}

/// Detects silent price hikes (`> threshold_percent`, default `3.0%`) by comparing the
/// most recent charge against the mean of prior historical cycles.
#[must_use]
pub fn detect_price_creep(
    subscription_id: Option<String>,
    vendor_id: Option<String>,
    display_name: impl Into<String>,
    charges: &[Transaction],
    threshold_percent: f64,
) -> Option<PriceCreepFinding> {
    let mut outflows: Vec<&Transaction> = charges
        .iter()
        .filter(|tx| tx.amount.amount_minor < 0)
        .collect();

    if outflows.len() < 2 {
        return None;
    }

    outflows.sort_by_key(|tx| (tx.booked_at, tx.created_at));
    let latest = outflows.last().copied()?;
    let currency: &Currency = &latest.amount.currency;

    let prior: Vec<i64> = outflows[..outflows.len() - 1]
        .iter()
        .filter(|tx| &tx.amount.currency == currency)
        .map(|tx| tx.amount.amount_minor.abs())
        .collect();

    if prior.is_empty() {
        return None;
    }

    let prior_sum: i128 = prior.iter().map(|&v| i128::from(v)).sum();
    let prior_avg_f64 = prior_sum as f64 / prior.len() as f64;
    if prior_avg_f64 <= 0.0 {
        return None;
    }

    let latest_abs = latest.amount.amount_minor.abs();
    let increase_percent = ((latest_abs as f64 - prior_avg_f64) / prior_avg_f64) * 100.0;
    if increase_percent <= threshold_percent {
        return None;
    }

    let previous_average_minor = prior_avg_f64.round() as i64;
    let increase_minor = latest_abs - previous_average_minor;

    Some(PriceCreepFinding {
        subscription_id,
        vendor_id,
        display_name: display_name.into(),
        previous_average: Money::new(previous_average_minor, currency.clone()),
        latest_amount: Money::new(latest_abs, currency.clone()),
        increase_minor,
        increase_percent,
        latest_charged_at: latest.booked_at,
    })
}

/// Group of active subscriptions competing in the same category (e.g., `ai-assistant`, `cloud-storage`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CategoryOverlap {
    pub category: String,
    pub subscriptions: Vec<Subscription>,
    /// Annualized cost per currency across the overlapping subscriptions.
    pub total_annual_by_currency: Vec<Money>,
}

/// Detects duplicate/overlapping active subscriptions within the same category
/// (`>= 2` active plans in one category, excluding `"other"`).
#[must_use]
pub fn detect_category_overlaps(subscriptions: &[Subscription]) -> Vec<CategoryOverlap> {
    let mut by_category: BTreeMap<String, Vec<Subscription>> = BTreeMap::new();

    for sub in subscriptions {
        if sub.status != SubscriptionStatus::Active {
            continue;
        }
        let category = sub.category.trim().to_ascii_lowercase();
        if category.is_empty() || category == "other" {
            continue;
        }
        by_category.entry(category).or_default().push(sub.clone());
    }

    let mut overlaps = Vec::new();
    for (category, mut subs) in by_category {
        if subs.len() < 2 {
            continue;
        }
        subs.sort_by(|a, b| a.display_name.cmp(&b.display_name));

        let mut totals: BTreeMap<Currency, i64> = BTreeMap::new();
        for sub in &subs {
            if let Ok(annual) = sub.annualized_price() {
                let entry = totals.entry(annual.currency).or_insert(0);
                *entry = entry.saturating_add(annual.amount_minor);
            }
        }
        let total_annual_by_currency = totals
            .into_iter()
            .map(|(currency, amount_minor)| Money::new(amount_minor, currency))
            .collect();

        overlaps.push(CategoryOverlap {
            category,
            subscriptions: subs,
            total_annual_by_currency,
        });
    }

    overlaps.sort_by_key(|a| std::cmp::Reverse(a.subscriptions.len()));
    overlaps
}

#[cfg(test)]
mod tests {
    use jiff::{Timestamp, civil::date};

    use super::*;
    use crate::domain::{BillingCycle, NewSubscription};

    #[test]
    fn flags_price_creep_above_three_percent_and_ignores_small_fx_jitter() {
        let usd = Currency::new("USD").unwrap();
        let now = Timestamp::now();

        let hiked = vec![
            Transaction::new("s1", "NETFLIX", Money::new(-1549, usd.clone()), date(2026, 9, 1), now).unwrap(),
            Transaction::new("s1", "NETFLIX", Money::new(-1549, usd.clone()), date(2026, 10, 1), now).unwrap(),
            Transaction::new("s1", "NETFLIX", Money::new(-1799, usd.clone()), date(2026, 11, 1), now).unwrap(),
        ];

        let finding = detect_price_creep(
            Some("sub-1".to_owned()),
            Some("netflix".to_owned()),
            "Netflix",
            &hiked,
            DEFAULT_PRICE_CREEP_THRESHOLD_PERCENT,
        )
        .expect("16.1% increase must be flagged");

        assert_eq!(finding.previous_average.amount_minor, 1549);
        assert_eq!(finding.latest_amount.amount_minor, 1799);
        assert_eq!(finding.increase_minor, 250);
        assert!(finding.increase_percent > 16.0);

        // 1.5% FX jitter should NOT trigger the >3% threshold
        let jitter = vec![
            Transaction::new("s1", "SPOTIFY", Money::new(-1000, usd.clone()), date(2026, 9, 1), now).unwrap(),
            Transaction::new("s1", "SPOTIFY", Money::new(-1015, usd), date(2026, 10, 1), now).unwrap(),
        ];
        assert!(
            detect_price_creep(
                None,
                Some("spotify".to_owned()),
                "Spotify",
                &jitter,
                DEFAULT_PRICE_CREEP_THRESHOLD_PERCENT,
            )
            .is_none()
        );
    }

    #[test]
    fn detects_active_category_overlaps_and_ignores_slayed() {
        let usd = Currency::new("USD").unwrap();
        let now = Timestamp::now();

        let make = |name: &str, cat: &str, minor: i64, slayed: bool| {
            let mut s = Subscription::new(
                NewSubscription {
                    vendor_id: None,
                    display_name: name.to_owned(),
                    category: cat.to_owned(),
                    price: Money::new(minor, usd.clone()),
                    billing_cycle: BillingCycle::Monthly,
                    next_billing_date: None,
                    is_trial: false,
                    trial_ends_at: None,
                    notes: None,
                },
                now,
            )
            .unwrap();
            if slayed {
                s.mark_slayed(now);
            }
            s
        };

        let subs = vec![
            make("ChatGPT Plus", "ai-assistant", 2000, false),
            make("Claude Pro", "ai-assistant", 2000, false),
            make("Dropbox Plus", "cloud-storage", 1199, false),
            make("Google One", "cloud-storage", 999, true), // slayed: should not overlap
        ];

        let overlaps = detect_category_overlaps(&subs);
        assert_eq!(overlaps.len(), 1);
        assert_eq!(overlaps[0].category, "ai-assistant");
        assert_eq!(overlaps[0].subscriptions.len(), 2);
        assert_eq!(overlaps[0].total_annual_by_currency[0].amount_minor, 48000);
    }
}
