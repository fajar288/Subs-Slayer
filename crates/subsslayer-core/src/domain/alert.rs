use jiff::Timestamp;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::{Result, SubsSlayerError, ValidationError};

/// Delivery channel for renewal and trial reminders.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AlertChannel {
    DesktopNotification,
    CalendarIcs,
    InApp,
}

impl AlertChannel {
    #[must_use]
    pub const fn as_str(&self) -> &'static str {
        match self {
            Self::DesktopNotification => "desktop_notification",
            Self::CalendarIcs => "calendar_ics",
            Self::InApp => "in_app",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "desktop_notification" => Some(Self::DesktopNotification),
            "calendar_ics" => Some(Self::CalendarIcs),
            "in_app" => Some(Self::InApp),
            _ => None,
        }
    }
}

/// Event condition that triggers an [`AlertRule`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AlertTriggerKind {
    TrialEnding,
    RenewalUpcoming,
    PriceCreep,
    OverlapDetected,
}

/// User-configurable reminder rule (e.g., H-3 and H-1 before trial end).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AlertRule {
    pub id: String,
    pub name: String,
    pub trigger_kind: AlertTriggerKind,
    pub lead_days: u16,
    pub channels: Vec<AlertChannel>,
    pub enabled: bool,
}

impl AlertRule {
    /// Creates a new validated [`AlertRule`].
    pub fn new(
        name: impl Into<String>,
        trigger_kind: AlertTriggerKind,
        lead_days: u16,
        channels: Vec<AlertChannel>,
    ) -> Result<Self> {
        let name = name.into().trim().to_owned();
        if name.is_empty() {
            return Err(SubsSlayerError::Validation(ValidationError::EmptyField {
                field: "alert_rule.name",
            }));
        }
        if channels.is_empty() {
            return Err(SubsSlayerError::Validation(ValidationError::EmptyField {
                field: "alert_rule.channels",
            }));
        }

        Ok(Self {
            id: Uuid::new_v4().to_string(),
            name,
            trigger_kind,
            lead_days,
            channels,
            enabled: true,
        })
    }
}

/// Concrete scheduled alert instance tied to a subscription.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Alert {
    pub id: String,
    pub subscription_id: String,
    pub rule_id: Option<String>,
    pub trigger_at: Timestamp,
    pub channel: AlertChannel,
    pub dispatched: bool,
    pub dispatched_at: Option<Timestamp>,
    pub created_at: Timestamp,
}

impl Alert {
    /// Creates a pending [`Alert`] scheduled at `trigger_at`.
    pub fn new(
        subscription_id: impl Into<String>,
        rule_id: Option<String>,
        trigger_at: Timestamp,
        channel: AlertChannel,
        now: Timestamp,
    ) -> Result<Self> {
        let subscription_id = subscription_id.into().trim().to_owned();
        if subscription_id.is_empty() {
            return Err(SubsSlayerError::Validation(ValidationError::EmptyField {
                field: "alert.subscription_id",
            }));
        }

        Ok(Self {
            id: Uuid::new_v4().to_string(),
            subscription_id,
            rule_id,
            trigger_at,
            channel,
            dispatched: false,
            dispatched_at: None,
            created_at: now,
        })
    }
}
