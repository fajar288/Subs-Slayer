use serde::{Deserialize, Serialize};

/// Canonical vendor categories used for overlap/duplicate subscription detection.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum VendorCategory {
    AiAssistant,
    CloudStorage,
    Communication,
    Design,
    DeveloperTools,
    Ecommerce,
    Education,
    Finance,
    Fitness,
    Gaming,
    Music,
    NewsMedia,
    Productivity,
    Security,
    Streaming,
    Other,
}

impl VendorCategory {
    #[must_use]
    pub const fn as_str(&self) -> &'static str {
        match self {
            Self::AiAssistant => "ai-assistant",
            Self::CloudStorage => "cloud-storage",
            Self::Communication => "communication",
            Self::Design => "design",
            Self::DeveloperTools => "developer-tools",
            Self::Ecommerce => "ecommerce",
            Self::Education => "education",
            Self::Finance => "finance",
            Self::Fitness => "fitness",
            Self::Gaming => "gaming",
            Self::Music => "music",
            Self::NewsMedia => "news-media",
            Self::Productivity => "productivity",
            Self::Security => "security",
            Self::Streaming => "streaming",
            Self::Other => "other",
        }
    }
}

/// Perceived difficulty to cancel a subscription without friction.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CancellationDifficulty {
    Easy,
    Medium,
    Hard,
}

/// Known anti-user cancellation dark patterns documented in the community registry.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DarkPattern {
    HiddenCancelButton,
    RetentionDiscountMaze,
    RequiresPhoneOrChatSupport,
    EarlyTerminationFee,
    ForcedPauseInsteadOfCancel,
    NoEmailConfirmation,
    AppStoreBillingLock,
    AccountDeletionRequired,
    CoolingOffDelay,
}

/// Cancellation guidance and dark-pattern metadata for a vendor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CancellationInfo {
    pub difficulty: CancellationDifficulty,
    #[serde(default)]
    pub direct_url: Option<String>,
    #[serde(default)]
    pub requires_support_contact: bool,
    #[serde(default)]
    pub dark_patterns: Vec<DarkPattern>,
    #[serde(default)]
    pub notes: Option<String>,
    pub steps: Vec<String>,
    #[serde(default)]
    pub email_template: Option<String>,
}

/// Community-maintained cancellation playbook loaded from `registry/vendors/*.yaml`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VendorPlaybook {
    pub id: String,
    pub name: String,
    pub category: VendorCategory,
    pub website: String,
    #[serde(default)]
    pub billing_descriptors: Vec<String>,
    #[serde(default)]
    pub email_domains: Vec<String>,
    #[serde(default)]
    pub checkout_domains: Vec<String>,
    pub cancellation: CancellationInfo,
}
