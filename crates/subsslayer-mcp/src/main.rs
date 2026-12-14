use std::env;
use std::io::{self, BufReader, BufWriter};
use std::process::ExitCode;

use subsslayer_core::playbooks::PlaybookRegistry;
use subsslayer_mcp::{
    CliAction, LocalVaultProvider, McpConfig, McpServer, VaultProvider, load_playbooks_registry,
};

fn print_usage() {
    eprintln!(
        "subsslayer-mcp v{}\n\
         Local headless Model Context Protocol (MCP) server over stdio.\n\n\
         USAGE:\n  subsslayer-mcp [OPTIONS]\n\n\
         OPTIONS:\n  \
           --db <PATH>          Override SQLCipher vault database path (or set SUBSSLAYER_DB_PATH)\n  \
           --playbooks <DIR>    Override vendor YAML playbooks directory (or set SUBSSLAYER_PLAYBOOKS_DIR)\n  \
           -h, --help           Print help to stderr\n  \
           -V, --version        Print version to stderr",
        env!("CARGO_PKG_VERSION")
    );
}

fn main() -> ExitCode {
    let action = match McpConfig::parse_args(env::args()) {
        Ok(act) => act,
        Err(err) => {
            eprintln!("subsslayer-mcp error: {err}");
            return ExitCode::from(2);
        }
    };

    let config = match action {
        CliAction::PrintHelp => {
            print_usage();
            return ExitCode::SUCCESS;
        }
        CliAction::PrintVersion => {
            eprintln!("subsslayer-mcp {}", env!("CARGO_PKG_VERSION"));
            return ExitCode::SUCCESS;
        }
        CliAction::Run(cfg) => cfg,
    };

    let vault = LocalVaultProvider::system(config.db_path.clone());
    let mut playbooks = load_playbooks_registry(config.playbooks_dir.as_deref());

    // If disk playbooks directory was not found alongside a standalone binary,
    // attempt read-only fallback from the vault's cached vendor_playbooks table.
    if playbooks.is_empty()
        && vault.is_initialized()
        && let Ok(db) = vault.open_db()
        && let Ok(cached) = db.list_cached_playbooks()
        && !cached.is_empty()
        && let Ok(rebuilt) = PlaybookRegistry::from_playbooks(cached)
    {
        playbooks = rebuilt;
    }

    eprintln!(
        "subsslayer-mcp ready (playbooks={}, db_exists={}, stdio=json-rpc-2.0)",
        playbooks.len(),
        vault.is_initialized()
    );

    let server = McpServer::new(playbooks, vault);
    let stdin = io::stdin();
    let stdout = io::stdout();
    let reader = BufReader::new(stdin.lock());
    let writer = BufWriter::new(stdout.lock());

    if let Err(err) = server.serve_stdio(reader, writer) {
        eprintln!("subsslayer-mcp stdio error: {err}");
        return ExitCode::FAILURE;
    }

    ExitCode::SUCCESS
}
