use std::fs;
use std::path::{Component, Path, PathBuf};

use crate::error::{McpError, McpResult};

pub const MAX_STATEMENT_FILE_BYTES: usize = 50 * 1024 * 1024;
pub const MAX_EMAIL_FILE_BYTES: usize = 100 * 1024 * 1024;
pub const MAX_EXPORT_BYTES: usize = 25 * 1024 * 1024;

pub fn validate_raw_path_basics(raw_path: &str) -> McpResult<&str> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(McpError::PathValidation(
            "file path cannot be empty".to_owned(),
        ));
    }
    if trimmed.contains('\0') {
        return Err(McpError::PathValidation(
            "file path contains invalid NUL byte".to_owned(),
        ));
    }
    if Path::new(trimmed)
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err(McpError::PathValidation(
            "parent directory traversal ('..') is not allowed in file paths".to_owned(),
        ));
    }
    Ok(trimmed)
}

pub fn ensure_allowed_extension(path: &Path, allowed_extensions: &[&str]) -> McpResult<String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    if allowed_extensions.iter().any(|allowed| *allowed == ext) {
        Ok(ext)
    } else {
        Err(McpError::PathValidation(format!(
            "unsupported file extension '.{ext}'; allowed: {}",
            allowed_extensions.join(", ")
        )))
    }
}

pub fn read_validated_file(
    raw_path: &str,
    allowed_extensions: &[&str],
    max_bytes_for_ext: impl FnOnce(&str) -> usize,
) -> McpResult<(PathBuf, String, Vec<u8>)> {
    let trimmed = validate_raw_path_basics(raw_path)?;
    let ext = ensure_allowed_extension(Path::new(trimmed), allowed_extensions)?;

    let canonical = fs::canonicalize(trimmed).map_err(|err| {
        McpError::PathValidation(format!("cannot access '{}': {err}", trimmed))
    })?;
    let canonical_ext = ensure_allowed_extension(&canonical, allowed_extensions)?;

    let meta = fs::metadata(&canonical)?;
    if !meta.is_file() {
        return Err(McpError::PathValidation(
            "selected path is not a regular file".to_owned(),
        ));
    }

    let max_bytes = max_bytes_for_ext(&canonical_ext);
    if meta.len() > max_bytes as u64 {
        return Err(McpError::PathValidation(format!(
            "file size ({} bytes) exceeds maximum allowed limit ({max_bytes} bytes)",
            meta.len()
        )));
    }

    let bytes = fs::read(&canonical)?;
    if bytes.len() > max_bytes {
        return Err(McpError::PathValidation(format!(
            "file size ({} bytes) exceeds maximum allowed limit ({max_bytes} bytes)",
            bytes.len()
        )));
    }

    let _ = ext;
    Ok((canonical, canonical_ext, bytes))
}

pub fn write_validated_file(
    raw_path: &str,
    allowed_extensions: &[&str],
    bytes: &[u8],
    max_bytes: usize,
) -> McpResult<PathBuf> {
    let trimmed = validate_raw_path_basics(raw_path)?;
    if bytes.len() > max_bytes {
        return Err(McpError::PathValidation(format!(
            "export payload ({} bytes) exceeds maximum allowed limit ({max_bytes} bytes)",
            bytes.len()
        )));
    }

    let path = Path::new(trimmed);
    ensure_allowed_extension(path, allowed_extensions)?;

    let file_name = path
        .file_name()
        .filter(|name| !name.is_empty())
        .ok_or_else(|| {
            McpError::PathValidation("output path must include a file name".to_owned())
        })?;
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let canonical_parent = fs::canonicalize(parent).map_err(|err| {
        McpError::PathValidation(format!(
            "cannot resolve output directory '{}': {err}",
            parent.display()
        ))
    })?;
    if !canonical_parent.is_dir() {
        return Err(McpError::PathValidation(
            "output parent path is not a directory".to_owned(),
        ));
    }

    let target = canonical_parent.join(file_name);
    if let Ok(meta) = fs::symlink_metadata(&target)
        && (meta.file_type().is_symlink() || !meta.file_type().is_file())
    {
        return Err(McpError::PathValidation(
            "refusing to overwrite symlink or non-regular file".to_owned(),
        ));
    }

    fs::write(&target, bytes)?;
    Ok(target)
}
