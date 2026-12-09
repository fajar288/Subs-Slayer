//! SubsSlayer Core Library.
//!
//! Houses pure-Rust domain models, error types, vendor playbook loader,
//! encrypted SQLCipher storage, and OS keychain secret management.

pub mod domain;
pub mod error;
pub mod keychain;
pub mod playbooks;
pub mod storage;
