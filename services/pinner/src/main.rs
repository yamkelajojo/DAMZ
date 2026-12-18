//! DAMZ Pinner — content-addressed file storage for delivery proof bundles.
//!
//! The Admin's earlier stub only answered a health check. This service stores
//! opaque encrypted blobs on disk under their CIDv1 (raw, sha2-256), supports
//! pin/unpin so proof bundles survive while a dispute is open, and enforces
//! size/count limits. It is deliberately storage-only: encryption happens on
//! the device (ADR-0027), so the pinner never sees plaintext.
//!
//! Tor is configured outside this process (a separately managed onion service),
//! exactly like the relay.

use std::{
    net::SocketAddr,
    path::PathBuf,
    str::FromStr,
};

use anyhow::{Context, Result};
use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Path, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post, put},
    Json, Router,
};
use cid::{multihash::Multihash, Cid};
use serde::Serialize;
use sha2::{Digest, Sha256};
use thiserror::Error;
use tokio::{net::TcpListener, sync::Mutex};
use tracing::info;
use uuid::Uuid;

/// Multicodec for the raw data codec (what `@ipfs-meshkit` produces).
const RAW_CODEC: u64 = 0x55;
/// Multihash code for sha2-256.
const SHA2_256: u64 = 0x12;

const DEFAULT_PORT: u16 = 3003;
const DEFAULT_MAX_BLOCK_BYTES: usize = 16 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_BYTES: u64 = 1024 * 1024 * 1024;
const DEFAULT_MAX_BLOCKS: u64 = 100_000;

#[derive(Debug, Error)]
enum StoreError {
    #[error("block exceeds the configured size limit")]
    TooLarge,
    #[error("pinner storage is full")]
    Full,
    #[error("block not found")]
    NotFound,
    #[error("block is pinned; unpin it first")]
    Pinned,
    #[error("invalid CID: {0}")]
    InvalidCid(String),
    #[error("stored block does not match its CID")]
    Corrupt,
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

impl IntoResponse for StoreError {
    fn into_response(self) -> Response {
        let status = match self {
            Self::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            Self::Full => StatusCode::SERVICE_UNAVAILABLE,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::Pinned => StatusCode::CONFLICT,
            Self::InvalidCid(_) => StatusCode::BAD_REQUEST,
            Self::Corrupt | Self::Io(_) => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (
            status,
            Json(serde_json::json!({ "error": self.to_string() })),
        )
            .into_response()
    }
}

#[derive(Clone, Copy)]
struct Limits {
    max_block_bytes: usize,
    max_total_bytes: u64,
    max_blocks: u64,
}

#[derive(Default)]
struct Usage {
    total_bytes: u64,
    blocks: u64,
}

struct PinnerStore {
    root: PathBuf,
    limits: Limits,
    usage: Mutex<Usage>,
}

impl PinnerStore {
    async fn open(root: PathBuf, limits: Limits) -> Result<Self> {
        tokio::fs::create_dir_all(root.join("blocks")).await?;
        tokio::fs::create_dir_all(root.join("pins")).await?;

        let mut usage = Usage::default();
        let mut entries = tokio::fs::read_dir(root.join("blocks")).await?;
        while let Some(entry) = entries.next_entry().await? {
            if entry.file_type().await?.is_file() {
                usage.blocks += 1;
                usage.total_bytes += entry.metadata().await?.len();
            }
        }

        Ok(Self {
            root,
            limits,
            usage: Mutex::new(usage),
        })
    }

    fn block_path(&self, cid: &Cid) -> PathBuf {
        self.root.join("blocks").join(cid.to_string())
    }

    fn pin_path(&self, cid: &Cid) -> PathBuf {
        self.root.join("pins").join(cid.to_string())
    }

    fn parse_cid(value: &str) -> Result<Cid, StoreError> {
        let cid = Cid::try_from(value).map_err(|_| StoreError::InvalidCid(value.to_string()))?;
        if cid.codec() != RAW_CODEC {
            return Err(StoreError::InvalidCid(value.to_string()));
        }
        Ok(cid)
    }

    /// Store a block. Returns the CID and whether it was newly written
    /// (re-storing identical content is idempotent).
    async fn put(&self, data: &[u8]) -> Result<(Cid, bool), StoreError> {
        if data.len() > self.limits.max_block_bytes {
            return Err(StoreError::TooLarge);
        }

        let digest = Sha256::digest(data);
        let hash = Multihash::wrap(SHA2_256, digest.as_slice())
            .map_err(|_| StoreError::Corrupt)?;
        let cid = Cid::new_v1(RAW_CODEC, hash);
        let path = self.block_path(&cid);

        let mut usage = self.usage.lock().await;
        if tokio::fs::try_exists(&path).await? {
            return Ok((cid, false));
        }
        if usage.total_bytes + data.len() as u64 > self.limits.max_total_bytes
            || usage.blocks >= self.limits.max_blocks
        {
            return Err(StoreError::Full);
        }

        // Write then rename so a crash cannot leave a truncated block under a
        // valid CID.
        let blocks_dir = self.root.join("blocks");
        let temp = blocks_dir.join(format!(".{}.tmp", Uuid::new_v4()));
        tokio::fs::write(&temp, data).await?;
        tokio::fs::rename(&temp, &path).await?;

        usage.blocks += 1;
        usage.total_bytes += data.len() as u64;
        Ok((cid, true))
    }

    async fn get(&self, cid: &Cid) -> Result<Vec<u8>, StoreError> {
        let data = match tokio::fs::read(self.block_path(cid)).await {
            Ok(data) => data,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Err(StoreError::NotFound)
            }
            Err(error) => return Err(error.into()),
        };
        if cid.hash().digest() != Sha256::digest(&data).as_slice() {
            return Err(StoreError::Corrupt);
        }
        Ok(data)
    }

    async fn pin(&self, cid: &Cid) -> Result<(), StoreError> {
        if !tokio::fs::try_exists(self.block_path(cid)).await? {
            return Err(StoreError::NotFound);
        }
        tokio::fs::write(self.pin_path(cid), b"").await?;
        Ok(())
    }

    async fn unpin(&self, cid: &Cid) -> Result<bool, StoreError> {
        match tokio::fs::remove_file(self.pin_path(cid)).await {
            Ok(()) => Ok(true),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(error) => Err(error.into()),
        }
    }

    async fn is_pinned(&self, cid: &Cid) -> Result<bool, StoreError> {
        Ok(tokio::fs::try_exists(self.pin_path(cid)).await?)
    }

    async fn delete(&self, cid: &Cid) -> Result<(), StoreError> {
        if self.is_pinned(cid).await? {
            return Err(StoreError::Pinned);
        }
        let size = match tokio::fs::metadata(self.block_path(cid)).await {
            Ok(metadata) => metadata.len(),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Err(StoreError::NotFound)
            }
            Err(error) => return Err(error.into()),
        };
        tokio::fs::remove_file(self.block_path(cid)).await?;

        let mut usage = self.usage.lock().await;
        usage.blocks = usage.blocks.saturating_sub(1);
        usage.total_bytes = usage.total_bytes.saturating_sub(size);
        Ok(())
    }

    async fn list_pins(&self) -> Result<Vec<String>, StoreError> {
        let mut pins = Vec::new();
        let mut entries = tokio::fs::read_dir(self.root.join("pins")).await?;
        while let Some(entry) = entries.next_entry().await? {
            if let Some(name) = entry.file_name().to_str() {
                pins.push(name.to_string());
            }
        }
        pins.sort();
        Ok(pins)
    }

    async fn stats(&self) -> (u64, u64) {
        let usage = self.usage.lock().await;
        (usage.blocks, usage.total_bytes)
    }
}

#[derive(Clone)]
struct AppState {
    store: std::sync::Arc<PinnerStore>,
}

#[derive(Serialize)]
struct PutResponse {
    cid: String,
    size: usize,
    created: bool,
}

async fn put_block(
    State(state): State<AppState>,
    body: Bytes,
) -> Result<Json<PutResponse>, StoreError> {
    let (cid, created) = state.store.put(&body).await?;
    info!(cid = %cid, size = body.len(), created, "stored block");
    Ok(Json(PutResponse {
        cid: cid.to_string(),
        size: body.len(),
        created,
    }))
}

async fn get_block(
    State(state): State<AppState>,
    Path(cid): Path<String>,
) -> Result<Response, StoreError> {
    let cid = PinnerStore::parse_cid(&cid)?;
    let data = state.store.get(&cid).await?;
    Ok(([(header::CONTENT_TYPE, "application/octet-stream")], data).into_response())
}

async fn pin_block(
    State(state): State<AppState>,
    Path(cid): Path<String>,
) -> Result<StatusCode, StoreError> {
    let cid = PinnerStore::parse_cid(&cid)?;
    state.store.pin(&cid).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn unpin_block(
    State(state): State<AppState>,
    Path(cid): Path<String>,
) -> Result<StatusCode, StoreError> {
    let cid = PinnerStore::parse_cid(&cid)?;
    state.store.unpin(&cid).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn delete_block(
    State(state): State<AppState>,
    Path(cid): Path<String>,
) -> Result<StatusCode, StoreError> {
    let cid = PinnerStore::parse_cid(&cid)?;
    state.store.delete(&cid).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn list_pins(State(state): State<AppState>) -> Result<Json<Vec<String>>, StoreError> {
    Ok(Json(state.store.list_pins().await?))
}

async fn health(State(state): State<AppState>) -> Json<serde_json::Value> {
    let (blocks, bytes) = state.store.stats().await;
    Json(serde_json::json!({
        "status": "ok",
        "service": "pinner",
        "blocks": blocks,
        "bytes": bytes,
    }))
}

fn router(state: AppState) -> Router {
    let max_block_bytes = state.store.limits.max_block_bytes;
    Router::new()
        .route("/block", put(put_block))
        .route("/block/:cid", get(get_block).delete(delete_block))
        .route("/pin/:cid", post(pin_block).delete(unpin_block))
        .route("/pins", get(list_pins))
        .route("/health", get(health))
        .layer(DefaultBodyLimit::max(max_block_bytes))
        .with_state(state)
}

fn parse_env<T>(name: &str, default: T) -> Result<T>
where
    T: FromStr,
    T::Err: std::error::Error + Send + Sync + 'static,
{
    match std::env::var(name) {
        Ok(value) => value
            .parse::<T>()
            .with_context(|| format!("invalid {name} value")),
        Err(std::env::VarError::NotPresent) => Ok(default),
        Err(error) => Err(error).with_context(|| format!("failed to read {name}")),
    }
}

fn load_config() -> Result<(u16, PathBuf, Limits)> {
    let port = parse_env("PINNER_PORT", DEFAULT_PORT)?;
    let data_dir = std::env::var("PINNER_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("damz-pinner-data"));
    let limits = Limits {
        max_block_bytes: parse_env("PINNER_MAX_BLOCK_BYTES", DEFAULT_MAX_BLOCK_BYTES)?,
        max_total_bytes: parse_env("PINNER_MAX_TOTAL_BYTES", DEFAULT_MAX_TOTAL_BYTES)?,
        max_blocks: parse_env("PINNER_MAX_BLOCKS", DEFAULT_MAX_BLOCKS)?,
    };
    if port == 0
        || limits.max_block_bytes == 0
        || limits.max_total_bytes == 0
        || limits.max_blocks == 0
    {
        anyhow::bail!("pinner port and limits must be positive");
    }
    Ok((port, data_dir, limits))
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,damz_pinner=debug".into()),
        )
        .init();

    let (port, data_dir, limits) = load_config()?;
    let store = PinnerStore::open(data_dir, limits).await.context("open pinner store")?;
    let state = AppState {
        store: std::sync::Arc::new(store),
    };

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = TcpListener::bind(addr).await?;
    info!(port, "damz-pinner starting on {}", addr);

    axum::serve(listener, router(state))
        .with_graceful_shutdown(shutdown_signal())
        .await?;
    info!("damz-pinner shut down");
    Ok(())
}

async fn shutdown_signal() {
    tokio::signal::ctrl_c().await.ok();
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn temp_store(limits: Limits) -> PinnerStore {
        let root = std::env::temp_dir().join(format!("damz-pinner-test-{}", Uuid::new_v4()));
        PinnerStore::open(root, limits).await.unwrap()
    }

    fn limits() -> Limits {
        Limits {
            max_block_bytes: 8,
            max_total_bytes: 12,
            max_blocks: 3,
        }
    }

    #[tokio::test]
    async fn stores_retrieves_pins_and_deletes() {
        let store = temp_store(limits()).await;
        let (cid, created) = store.put(b"proof").await.unwrap();
        assert!(created);
        assert_eq!(store.get(&cid).await.unwrap(), b"proof");

        // Idempotent for identical content.
        let (again, created) = store.put(b"proof").await.unwrap();
        assert_eq!(again, cid);
        assert!(!created);
        assert_eq!(store.stats().await, (1, 5));

        store.pin(&cid).await.unwrap();
        assert_eq!(store.list_pins().await.unwrap(), vec![cid.to_string()]);
        assert!(matches!(store.delete(&cid).await, Err(StoreError::Pinned)));

        store.unpin(&cid).await.unwrap();
        store.delete(&cid).await.unwrap();
        assert!(matches!(store.get(&cid).await, Err(StoreError::NotFound)));
        assert_eq!(store.stats().await, (0, 0));

        tokio::fs::remove_dir_all(&store.root).await.ok();
    }

    #[tokio::test]
    async fn enforces_size_and_capacity_limits() {
        let store = temp_store(limits()).await;
        assert!(matches!(store.put(&[0u8; 9]).await, Err(StoreError::TooLarge)));

        store.put(b"12345678").await.unwrap();
        // 8 bytes stored, only 4 remain of the 12-byte budget.
        assert!(matches!(store.put(b"abcdefgh").await, Err(StoreError::Full)));

        tokio::fs::remove_dir_all(&store.root).await.ok();
    }

    #[tokio::test]
    async fn detects_corruption_and_rejects_malformed_cids() {
        let store = temp_store(limits()).await;
        let (cid, _) = store.put(b"data").await.unwrap();
        tokio::fs::write(store.block_path(&cid), b"tampered").await.unwrap();
        assert!(matches!(store.get(&cid).await, Err(StoreError::Corrupt)));

        assert!(matches!(
            PinnerStore::parse_cid("not-a-cid"),
            Err(StoreError::InvalidCid(_))
        ));

        tokio::fs::remove_dir_all(&store.root).await.ok();
    }
}
