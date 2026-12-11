export type VendorCategory =
  | "ai-assistant"
  | "cloud-storage"
  | "communication"
  | "design"
  | "developer-tools"
  | "ecommerce"
  | "education"
  | "finance"
  | "fitness"
  | "gaming"
  | "music"
  | "news-media"
  | "productivity"
  | "security"
  | "streaming"
  | "other";

export type CancellationDifficulty = "easy" | "medium" | "hard";

export type DarkPattern =
  | "hidden_cancel_button"
  | "retention_discount_maze"
  | "requires_phone_or_chat_support"
  | "early_termination_fee"
  | "forced_pause_instead_of_cancel"
  | "no_email_confirmation"
  | "app_store_billing_lock"
  | "account_deletion_required"
  | "cooling_off_delay";

export interface CancellationInfo {
  difficulty: CancellationDifficulty;
  direct_url?: string | null;
  requires_support_contact: boolean;
  dark_patterns: DarkPattern[];
  notes?: string | null;
  steps: string[];
  email_template?: string | null;
}

export interface VendorPlaybook {
  id: string;
  name: string;
  category: VendorCategory;
  website: string;
  billing_descriptors: string[];
  email_domains: string[];
  checkout_domains: string[];
  cancellation: CancellationInfo;
}

export interface BundledRegistrySnapshot {
  vendors: VendorPlaybook[];
  fingerprint: string;
}

export type VendorCacheSource = "bundled" | "bridge";

export interface VendorCacheState {
  vendors: VendorPlaybook[];
  source: VendorCacheSource;
  bundledFingerprint: string;
  updatedAt: string;
}
