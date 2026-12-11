use std::net::SocketAddr;
use std::sync::Arc;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::http::{HeaderMap, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use jiff::{Timestamp, civil::Date};
use serde::{Deserialize, Serialize};
use subsslayer_core::domain::subscription::NewSubscription;
use subsslayer_core::domain::{BillingCycle, Currency, Money, Subscription, VendorPlaybook};
use tauri::{AppHandle, Emitter};
use tokio::net::TcpListener;
use tower_http::cors::{Any, CorsLayer};

use crate::error::{AppError, AppResult};
use crate::state::{AppState, BridgeEvent, BridgeStatus, DEFAULT_BRIDGE_PORT};

/// Context shared across Axum HTTP & WebSocket handlers.
#[derive(Clone)]
pub struct BridgeContext {
    pub app_state: Arc<AppState>,
    pub tauri_handle: Option<AppHandle>,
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
struct WsQuery {
    token: Option<String>,
}

/// Builds the Axum [`Router`] for the `127.0.0.1` Local Pairing Bridge.
pub fn build_bridge_router(ctx: BridgeContext) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
        .allow_headers(Any);

    Router::new()
        .route("/health", get(health_handler))
        .route("/v1/playbooks", get(list_playbooks_handler))
        .route("/v1/trials/track", post(track_trial_handler))
        .route("/v1/ws", get(ws_handler))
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

    let ctx = BridgeContext {
        app_state: Arc::clone(&app_state),
        tauri_handle,
    };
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
    authorize_request(&ctx.app_state, &headers, None)?;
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
    authorize_request(&ctx.app_state, &headers, None)?;

    let now = Timestamp::now();
    let currency_code = req.currency.as_deref().unwrap_or("USD");
    let currency = Currency::new(currency_code)
        .map_err(|err| (StatusCode::BAD_REQUEST, err.to_string()).into_response())?;

    let category = resolve_category(&ctx.app_state, req.vendor_id.as_deref(), req.category.as_deref());
    let mut notes_parts = Vec::new();
    if let Some(url) = req.checkout_url.as_deref().map(str::trim).filter(|u| !u.is_empty()) {
        notes_parts.push(format!("Tracked from checkout: {url}"));
    }
    if let Some(extra) = req.notes.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
        notes_parts.push(extra.to_owned());
    }
    let notes = if notes_parts.is_empty() {
        None
    } else {
        Some(notes_parts.join("\n"))
    };

    let sub = Subscription::new(
        NewSubscription {
            vendor_id: req.vendor_id,
            display_name: req.display_name,
            category,
            price: Money::new(req.amount_minor.unwrap_or(0), currency),
            billing_cycle: req.billing_cycle.unwrap_or(BillingCycle::Monthly),
            next_billing_date: req.next_billing_date.or(Some(req.trial_ends_at)),
            is_trial: true,
            trial_ends_at: Some(req.trial_ends_at),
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
    Query(query): Query<WsQuery>,
    ws: WebSocketUpgrade,
) -> Result<Response, Response> {
    authorize_request(&ctx.app_state, &headers, query.token.as_deref())?;
    Ok(ws.on_upgrade(move |socket| handle_ws_socket(socket, ctx)))
}

async fn handle_ws_socket(mut socket: WebSocket, ctx: BridgeContext) {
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

fn authorize_request(
    app_state: &AppState,
    headers: &HeaderMap,
    query_token: Option<&str>,
) -> Result<(), Response> {
    let expected = app_state
        .current_pairing_token()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "token state error").into_response())?;

    let header_token = headers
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
        .or_else(|| query_token.map(str::trim));

    match header_token {
        Some(provided) if !expected.is_empty() && constant_time_eq(provided.as_bytes(), expected.as_bytes()) => {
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
