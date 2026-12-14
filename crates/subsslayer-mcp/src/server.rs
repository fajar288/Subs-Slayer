use std::io::{self, BufRead, Write};

use serde::Deserialize;
use serde_json::{Value, json};
use subsslayer_core::playbooks::PlaybookRegistry;

use crate::error::McpError;
use crate::protocol::{
    JSONRPC_INTERNAL_ERROR, JSONRPC_INVALID_PARAMS, JSONRPC_INVALID_REQUEST,
    JSONRPC_METHOD_NOT_FOUND, JSONRPC_PARSE_ERROR, JsonRpcRequest, JsonRpcResponse,
    LATEST_PROTOCOL_VERSION, SUPPORTED_PROTOCOL_VERSIONS,
};
use crate::resources::{list_resource_templates, list_resources, read_resource};
use crate::tools::{call_tool, list_tools};
use crate::vault::VaultProvider;

pub struct McpServer<V: VaultProvider> {
    playbooks: PlaybookRegistry,
    vault: V,
}

impl<V: VaultProvider> McpServer<V> {
    #[must_use]
    pub const fn new(playbooks: PlaybookRegistry, vault: V) -> Self {
        Self { playbooks, vault }
    }

    #[must_use]
    pub const fn playbooks(&self) -> &PlaybookRegistry {
        &self.playbooks
    }

    /// Runs the blocking newline-delimited JSON-RPC 2.0 loop over `reader` and `writer`.
    /// Diagnostics and errors are strictly routed to `stderr`, never `stdout`.
    pub fn serve_stdio<R: BufRead, W: Write>(&self, mut reader: R, mut writer: W) -> io::Result<()> {
        let mut line = String::new();
        loop {
            line.clear();
            let n = reader.read_line(&mut line)?;
            if n == 0 {
                break;
            }
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Some(response_json) = self.handle_line(trimmed) {
                writer.write_all(response_json.as_bytes())?;
                writer.write_all(b"\n")?;
                writer.flush()?;
            }
        }
        Ok(())
    }

    /// Processes a single JSON-RPC 2.0 request/notification line.
    /// Returns `None` for notifications that do not expect a response.
    #[must_use]
    pub fn handle_line(&self, raw_line: &str) -> Option<String> {
        let req: JsonRpcRequest = match serde_json::from_str(raw_line) {
            Ok(parsed) => parsed,
            Err(err) => {
                let resp = JsonRpcResponse::err(
                    Value::Null,
                    JSONRPC_PARSE_ERROR,
                    format!("invalid JSON-RPC payload: {err}"),
                );
                return serde_json::to_string(&resp).ok();
            }
        };

        if req.jsonrpc != "2.0" {
            let id = req.id?;
            let resp = JsonRpcResponse::err(
                id,
                JSONRPC_INVALID_REQUEST,
                "jsonrpc field must equal '2.0'",
            );
            return serde_json::to_string(&resp).ok();
        }

        // JSON-RPC 2.0 notifications omit `id` (or pass null in non-standard clients;
        // notifications/* methods never receive responses).
        if req.id.is_none() || req.method.starts_with("notifications/") {
            return None;
        }
        let id = req.id.unwrap_or(Value::Null);

        let response = match self.dispatch_method(&req.method, req.params) {
            Ok(result) => JsonRpcResponse::ok(id, result),
            Err(err) => {
                let (code, message) = map_error_to_rpc(&err);
                JsonRpcResponse::err(id, code, message)
            }
        };

        serde_json::to_string(&response).ok()
    }

    fn dispatch_method(
        &self,
        method: &str,
        params: Option<Value>,
    ) -> Result<Value, McpError> {
        match method {
            "initialize" => self.handle_initialize(params),
            "ping" => Ok(json!({})),
            "resources/list" => Ok(json!({
                "resources": list_resources(),
            })),
            "resources/templates/list" => Ok(json!({
                "resourceTemplates": list_resource_templates(),
            })),
            "resources/read" => {
                #[derive(Deserialize)]
                struct ReadResourceParams {
                    uri: String,
                }
                let p: ReadResourceParams = parse_params(params)?;
                let content = read_resource(&p.uri, &self.playbooks, &self.vault)?;
                Ok(json!({
                    "contents": [content],
                }))
            }
            "tools/list" => Ok(json!({
                "tools": list_tools(),
            })),
            "tools/call" => {
                #[derive(Deserialize)]
                struct CallToolParams {
                    name: String,
                    #[serde(default)]
                    arguments: Option<Value>,
                }
                let p: CallToolParams = parse_params(params)?;
                let result = call_tool(&p.name, p.arguments, &self.playbooks, &self.vault)?;
                Ok(serde_json::to_value(result)?)
            }
            unknown => Err(McpError::MethodNotFound(format!(
                "unsupported MCP method '{unknown}'"
            ))),
        }
    }

    fn handle_initialize(&self, params: Option<Value>) -> Result<Value, McpError> {
        #[derive(Default, Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct InitParams {
            #[serde(default)]
            protocol_version: Option<String>,
        }

        let init: InitParams = match params {
            Some(v) if !v.is_null() => serde_json::from_value(v)
                .map_err(|e| McpError::InvalidParams(format!("invalid initialize params: {e}")))?,
            _ => InitParams::default(),
        };

        let negotiated_version = init
            .protocol_version
            .as_deref()
            .filter(|v| SUPPORTED_PROTOCOL_VERSIONS.contains(v))
            .unwrap_or(LATEST_PROTOCOL_VERSION);

        Ok(json!({
            "protocolVersion": negotiated_version,
            "capabilities": {
                "resources": {
                    "subscribe": false,
                    "listChanged": false
                },
                "tools": {
                    "listChanged": false
                }
            },
            "serverInfo": {
                "name": "subsslayer-mcp",
                "version": env!("CARGO_PKG_VERSION")
            },
            "instructions": "SubsSlayer local-first MCP server. All vault reads, bank file parsing, and calendar exports run 100% locally. SQLCipher keys and IMAP secrets never leave the OS Keychain, and card/account PII is redacted before returning outputs."
        }))
    }
}

fn parse_params<T: for<'de> Deserialize<'de>>(params: Option<Value>) -> Result<T, McpError> {
    let val = params.ok_or_else(|| McpError::InvalidParams("missing params".to_owned()))?;
    serde_json::from_value(val)
        .map_err(|err| McpError::InvalidParams(format!("invalid params: {err}")))
}

fn map_error_to_rpc(err: &McpError) -> (i64, String) {
    match err {
        McpError::ParseError(msg) => (JSONRPC_PARSE_ERROR, msg.clone()),
        McpError::InvalidRequest(msg) => (JSONRPC_INVALID_REQUEST, msg.clone()),
        McpError::MethodNotFound(msg) => (JSONRPC_METHOD_NOT_FOUND, msg.clone()),
        McpError::InvalidParams(msg) => (JSONRPC_INVALID_PARAMS, msg.clone()),
        McpError::NotFound(msg) => (JSONRPC_INVALID_PARAMS, msg.clone()),
        other => (JSONRPC_INTERNAL_ERROR, other.to_string()),
    }
}
