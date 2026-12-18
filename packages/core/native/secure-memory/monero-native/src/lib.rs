//! `monero-native`: ADR-0028 native-only C ABI over real `monero-rs` key
//! primitives.
//!
//! Security model:
//!  - NOTHING here crosses to JavaScript. These C symbols are for native
//!    (Kotlin JNI / Swift interop) callers only.
//!  - Inputs/outputs are raw 32-byte secret/public scalars handled in native
//!    memory by the caller. This crate does not store, log, or transmit secrets.
//!  - This exposes PRIMITIVES, not a wallet. There is NO 25-word mnemonic /
//!    wordlist here (`monero-rs` does not provide one), no biometric gating,
//!    and no full `MoneroCryptoReal::generateWallet`. The app-level
//!    `MoneroCryptoReal` remains an honest `not linked` seam unless/until this
//!    cdylib is linked into the app AND verified on a real native toolchain
//!    (Android NDK / Xcode), which is out of scope here.
//!
//! Verified in this environment: `cargo build` compiles + exports the symbols
//! below. NOT verified: app linkage, Monero crypto correctness end-to-end,
//! secret hygiene on a device, or absence of secrets reaching JS in an app.

use monero::cryptonote::hash::{keccak_256, Hash};
use monero::util::key::{PrivateKey, PublicKey};

/// Keccak-256 (Monero variant) over `data`. Writes 32 bytes to `out`.
/// No-op on null pointers. `out` must point to 32 writable bytes.
#[no_mangle]
pub extern "C" fn monero_keccak256(data: *const u8, len: usize, out: *mut u8) {
    if data.is_null() || out.is_null() {
        return;
    }
    let slice = unsafe { std::slice::from_raw_parts(data, len) };
    let h = keccak_256(slice);
    unsafe {
        std::ptr::copy_nonoverlapping(h.as_ptr(), out, 32);
    }
}

/// Derive public key from a 32-byte secret scalar. `priv32` -> `out_pub` (32B).
/// Returns 0 on success, -1 on null/invalid input. Secret stays in native memory.
#[no_mangle]
pub extern "C" fn monero_public_key_from_private(priv32: *const u8, out_pub: *mut u8) -> i32 {
    if priv32.is_null() || out_pub.is_null() {
        return -1;
    }
    let s = unsafe { std::slice::from_raw_parts(priv32, 32) };
    match PrivateKey::from_slice(s) {
        Ok(p) => {
            let pk = PublicKey::from_private_key(&p);
            let b = pk.to_bytes();
            unsafe {
                std::ptr::copy_nonoverlapping(b.as_ptr(), out_pub, 32);
            }
            0
        }
        Err(_) => -1,
    }
}

/// Derive Monero view-secret from spend-secret:
///   view_secret = scalar_reduce( keccak_256( spend_secret ) )
/// `spend32` -> `out_view` (32B). Returns 0 on success, -1 on null.
/// This is the standard Monero key derivation. Secrets stay in native memory.
#[no_mangle]
pub extern "C" fn monero_view_private_from_spend(spend32: *const u8, out_view: *mut u8) -> i32 {
    if spend32.is_null() || out_view.is_null() {
        return -1;
    }
    let s = unsafe { std::slice::from_raw_parts(spend32, 32) };
    let view_priv: PrivateKey = Hash::hash_to_scalar(s); // keccak256 + scalar reduce
    let b = view_priv.to_bytes();
    unsafe {
        std::ptr::copy_nonoverlapping(b.as_ptr(), out_view, 32);
    }
    0
}

/// Validate that `priv32` is a valid Monero secret scalar. Returns 0 if valid.
#[no_mangle]
pub extern "C" fn monero_validate_private_key(priv32: *const u8) -> i32 {
    if priv32.is_null() {
        return -1;
    }
    let s = unsafe { std::slice::from_raw_parts(priv32, 32) };
    match PrivateKey::from_slice(s) {
        Ok(_) => 0,
        Err(_) => -1,
    }
}
