use jiff::{Timestamp, civil::Date};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::money::Money;
use crate::error::{Result, SubsSlayerError, ValidationError};

/// Recurrence cadence for a subscription.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "type", content = "days", rename_all = "snake_case")]
pub enum BillingCycle {
    Weekly,
    Biweekly,
    Monthly,
    Quarterly,
    Semiannual,
    Annual,
    CustomDays(u16),
}

impl BillingCycle {
    /// Validates cycle invariants (e.g., `CustomDays` must be >= 1).
    pub fn validate(&self) -> Result<()> {
        if let Self::CustomDays(days) = self
            && *days == 0
        {
            return Err(SubsSlayerError::Validation(
                ValidationError::InvalidCustomDays { days: *days },
            ));
        }
        Ok(())
    }

    /// Computes approximate annualized cost in integer minor units (rounded to nearest unit).
    pub fn annualize_money(&self, amount: &Money) -> Result<Money> {
        self.validate()?;
        let minor = amount.amount_minor as i128;
        let annualized = match self {
            Self::Weekly => minor.checked_mul(52),
            Self::Biweekly => minor.checked_mul(26),
            Self::Monthly => minor.checked_mul(12),
            Self::Quarterly => minor.checked_mul(4),
            Self::Semiannual => minor.checked_mul(2),
            Self::Annual => Some(minor),
            Self::CustomDays(days) => {
                let d = i128::from(*days);
                minor.checked_mul(365).map(|num| (num + d / 2) / d)
            }
        }
        .ok_or(ValidationError::ArithmeticOverflow)?;

        let amount_minor =
            i64::try_from(annualized).map_err(|_| ValidationError::ArithmeticOverflow)?;
        Ok(Money::new(amount_minor, amount.currency.clone()))
    }
}

/// Lifecycle state of a tracked subscription.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SubscriptionStatus {
    Active,
    Paused,
    Slayed,
}

impl SubscriptionStatus {
    #[must_use]
    pub const fn as_str(&self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Paused => "paused",
            Self::Slayed => "slayed",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "active" => Some(Self::Active),
            "paused" => Some(Self::Paused),
            "slayed" => Some(Self::Slayed),
            _ => None,
        }
    }
}

/// Core subscription entity persisted in local SQLCipher storage.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Subscription {
    pub id: String,
    pub vendor_id: Option<String>,
    pub display_name: String,
    pub category: String,
    pub price: Money,
    pub billing_cycle: BillingCycle,
    pub next_billing_date: Option<Date>,
    pub is_trial: bool,
    pub trial_ends_at: Option<Date>,
    pub status: SubscriptionStatus,
    pub slayed_at: Option<Timestamp>,
    pub notes: Option<String>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

/// Parameters for constructing a new [`Subscription`].
#[derive(Debug, Clone)]
pub struct NewSubscription {
    pub vendor_id: Option<String>,
    pub display_name: String,
    pub category: String,
    pub price: Money,
    pub billing_cycle: BillingCycle,
    pub next_billing_date: Option<Date>,
    pub is_trial: bool,
    pub trial_ends_at: Option<Date>,
    pub notes: Option<String>,
}

impl Subscription {
    /// Creates a new active [`Subscription`] after validating required invariants.
    pub fn new(input: NewSubscription, now: Timestamp) -> Result<Self> {
        let display_name = input.display_name.trim().to_owned();
        if display_name.is_empty() {
            return Err(SubsSlayerError::Validation(ValidationError::EmptyField {
                field: "subscription.display_name",
            }));
        }

        let category = input.category.trim().to_ascii_lowercase();
        if category.is_empty() {
            return Err(SubsSlayerError::Validation(ValidationError::EmptyField {
                field: "subscription.category",
            }));
        }

        input.billing_cycle.validate()?;

        if input.is_trial && input.trial_ends_at.is_none() {
            return Err(SubsSlayerError::Validation(
                ValidationError::InvalidDateRange {
                    detail: "trial subscriptions must specify trial_ends_at".to_owned(),
                },
            ));
        }

        Ok(Self {
            id: Uuid::new_v4().to_string(),
            vendor_id: input.vendor_id,
            display_name,
            category,
            price: input.price,
            billing_cycle: input.billing_cycle,
            next_billing_date: input.next_billing_date,
            is_trial: input.is_trial,
            trial_ends_at: input.trial_ends_at,
            status: SubscriptionStatus::Active,
            slayed_at: None,
            notes: input.notes,
            created_at: now,
            updated_at: now,
        })
    }

    /// Marks the subscription as `Slayed` (cancelled) and records the timestamp.
    pub fn mark_slayed(&mut self, now: Timestamp) {
        self.status = SubscriptionStatus::Slayed;
        self.slayed_at = Some(now);
        self.updated_at = now;
    }

    /// Computes annualized cost for this subscription in its native currency.
    pub fn annualized_price(&self) -> Result<Money> {
        self.billing_cycle.annualize_money(&self.price)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::money::Currency;

    #[test]
    fn subscription_validates_and_slays() {
        let now = Timestamp::now();
        let usd = Currency::new("USD").unwrap();
        let mut sub = Subscription::new(
            NewSubscription {
                vendor_id: Some("netflix".to_owned()),
                display_name: "Netflix Standard".to_owned(),
                category: "streaming".to_owned(),
                price: Money::new(1549, usd),
                billing_cycle: BillingCycle::Monthly,
                next_billing_date: Some(jiff::civil::date(2026, 12, 20)),
                is_trial: false,
                trial_ends_at: None,
                notes: None,
            },
            now,
        )
        .unwrap();

        assert_eq!(sub.annualized_price().unwrap().amount_minor, 1549 * 12);
        assert_eq!(sub.status, SubscriptionStatus::Active);

        sub.mark_slayed(now);
        assert_eq!(sub.status, SubscriptionStatus::Slayed);
        assert_eq!(sub.slayed_at, Some(now));
    }

    #[test]
    fn trial_without_end_date_is_rejected() {
        let usd = Currency::new("USD").unwrap();
        let err = Subscription::new(
            NewSubscription {
                vendor_id: None,
                display_name: "Trial App".to_owned(),
                category: "productivity".to_owned(),
                price: Money::new(999, usd),
                billing_cycle: BillingCycle::Monthly,
                next_billing_date: None,
                is_trial: true,
                trial_ends_at: None,
                notes: None,
            },
            Timestamp::now(),
        )
        .unwrap_err();

        assert!(matches!(
            err,
            SubsSlayerError::Validation(ValidationError::InvalidDateRange { .. })
        ));
    }
}
