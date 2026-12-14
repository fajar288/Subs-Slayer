use std::collections::HashMap;
use std::sync::Mutex;

use rand::RngCore;

use crate::error::{KeychainError, Result, SubsSlayerError};

/// Default OS keychain service namespace for SubsSlayer.
pub const KEYCHAIN_SERVICE: &str = "com.subsslayer.desktop";
/// Keychain account identifier holding the SQLCipher database encryption key.
pub const DB_KEY_ENTRY: &str = "sqlcipher-master-key";
/// Keychain account identifier holding the Browser Extension localhost pairing token.
pub const PAIRING_TOKEN_ENTRY: &str = "extension-pairing-token";

/// Abstraction over OS-native credential storage so tests can run deterministically
/// without mutating the developer's system keyring.
pub trait SecretStore: Send + Sync {
    /// Retrieves a stored secret for `account`, returning `None` if absent.
    fn get_secret(&self, account: &str) -> Result<Option<String>>;

    /// Stores or updates a secret for `account`.
    fn set_secret(&self, account: &str, secret: &str) -> Result<()>;

    /// Deletes a secret for `account` (no-op if it does not exist).
    fn delete_secret(&self, account: &str) -> Result<()>;
}

/// Native OS Keychain implementation backed by the `keyring` crate
/// (Windows Credential Manager, macOS Keychain, Linux Secret Service).
#[derive(Debug, Clone)]
pub struct OsKeychainStore {
    service: String,
}

impl Default for OsKeychainStore {
    fn default() -> Self {
        Self::new(KEYCHAIN_SERVICE)
    }
}

impl OsKeychainStore {
    /// Creates an [`OsKeychainStore`] scoped to `service`.
    #[must_use]
    pub fn new(service: impl Into<String>) -> Self {
        Self {
            service: service.into(),
        }
    }

    fn entry(&self, account: &str) -> Result<keyring::Entry> {
        keyring::Entry::new(&self.service, account)
            .map_err(|err| SubsSlayerError::Keychain(KeychainError::Backend(err)))
    }
}

impl SecretStore for OsKeychainStore {
    fn get_secret(&self, account: &str) -> Result<Option<String>> {
        let entry = self.entry(account)?;
        match entry.get_password() {
            Ok(secret) if secret.is_empty() => {
                Err(SubsSlayerError::Keychain(KeychainError::EmptySecret {
                    key: account.to_owned(),
                }))
            }
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(err) => Err(SubsSlayerError::Keychain(KeychainError::Backend(err))),
        }
    }

    fn set_secret(&self, account: &str, secret: &str) -> Result<()> {
        if secret.is_empty() {
            return Err(SubsSlayerError::Keychain(KeychainError::EmptySecret {
                key: account.to_owned(),
            }));
        }
        let entry = self.entry(account)?;
        entry
            .set_password(secret)
            .map_err(|err| SubsSlayerError::Keychain(KeychainError::Backend(err)))
    }

    fn delete_secret(&self, account: &str) -> Result<()> {
        let entry = self.entry(account)?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(SubsSlayerError::Keychain(KeychainError::Backend(err))),
        }
    }
}

/// Thread-safe in-memory [`SecretStore`] for automated tests and isolated environments.
#[derive(Debug, Default)]
pub struct InMemorySecretStore {
    secrets: Mutex<HashMap<String, String>>,
}

impl InMemorySecretStore {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }
}

impl SecretStore for InMemorySecretStore {
    fn get_secret(&self, account: &str) -> Result<Option<String>> {
        let guard = self
            .secrets
            .lock()
            .map_err(|_| KeychainError::KeyFormat("in-memory store lock poisoned".to_owned()))?;
        Ok(guard.get(account).cloned())
    }

    fn set_secret(&self, account: &str, secret: &str) -> Result<()> {
        if secret.is_empty() {
            return Err(SubsSlayerError::Keychain(KeychainError::EmptySecret {
                key: account.to_owned(),
            }));
        }
        let mut guard = self
            .secrets
            .lock()
            .map_err(|_| KeychainError::KeyFormat("in-memory store lock poisoned".to_owned()))?;
        guard.insert(account.to_owned(), secret.to_owned());
        Ok(())
    }

    fn delete_secret(&self, account: &str) -> Result<()> {
        let mut guard = self
            .secrets
            .lock()
            .map_err(|_| KeychainError::KeyFormat("in-memory store lock poisoned".to_owned()))?;
        guard.remove(account);
        Ok(())
    }
}

/// High-level secret coordinator for database encryption keys, IMAP credentials,
/// and browser extension pairing tokens.
#[derive(Debug)]
pub struct KeychainManager<S: SecretStore = OsKeychainStore> {
    store: S,
}

impl KeychainManager<OsKeychainStore> {
    /// Creates a [`KeychainManager`] backed by the native OS Keychain.
    #[must_use]
    pub fn system() -> Self {
        Self {
            store: OsKeychainStore::default(),
        }
    }
}

impl<S: SecretStore> KeychainManager<S> {
    /// Creates a [`KeychainManager`] using a custom [`SecretStore`].
    #[must_use]
    pub const fn with_store(store: S) -> Self {
        Self { store }
    }

    /// Retrieves the 256-bit hex SQLCipher encryption key from the keychain without
    /// creating one if absent.
    pub fn get_db_key(&self) -> Result<Option<String>> {
        self.store.get_secret(DB_KEY_ENTRY)
    }

    /// Retrieves the 256-bit hex SQLCipher encryption key from the keychain,
    /// generating and persisting a fresh random key on first launch.
    pub fn get_or_create_db_key(&self) -> Result<String> {
        if let Some(existing) = self.store.get_secret(DB_KEY_ENTRY)? {
            return Ok(existing);
        }

        let generated = generate_random_hex_secret(32);
        self.store.set_secret(DB_KEY_ENTRY, &generated)?;
        Ok(generated)
    }

    /// Retrieves or generates the 256-bit hex pairing token for the local extension bridge.
    pub fn get_or_create_pairing_token(&self) -> Result<String> {
        if let Some(existing) = self.store.get_secret(PAIRING_TOKEN_ENTRY)? {
            return Ok(existing);
        }

        let generated = generate_random_hex_secret(32);
        self.store.set_secret(PAIRING_TOKEN_ENTRY, &generated)?;
        Ok(generated)
    }

    /// Generates and persists a fresh 256-bit hex pairing token, invalidating the previous token.
    pub fn rotate_pairing_token(&self) -> Result<String> {
        let generated = generate_random_hex_secret(32);
        self.store.set_secret(PAIRING_TOKEN_ENTRY, &generated)?;
        Ok(generated)
    }

    /// Stores an IMAP password or app-specific password for `source_id`.
    pub fn store_imap_secret(&self, source_id: &str, password: &str) -> Result<()> {
        self.store.set_secret(&imap_entry_key(source_id), password)
    }

    /// Retrieves the IMAP password for `source_id`, if stored.
    pub fn get_imap_secret(&self, source_id: &str) -> Result<Option<String>> {
        self.store.get_secret(&imap_entry_key(source_id))
    }

    /// Deletes the IMAP password for `source_id`.
    pub fn delete_imap_secret(&self, source_id: &str) -> Result<()> {
        self.store.delete_secret(&imap_entry_key(source_id))
    }
}

fn imap_entry_key(source_id: &str) -> String {
    format!("imap:{source_id}")
}

fn generate_random_hex_secret(num_bytes: usize) -> String {
    let mut buf = vec![0u8; num_bytes];
    rand::rng().fill_bytes(&mut buf);
    hex::encode(buf)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_and_reuses_db_key_and_imap_secrets() {
        let manager = KeychainManager::with_store(InMemorySecretStore::new());

        assert_eq!(manager.get_db_key().unwrap(), None);
        let key1 = manager.get_or_create_db_key().unwrap();
        let key2 = manager.get_or_create_db_key().unwrap();
        assert_eq!(manager.get_db_key().unwrap().as_deref(), Some(key1.as_str()));
        assert_eq!(key1.len(), 64);
        assert_eq!(key1, key2);

        let token1 = manager.get_or_create_pairing_token().unwrap();
        let token2 = manager.get_or_create_pairing_token().unwrap();
        assert_eq!(token1.len(), 64);
        assert_eq!(token1, token2);
        assert_ne!(key1, token1);

        manager
            .store_imap_secret("gmail-personal", "app-pass-1234")
            .unwrap();
        assert_eq!(
            manager
                .get_imap_secret("gmail-personal")
                .unwrap()
                .as_deref(),
            Some("app-pass-1234")
        );

        manager.delete_imap_secret("gmail-personal").unwrap();
        assert_eq!(manager.get_imap_secret("gmail-personal").unwrap(), None);
    }

    #[test]
    fn rejects_empty_secrets() {
        let manager = KeychainManager::with_store(InMemorySecretStore::new());
        let err = manager.store_imap_secret("src-1", "").unwrap_err();
        assert!(matches!(
            err,
            SubsSlayerError::Keychain(KeychainError::EmptySecret { .. })
        ));
    }
}
