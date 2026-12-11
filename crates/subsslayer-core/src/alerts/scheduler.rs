use std::collections::HashSet;

use jiff::{Timestamp, ToSpan, civil::Date};

use crate::domain::{
    Alert, AlertChannel, AlertRule, AlertTriggerKind, Subscription, SubscriptionStatus,
};
use crate::error::{Result, SubsSlayerError, ValidationError};

/// Options controlling how upcoming alerts are materialized from [`AlertRule`] entries.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AlertScheduleOptions {
    /// UTC hour of day (`0..=23`) at which reminder timestamps are scheduled.
    pub reminder_hour_utc: i8,
    /// When `true`, if a rule's lead date already passed but the target date is today or
    /// in the future, schedule an immediate catch-up alert at `now`.
    pub catch_up_active_window: bool,
}

impl Default for AlertScheduleOptions {
    fn default() -> Self {
        Self {
            reminder_hour_utc: 9,
            catch_up_active_window: true,
        }
    }
}

/// Returns the default MVP alert rules (H-3 and H-1 for both trial endings and renewals).
pub fn default_mvp_alert_rules() -> Result<Vec<AlertRule>> {
    Ok(vec![
        AlertRule::new(
            "H-3 Trial Ending",
            AlertTriggerKind::TrialEnding,
            3,
            vec![AlertChannel::DesktopNotification, AlertChannel::CalendarIcs],
        )?,
        AlertRule::new(
            "H-1 Trial Ending",
            AlertTriggerKind::TrialEnding,
            1,
            vec![AlertChannel::DesktopNotification],
        )?,
        AlertRule::new(
            "H-3 Renewal Upcoming",
            AlertTriggerKind::RenewalUpcoming,
            3,
            vec![AlertChannel::DesktopNotification, AlertChannel::CalendarIcs],
        )?,
        AlertRule::new(
            "H-1 Renewal Upcoming",
            AlertTriggerKind::RenewalUpcoming,
            1,
            vec![AlertChannel::DesktopNotification],
        )?,
    ])
}

/// Schedules new [`Alert`] instances for active subscriptions against enabled [`AlertRule`]s,
/// deduplicating against `existing_alerts` so repeated runs remain idempotent.
pub fn schedule_alerts_for_subscriptions(
    subscriptions: &[Subscription],
    rules: &[AlertRule],
    existing_alerts: &[Alert],
    options: &AlertScheduleOptions,
    now: Timestamp,
) -> Result<Vec<Alert>> {
    if !(0..=23).contains(&options.reminder_hour_utc) {
        return Err(SubsSlayerError::Validation(
            ValidationError::InvalidDateRange {
                detail: format!(
                    "reminder_hour_utc must be 0..=23, got {}",
                    options.reminder_hour_utc
                ),
            },
        ));
    }

    let today = now.to_zoned_datetime(jiff::tz::TimeZone::UTC).date();
    let mut seen: HashSet<(String, Option<String>, AlertChannel)> = existing_alerts
        .iter()
        .map(|a| (a.subscription_id.clone(), a.rule_id.clone(), a.channel))
        .collect();

    let mut scheduled = Vec::new();

    for sub in subscriptions {
        if sub.status != SubscriptionStatus::Active {
            continue;
        }

        for rule in rules {
            if !rule.enabled {
                continue;
            }

            let Some(target_date) = target_date_for_rule(sub, rule.trigger_kind) else {
                continue;
            };
            if target_date < today {
                continue;
            }

            let lead_days_i64 = i64::from(rule.lead_days);
            let trigger_date = target_date.checked_sub(lead_days_i64.days()).map_err(|err| {
                SubsSlayerError::Validation(ValidationError::InvalidDateRange {
                    detail: format!("failed to subtract {lead_days_i64} days from {target_date}: {err}"),
                })
            })?;

            let mut trigger_at = if trigger_date < today {
                if options.catch_up_active_window {
                    now
                } else {
                    continue;
                }
            } else {
                date_at_utc_hour(trigger_date, options.reminder_hour_utc)?
            };
            if trigger_at < now {
                if options.catch_up_active_window {
                    trigger_at = now;
                } else {
                    continue;
                }
            }

            for &channel in &rule.channels {
                let dedup_key = (sub.id.clone(), Some(rule.id.clone()), channel);
                if !seen.insert(dedup_key) {
                    continue;
                }

                scheduled.push(Alert::new(
                    &sub.id,
                    Some(rule.id.clone()),
                    trigger_at,
                    channel,
                    now,
                )?);
            }
        }
    }

    scheduled.sort_by_key(|a| a.trigger_at);
    Ok(scheduled)
}

fn target_date_for_rule(sub: &Subscription, kind: AlertTriggerKind) -> Option<Date> {
    match kind {
        AlertTriggerKind::TrialEnding => {
            if sub.is_trial || sub.trial_ends_at.is_some() {
                sub.trial_ends_at
            } else {
                None
            }
        }
        AlertTriggerKind::RenewalUpcoming => sub.next_billing_date,
        AlertTriggerKind::PriceCreep | AlertTriggerKind::OverlapDetected => None,
    }
}

fn date_at_utc_hour(date: Date, hour: i8) -> Result<Timestamp> {
    let dt = date
        .at(hour, 0, 0, 0)
        .to_zoned_datetime(jiff::tz::TimeZone::UTC)
        .map_err(|err| {
            SubsSlayerError::Validation(ValidationError::InvalidDateRange {
                detail: format!("invalid UTC datetime for {date} at {hour:02}:00: {err}"),
            })
        })?;
    Ok(dt.timestamp())
}

#[cfg(test)]
mod tests {
    use jiff::civil::date;

    use super::*;
    use crate::domain::{BillingCycle, Currency, Money, NewSubscription};

    fn make_sub(trial_ends_at: Option<Date>, next_billing_date: Option<Date>, now: Timestamp) -> Subscription {
        let usd = Currency::new("USD").unwrap();
        Subscription::new(
            NewSubscription {
                vendor_id: Some("adobe-creative-cloud".to_owned()),
                display_name: "Adobe CC".to_owned(),
                category: "productivity".to_owned(),
                price: Money::new(5999, usd),
                billing_cycle: BillingCycle::Monthly,
                next_billing_date,
                is_trial: trial_ends_at.is_some(),
                trial_ends_at,
                notes: None,
            },
            now,
        )
        .unwrap()
    }

    #[test]
    fn schedules_h3_and_h1_alerts_and_deduplicates_reruns() {
        let now = date(2026, 12, 1)
            .at(8, 0, 0, 0)
            .to_zoned_datetime(jiff::tz::TimeZone::UTC)
            .unwrap()
            .timestamp();
        let rules = default_mvp_alert_rules().unwrap();
        let sub = make_sub(Some(date(2026, 12, 10)), Some(date(2026, 12, 11)), now);
        let subs = [sub.clone()];

        let alerts = schedule_alerts_for_subscriptions(
            &subs,
            &rules,
            &[],
            &AlertScheduleOptions::default(),
            now,
        )
        .unwrap();

        // Trial: H-3 (2 channels) + H-1 (1 channel) = 3; Renewal: H-3 (2) + H-1 (1) = 3 => 6 alerts
        assert_eq!(alerts.len(), 6);
        assert!(alerts.iter().all(|a| a.subscription_id == sub.id));

        // Re-running with existing alerts produces zero duplicates.
        let second_run = schedule_alerts_for_subscriptions(
            &subs,
            &rules,
            &alerts,
            &AlertScheduleOptions::default(),
            now,
        )
        .unwrap();
        assert!(second_run.is_empty());
    }

    #[test]
    fn skips_slayed_subscriptions_and_catches_up_within_active_window() {
        let now = date(2026, 12, 9)
            .at(12, 0, 0, 0)
            .to_zoned_datetime(jiff::tz::TimeZone::UTC)
            .unwrap()
            .timestamp();
        let rules = default_mvp_alert_rules().unwrap();

        let active_urgent = make_sub(Some(date(2026, 12, 10)), None, now);
        let mut slayed = make_sub(Some(date(2026, 12, 15)), None, now);
        slayed.mark_slayed(now);

        let alerts = schedule_alerts_for_subscriptions(
            &[active_urgent, slayed],
            &rules,
            &[],
            &AlertScheduleOptions::default(),
            now,
        )
        .unwrap();

        // Urgent trial ends tomorrow (Dec 10): H-3 (Dec 7) catches up at `now`, H-1 (Dec 9) is today.
        assert_eq!(alerts.len(), 3);
        assert!(alerts.iter().all(|a| a.trigger_at >= now));
    }
}
