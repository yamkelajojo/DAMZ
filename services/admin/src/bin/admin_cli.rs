//! DAMZ Admin CLI.
//!
//! The Admin service is a bounded HTTP service; moderation and wipe issuance
//! happen locally against the encrypted Admin database. This is that operator
//! tool. It shares the service's schema and DID helpers so both binaries agree
//! on the tables and signature format.
//!
//! Wipe command signature format (verified by the target app against the
//! pinned Admin DID):
//!
//! ```text
//! Ed25519( "DAMZ/wipe-command/v1" NUL id NUL target_did NUL target_app NUL
//!          scope NUL reason_code NUL nonce NUL issued_at NUL expires_at )
//! ```
//!
//! Fields are UTF-8, timestamps are decimal UTC Unix seconds, and the
//! signature is base64 (standard alphabet).

use std::path::Path;

use anyhow::{bail, Context, Result};
use base64::engine::{general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use clap::{Parser, Subcommand};
use ed25519_dalek::{Signer, SigningKey};
use rand::{rngs::OsRng, RngCore};
use sqlx::Row;
use uuid::Uuid;

#[path = "../auth.rs"]
mod auth;
#[path = "../db.rs"]
mod db;

use db::Pool;

const MAX_WIPE_LIFETIME_HOURS: i64 = 72;
const WIPE_STATES: &[&str] = &["pending", "accepted", "completed", "cancelled", "expired"];
const WIPE_APPS: &[&str] = &["customer", "runner"];
const WIPE_REASONS: &[&str] = &["device_lost", "device_retired", "security_incident"];
const STRIKE_REASONS: &[&str] = &["no_show", "false_claim", "abusive"];
const DISPUTE_RULINGS: &[&str] = &["resolved", "dismissed"];

#[derive(Parser)]
#[command(name = "admin-cli", about = "DAMZ Admin local management CLI")]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Runner registry management
    Runner {
        #[command(subcommand)]
        command: RunnerCommand,
    },
    /// Customer strike management
    Strike {
        #[command(subcommand)]
        command: StrikeCommand,
    },
    /// Dispute management
    Dispute {
        #[command(subcommand)]
        command: DisputeCommand,
    },
    /// Platform settings
    Setting {
        #[command(subcommand)]
        command: SettingCommand,
    },
    /// Managed Android app-data wipe commands
    Wipe {
        #[command(subcommand)]
        command: WipeCommand,
    },
}

#[derive(Subcommand)]
enum RunnerCommand {
    /// Pre-create a registry entry a Runner will later claim
    Add {
        #[arg(long)]
        did: String,
        #[arg(long)]
        onion: String,
        #[arg(long)]
        name: Option<String>,
    },
    /// Ban a Runner
    Ban {
        #[arg(long)]
        did: String,
        #[arg(long)]
        reason: String,
    },
    /// Lift a Runner ban
    Unban {
        #[arg(long)]
        did: String,
    },
    /// List registered Runners
    List,
}

#[derive(Subcommand)]
enum StrikeCommand {
    /// Issue a strike against a Customer
    Issue {
        #[arg(long)]
        customer_did: String,
        #[arg(long)]
        reason: String,
        #[arg(long)]
        notes: Option<String>,
    },
    /// Revoke a strike
    Revoke {
        #[arg(long)]
        id: String,
    },
}

#[derive(Subcommand)]
enum DisputeCommand {
    /// List disputes, newest first
    List {
        #[arg(long)]
        status: Option<String>,
    },
    /// Show one dispute (never prints the proof key itself)
    View {
        #[arg(long)]
        id: String,
    },
    /// Close a dispute and clear any shared proof key
    Resolve {
        #[arg(long)]
        id: String,
        #[arg(long)]
        ruling: String,
        #[arg(long)]
        notes: Option<String>,
    },
}

#[derive(Subcommand)]
enum SettingCommand {
    /// Create or update a platform setting
    Set {
        #[arg(long)]
        key: String,
        #[arg(long)]
        value: String,
    },
    /// List platform settings
    List,
}

#[derive(Subcommand)]
enum WipeCommand {
    /// Issue a signed app-data wipe command
    Issue {
        #[arg(long)]
        target_did: String,
        /// customer or runner
        #[arg(long)]
        app: String,
        /// device_lost, device_retired or security_incident
        #[arg(long)]
        reason: String,
        /// Must repeat --target-did exactly
        #[arg(long)]
        confirm_target: String,
        #[arg(long, default_value_t = MAX_WIPE_LIFETIME_HOURS)]
        expires_hours: i64,
        /// Ed25519 seed (hex or multibase). Defaults to ADMIN_SIGNING_KEY_PATH.
        #[arg(long)]
        signing_key: Option<String>,
    },
    /// List wipe commands
    List {
        #[arg(long)]
        status: Option<String>,
    },
    /// Cancel a pending wipe command
    Cancel {
        #[arg(long)]
        id: String,
    },
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,damz_admin=info".into()),
        )
        .init();

    let cli = Cli::parse();
    let pool = db::connect_from_env().await?;
    db::init_database(&pool).await.context("init database schema")?;

    match cli.command {
        Command::Runner { command } => match command {
            RunnerCommand::Add { did, onion, name } => {
                add_runner(&pool, &did, &onion, name.as_deref()).await?
            }
            RunnerCommand::Ban { did, reason } => ban_runner(&pool, &did, &reason).await?,
            RunnerCommand::Unban { did } => unban_runner(&pool, &did).await?,
            RunnerCommand::List => list_runners(&pool).await?,
        },
        Command::Strike { command } => match command {
            StrikeCommand::Issue {
                customer_did,
                reason,
                notes,
            } => issue_strike(&pool, &customer_did, &reason, notes.as_deref()).await?,
            StrikeCommand::Revoke { id } => revoke_strike(&pool, &id).await?,
        },
        Command::Dispute { command } => match command {
            DisputeCommand::List { status } => list_disputes(&pool, status.as_deref()).await?,
            DisputeCommand::View { id } => view_dispute(&pool, &id).await?,
            DisputeCommand::Resolve { id, ruling, notes } => {
                resolve_dispute(&pool, &id, &ruling, notes.as_deref()).await?
            }
        },
        Command::Setting { command } => match command {
            SettingCommand::Set { key, value } => set_setting(&pool, &key, &value).await?,
            SettingCommand::List => list_settings(&pool).await?,
        },
        Command::Wipe { command } => match command {
            WipeCommand::Issue {
                target_did,
                app,
                reason,
                confirm_target,
                expires_hours,
                signing_key,
            } => {
                let admin_did = std::env::var("ADMIN_DID").context("ADMIN_DID required")?;
                let key_path = signing_key
                    .or_else(|| std::env::var("ADMIN_SIGNING_KEY_PATH").ok())
                    .context("--signing-key or ADMIN_SIGNING_KEY_PATH is required")?;
                let signing_key = load_admin_signing_key(&key_path, &admin_did)?;
                let id = issue_wipe(
                    &pool,
                    WipeIssue {
                        target_did: &target_did,
                        target_app: &app,
                        reason_code: &reason,
                        confirm_target: &confirm_target,
                        expires_hours,
                    },
                    &admin_did,
                    &signing_key,
                )
                .await?;
                println!("issued wipe command {id}");
            }
            WipeCommand::List { status } => list_wipes(&pool, status.as_deref()).await?,
            WipeCommand::Cancel { id } => cancel_wipe(&pool, &id).await?,
        },
    }

    Ok(())
}

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

fn validate_one_of(value: &str, allowed: &[&str], label: &str) -> Result<()> {
    if !allowed.contains(&value) {
        bail!("invalid {label} '{value}' (expected one of: {})", allowed.join(", "));
    }
    Ok(())
}

fn validate_did(did: &str) -> Result<()> {
    auth::parse_did_key_public_key(did)
        .with_context(|| format!("'{did}' is not an Ed25519 did:key"))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Runner registry
// ---------------------------------------------------------------------------

async fn add_runner(
    pool: &Pool,
    did: &str,
    onion: &str,
    display_name: Option<&str>,
) -> Result<()> {
    validate_did(did)?;
    if !onion.ends_with(".onion") {
        bail!("onion address must end in .onion");
    }

    sqlx::query(
        "INSERT INTO runner_registry (id, runner_did, display_name, onion_address) VALUES (?, ?, ?, ?)",
    )
    .bind(did)
    .bind(did)
    .bind(display_name)
    .bind(onion)
    .execute(pool)
    .await
    .context("insert runner")?;
    println!("added runner {did}");
    Ok(())
}

async fn ban_runner(pool: &Pool, did: &str, reason: &str) -> Result<()> {
    let result = sqlx::query(
        "UPDATE runner_registry SET banned_at = ?, ban_reason = ? WHERE runner_did = ? OR id = ?",
    )
    .bind(now_secs())
    .bind(reason)
    .bind(did)
    .bind(did)
    .execute(pool)
    .await
    .context("ban runner")?;
    if result.rows_affected() == 0 {
        bail!("no runner registered as {did}");
    }
    println!("banned runner {did}");
    Ok(())
}

async fn unban_runner(pool: &Pool, did: &str) -> Result<()> {
    let result = sqlx::query(
        "UPDATE runner_registry SET banned_at = NULL, ban_reason = NULL WHERE runner_did = ? OR id = ?",
    )
    .bind(did)
    .bind(did)
    .execute(pool)
    .await
    .context("unban runner")?;
    if result.rows_affected() == 0 {
        bail!("no runner registered as {did}");
    }
    println!("unbanned runner {did}");
    Ok(())
}

async fn list_runners(pool: &Pool) -> Result<()> {
    let rows = sqlx::query(
        "SELECT runner_did, display_name, onion_address, approved_at, banned_at FROM runner_registry ORDER BY runner_did",
    )
    .fetch_all(pool)
    .await
    .context("list runners")?;

    if rows.is_empty() {
        println!("no runners registered");
    }
    for row in rows {
        let did: String = row.get("runner_did");
        let name: Option<String> = row.get("display_name");
        let onion: String = row.get("onion_address");
        let approved: Option<i64> = row.get("approved_at");
        let banned: Option<i64> = row.get("banned_at");
        let status = if banned.is_some() {
            "banned"
        } else if approved.is_some() {
            "approved"
        } else {
            "pending"
        };
        println!(
            "{did} | {} | {onion} | {status}",
            name.unwrap_or_else(|| "-".to_string())
        );
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Strikes
// ---------------------------------------------------------------------------

async fn issue_strike(
    pool: &Pool,
    customer_did: &str,
    reason: &str,
    notes: Option<&str>,
) -> Result<()> {
    validate_did(customer_did)?;
    validate_one_of(reason, STRIKE_REASONS, "strike reason")?;

    let id = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO strikes (id, subject_did, reason, issued_at, notes) VALUES (?, ?, ?, ?, ?)")
        .bind(&id)
        .bind(customer_did)
        .bind(reason)
        .bind(now_secs())
        .bind(notes)
        .execute(pool)
        .await
        .context("insert strike")?;
    println!("issued strike {id}");
    Ok(())
}

async fn revoke_strike(pool: &Pool, id: &str) -> Result<()> {
    let result = sqlx::query("UPDATE strikes SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
        .bind(now_secs())
        .bind(id)
        .execute(pool)
        .await
        .context("revoke strike")?;
    if result.rows_affected() == 0 {
        bail!("no active strike with id {id}");
    }
    println!("revoked strike {id}");
    Ok(())
}

// ---------------------------------------------------------------------------
// Disputes
// ---------------------------------------------------------------------------

async fn list_disputes(pool: &Pool, status: Option<&str>) -> Result<()> {
    let rows = match status {
        Some(status) => {
            validate_one_of(status, &["open", "resolved", "dismissed"], "dispute status")?;
            sqlx::query(
                "SELECT id, order_id, customer_did, runner_did, reason, status, created_at FROM disputes WHERE status = ? ORDER BY created_at DESC",
            )
            .bind(status)
            .fetch_all(pool)
            .await
        }
        None => {
            sqlx::query(
                "SELECT id, order_id, customer_did, runner_did, reason, status, created_at FROM disputes ORDER BY created_at DESC",
            )
            .fetch_all(pool)
            .await
        }
    }
    .context("list disputes")?;

    if rows.is_empty() {
        println!("no disputes");
    }
    for row in rows {
        let id: String = row.get("id");
        let order_id: String = row.get("order_id");
        let customer: String = row.get("customer_did");
        let runner: String = row.get("runner_did");
        let reason: String = row.get("reason");
        let status: String = row.get("status");
        let created_at: i64 = row.get("created_at");
        println!("{id} | {status} | {reason} | customer={customer} | runner={runner} | order={order_id} | {created_at}");
    }
    Ok(())
}

async fn view_dispute(pool: &Pool, id: &str) -> Result<()> {
    let row = sqlx::query(
        "SELECT id, order_id, customer_did, runner_did, reason, proof_cid, proof_key, status, created_at, resolved_at, admin_notes FROM disputes WHERE id = ?",
    )
    .bind(id)
    .fetch_optional(pool)
    .await
    .context("view dispute")?
    .with_context(|| format!("no dispute with id {id}"))?;

    let proof_cid: Option<String> = row.get("proof_cid");
    let proof_key: Option<String> = row.get("proof_key");
    let notes: Option<String> = row.get("admin_notes");

    println!("id:         {}", row.get::<String, _>("id"));
    println!("order:      {}", row.get::<String, _>("order_id"));
    println!("customer:   {}", row.get::<String, _>("customer_did"));
    println!("runner:     {}", row.get::<String, _>("runner_did"));
    println!("reason:     {}", row.get::<String, _>("reason"));
    println!("status:     {}", row.get::<String, _>("status"));
    println!("created:    {}", row.get::<i64, _>("created_at"));
    println!("resolved:   {:?}", row.get::<Option<i64>, _>("resolved_at"));
    println!("proof cid:  {}", proof_cid.unwrap_or_else(|| "-".into()));
    // The key itself is a decryption secret; report only whether it was shared.
    println!("proof key:  {}", if proof_key.is_some() { "[shared]" } else { "[not shared]" });
    println!("admin notes: {}", notes.unwrap_or_else(|| "-".into()));
    Ok(())
}

async fn resolve_dispute(
    pool: &Pool,
    id: &str,
    ruling: &str,
    notes: Option<&str>,
) -> Result<()> {
    validate_one_of(ruling, DISPUTE_RULINGS, "ruling")?;
    let result = sqlx::query(
        "UPDATE disputes SET status = ?, resolved_at = ?, admin_notes = ?, proof_key = NULL WHERE id = ? AND status = 'open'",
    )
    .bind(ruling)
    .bind(now_secs())
    .bind(notes)
    .bind(id)
    .execute(pool)
    .await
    .context("resolve dispute")?;
    if result.rows_affected() == 0 {
        bail!("no open dispute with id {id}");
    }
    println!("{ruling} dispute {id}");
    Ok(())
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

async fn set_setting(pool: &Pool, key: &str, value: &str) -> Result<()> {
    if key.trim().is_empty() {
        bail!("setting key must not be empty");
    }
    sqlx::query(
        "INSERT INTO platform_settings (id, key, value, updated_at) VALUES (?, ?, ?, ?) \
         ON CONFLICT(id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(key)
    .bind(key)
    .bind(value)
    .bind(now_secs())
    .execute(pool)
    .await
    .context("set setting")?;
    println!("set {key} = {value}");
    Ok(())
}

async fn list_settings(pool: &Pool) -> Result<()> {
    let rows = sqlx::query("SELECT key, value, updated_at FROM platform_settings ORDER BY key")
        .fetch_all(pool)
        .await
        .context("list settings")?;
    if rows.is_empty() {
        println!("no settings");
    }
    for row in rows {
        println!(
            "{} = {} ({})",
            row.get::<String, _>("key"),
            row.get::<String, _>("value"),
            row.get::<i64, _>("updated_at")
        );
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Wipe commands
// ---------------------------------------------------------------------------

struct WipeIssue<'a> {
    target_did: &'a str,
    target_app: &'a str,
    reason_code: &'a str,
    confirm_target: &'a str,
    expires_hours: i64,
}

/// The exact bytes the Admin signs. The target app must reconstruct this from
/// the command it fetched and verify the signature against the pinned Admin DID.
fn wipe_signature_payload(
    id: &str,
    target_did: &str,
    target_app: &str,
    scope: &str,
    reason_code: &str,
    nonce: &str,
    issued_at: i64,
    expires_at: i64,
) -> Vec<u8> {
    format!(
        "DAMZ/wipe-command/v1\0{id}\0{target_did}\0{target_app}\0{scope}\0{reason_code}\0{nonce}\0{issued_at}\0{expires_at}"
    )
    .into_bytes()
}

async fn issue_wipe(
    pool: &Pool,
    input: WipeIssue<'_>,
    admin_did: &str,
    signing_key: &SigningKey,
) -> Result<String> {
    validate_did(input.target_did)?;
    validate_one_of(input.target_app, WIPE_APPS, "app")?;
    validate_one_of(input.reason_code, WIPE_REASONS, "reason")?;
    if input.confirm_target != input.target_did {
        bail!("--confirm-target must repeat --target-did exactly");
    }
    if input.expires_hours < 1 || input.expires_hours > MAX_WIPE_LIFETIME_HOURS {
        bail!("--expires-hours must be between 1 and {MAX_WIPE_LIFETIME_HOURS}");
    }

    let id = Uuid::new_v4().to_string();
    let mut nonce_bytes = [0u8; 32];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = to_hex(&nonce_bytes);

    let issued_at = now_secs();
    let expires_at = issued_at + input.expires_hours * 3600;
    let scope = "app_data";

    let payload = wipe_signature_payload(
        &id,
        input.target_did,
        input.target_app,
        scope,
        input.reason_code,
        &nonce,
        issued_at,
        expires_at,
    );
    let signature = BASE64_STANDARD.encode(signing_key.sign(&payload).to_bytes());

    sqlx::query(
        "INSERT INTO wipe_pending (id, target_did, target_app, scope, reason_code, nonce, issued_at, expires_at, requested_by, command_signature) \
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(input.target_did)
    .bind(input.target_app)
    .bind(scope)
    .bind(input.reason_code)
    .bind(&nonce)
    .bind(issued_at)
    .bind(expires_at)
    .bind(admin_did)
    .bind(&signature)
    .execute(pool)
    .await
    .context("insert wipe command (is one already active for this target?)")?;

    Ok(id)
}

async fn list_wipes(pool: &Pool, status: Option<&str>) -> Result<()> {
    let rows = match status {
        Some(status) => {
            validate_one_of(status, WIPE_STATES, "wipe status")?;
            sqlx::query(
                "SELECT id, target_did, target_app, reason_code, status, issued_at, expires_at FROM wipe_pending WHERE status = ? ORDER BY issued_at DESC",
            )
            .bind(status)
            .fetch_all(pool)
            .await
        }
        None => {
            sqlx::query(
                "SELECT id, target_did, target_app, reason_code, status, issued_at, expires_at FROM wipe_pending ORDER BY issued_at DESC",
            )
            .fetch_all(pool)
            .await
        }
    }
    .context("list wipe commands")?;

    if rows.is_empty() {
        println!("no wipe commands");
    }
    for row in rows {
        println!(
            "{} | {} | {} | {} | {} | issued={} expires={}",
            row.get::<String, _>("id"),
            row.get::<String, _>("target_did"),
            row.get::<String, _>("target_app"),
            row.get::<String, _>("reason_code"),
            row.get::<String, _>("status"),
            row.get::<i64, _>("issued_at"),
            row.get::<i64, _>("expires_at"),
        );
    }
    Ok(())
}

async fn cancel_wipe(pool: &Pool, id: &str) -> Result<()> {
    let result =
        sqlx::query("UPDATE wipe_pending SET status = 'cancelled' WHERE id = ? AND status = 'pending'")
            .bind(id)
            .execute(pool)
            .await
            .context("cancel wipe command")?;
    if result.rows_affected() == 0 {
        bail!("no pending wipe command with id {id}");
    }
    println!("cancelled wipe command {id}");
    Ok(())
}

// ---------------------------------------------------------------------------
// Signing key handling
// ---------------------------------------------------------------------------

/// Load an Ed25519 seed from a file (64 hex characters or `z…` multibase with
/// the Ed25519 private-key multicodec header) and verify it matches `admin_did`.
fn load_admin_signing_key(path: &str, admin_did: &str) -> Result<SigningKey> {
    let raw = std::fs::read_to_string(Path::new(path))
        .with_context(|| format!("read admin signing key from {path}"))?;
    let signing_key = parse_signing_key(raw.trim())?;

    let expected = auth::parse_did_key_public_key(admin_did)
        .context("ADMIN_DID is not a valid Ed25519 did:key")?;
    if signing_key.verifying_key().to_bytes() != expected {
        bail!("the signing key does not match ADMIN_DID");
    }
    Ok(signing_key)
}

fn parse_signing_key(value: &str) -> Result<SigningKey> {
    let seed: [u8; 32] = if value.starts_with('z') {
        let decoded = bs58::decode(&value[1..])
            .into_vec()
            .context("signing key is not valid base58btc")?;
        if decoded.len() < 34 || decoded[0] != 0x80 || decoded[1] != 0x26 {
            bail!("signing key has an unexpected multicodec header");
        }
        decoded[2..34]
            .try_into()
            .map_err(|_| anyhow::anyhow!("signing key is too short"))?
    } else {
        from_hex(value)?
            .try_into()
            .map_err(|_| anyhow::anyhow!("signing key must be a 32-byte seed"))?
    };
    Ok(SigningKey::from_bytes(&seed))
}

fn from_hex(value: &str) -> Result<Vec<u8>> {
    if value.len() % 2 != 0 {
        bail!("hex value has an odd length");
    }
    (0..value.len())
        .step_by(2)
        .map(|index| {
            u8::from_str_radix(&value[index..index + 2], 16)
                .map_err(|_| anyhow::anyhow!("invalid hex value"))
        })
        .collect()
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::sqlite::SqlitePoolOptions;

    async fn test_pool() -> Pool {
        // One connection: each `sqlite::memory:` connection is a separate database.
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        db::init_database(&pool).await.unwrap();
        pool
    }

    fn test_signing_key() -> SigningKey {
        SigningKey::from_bytes(&[7u8; 32])
    }

    fn test_admin_did() -> String {
        let mut fingerprint = vec![0xed, 0x01];
        fingerprint.extend_from_slice(&test_signing_key().verifying_key().to_bytes());
        format!("did:key:z{}", bs58::encode(fingerprint).into_string())
    }

    #[test]
    fn wipe_payload_is_deterministic_and_binds_every_field() {
        let base = wipe_signature_payload("id", "did", "customer", "app_data", "device_lost", "n", 1, 2);
        assert_eq!(
            base,
            wipe_signature_payload("id", "did", "customer", "app_data", "device_lost", "n", 1, 2)
        );
        assert_ne!(
            base,
            wipe_signature_payload("id", "did", "runner", "app_data", "device_lost", "n", 1, 2)
        );
        assert_ne!(
            base,
            wipe_signature_payload("id", "did", "customer", "app_data", "device_lost", "n", 1, 3)
        );
        assert!(base.starts_with(b"DAMZ/wipe-command/v1\0"));
    }

    #[test]
    fn signing_key_round_trips_hex_and_multibase() {
        let key = test_signing_key();
        assert_eq!(parse_signing_key(&to_hex(&key.to_bytes())).unwrap(), key);

        let mut multibase = vec![0x80, 0x26];
        multibase.extend_from_slice(&key.to_bytes());
        multibase.extend_from_slice(&key.verifying_key().to_bytes());
        let encoded = format!("z{}", bs58::encode(multibase).into_string());
        assert_eq!(parse_signing_key(&encoded).unwrap(), key);

        assert!(parse_signing_key("not-a-key").is_err());
    }

    #[tokio::test]
    async fn runner_registry_and_strikes_are_managed() {
        let pool = test_pool().await;
        let did = test_admin_did();
        add_runner(&pool, &did, "abc.onion", Some("Runner One")).await.unwrap();
        ban_runner(&pool, &did, "fraud").await.unwrap();
        let banned: Option<i64> =
            sqlx::query_scalar("SELECT banned_at FROM runner_registry WHERE runner_did = ?")
                .bind(&did)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert!(banned.is_some());
        unban_runner(&pool, &did).await.unwrap();

        issue_strike(&pool, &did, "no_show", Some("note")).await.unwrap();
        let strike_id: String = sqlx::query_scalar("SELECT id FROM strikes LIMIT 1")
            .fetch_one(&pool)
            .await
            .unwrap();
        revoke_strike(&pool, &strike_id).await.unwrap();
        let revoked: Option<i64> = sqlx::query_scalar("SELECT revoked_at FROM strikes WHERE id = ?")
            .bind(&strike_id)
            .fetch_one(&pool)
            .await
            .unwrap();
        assert!(revoked.is_some());
    }

    #[tokio::test]
    async fn wipe_commands_are_signed_bound_and_cancellable() {
        let pool = test_pool().await;
        let admin_did = test_admin_did();
        let key = test_signing_key();
        let target = test_admin_did();

        let id = issue_wipe(
            &pool,
            WipeIssue {
                target_did: &target,
                target_app: "customer",
                reason_code: "device_lost",
                confirm_target: &target,
                expires_hours: 24,
            },
            &admin_did,
            &key,
        )
        .await
        .unwrap();

        let (nonce, signature, issued_at, expires_at): (String, String, i64, i64) = sqlx::query_as(
            "SELECT nonce, command_signature, issued_at, expires_at FROM wipe_pending WHERE id = ?",
        )
        .bind(&id)
        .fetch_one(&pool)
        .await
        .unwrap();
        let payload = wipe_signature_payload(
            &id,
            &target,
            "customer",
            "app_data",
            "device_lost",
            &nonce,
            issued_at,
            expires_at,
        );
        let signature = BASE64_STANDARD.decode(signature).unwrap();
        key.verifying_key()
            .verify_strict(&payload, &ed25519_dalek::Signature::from_slice(&signature).unwrap())
            .unwrap();

        // The unique active-command index rejects a second command for the same target.
        assert!(issue_wipe(
            &pool,
            WipeIssue {
                target_did: &target,
                target_app: "customer",
                reason_code: "device_lost",
                confirm_target: &target,
                expires_hours: 24,
            },
            &admin_did,
            &key,
        )
        .await
        .is_err());

        cancel_wipe(&pool, &id).await.unwrap();
        let status: String = sqlx::query_scalar("SELECT status FROM wipe_pending WHERE id = ?")
            .bind(&id)
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(status, "cancelled");
    }

    #[tokio::test]
    async fn a_runner_ban_requires_an_existing_entry() {
        let pool = test_pool().await;
        assert!(ban_runner(&pool, "did:key:z6Mkmissing", "fraud").await.is_err());
    }
}
