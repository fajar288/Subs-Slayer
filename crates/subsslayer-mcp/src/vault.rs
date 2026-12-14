use std::path::{Path, PathBuf};

use subsslayer_core::keychain::{KeychainManager, OsKeychainStore, SecretStore};
use subsslayer_core::storage::Database;

use crate::error::{McpError, McpResult};

/// Abstraction over opening the encrypted SQLCipher vault on demand so every
/// MCP request opens a short-lived WAL/busy-timeout handle and drops it cleanly,
/// and automated tests can inject an isolated `InMemorySecretStore`.
pub trait VaultProvider: Send + Sync {
    /// Returns `true` if the backing vault database file currently exists.
    fn is_initialized(&self) -> bool;

    /// Opens the encrypted SQLCipher database using the stored key without
    /// ever returning or exposing the key or any IMAP credentials.
    fn open_db(&self) -> McpResult<Database>;
}

pub struct LocalVaultProvider<S: SecretStore = OsKeychainStore> {
    db_path: PathBuf,
    keychain: KeychainManager<S>,
}

impl LocalVaultProvider<OsKeychainStore> {
    #[must_use]
    pub fn system(db_path: PathBuf) -> Self {
        Self {
            db_path,
            keychain: KeychainManager::system(),
        }
    }
}

impl<S: SecretStore> LocalVaultProvider<S> {
    #[must_use]
    pub const fn with_keychain(db_path: PathBuf, keychain: KeychainManager<S>) -> Self {
        Self { db_path, keychain }
    }

    #[must_use]
    pub fn db_path(&self) -> &Path {
        &self.db_path
    }
}

impl<S: SecretStore> VaultProvider for LocalVaultProvider<S> {
    fn is_initialized(&self) -> bool {
        self.db_path.is_file()
    }

    fn open_db(&self) -> McpResult<Database> {
        if !self.db_path.is_file() {
            return Err(McpError::VaultNotInitialized(self.db_path.clone()));
        }

        let key = self
            .keychain
            .get_db_key()?
            .ok_or(McpError::VaultKeyMissing)?;

        Ok(Database::open(&self.db_path, &key)?)
    }
}
