use std::env;
use std::path::{Path, PathBuf};

use subsslayer_core::playbooks::PlaybookRegistry;

use crate::error::{McpError, McpResult};

pub const DESKTOP_APP_IDENTIFIER: &str = "com.subsslayer.desktop";
pub const VAULT_FILENAME: &str = "vault.db";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpConfig {
    pub db_path: PathBuf,
    pub playbooks_dir: Option<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CliAction {
    Run(McpConfig),
    PrintHelp,
    PrintVersion,
}

impl McpConfig {
    /// Parses CLI arguments and environment overrides (`SUBSSLAYER_DB_PATH`,
    /// `SUBSSLAYER_PLAYBOOKS_DIR`).
    pub fn parse_args<I, S>(args: I) -> McpResult<CliAction>
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        let mut db_override: Option<PathBuf> = env::var_os("SUBSSLAYER_DB_PATH")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from);
        let mut playbooks_override: Option<PathBuf> = env::var_os("SUBSSLAYER_PLAYBOOKS_DIR")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from);

        let mut iter = args.into_iter().map(Into::into);
        // Skip binary name if present.
        let _ = iter.next();

        while let Some(arg) = iter.next() {
            match arg.as_str() {
                "-h" | "--help" => return Ok(CliAction::PrintHelp),
                "-V" | "--version" => return Ok(CliAction::PrintVersion),
                "--db" => {
                    let val = iter.next().ok_or_else(|| {
                        McpError::InvalidParams("--db requires a file path argument".to_owned())
                    })?;
                    db_override = Some(PathBuf::from(val));
                }
                "--playbooks" => {
                    let val = iter.next().ok_or_else(|| {
                        McpError::InvalidParams(
                            "--playbooks requires a directory path argument".to_owned(),
                        )
                    })?;
                    playbooks_override = Some(PathBuf::from(val));
                }
                other if other.starts_with("--db=") => {
                    let val = &other["--db=".len()..];
                    if val.is_empty() {
                        return Err(McpError::InvalidParams(
                            "--db= requires a non-empty path".to_owned(),
                        ));
                    }
                    db_override = Some(PathBuf::from(val));
                }
                other if other.starts_with("--playbooks=") => {
                    let val = &other["--playbooks=".len()..];
                    if val.is_empty() {
                        return Err(McpError::InvalidParams(
                            "--playbooks= requires a non-empty path".to_owned(),
                        ));
                    }
                    playbooks_override = Some(PathBuf::from(val));
                }
                unknown => {
                    return Err(McpError::InvalidParams(format!(
                        "unknown CLI argument '{unknown}'; run with --help for usage"
                    )));
                }
            }
        }

        let db_path = db_override.unwrap_or_else(default_vault_db_path);
        Ok(CliAction::Run(Self {
            db_path,
            playbooks_dir: playbooks_override,
        }))
    }
}

/// Resolves the default SubsSlayer Desktop vault database path for the current OS,
/// matching Tauri v2's `app_data_dir()` for `com.subsslayer.desktop`.
#[must_use]
pub fn default_vault_db_path() -> PathBuf {
    default_app_data_dir().join(VAULT_FILENAME)
}

#[must_use]
fn default_app_data_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Some(appdata) = env::var_os("APPDATA").filter(|v| !v.is_empty()) {
            return PathBuf::from(appdata).join(DESKTOP_APP_IDENTIFIER);
        }
        if let Some(profile) = env::var_os("USERPROFILE").filter(|v| !v.is_empty()) {
            return PathBuf::from(profile)
                .join("AppData")
                .join("Roaming")
                .join(DESKTOP_APP_IDENTIFIER);
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = env::var_os("HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join(DESKTOP_APP_IDENTIFIER);
        }
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(xdg) = env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(xdg).join(DESKTOP_APP_IDENTIFIER);
        }
        if let Some(home) = env::var_os("HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(home)
                .join(".local")
                .join("share")
                .join(DESKTOP_APP_IDENTIFIER);
        }
    }

    PathBuf::from(".").join(DESKTOP_APP_IDENTIFIER)
}

/// Loads vendor playbooks from an explicit directory override, candidate workspace/install
/// locations, or returns an empty registry if none exist on disk.
#[must_use]
pub fn load_playbooks_registry(explicit_dir: Option<&Path>) -> PlaybookRegistry {
    if let Some(dir) = explicit_dir {
        match PlaybookRegistry::load_from_dir(dir) {
            Ok(reg) => return reg,
            Err(err) => {
                eprintln!(
                    "subsslayer-mcp warning: failed to load playbooks from '{}': {err}",
                    dir.display()
                );
                return PlaybookRegistry::default();
            }
        }
    }

    let mut candidates = Vec::new();
    if let Ok(cwd) = env::current_dir() {
        candidates.push(cwd.join("registry").join("vendors"));
        candidates.push(cwd.join("..").join("registry").join("vendors"));
        candidates.push(cwd.join("..").join("..").join("registry").join("vendors"));
    }
    if let Ok(exe) = env::current_exe()
        && let Some(exe_dir) = exe.parent()
    {
        candidates.push(exe_dir.join("registry").join("vendors"));
        candidates.push(exe_dir.join("vendors"));
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("registry")
            .join("vendors"),
    );

    for dir in candidates {
        if dir.is_dir()
            && let Ok(reg) = PlaybookRegistry::load_from_dir(&dir)
        {
            return reg;
        }
    }

    PlaybookRegistry::default()
}
