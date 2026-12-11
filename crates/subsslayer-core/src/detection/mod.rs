pub mod anomalies;
pub mod normalizer;
pub mod recurring;

pub use anomalies::{
    CategoryOverlap, DEFAULT_PRICE_CREEP_THRESHOLD_PERCENT, PriceCreepFinding,
    detect_category_overlaps, detect_price_creep,
};
pub use normalizer::{MatchKind, NormalizedMerchant, clean_merchant_descriptor, normalize_merchant};
pub use recurring::{
    DetectedSubscription, RecurringDetectionConfig, classify_billing_cycle,
    detect_recurring_subscriptions, estimate_next_billing_date,
};
