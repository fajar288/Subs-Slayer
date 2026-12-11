use serde::Serialize;
use subsslayer_core::error::SubsSlayerError;
use thiserror::Error;

/// Structured error returned across Tauri `#[tauri::command]` IPC boundaries.
#[derive(Debug, Error)]
pub enum AppError {
    #[error("{0}")]
    Core(#[from] SubsSlayerError),

    #[error("vault is locked; complete onboarding or unlock the vault first")]
    VaultLocked,

    #[error("invalid request: {0}")]
    BadRequest(String),

    #[error("HTTP currency rate fetch failed: {0}")]
    Http(#[from] reqwest::Error),

    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Tauri runtime error: {0}")]
    Tauri(#[from] tauri::Error),

    #[error("internal synchronization error: {0}")]
    Internal(String),
}

#[derive(Debug, Serialize)]
struct SerializedError<'a> {
    code: &'static str,
    message: String,
    detail: &'a str,
}

impl AppError {
    #[must_use]
    pub fn code(&self) -> &'static str {
        match self {
            Self::Core(SubsSlayerError::Validation(_)) => "validation_error",
            Self::Core(SubsSlayerError::Playbook(_)) => "playbook_error",
            Self::Core(SubsSlayerError::Storage(_)) => "storage_error",
            Self::Core(SubsSlayerError::Keychain(_)) => "keychain_error",
            Self::Core(SubsSlayerError::Ingestion(_)) => "ingestion_error",
            Self::Core(SubsSlayerError::Io(_)) => "io_error",
            Self::VaultLocked => "vault_locked",
            Self::BadRequest(_) => "bad_request",
            Self::Http(_) => "http_error",
            Self::Io(_) => "io_error",
            Self::Tauri(_) => "tauri_error",
            Self::Internal(_) => "internal_error",
        }
    }
}

impl Serialize for AppError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let msg = self.to_string();
        let payload = SerializedError {
            code: self.code(),
            message: msg.clone(),
            detail: &msg,
        };
        payload.serialize(serializer)
    }
}

pub type AppResult<T> = Result<T, AppError>;
