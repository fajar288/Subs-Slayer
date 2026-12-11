use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};

use serde::{Deserialize, Serialize};
use subsslayer_core::playbooks::PlaybookRegistry;
use subsslayer_core::storage::Database;
use tokio::sync::broadcast;

use crate::error::{AppError, AppResult};

/// Default localhost port for the Browser Extension pairing bridge.
pub const DEFAULT_BRIDGE_PORT: u16 = 47832;

/// Setting key storing the user's preferred base ISO-4217 currency.
pub const SETTING_BASE_CURRENCY: &str = "base_currency";
/// Setting key storing JSON map of `currency -> rate_to_base`.
pub const SETTING_CURRENCY_RATES: &str = "currency_rates_json";
/// Setting key storing ISO timestamp of last rate update.
pub const SETTING_CURRENCY_RATES_UPDATED_AT: &str = "currency_rates_updated_at";

/// Live status of the `127.0.0.1` Local Pairing Bridge server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BridgeStatus {
    pub host: String,
    pub port: u16,
    pub running: bool,
}

impl Default for BridgeStatus {
    fn default() -> Self {
        Self {
            host: "127.0.0.1".to_owned(),
            port: DEFAULT_BRIDGE_PORT,
            running: false,
        }
    }
}

/// Real-time event pushed over the pairing WebSocket to connected browser extensions.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "event", content = "payload", rename_all = "snake_case")]
pub enum BridgeEvent {
    BridgeReady { port: u16 },
    VaultStateChanged { unlocked: bool },
    TrialTracked { subscription_id: String, display_name: String },
    PlaybooksSynced { count: usize },
}

/// Shared application state managed by Tauri and shared with the background bridge & alert checker.
pub struct AppState {
    pub db_path: PathBuf,
    pub db: Mutex<Option<Database>>,
    pub playbooks: RwLock<PlaybookRegistry>,
    pub pairing_token: RwLock<String>,
    pub bridge_status: RwLock<BridgeStatus>,
    pub bridge_tx: broadcast::Sender<BridgeEvent>,
}

impl AppState {
    /// Creates a new [`AppState`] with the given database file path, loaded playbooks, and pairing token.
    #[must_use]
    pub fn new(db_path: PathBuf, playbooks: PlaybookRegistry, pairing_token: String) -> Arc<Self> {
        let (bridge_tx, _) = broadcast::channel(64);
        Arc::new(Self {
            db_path,
            db: Mutex::new(None),
            playbooks: RwLock::new(playbooks),
            pairing_token: RwLock::new(pairing_token),
            bridge_status: RwLock::new(BridgeStatus::default()),
            bridge_tx,
        })
    }

    /// Executes a synchronous closure against the unlocked SQLCipher [`Database`].
    pub fn with_db<F, R>(&self, f: F) -> AppResult<R>
    where
        F: FnOnce(&mut Database) -> AppResult<R>,
    {
        let mut guard = self
            .db
            .lock()
            .map_err(|_| AppError::Internal("database mutex poisoned".to_owned()))?;
        let db = guard.as_mut().ok_or(AppError::VaultLocked)?;
        f(db)
    }

    /// Returns `true` if the SQLCipher vault is currently unlocked in memory.
    pub fn is_unlocked(&self) -> AppResult<bool> {
        let guard = self
            .db
            .lock()
            .map_err(|_| AppError::Internal("database mutex poisoned".to_owned()))?;
        Ok(guard.is_some())
    }

    /// Reads the current pairing token in a short read lock.
    pub fn current_pairing_token(&self) -> AppResult<String> {
        let guard = self
            .pairing_token
            .read()
            .map_err(|_| AppError::Internal("pairing token lock poisoned".to_owned()))?;
        Ok(guard.clone())
    }

    /// Updates the live pairing token in memory.
    pub fn set_pairing_token(&self, token: String) -> AppResult<()> {
        let mut guard = self
            .pairing_token
            .write()
            .map_err(|_| AppError::Internal("pairing token lock poisoned".to_owned()))?;
        *guard = token;
        Ok(())
    }

    /// Reads the current bridge status.
    pub fn get_bridge_status(&self) -> AppResult<BridgeStatus> {
        let guard = self
            .bridge_status
            .read()
            .map_err(|_| AppError::Internal("bridge status lock poisoned".to_owned()))?;
        Ok(guard.clone())
    }

    /// Updates the bridge status (called when the `127.0.0.1` listener binds).
    pub fn set_bridge_status(&self, status: BridgeStatus) -> AppResult<()> {
        let mut guard = self
            .bridge_status
            .write()
            .map_err(|_| AppError::Internal("bridge status lock poisoned".to_owned()))?;
        *guard = status;
        Ok(())
    }

    /// Broadcasts an event to any connected extension WebSocket clients.
    pub fn emit_bridge_event(&self, event: BridgeEvent) {
        let _ = self.bridge_tx.send(event);
    }
}

/// Attempts to locate and load `registry/vendors/*.yaml` from candidate resource or workspace paths.
#[must_use]
pub fn load_default_playbooks(resource_dir: Option<&Path>) -> PlaybookRegistry {
    let mut candidates = Vec::new();
    if let Some(res) = resource_dir {
        candidates.push(res.join("registry").join("vendors"));
        candidates.push(res.join("vendors"));
    }

    // Development fallback relative to `apps/desktop/src-tauri`
    let dev_vendors = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("..")
        .join("registry")
        .join("vendors");
    candidates.push(dev_vendors);

    for dir in candidates {
        if dir.is_dir()
            && let Ok(reg) = PlaybookRegistry::load_from_dir(&dir)
        {
            return reg;
        }
    }

    PlaybookRegistry::default()
}
