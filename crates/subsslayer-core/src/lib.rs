//! SubsSlayer Core Library.
//!
//! Houses pure-Rust domain models, error types, vendor playbook loader,
//! encrypted SQLCipher storage, OS keychain secret management, data ingestion,
//! recurring/anomaly detection, and alert/ICS calendar generation.

pub mod alerts;
pub mod detection;
pub mod domain;
pub mod error;
pub mod ingestion;
pub mod keychain;
pub mod playbooks;
pub mod storage;
