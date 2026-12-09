use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

use crate::domain::playbook::{VendorCategory, VendorPlaybook};
use crate::error::{PlaybookError, Result, SubsSlayerError};

/// In-memory index of community vendor cancellation playbooks loaded from `registry/vendors/*.yaml`.
#[derive(Debug, Clone, Default)]
pub struct PlaybookRegistry {
    playbooks: Vec<VendorPlaybook>,
    by_id: HashMap<String, usize>,
}

impl PlaybookRegistry {
    /// Loads and validates all `.yaml` / `.yml` vendor playbooks from `dir`.
    pub fn load_from_dir(dir: &Path) -> Result<Self> {
        if !dir.is_dir() {
            return Err(SubsSlayerError::Playbook(
                PlaybookError::DirectoryNotFound {
                    path: dir.to_path_buf(),
                },
            ));
        }

        let mut paths = Vec::new();
        let entries = fs::read_dir(dir).map_err(|source| PlaybookError::Io {
            path: dir.to_path_buf(),
            source,
        })?;

        for entry in entries {
            let entry = entry.map_err(|source| PlaybookError::Io {
                path: dir.to_path_buf(),
                source,
            })?;
            let path = entry.path();
            if path.is_file()
                && path
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .is_some_and(|ext| {
                        ext.eq_ignore_ascii_case("yaml") || ext.eq_ignore_ascii_case("yml")
                    })
            {
                paths.push(path);
            }
        }

        paths.sort();

        let mut playbooks = Vec::with_capacity(paths.len());
        for path in paths {
            let raw = fs::read_to_string(&path).map_err(|source| PlaybookError::Io {
                path: path.clone(),
                source,
            })?;
            let playbook: VendorPlaybook =
                serde_yaml_ng::from_str(&raw).map_err(|source| PlaybookError::YamlParse {
                    path: path.clone(),
                    source,
                })?;

            if let Some(stem) = path.file_stem().and_then(|s| s.to_str())
                && stem != playbook.id
            {
                return Err(SubsSlayerError::Playbook(PlaybookError::InvalidPlaybook {
                    id: playbook.id,
                    reason: format!("filename stem '{stem}' must match playbook id"),
                }));
            }

            validate_playbook(&playbook)?;
            playbooks.push(playbook);
        }

        Self::from_playbooks(playbooks)
    }

    /// Builds a [`PlaybookRegistry`] from a collection of playbooks after validating uniqueness.
    pub fn from_playbooks(playbooks: Vec<VendorPlaybook>) -> Result<Self> {
        let mut by_id = HashMap::with_capacity(playbooks.len());
        for (idx, pb) in playbooks.iter().enumerate() {
            validate_playbook(pb)?;
            if by_id.insert(pb.id.clone(), idx).is_some() {
                return Err(SubsSlayerError::Playbook(
                    PlaybookError::DuplicatePlaybookId { id: pb.id.clone() },
                ));
            }
        }
        Ok(Self { playbooks, by_id })
    }

    /// Returns all loaded vendor playbooks.
    #[must_use]
    pub fn all(&self) -> &[VendorPlaybook] {
        &self.playbooks
    }

    /// Returns the number of loaded playbooks.
    #[must_use]
    pub fn len(&self) -> usize {
        self.playbooks.len()
    }

    /// Returns true if no playbooks are loaded.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.playbooks.is_empty()
    }

    /// Looks up a playbook by its unique kebab-case identifier.
    #[must_use]
    pub fn get(&self, id: &str) -> Option<&VendorPlaybook> {
        self.by_id.get(id).map(|&idx| &self.playbooks[idx])
    }

    /// Lists all playbooks belonging to `category`.
    #[must_use]
    pub fn by_category(&self, category: VendorCategory) -> Vec<&VendorPlaybook> {
        self.playbooks
            .iter()
            .filter(|pb| pb.category == category)
            .collect()
    }

    /// Finds the first playbook matching an email sender domain (exact or subdomain).
    #[must_use]
    pub fn find_by_email_domain(&self, sender_domain: &str) -> Option<&VendorPlaybook> {
        let normalized = sender_domain.trim().to_ascii_lowercase();
        self.playbooks.iter().find(|pb| {
            pb.email_domains
                .iter()
                .any(|d| domain_matches(&normalized, d))
        })
    }

    /// Finds the first playbook matching a checkout/portal hostname (exact or subdomain).
    #[must_use]
    pub fn find_by_checkout_domain(&self, host: &str) -> Option<&VendorPlaybook> {
        let normalized = host.trim().to_ascii_lowercase();
        self.playbooks.iter().find(|pb| {
            pb.checkout_domains
                .iter()
                .any(|d| domain_matches(&normalized, d))
        })
    }
}

fn domain_matches(candidate: &str, registered: &str) -> bool {
    let reg = registered.trim().to_ascii_lowercase();
    candidate == reg || candidate.ends_with(&format!(".{reg}"))
}

/// Validates structural and semantic rules for a [`VendorPlaybook`].
pub fn validate_playbook(pb: &VendorPlaybook) -> Result<()> {
    let err = |reason: String| {
        SubsSlayerError::Playbook(PlaybookError::InvalidPlaybook {
            id: pb.id.clone(),
            reason,
        })
    };

    if !is_valid_kebab_slug(&pb.id) {
        return Err(err(
            "id must be 2..=80 lowercase kebab-case characters".to_owned()
        ));
    }
    if pb.name.trim().is_empty() {
        return Err(err("name cannot be empty".to_owned()));
    }
    if !is_http_url(&pb.website) {
        return Err(err(format!("invalid website URL '{}'", pb.website)));
    }
    if pb.billing_descriptors.is_empty() {
        return Err(err(
            "billing_descriptors must contain at least one entry".to_owned()
        ));
    }
    if has_duplicates(&pb.billing_descriptors) {
        return Err(err(
            "billing_descriptors cannot contain duplicate entries".to_owned()
        ));
    }
    for descriptor in &pb.billing_descriptors {
        if descriptor.trim().len() < 2 {
            return Err(err(
                "billing descriptor entries must be at least 2 chars".to_owned()
            ));
        }
    }

    if pb.email_domains.is_empty() {
        return Err(err(
            "email_domains must contain at least one entry".to_owned()
        ));
    }
    for domain in pb.email_domains.iter().chain(pb.checkout_domains.iter()) {
        if !is_valid_domain(domain) {
            return Err(err(format!("invalid domain '{domain}'")));
        }
    }

    if let Some(url) = &pb.cancellation.direct_url
        && !is_http_url(url)
    {
        return Err(err(format!("invalid cancellation.direct_url '{url}'")));
    }

    if pb.cancellation.steps.is_empty() {
        return Err(err(
            "cancellation.steps must contain at least one step".to_owned()
        ));
    }
    for step in &pb.cancellation.steps {
        if step.trim().len() < 3 {
            return Err(err(
                "each cancellation step must be at least 3 chars".to_owned()
            ));
        }
    }

    Ok(())
}

fn is_valid_kebab_slug(s: &str) -> bool {
    if !(2..=80).contains(&s.len()) {
        return false;
    }
    !s.starts_with('-')
        && !s.ends_with('-')
        && !s.contains("--")
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn is_http_url(url: &str) -> bool {
    (url.starts_with("https://") || url.starts_with("http://"))
        && url.len() > 10
        && !url.contains(char::is_whitespace)
}

fn is_valid_domain(domain: &str) -> bool {
    let trimmed = domain.trim();
    trimmed.contains('.')
        && !trimmed.starts_with('.')
        && !trimmed.ends_with('.')
        && !trimmed.contains(char::is_whitespace)
}

fn has_duplicates(items: &[String]) -> bool {
    let mut seen = HashSet::with_capacity(items.len());
    items.iter().any(|item| !seen.insert(item))
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    fn repo_root() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("crates dir")
            .parent()
            .expect("repo root")
            .to_path_buf()
    }

    #[test]
    fn loads_and_validates_all_community_vendor_playbooks() {
        let root = repo_root();
        let vendors_dir = root.join("registry").join("vendors");
        let schema_path = root
            .join("registry")
            .join("schemas")
            .join("vendor.schema.json");

        let registry = PlaybookRegistry::load_from_dir(&vendors_dir)
            .expect("all community vendor YAMLs should load and validate");
        assert!(
            registry.len() >= 30,
            "expected at least 30 seeded playbooks, found {}",
            registry.len()
        );

        let schema_raw = fs::read_to_string(&schema_path).expect("schema should exist");
        let schema_json: serde_json::Value =
            serde_json::from_str(&schema_raw).expect("schema must be valid JSON");
        let validator =
            jsonschema::validator_for(&schema_json).expect("vendor.schema.json must compile");

        for entry in fs::read_dir(&vendors_dir).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().and_then(|e| e.to_str()) != Some("yaml") {
                continue;
            }
            let yaml_raw = fs::read_to_string(&path).unwrap();
            let value: serde_json::Value = serde_yaml_ng::from_str(&yaml_raw).unwrap();
            let errors: Vec<String> = validator
                .iter_errors(&value)
                .map(|e| format!("{}: {}", e.instance_path, e))
                .collect();
            assert!(
                errors.is_empty(),
                "schema validation failed for {}: {:?}",
                path.display(),
                errors
            );
        }

        let adobe = registry.get("adobe-creative-cloud").expect("adobe present");
        assert_eq!(
            adobe.cancellation.difficulty,
            crate::domain::CancellationDifficulty::Hard
        );
        assert!(registry.find_by_email_domain("mail.adobe.com").is_some());
        assert!(registry.find_by_checkout_domain("pay.openai.com").is_some());
    }

    #[test]
    fn rejects_invalid_or_duplicate_playbooks() {
        let dir = tempfile::tempdir().unwrap();
        let bad_file = dir.path().join("wrong-name.yaml");
        fs::write(
            &bad_file,
            r#"
id: mismatched-id
name: Test
category: productivity
website: https://example.com
billing_descriptors:
  - "TEST"
email_domains:
  - example.com
cancellation:
  difficulty: easy
  requires_support_contact: false
  steps:
    - "Cancel it"
"#,
        )
        .unwrap();

        let err = PlaybookRegistry::load_from_dir(dir.path()).unwrap_err();
        assert!(matches!(
            err,
            SubsSlayerError::Playbook(PlaybookError::InvalidPlaybook { .. })
        ));
    }
}
