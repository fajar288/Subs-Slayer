//! SubsSlayer Local Headless MCP Server (`stdio` JSON-RPC 2.0).
//!
//! Exposes read-only vendor playbook resources, encrypted SQLCipher vault
//! subscription/anomaly tools, and local statement/ICS workflows without
//! Tauri or UI dependencies.

pub mod config;
pub mod error;
pub mod path_guard;
pub mod protocol;
pub mod redaction;
pub mod resources;
pub mod server;
pub mod tools;
pub mod vault;

pub use config::{CliAction, McpConfig, default_vault_db_path, load_playbooks_registry};
pub use server::McpServer;
pub use vault::{LocalVaultProvider, VaultProvider};
