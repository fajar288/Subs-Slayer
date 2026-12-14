use std::path::PathBuf;

use subsslayer_core::error::SubsSlayerError;
use thiserror::Error;

pub type McpResult<T> = Result<T, McpError>;

#[derive(Debug, Error)]
pub enum McpError {
    #[error("JSON-RPC parse error: {0}")]
    ParseError(String),

    #[error("invalid JSON-RPC request: {0}")]
    InvalidRequest(String),

    #[error("method not found: {0}")]
    MethodNotFound(String),

    #[error("invalid parameters: {0}")]
    InvalidParams(String),

    #[error("SubsSlayer vault not found at '{}'; complete onboarding in SubsSlayer Desktop first or pass --db <path>", .0.display())]
    VaultNotInitialized(PathBuf),

    #[error("SQLCipher key is missing from the OS Keychain; unlock SubsSlayer Desktop first")]
    VaultKeyMissing,

    #[error("resource or record not found: {0}")]
    NotFound(String),

    #[error("invalid or disallowed path: {0}")]
    PathValidation(String),

    #[error("core error: {0}")]
    Core(#[from] SubsSlayerError),

    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("serialization error: {0}")]
    Serialization(#[from] serde_json::Error),
}
