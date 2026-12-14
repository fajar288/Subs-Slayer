use std::collections::VecDeque;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::extract::{DefaultBodyLimit, State};
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
use axum::http::{HeaderMap, HeaderName, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use jiff::{Timestamp, civil::Date};
use serde::{Deserialize, Serialize};
use subsslayer_core::domain::subscription::NewSubscription;
use subsslayer_core::domain::{BillingCycle, Currency, Money, Subscription, VendorPlaybook};
use tauri::{AppHandle, Emitter};
use tokio::net::TcpListener;
use tower_http::cors::{AllowOrigin, CorsLayer};

use crate::error::{AppError, AppResult};
use crate::state::{AppState, BridgeEvent, BridgeStatus, DEFAULT_BRIDGE_PORT};

const MAX_BRIDGE_BODY_BYTES: usize = 64 * 1024;
const RATE_LIMIT_WINDOW: Duration = Duration::from_secs(10);
const RATE_LIMIT_MAX_REQUESTS: usize = 60;
const WS_AUTH_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_DISPLAY_NAME_LEN: usize = 120;
const MAX_VENDOR_ID_LEN: usize = 80;
const MAX_CATEGORY_LEN: usize = 64;
const MAX_CHECKOUT_URL_LEN: usize = 2048;
const MAX_NOTES_LEN: usize = 2000;

/// Context shared across Axum HTTP & WebSocket handlers.
#[derive(Clone)]
pub struct BridgeContext {
    pub app_state: Arc<AppState>,
    pub tauri_handle: Option<AppHandle>,
    rate_limiter: Arc<Mutex<VecDeque<Instant>>>,
}

impl BridgeContext {
    pub fn new(app_state: Arc<AppState>, tauri_handle: Option<AppHandle>) -> Self {
        Self {
            app_state,
            tauri_handle,
            rate_limiter: Arc::new(Mutex::new(VecDeque::new())),
        }
    }

    fn check_rate_limit(&self) -> Result<(), Response> {
        let now = Instant::now();
        let mut guard = self.rate_limiter.lock().map_err(|_| {
            (StatusCode::INTERNAL_SERVER_ERROR, "rate limiter lock poisoned").into_response()
        })?;
        while let Some(&oldest) = guard.front() {
            if now.duration_since(oldest) > RATE_LIMIT_WINDOW {
                guard.pop_front();
            } else {
                break;
            }
        }
        if guard.len() >= RATE_LIMIT_MAX_REQUESTS {
            return Err((
                StatusCode::TOO_MANY_REQUESTS,
                "bridge rate limit exceeded; retry shortly",
            )
                .into_response());
        }
        guard.push_back(now);
        Ok(())
    }
}

/// Request payload sent by the Browser Extension (`apps/extension`) when the user
/// clicks "Track Trial in SubsSlayer".
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct TrackTrialRequest {
    pub vendor_id: Option<String>,
    pub display_name: String,
    pub category: Option<String>,
    pub amount_minor: Option<i64>,
    pub currency: Option<String>,
    pub billing_cycle: Option<BillingCycle>,
    pub trial_ends_at: Date,
    pub next_billing_date: Option<Date>,
    pub checkout_url: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Serialize)]
struct HealthResponse {
    app: &'static str,
    version: &'static str,
    vault_unlocked: bool,
}

#[derive(Debug, Serialize)]
struct TrackTrialResponse {
    subscription: Subscription,
}

#[derive(Debug, Deserialize)]
struct WsAuthFrame {
    #[serde(rename = "type")]
    kind: String,
    token: String,
}

/// Builds the Axum [`Router`] for the `127.0.0.1` Local Pairing Bridge.
pub fn build_bridge_router(ctx: BridgeContext) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(|origin, _| {
            is_allowed_extension_origin(origin.to_str().ok())
        }))
        .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
        .allow_headers([
            AUTHORIZATION,
            CONTENT_TYPE,
            HeaderName::from_static("x-subsslayer-token"),
        ]);

    Router::new()
        .route("/health", get(health_handler))
        .route("/v1/playbooks", get(list_playbooks_handler))
        .route("/v1/trials/track", post(track_trial_handler))
        .route("/v1/ws", get(ws_handler))
        .layer(DefaultBodyLimit::max(MAX_BRIDGE_BODY_BYTES))
        .layer(cors)
        .with_state(ctx)
}

/// Binds the `127.0.0.1` pairing bridge server (trying `DEFAULT_BRIDGE_PORT`, falling back
/// to an ephemeral localhost port if busy) and spawns it onto Tokio.
pub async fn start_pairing_bridge(
    app_state: Arc<AppState>,
    tauri_handle: Option<AppHandle>,
) -> AppResult<SocketAddr> {
    let preferred = SocketAddr::from(([127, 0, 0, 1], DEFAULT_BRIDGE_PORT));
    let listener = match TcpListener::bind(preferred).await {
        Ok(l) => l,
        Err(_) => {
            let fallback = SocketAddr::from(([127, 0, 0, 1], 0));
            TcpListener::bind(fallback).await?
        }
    };
    let bound_addr = listener.local_addr()?;

    app_state.set_bridge_status(BridgeStatus {
        host: bound_addr.ip().to_string(),
        port: bound_addr.port(),
        running: true,
    })?;
    app_state.emit_bridge_event(BridgeEvent::BridgeReady {
        port: bound_addr.port(),
    });

    let ctx = BridgeContext::new(Arc::clone(&app_state), tauri_handle);
    let router = build_bridge_router(ctx);

    tokio::spawn(async move {
        if let Err(err) = axum::serve(listener, router).await {
            eprintln!("SubsSlayer local pairing bridge stopped with error: {err}");
        }
    });

    Ok(bound_addr)
}

async fn health_handler(State(ctx): State<BridgeContext>) -> Json<HealthResponse> {
    let vault_unlocked = ctx.app_state.is_unlocked().unwrap_or(false);
    Json(HealthResponse {
        app: "subsslayer",
        version: env!("CARGO_PKG_VERSION"),
        vault_unlocked,
    })
}

async fn list_playbooks_handler(
    State(ctx): State<BridgeContext>,
    headers: HeaderMap,
) -> Result<Json<Vec<VendorPlaybook>>, Response> {
    ctx.check_rate_limit()?;
    authorize_request(&ctx.app_state, &headers)?;
    let guard = ctx
        .app_state
        .playbooks
        .read()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "playbook lock poisoned").into_response())?;
    Ok(Json(guard.all().to_vec()))
}

async fn track_trial_handler(
    State(ctx): State<BridgeContext>,
    headers: HeaderMap,
    Json(req): Json<TrackTrialRequest>,
) -> Result<(StatusCode, Json<TrackTrialResponse>), Response> {
    ctx.check_rate_limit()?;
    authorize_request(&ctx.app_state, &headers)?;
    let validated = validate_track_trial_request(req)
        .map_err(|msg| (StatusCode::BAD_REQUEST, msg).into_response())?;

    let now = Timestamp::now();
    let currency_code = validated.currency.as_deref().unwrap_or("USD");
    let currency = Currency::new(currency_code)
        .map_err(|err| (StatusCode::BAD_REQUEST, err.to_string()).into_response())?;

    let category = resolve_category(
        &ctx.app_state,
        validated.vendor_id.as_deref(),
        validated.category.as_deref(),
    );
    let mut notes_parts = Vec::new();
    if let Some(url) = validated.checkout_url.as_deref() {
        notes_parts.push(format!("Tracked from checkout: {url}"));
    }
    if let Some(extra) = validated.notes.as_deref() {
        notes_parts.push(extra.to_owned());
    }
    let notes = if notes_parts.is_empty() {
        None
    } else {
        Some(notes_parts.join("\n"))
    };

    let sub = Subscription::new(
        NewSubscription {
            vendor_id: validated.vendor_id,
            display_name: validated.display_name,
            category,
            price: Money::new(validated.amount_minor.unwrap_or(0), currency),
            billing_cycle: validated.billing_cycle.unwrap_or(BillingCycle::Monthly),
            next_billing_date: validated.next_billing_date.or(Some(validated.trial_ends_at)),
            is_trial: true,
            trial_ends_at: Some(validated.trial_ends_at),
            notes,
        },
        now,
    )
    .map_err(|err| (StatusCode::BAD_REQUEST, err.to_string()).into_response())?;

    ctx.app_state
        .with_db(|db| {
            db.upsert_subscription(&sub)?;
            Ok(())
        })
        .map_err(|err| match err {
            AppError::VaultLocked => (StatusCode::LOCKED, err.to_string()).into_response(),
            other => (StatusCode::INTERNAL_SERVER_ERROR, other.to_string()).into_response(),
        })?;

    ctx.app_state.emit_bridge_event(BridgeEvent::TrialTracked {
        subscription_id: sub.id.clone(),
        display_name: sub.display_name.clone(),
    });
    if let Some(handle) = &ctx.tauri_handle {
        let _ = handle.emit("bridge://trial-tracked", &sub);
    }

    Ok((StatusCode::CREATED, Json(TrackTrialResponse { subscription: sub })))
}

async fn ws_handler(
    State(ctx): State<BridgeContext>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<Response, Response> {
    ctx.check_rate_limit()?;
    let origin = headers.get("origin").and_then(|v| v.to_str().ok());
    if !is_allowed_extension_origin(origin) {
        return Err((StatusCode::FORBIDDEN, "disallowed WebSocket origin").into_response());
    }
    let header_preauth = extract_header_token(&headers).is_some();
    if header_preauth {
        authorize_request(&ctx.app_state, &headers)?;
    }
    Ok(ws.on_upgrade(move |socket| handle_ws_socket(socket, ctx, header_preauth)))
}

async fn handle_ws_socket(mut socket: WebSocket, ctx: BridgeContext, preauthenticated: bool) {
    if !preauthenticated {
        let auth_result = tokio::time::timeout(WS_AUTH_TIMEOUT, async {
            while let Some(incoming) = socket.recv().await {
                match incoming {
                    Ok(Message::Text(txt)) => {
                        let Ok(frame) = serde_json::from_str::<WsAuthFrame>(&txt) else {
                            return false;
                        };
                        if frame.kind != "auth" {
                            return false;
                        }
                        return verify_pairing_token(&ctx.app_state, frame.token.trim());
                    }
                    Ok(Message::Ping(_)) | Ok(Message::Pong(_)) => continue,
                    _ => return false,
                }
            }
            false
        })
        .await;

        if auth_result != Ok(true) {
            let _ = socket
                .send(Message::Close(Some(CloseFrame {
                    code: 1008,
                    reason: "invalid or missing pairing token".into(),
                })))
                .await;
            return;
        }
    }

    let mut rx = ctx.app_state.bridge_tx.subscribe();
    let unlocked = ctx.app_state.is_unlocked().unwrap_or(false);
    if let Ok(initial) = serde_json::to_string(&BridgeEvent::VaultStateChanged { unlocked }) {
        let _ = socket.send(Message::Text(initial.into())).await;
    }

    loop {
        tokio::select! {
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Text(txt))) if txt.trim().eq_ignore_ascii_case("ping") => {
                        if socket.send(Message::Text("pong".into())).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Err(_)) => break,
                    _ => {}
                }
            }
            event = rx.recv() => {
                match event {
                    Ok(ev) => {
                        if let Ok(json) = serde_json::to_string(&ev)
                            && socket.send(Message::Text(json.into())).await.is_err()
                        {
                            break;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
        }
    }
}

fn resolve_category(
    app_state: &AppState,
    vendor_id: Option<&str>,
    explicit_category: Option<&str>,
) -> String {
    if let Some(cat) = explicit_category.map(str::trim).filter(|c| !c.is_empty()) {
        return cat.to_ascii_lowercase();
    }
    if let Some(vid) = vendor_id
        && let Ok(guard) = app_state.playbooks.read()
        && let Some(pb) = guard.get(vid)
    {
        return pb.category.as_str().to_owned();
    }
    "other".to_owned()
}

pub fn is_allowed_extension_origin(origin: Option<&str>) -> bool {
    let Some(raw) = origin.map(str::trim) else {
        return false;
    };
    if raw.is_empty() || raw.chars().any(char::is_control) || raw.chars().any(char::is_whitespace) {
        return false;
    }
    let lower = raw.to_ascii_lowercase();
    let rest = if let Some(r) = lower.strip_prefix("chrome-extension://") {
        r
    } else if let Some(r) = lower.strip_prefix("moz-extension://") {
        r
    } else {
        return false;
    };
    !rest.is_empty() && !rest.contains('/') && !rest.contains('?') && !rest.contains('#')
}

pub fn validate_track_trial_request(mut req: TrackTrialRequest) -> Result<TrackTrialRequest, String> {
    req.display_name = req.display_name.trim().to_owned();
    if req.display_name.is_empty() {
        return Err("display_name cannot be empty".to_owned());
    }
    if req.display_name.chars().count() > MAX_DISPLAY_NAME_LEN {
        return Err(format!(
            "display_name exceeds maximum length of {MAX_DISPLAY_NAME_LEN} characters"
        ));
    }

    req.vendor_id = req
        .vendor_id
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());
    if let Some(vid) = &req.vendor_id
        && vid.chars().count() > MAX_VENDOR_ID_LEN
    {
        return Err(format!(
            "vendor_id exceeds maximum length of {MAX_VENDOR_ID_LEN} characters"
        ));
    }

    req.category = req
        .category
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());
    if let Some(cat) = &req.category
        && cat.chars().count() > MAX_CATEGORY_LEN
    {
        return Err(format!(
            "category exceeds maximum length of {MAX_CATEGORY_LEN} characters"
        ));
    }

    req.notes = req
        .notes
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());
    if let Some(notes) = &req.notes
        && notes.chars().count() > MAX_NOTES_LEN
    {
        return Err(format!(
            "notes exceeds maximum length of {MAX_NOTES_LEN} characters"
        ));
    }

    req.checkout_url = req
        .checkout_url
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());
    if let Some(url) = &req.checkout_url {
        if url.chars().count() > MAX_CHECKOUT_URL_LEN {
            return Err(format!(
                "checkout_url exceeds maximum length of {MAX_CHECKOUT_URL_LEN} characters"
            ));
        }
        if url.chars().any(char::is_control) || url.chars().any(char::is_whitespace) {
            return Err("checkout_url cannot contain whitespace or control characters".to_owned());
        }
        let lower = url.to_ascii_lowercase();
        let after_scheme = if let Some(rest) = lower.strip_prefix("https://") {
            rest
        } else if let Some(rest) = lower.strip_prefix("http://") {
            rest
        } else {
            return Err("checkout_url must use http:// or https:// scheme".to_owned());
        };
        let host_part = after_scheme.split(['/', '?', '#']).next().unwrap_or("");
        if host_part.is_empty() {
            return Err("checkout_url must include a valid host".to_owned());
        }
    }

    Ok(req)
}

fn extract_header_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer ").or_else(|| s.strip_prefix("bearer ")))
        .map(str::trim)
        .or_else(|| {
            headers
                .get("x-subsslayer-token")
                .and_then(|v| v.to_str().ok())
                .map(str::trim)
        })
}

fn verify_pairing_token(app_state: &AppState, provided: &str) -> bool {
    let Ok(expected) = app_state.current_pairing_token() else {
        return false;
    };
    !expected.is_empty() && constant_time_eq(provided.as_bytes(), expected.as_bytes())
}

fn authorize_request(app_state: &AppState, headers: &HeaderMap) -> Result<(), Response> {
    let expected = app_state
        .current_pairing_token()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "token state error").into_response())?;

    let header_token = extract_header_token(headers);

    match header_token {
        Some(provided)
            if !expected.is_empty() && constant_time_eq(provided.as_bytes(), expected.as_bytes()) =>
        {
            Ok(())
        }
        _ => Err((StatusCode::UNAUTHORIZED, "invalid or missing pairing token").into_response()),
    }
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}
