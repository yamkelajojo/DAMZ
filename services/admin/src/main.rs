//! DAMZ Admin Service — runner registry, strikes, disputes, wipe commands
//!
//! Single bounded, Tor-hidden service. Holds zero rows of order, message, or proof data.
//! See services/admin/SPEC.md for full specification.

use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, Result};
use axum::{
    body::Bytes,
    extract::State,
    http::{header::HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Router,
};
use parking_lot::RwLock;
use serde::Deserialize;
use tokio::net::TcpListener;
use tracing::{error, info};
use uuid::Uuid;

use crate::auth::verify_did_signature;
use crate::db::{enforce_bounded_scope, init_database, Pool};
use crate::models::*;

mod auth;
mod db;
mod models;

// ---------------------------------------------------------------------------
// Shared state
// ---------------------------------------------------------------------------

#[derive(Clone)]
struct AppState {
    db: Pool,
    nonce_cache: Arc<RwLock<HashMap<String, i64>>>, // nonce -> expiry timestamp
    admin_did: String,
}

impl AppState {
    fn new(db: Pool, admin_did: String) -> Self {
        Self {
            db,
            nonce_cache: Arc::new(RwLock::new(HashMap::new())),
            admin_did,
        }
    }
}

// ---------------------------------------------------------------------------
// Request / response types
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct DisputeSubmit {
    order_id: String,
    /// The Runner the order was placed with. The Admin never holds order data,
    /// so the Customer's draft is the only source for this value.
    runner_did: String,
    reason: String,
    proof_cid: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ProofKeyShare {
    proof_key: String,
}

#[derive(Debug, Deserialize)]
struct RunnerClaim {
    #[allow(dead_code)]
    runner_did: String,
    #[allow(dead_code)]
    display_name: Option<String>,
    #[allow(dead_code)]
    onion_address: String,
}

#[derive(Debug, Deserialize)]
struct WipeAck {
    status: String, // "accepted" | "completed"
    nonce: String,
}

// ---------------------------------------------------------------------------
// Error type
// ---------------------------------------------------------------------------

#[derive(Debug)]
struct ApiError {
    status: StatusCode,
    message: String,
}

impl ApiError {
    fn unauthorized(message: &str) -> Self {
        Self {
            status: StatusCode::UNAUTHORIZED,
            message: message.to_string(),
        }
    }
    fn forbidden(message: &str) -> Self {
        Self {
            status: StatusCode::FORBIDDEN,
            message: message.to_string(),
        }
    }
    fn not_found(message: &str) -> Self {
        Self {
            status: StatusCode::NOT_FOUND,
            message: message.to_string(),
        }
    }
    fn bad_request(message: &str) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            message: message.to_string(),
        }
    }
    fn unavailable(message: &str) -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            message: message.to_string(),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (
            self.status,
            axum::Json(serde_json::json!({"error": self.message})),
        )
            .into_response()
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}

// ---------------------------------------------------------------------------
// Authentication
// ---------------------------------------------------------------------------

/// Upper bound on the in-memory replay cache. Entries expire after ten
/// minutes, but without a cap a caller could grow it unboundedly.
const MAX_NONCE_CACHE_ENTRIES: usize = 100_000;

fn authenticate_request(headers: &HeaderMap, state: &AppState) -> Result<String, ApiError> {
    authenticate_with_extra(headers, state, &[])
}

/// `signed_extra` is exactly what the client appended after `timestamp ||
/// nonce`: the raw request body, or the app role on wipe routes.
fn authenticate_with_extra(
    headers: &HeaderMap,
    state: &AppState,
    signed_extra: &[u8],
) -> Result<String, ApiError> {
    let did = headers
        .get("X-DAMZ-DID")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| ApiError::unauthorized("missing X-DAMZ-DID"))?;

    let signature = headers
        .get("X-DAMZ-Signature")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| ApiError::unauthorized("missing X-DAMZ-Signature"))?;

    let timestamp = headers
        .get("X-DAMZ-Timestamp")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<i64>().ok())
        .ok_or_else(|| ApiError::unauthorized("missing or invalid X-DAMZ-Timestamp"))?;

    let nonce = headers
        .get("X-DAMZ-Nonce")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| ApiError::unauthorized("missing X-DAMZ-Nonce"))?;

    // Replay protection: timestamp within ±5 min
    let now = now_secs();
    if (now - timestamp).abs() > 300 {
        return Err(ApiError::unauthorized("timestamp outside ±5 min window"));
    }

    // Verify the signature BEFORE recording the nonce. The previous order let
    // an unauthenticated caller fill the replay cache with arbitrary nonces.
    verify_did_signature(did, signature, timestamp, nonce, signed_extra).map_err(|e| {
        ApiError::unauthorized(&format!("signature verification failed: {}", e))
    })?;

    // Replay protection: nonce not seen recently
    let mut nonces = state.nonce_cache.write();
    if nonces.contains_key(nonce) {
        return Err(ApiError::unauthorized("nonce already used"));
    }
    if nonces.len() >= MAX_NONCE_CACHE_ENTRIES {
        nonces.retain(|_, expiry| *expiry > now);
        if nonces.len() >= MAX_NONCE_CACHE_ENTRIES {
            return Err(ApiError::unavailable("nonce cache is full; retry later"));
        }
    }
    nonces.insert(nonce.to_string(), now + 600); // 10 min TTL

    Ok(did.to_string())
}

/// Wipe routes sign `timestamp || nonce || app_role || body`: the role binds the
/// request to one app queue and the body (empty for GET) binds its content.
fn authenticate_wipe_request(
    headers: &HeaderMap,
    state: &AppState,
    body: &[u8],
) -> Result<(String, String), ApiError> {
    let app_role = headers
        .get("X-DAMZ-App")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| ApiError::unauthorized("missing X-DAMZ-App for wipe route"))?;

    if app_role != "customer" && app_role != "runner" {
        return Err(ApiError::unauthorized("invalid X-DAMZ-App value"));
    }

    // The role is part of the signed payload (SPEC §5.1), so a captured request
    // cannot be replayed against the other app's queue by editing the header.
    let mut signed = Vec::with_capacity(app_role.len() + body.len());
    signed.extend_from_slice(app_role.as_bytes());
    signed.extend_from_slice(body);
    let did = authenticate_with_extra(headers, state, &signed)?;

    Ok((did, app_role.to_string()))
}

// ---------------------------------------------------------------------------
// Endpoints — all return Response directly (axum 0.7 handler requirement)
// ---------------------------------------------------------------------------

/// GET /sync/strikes?cursor=<n>&limit=<n>
async fn sync_strikes(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(params): axum::extract::Query<HashMap<String, String>>,
) -> Response {
    // A strike is only visible to the Customer it was issued to.
    let did = match authenticate_request(&headers, &state) {
        Ok(d) => d,
        Err(e) => return e.into_response(),
    };
    let cursor: i64 = params
        .get("cursor")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let limit: i64 = params
        .get("limit")
        .and_then(|v| v.parse().ok())
        .unwrap_or(50);

    match sqlx::query_as::<_, StrikeRow>("SELECT id, subject_did, reason, issued_at, revoked_at, notes FROM strikes WHERE subject_did = ? ORDER BY issued_at DESC LIMIT ? OFFSET ?")
        .bind(&did)
        .bind(limit)
        .bind(cursor)
        .fetch_all(&state.db)
        .await
    {
        Ok(strikes) => {
            let has_more = strikes.len() as i64 == limit;
            let next_cursor = if has_more { Some(cursor + limit) } else { None };
            axum::Json(serde_json::json!({
                "data": strikes,
                "cursor": next_cursor,
                "has_more": has_more,
            }))
            .into_response()
        }
        Err(e) => {
            error!(error = %e, "fetch strikes failed");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// GET /sync/settings?cursor=<n>&limit=<n>
async fn sync_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(params): axum::extract::Query<HashMap<String, String>>,
) -> Response {
    let _did = match authenticate_request(&headers, &state) {
        Ok(d) => d,
        Err(e) => return e.into_response(),
    };
    let cursor: i64 = params
        .get("cursor")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let limit: i64 = params
        .get("limit")
        .and_then(|v| v.parse().ok())
        .unwrap_or(50);

    match sqlx::query_as::<_, SettingRow>("SELECT key, value, updated_at FROM platform_settings ORDER BY updated_at DESC LIMIT ? OFFSET ?")
        .bind(limit)
        .bind(cursor)
        .fetch_all(&state.db)
        .await
    {
        Ok(settings) => {
            let has_more = settings.len() as i64 == limit;
            let next_cursor = if has_more { Some(cursor + limit) } else { None };
            axum::Json(serde_json::json!({
                "data": settings,
                "cursor": next_cursor,
                "has_more": has_more,
            }))
            .into_response()
        }
        Err(e) => {
            error!(error = %e, "fetch settings failed");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// GET /sync/directory?cursor=<n>&limit=<n>
async fn sync_directory(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(params): axum::extract::Query<HashMap<String, String>>,
) -> Response {
    let _did = match authenticate_request(&headers, &state) {
        Ok(d) => d,
        Err(e) => return e.into_response(),
    };
    let cursor: i64 = params
        .get("cursor")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let limit: i64 = params
        .get("limit")
        .and_then(|v| v.parse().ok())
        .unwrap_or(50);

    match sqlx::query_as::<_, RunnerRow>("SELECT id, runner_did, display_name, onion_address, approved_at, banned_at, ban_reason, last_active_at FROM runner_registry WHERE banned_at IS NULL ORDER BY approved_at DESC LIMIT ? OFFSET ?")
        .bind(limit)
        .bind(cursor)
        .fetch_all(&state.db)
        .await
    {
        Ok(runners) => {
            let has_more = runners.len() as i64 == limit;
            let next_cursor = if has_more { Some(cursor + limit) } else { None };
            axum::Json(serde_json::json!({
                "data": runners,
                "cursor": next_cursor,
                "has_more": has_more,
            }))
            .into_response()
        }
        Err(e) => {
            error!(error = %e, "fetch runner directory failed");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// GET /sync/disputes?cursor=<n>&limit=<n>
async fn sync_disputes(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(params): axum::extract::Query<HashMap<String, String>>,
) -> Response {
    let did = match authenticate_request(&headers, &state) {
        Ok(d) => d,
        Err(e) => return e.into_response(),
    };
    let cursor: i64 = params
        .get("cursor")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let limit: i64 = params
        .get("limit")
        .and_then(|v| v.parse().ok())
        .unwrap_or(50);

    match sqlx::query_as::<_, DisputeRow>("SELECT id, order_id, customer_did, runner_did, reason, proof_cid, status, created_at, resolved_at, admin_notes FROM disputes WHERE customer_did = ? OR runner_did = ? ORDER BY created_at DESC LIMIT ? OFFSET ?")
        .bind(&did)
        .bind(&did)
        .bind(limit)
        .bind(cursor)
        .fetch_all(&state.db)
        .await
    {
        Ok(disputes) => {
            let has_more = disputes.len() as i64 == limit;
            let next_cursor = if has_more { Some(cursor + limit) } else { None };
            axum::Json(serde_json::json!({
                "data": disputes,
                "cursor": next_cursor,
                "has_more": has_more,
            }))
            .into_response()
        }
        Err(e) => {
            error!(error = %e, "fetch disputes failed");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// GET /sync/wipe — at most one target-bound pending wipe command
async fn sync_wipe(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Response {
    let (did, app_role) = match authenticate_wipe_request(&headers, &state, &[]) {
        Ok(d) => d,
        Err(e) => return e.into_response(),
    };

    let now = now_secs();

    // Expire unfinished commands past their deadline: an accepted-but-abandoned
    // job must not block a later command through the unique active index.
    if let Err(e) = sqlx::query(
        "UPDATE wipe_pending SET status = 'expired' WHERE status IN ('pending', 'accepted') AND expires_at <= ?",
    )
    .bind(now)
    .execute(&state.db)
    .await
    {
        error!(error = %e, "expire wipe commands failed");
    }

    match sqlx::query_as::<_, WipeRow>("SELECT id, target_did, target_app, scope, reason_code, nonce, issued_at, expires_at, status, accepted_at, completed_at, requested_by, command_signature FROM wipe_pending WHERE target_did = ? AND target_app = ? AND status = 'pending' AND expires_at > ? LIMIT 1")
        .bind(&did)
        .bind(&app_role)
        .bind(now)
        .fetch_optional(&state.db)
        .await
    {
        Ok(Some(w)) => axum::Json(serde_json::json!({
            "id": w.id,
            "target_did": w.target_did,
            "target_app": w.target_app,
            "scope": w.scope,
            // Required: the target reconstructs the signed payload from these
            // fields, so omitting reason_code made verification impossible.
            "reason_code": w.reason_code,
            "issued_at": w.issued_at,
            "expires_at": w.expires_at,
            "nonce": w.nonce,
            "command_signature": w.command_signature,
        }))
        .into_response(),
        Ok(None) => axum::Json(serde_json::json!({
            "data": null,
            "cursor": null,
            "has_more": false,
        }))
        .into_response(),
        Err(e) => {
            error!(error = %e, "fetch pending wipe failed");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// POST /disputes — Customer submits draft dispute
async fn submit_dispute(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let did = match authenticate_with_extra(&headers, &state, &body) {
        Ok(d) => d,
        Err(e) => return e.into_response(),
    };
    let payload: DisputeSubmit = match serde_json::from_slice(&body) {
        Ok(payload) => payload,
        Err(_) => return ApiError::bad_request("invalid dispute JSON").into_response(),
    };
    if payload.order_id.trim().is_empty() {
        return ApiError::bad_request("order_id is required").into_response();
    }
    if !payload.runner_did.starts_with("did:key:z6Mk") {
        return ApiError::bad_request("runner_did must be an Ed25519 did:key").into_response();
    }
    if !matches!(payload.reason.as_str(), "non_delivery" | "wrong_item" | "other") {
        return ApiError::bad_request("invalid dispute reason").into_response();
    }

    let id = Uuid::new_v4().to_string();
    let now = now_secs();

    match sqlx::query("INSERT INTO disputes (id, order_id, customer_did, runner_did, reason, proof_cid, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?)")
        .bind(&id)
        .bind(&payload.order_id)
        .bind(&did)
        .bind(&payload.runner_did)
        .bind(&payload.reason)
        .bind(&payload.proof_cid)
        .bind(now)
        .execute(&state.db)
        .await
    {
        Ok(_) => axum::Json(serde_json::json!({
            "id": id,
            "status": "open",
            "created_at": now,
        }))
        .into_response(),
        Err(e) => {
            error!(error = %e, "insert dispute failed");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// POST /disputes/{id}/proof-key — Customer shares proof key for admin review
async fn share_proof_key(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Path(dispute_id): axum::extract::Path<String>,
    body: Bytes,
) -> Response {
    let did = match authenticate_with_extra(&headers, &state, &body) {
        Ok(d) => d,
        Err(e) => return e.into_response(),
    };
    let payload: ProofKeyShare = match serde_json::from_slice(&body) {
        Ok(payload) => payload,
        Err(_) => return ApiError::bad_request("invalid proof-key JSON").into_response(),
    };
    if payload.proof_key.trim().is_empty() {
        return ApiError::bad_request("proof_key is required").into_response();
    }

    match sqlx::query_as::<_, DisputeRow>("SELECT id, order_id, customer_did, runner_did, reason, proof_cid, status, created_at, resolved_at, admin_notes FROM disputes WHERE id = ?")
        .bind(&dispute_id)
        .fetch_optional(&state.db)
        .await
    {
        Ok(Some(dispute)) => {
            if dispute.customer_did != did {
                return ApiError::forbidden("not the dispute's customer").into_response();
            }
            if dispute.status != "open" {
                return ApiError::bad_request("dispute is not open").into_response();
            }

            match sqlx::query("UPDATE disputes SET proof_key = ? WHERE id = ?")
                .bind(&payload.proof_key)
                .bind(&dispute_id)
                .execute(&state.db)
                .await
            {
                Ok(_) => axum::Json(serde_json::json!({
                    "status": "ok",
                    "dispute_id": dispute_id,
                }))
                .into_response(),
                Err(e) => {
                    error!(error = %e, "update proof key failed");
                    StatusCode::INTERNAL_SERVER_ERROR.into_response()
                }
            }
        }
        Ok(None) => ApiError::not_found("dispute not found").into_response(),
        Err(e) => {
            error!(error = %e, "fetch dispute failed");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// POST /runners/claim — Runner claims pre-created registry entry
async fn claim_runner(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let did = match authenticate_with_extra(&headers, &state, &body) {
        Ok(d) => d,
        Err(e) => return e.into_response(),
    };
    // The registry entry is pre-created by the Admin; the claim payload is
    // parsed for shape but cannot override the DID, onion or approval state.
    let _payload: RunnerClaim = match serde_json::from_slice(&body) {
        Ok(payload) => payload,
        Err(_) => return ApiError::bad_request("invalid runner claim JSON").into_response(),
    };
    let now = now_secs();

    match sqlx::query("UPDATE runner_registry SET approved_at = ?, last_active_at = ? WHERE runner_did = ? AND id = ? AND approved_at IS NULL")
        .bind(now)
        .bind(now)
        .bind(&did)
        .bind(&did)
        .execute(&state.db)
        .await
    {
        Ok(result) if result.rows_affected() > 0 => axum::Json(serde_json::json!({
            "status": "claimed",
            "runner_did": did,
        }))
        .into_response(),
        Ok(_) => match sqlx::query_scalar::<_, Option<i64>>(
            "SELECT approved_at FROM runner_registry WHERE runner_did = ? AND id = ?",
        )
        .bind(&did)
        .bind(&did)
        .fetch_optional(&state.db)
        .await
        {
            Ok(Some(_)) => axum::Json(serde_json::json!({
                "status": "already-claimed",
                "runner_did": did,
            }))
            .into_response(),
            Ok(None) => ApiError::not_found("runner not registered").into_response(),
            Err(e) => {
                error!(error = %e, "fetch runner claim failed");
                StatusCode::INTERNAL_SERVER_ERROR.into_response()
            }
        },
        Err(e) => {
            error!(error = %e, "claim runner failed");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// GET /runners/me — Runner checks their registry status
async fn runner_me(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Response {
    let did = match authenticate_request(&headers, &state) {
        Ok(d) => d,
        Err(e) => return e.into_response(),
    };

    match sqlx::query_as::<_, RunnerRow>("SELECT id, runner_did, display_name, onion_address, approved_at, banned_at, ban_reason, last_active_at FROM runner_registry WHERE id = ?")
        .bind(&did)
        .fetch_optional(&state.db)
        .await
    {
        Ok(Some(r)) => axum::Json(serde_json::json!({
            "runner_did": r.runner_did,
            "display_name": r.display_name,
            "onion_address": r.onion_address,
            "approved_at": r.approved_at,
            "banned_at": r.banned_at,
            "ban_reason": r.ban_reason,
        }))
        .into_response(),
        Ok(None) => ApiError::not_found("runner not registered").into_response(),
        Err(e) => {
            error!(error = %e, "fetch runner failed");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// POST /sync/wipe/{id}/ack — Target reports accepted/completed for its own command
async fn wipe_ack(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Path(wipe_id): axum::extract::Path<String>,
    body: Bytes,
) -> Response {
    let (did, app_role) = match authenticate_wipe_request(&headers, &state, &body) {
        Ok(d) => d,
        Err(e) => return e.into_response(),
    };
    let payload: WipeAck = match serde_json::from_slice(&body) {
        Ok(payload) => payload,
        Err(_) => return ApiError::bad_request("invalid wipe acknowledgement JSON").into_response(),
    };

    match sqlx::query_as::<_, WipeRow>("SELECT id, target_did, target_app, scope, reason_code, nonce, issued_at, expires_at, status, accepted_at, completed_at, requested_by, command_signature FROM wipe_pending WHERE id = ?")
        .bind(&wipe_id)
        .fetch_optional(&state.db)
        .await
    {
        Ok(Some(wipe)) => {
            if wipe.target_did != did || wipe.target_app != app_role {
                return ApiError::forbidden("wipe command not for this target").into_response();
            }
            if wipe.nonce != payload.nonce {
                return ApiError::bad_request("nonce mismatch").into_response();
            }

            let now = now_secs();
            if wipe.status != "completed" && wipe.expires_at <= now {
                return ApiError::bad_request("wipe command expired").into_response();
            }

            // Legal transitions only: pending -> accepted -> completed, plus
            // pending -> completed when the `accepted` receipt was lost.
            match (wipe.status.as_str(), payload.status.as_str()) {
                ("pending", "accepted") | ("pending", "completed") | ("accepted", "completed") => {}
                ("accepted", "accepted") => {
                    return ApiError::bad_request("already accepted").into_response()
                }
                ("completed", _) => {
                    return ApiError::bad_request("already completed").into_response()
                }
                (_, "accepted") | (_, "completed") => {
                    return ApiError::bad_request("wipe command not in ackable state")
                        .into_response()
                }
                _ => return ApiError::bad_request("invalid status").into_response(),
            }

            let result = if payload.status == "accepted" {
                sqlx::query("UPDATE wipe_pending SET status = 'accepted', accepted_at = ? WHERE id = ?")
                    .bind(now)
                    .bind(&wipe_id)
                    .execute(&state.db)
                    .await
            } else {
                sqlx::query("UPDATE wipe_pending SET status = 'completed', completed_at = ?, accepted_at = COALESCE(accepted_at, ?) WHERE id = ?")
                    .bind(now)
                    .bind(now)
                    .bind(&wipe_id)
                    .execute(&state.db)
                    .await
            };

            match result {
                Ok(_) => axum::Json(serde_json::json!({
                    "status": payload.status,
                    "nonce": wipe.nonce,
                }))
                .into_response(),
                Err(e) => {
                    error!(error = %e, "update wipe status failed");
                    StatusCode::INTERNAL_SERVER_ERROR.into_response()
                }
            }
        }
        Ok(None) => ApiError::not_found("wipe command not found").into_response(),
        Err(e) => {
            error!(error = %e, "fetch wipe command failed");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// GET /admin/wipes — Admin-only listing of recent wipe commands.
///
/// The target-facing `/sync/wipe` route deliberately reveals only the caller's
/// own command; the dashboard must not impersonate a target app to list them.
async fn admin_list_wipes(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let did = match authenticate_request(&headers, &state) {
        Ok(d) => d,
        Err(e) => return e.into_response(),
    };
    if did != state.admin_did {
        return ApiError::forbidden("admin DID required").into_response();
    }

    match sqlx::query_as::<_, WipeRow>("SELECT id, target_did, target_app, scope, reason_code, nonce, issued_at, expires_at, status, accepted_at, completed_at, requested_by, command_signature FROM wipe_pending ORDER BY issued_at DESC LIMIT 100")
        .fetch_all(&state.db)
        .await
    {
        Ok(wipes) => axum::Json(serde_json::json!({ "data": wipes })).into_response(),
        Err(e) => {
            error!(error = %e, "list wipe commands failed");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// GET /admin/disputes — Admin-only listing of every dispute.
///
/// `/sync/disputes` is scoped to the caller's own DID; the Admin needs the
/// whole queue to adjudicate it.
async fn admin_list_disputes(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let did = match authenticate_request(&headers, &state) {
        Ok(d) => d,
        Err(e) => return e.into_response(),
    };
    if did != state.admin_did {
        return ApiError::forbidden("admin DID required").into_response();
    }

    match sqlx::query_as::<_, DisputeRow>("SELECT id, order_id, customer_did, runner_did, reason, proof_cid, status, created_at, resolved_at, admin_notes FROM disputes ORDER BY created_at DESC LIMIT 100")
        .fetch_all(&state.db)
        .await
    {
        Ok(disputes) => axum::Json(serde_json::json!({ "data": disputes })).into_response(),
        Err(e) => {
            error!(error = %e, "list disputes failed");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// GET /health
async fn health(State(state): State<AppState>) -> Response {
    match sqlx::query("SELECT 1").fetch_one(&state.db).await {
        Ok(_) => (StatusCode::OK, axum::Json(serde_json::json!({"status": "ok"}))).into_response(),
        Err(_) => (StatusCode::SERVICE_UNAVAILABLE, axum::Json(serde_json::json!({"status": "db_error"}))).into_response(),
    }
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

fn router(state: AppState) -> Router {
    Router::new()
        // Sync endpoints
        .route("/sync/strikes", get(sync_strikes))
        .route("/sync/settings", get(sync_settings))
        .route("/sync/directory", get(sync_directory))
        .route("/sync/disputes", get(sync_disputes))
        .route("/sync/wipe", get(sync_wipe))
        .route("/admin/wipes", get(admin_list_wipes))
        .route("/admin/disputes", get(admin_list_disputes))
        // Write endpoints
        .route("/disputes", post(submit_dispute))
        .route("/disputes/:id/proof-key", post(share_proof_key))
        .route("/runners/claim", post(claim_runner))
        .route("/runners/me", get(runner_me))
        .route("/sync/wipe/:id/ack", post(wipe_ack))
        // Health
        .route("/health", get(health))
        .with_state(state)
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,damz_admin=debug".into()),
        )
        .init();

    let port = std::env::var("ADMIN_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(3002);

    let admin_did = std::env::var("ADMIN_DID")
        .context("ADMIN_DID required")?;

    let pool = db::connect_from_env().await?;

    // Initialize schema
    init_database(&pool).await.context("init database schema")?;

    // Bounded-scope startup check (fails fast if violated)
    enforce_bounded_scope(&pool)
        .await
        .context("bounded-scope check failed")?;

    info!("bounded-scope check passed — admin DB contains only permitted tables");

    let state = AppState::new(pool, admin_did);

    // Start nonce cache cleanup task (TTL 10 min)
    let nonce_cache = state.nonce_cache.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(600));
        loop {
            interval.tick().await;
            let now = now_secs();
            nonce_cache.write().retain(|_, expiry| *expiry > now);
        }
    });

    let app = router(state);

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = TcpListener::bind(addr).await?;

    info!(port = port, "damz-admin starting on {}", addr);

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;

    info!("damz-admin shut down");
    Ok(())
}

async fn shutdown_signal() {
    tokio::signal::ctrl_c().await.ok();
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{body::to_bytes, extract::Query, http::HeaderValue};
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    use ed25519_dalek::{Signer, SigningKey};
    use sqlx::sqlite::SqlitePoolOptions;
    use std::collections::HashMap;

    fn signing_key() -> SigningKey {
        SigningKey::from_bytes(&[9u8; 32])
    }

    fn did_for(key: &SigningKey) -> String {
        let mut fingerprint = vec![0xed, 0x01];
        fingerprint.extend_from_slice(key.verifying_key().as_bytes());
        format!("did:key:z{}", bs58::encode(fingerprint).into_string())
    }

    fn claim_headers(
        did: &str,
        timestamp: i64,
        nonce: &str,
        body: &str,
        key: &SigningKey,
    ) -> HeaderMap {
        let mut payload = timestamp.to_le_bytes().to_vec();
        payload.extend_from_slice(nonce.as_bytes());
        payload.extend_from_slice(body.as_bytes());
        let signature = STANDARD.encode(key.sign(&payload).to_bytes());

        let mut headers = HeaderMap::new();
        headers.insert("X-DAMZ-DID", HeaderValue::from_str(did).unwrap());
        headers.insert("X-DAMZ-Signature", HeaderValue::from_str(&signature).unwrap());
        headers.insert(
            "X-DAMZ-Timestamp",
            HeaderValue::from_str(&timestamp.to_string()).unwrap(),
        );
        headers.insert("X-DAMZ-Nonce", HeaderValue::from_str(nonce).unwrap());
        headers
    }

    async fn claim_state(did: &str) -> AppState {
        let db = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        init_database(&db).await.unwrap();
        sqlx::query(
            "INSERT INTO runner_registry (id, runner_did, display_name, onion_address) VALUES (?, ?, ?, ?)",
        )
        .bind(did)
        .bind(did)
        .bind("Test Runner")
        .bind("testrunner.onion")
        .execute(&db)
        .await
        .unwrap();
        AppState::new(db, "did:key:zTestAdmin".to_string())
    }

    async fn claim_response(
        state: &AppState,
        did: &str,
        key: &SigningKey,
        nonce: &str,
        body: &str,
    ) -> (StatusCode, serde_json::Value) {
        let timestamp = now_secs();
        let headers = claim_headers(did, timestamp, nonce, body, key);
        let response = claim_runner(State(state.clone()), headers, Bytes::from(body.to_string()))
            .await;
        let status = response.status();
        let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
        let json = serde_json::from_slice(&bytes).unwrap();
        (status, json)
    }

    #[tokio::test]
    async fn runner_claim_is_idempotent_and_reports_already_claimed() {
        let key = signing_key();
        let did = did_for(&key);
        let state = claim_state(&did).await;
        let body = format!(
            r#"{{"runner_did":"{}","display_name":"Test Runner","onion_address":"testrunner.onion"}}"#,
            did
        );

        let (first_status, first) = claim_response(&state, &did, &key, "claim-test-1", &body).await;
        assert_eq!(first_status, StatusCode::OK);
        assert_eq!(first["status"], "claimed");

        let approved: Option<i64> =
            sqlx::query_scalar("SELECT approved_at FROM runner_registry WHERE runner_did = ?")
                .bind(&did)
                .fetch_one(&state.db)
                .await
                .unwrap();
        assert!(approved.is_some());

        let headers = claim_headers(&did, now_secs(), "directory-test-1", "", &key);
        let params = HashMap::from([
            ("cursor".to_string(), "0".to_string()),
            ("limit".to_string(), "50".to_string()),
        ]);
        let response = sync_directory(State(state.clone()), headers, Query(params)).await;
        let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
        let directory: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert!(directory["data"].as_array().unwrap().iter().any(|entry| {
            entry["runner_did"] == did && !entry["approved_at"].is_null()
        }));

        let (second_status, second) =
            claim_response(&state, &did, &key, "claim-test-2", &body).await;
        assert_eq!(second_status, StatusCode::OK);
        assert_eq!(second["status"], "already-claimed");
    }

    #[tokio::test]
    async fn runner_claim_rejects_unregistered_did() {
        let key = signing_key();
        let did = did_for(&key);
        let state = claim_state(&did).await;
        let other_key = SigningKey::from_bytes(&[10u8; 32]);
        let other_did = did_for(&other_key);
        let body = format!(
            r#"{{"runner_did":"{}","display_name":"Other Runner","onion_address":"other.onion"}}"#,
            other_did
        );

        let (status, _) =
            claim_response(&state, &other_did, &other_key, "claim-test-3", &body).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }
}