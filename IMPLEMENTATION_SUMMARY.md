# DAMZ Implementation Summary

## Overview

This document summarizes the implementation work completed for the DAMZ (Anonymous Medicine & Herb Delivery Platform) system. The focus has been on the **engine layer** — the cryptographic, networking, database, and native modules that power the system — followed by application screens that use these engines.

---

## 1. SecureMemory Native Module (ADR-0028) — CRITICAL PATH

### Purpose
All Monero wallet secrets (mnemonic, spend key, private view key, PIN) remain in **native memory only**. JavaScript never sees key material — only opaque handles.

### Files Created

#### iOS (Swift)
- `apps/customer/ios/SecureMemory/SecureMemory.swift` — Full SecureMemory TurboModule implementation
- `apps/customer/ios/SecureMemory/SecureMemory.podspec` — CocoaPods spec
- `apps/customer/ios/SecureMemory/SecureMemory-Bridging-Header.h` — Obj-C bridging header
- `apps/customer/ios/SecureMemory/module.modulemap` — Module map

**Key features:**
- `generateWallet()` — Biometric-authenticated mnemonic generation, stored in Keychain with `kSecAttrAccessibleWhenUnlockedThisDeviceOnly + biometryAny`, `mlock()` + `secure_memset()` buffers
- `restoreWallet()` — Native UI mnemonic entry (never crosses to JS), key derivation
- `hasWallet()` / `deleteWallet()` — Wallet lifecycle with biometric auth
- `createSubaddress()` / `createTransaction()` — Native key operations, biometric-authenticated signing
- `exportRecoveryPhrase()` — Native non-copyable, non-screenshotable view; buffer zeroed after display; **no JS callback**
- `verifyRecoveryPhrase()` — Native comparison, returns boolean only
- `getPrivateViewKey()` — PIN-derived HKDF-SHA256, returns opaque handle
- `syncWithGateway()` — View key handle passed to native, no secrets in JS

#### Android (Kotlin)
- `apps/customer/android/app/src/main/java/com/damz/customer/securememory/SecureMemoryModule.kt`
- `apps/customer/android/app/src/main/java/com/damz/customer/securememory/SecureMemoryPackage.kt`

**Key features:**
- AndroidKeyStore with `setUserAuthenticationRequired(true)` + `setInvalidatedByBiometricEnrollment(true)`
- BiometricPrompt for all secret access
- Secure memory handling, opaque handle maps in-memory
- Same method signatures as iOS spec

#### JS Entry Point
- `packages/core/native/secure-memory/index.js` — Exports `NativeModules.SecureMemory`, opaque handle wrapper classes

#### Config Plugin
- `packages/core/plugins/secure-memory/withSecureMemory.ts` — Expo config plugin for automatic native module integration

### Integrated Into
- `apps/customer/package.json` — `@damz/secure-memory` dependency, `react-native-quick-crypto`, `react-native-nitro-*`
- `apps/customer/app.json` — Config plugin, Face ID/camera/location usage descriptions
- `apps/customer/android/app/src/main/AndroidManifest.xml` — CAMERA, USE_BIOMETRIC, FOREGROUND_SERVICE permissions
- `apps/customer/android/app/src/main/java/com/damz/customer/MainApplication.kt` — `SecureMemoryPackage()` added to PackageList
- `apps/customer/index.js` — QuickCrypto install + expo-router entry
- `apps/runner/package.json` — `@damz/secure-memory` dependency
- `apps/runner/app.json` — Config plugin, permissions

---

## 2. Database Layer (WatermelonDB + SQLCipher)

Already fully implemented:
- `packages/db/src/adapters/ExpoSQLiteAdapter.ts` — SQLCipher via `PRAGMA key`, migration system, VACUUM outside transactions
- `packages/db/src/schemas/schema.ts` — 22 tables (identity, contacts, catalog_items, orders, order_items, payment_events, messages, proof_bundles, wallet_metadata, strikes, runner_directory, platform_settings, disputes, sync_state, swaps, exchange_offers, swap_events, price_lists, runner_prices)
- `packages/db/src/Models/index.ts` — 31 WatermelonDB models; `RUNNER_MODELS` excludes `strikes`
- `packages/db/src/index.ts` — `getCustomerDatabase()`, `getRunnerDatabase()`, `seedCatalogItems()`, `purgeExpiredData()`, `resetDatabase()`, `closeDatabases()`
- `packages/db/src/payment-notification-replay.ts` — Durable replay store with atomic deduplication
- `packages/db/src/migrations/` — v2 (converter tables), v3 (purge_after column)

**Configuration:** `apps/customer/app.json` and `apps/runner/app.json` already have `expo-sqlite` with `useSQLCipher: true`.

---

## 3. Cryptographic Engines

Already fully implemented:
- `packages/core/src/tor/TorManager.ts` — `react-native-nitro-tor` wrapper, hidden service, HTTP over Tor, TLS policy (strict clearnet, relaxed onion)
- `packages/core/src/signal/SignalProtocolStore.ts` — libsignal store over SQLCipher, CSPRNG registration IDs, TOFU trust model
- `packages/core/src/zk/ZKProofManager.ts` — `@ajna-inc/poe-proofs` wrapper, sensor data required (no fabricated defaults), coarse geohash fallback (ADR-0027/0030)
- `packages/core/src/photo/PhotoAttestation.ts` — `@realreel/photo-attest` wrapper, C2PA signing, hardware-bound (Secure Enclave/StrongBox)
- `packages/core/src/relay/RelayClient.ts` — Cwtch-style discardable relay over Tor, PUT/GET/ACK protocol, 64KB max blob
- `packages/core/src/payments/PaymentNotificationCrypto.ts` — HPKE X25519, Ed25519→X25519 conversion, AES-256-GCM, 64KB max envelope
- `packages/core/src/payments/PaymentNotificationReceiver.ts` — Durable receive with replay store deduplication
- `packages/core/src/ipfs/IPFSStorage.ts` — Meshkit S3 backend, AES-256-GCM encryption, Helia opt-in (v2)
- `packages/core/src/did/DIDManager.ts` — `did:key` generation/resolution/signing/verification

---

## 4. Application Screens (Newly Created)

### Customer App

#### `apps/customer/src/app/catalog.tsx`
- Displays 8 catalog items (cabbage, spinach, cinnamon, cauliflower, rock_salt, flour, bicarbonate_of_soda, grape_soda)
- Item quantity selection (+/-)
- Loads from database on first launch (seeded by `seedCatalogItems`)
- Navigate to checkout with selected items

#### `apps/customer/src/app/checkout/index.tsx`
- Runner selection from directory
- Order review with itemized prices
- Order placement (creates order in DB with `pending_payment` status)
- Payment request via AcceptXMR gateway
- Monero payment initiation via SecureMemory (`createTransaction`)
- Order status progression: `pending_payment` → `payment_request` → `payment_sent` → `completed`

#### `apps/customer/src/app/index.tsx` (updated)
- Replaced placeholder with navigation to catalog, orders, wallet

#### `apps/customer/index.js` (new)
- QuickCrypto install + expo-router entry (matches runner pattern)

#### `apps/customer/src/app/_layout.tsx` (updated)
- Added `ToastContainer` for global notifications

### Runner App

#### `apps/runner/src/app/orders/index.tsx`
- Lists pending orders (`status: 'pending_payment'`)
- Order details (customer DID, total, items, delivery fee)
- Accept order → status → `accepted`
- Payment notification polling via relay (5-second interval)
- `receiveNextPaymentNotification()` with HPKE decryption and replay store deduplication
- Toast notifications on payment confirmation

#### `apps/runner/src/app/delivery/index.tsx`
- Photo capture via `expo-image-picker`
- Location via `expo-location`
- ZK location proof via `ZKProofManager.generateLocationProof()` with fallback to `verifyCoarseGeohash()`
- Photo attestation via `PhotoAttestation.captureAndSign()` (C2PA signing)
- AES-256-GCM encryption of delivery bundle via `IPFSStorage.encrypt()`
- IPFS upload via `IPFSStorage.getInstance().upload()` → CID
- Proof bundle stored in database (`proof_bundles` table)
- Order updated: `proofCid`, `deliveredAt`, `status: 'delivered'`
- Customer notified via relay (`delivery.proof` message)

### Converter App

#### `apps/converter/src/app/convert/index.tsx`
- ZAR→XMR and XMR→ZAR direction toggle
- Exchange offers from XmrBazaar and Haveno (default offers seeded)
- Real-time rate calculation
- Swap creation in database (`swaps` table)
- Swap status: `pending` → completed

#### `apps/converter/src/app/index.tsx` (updated)
- Replaced placeholder with navigation to conversion

---

## 5. Type System

Already fully implemented:
- `packages/types/src/index.ts` — Zod schemas for all domain types (DID, CID, MoneroAddress, Order, Swap, etc.)
- Utility functions: `createOrderId()`, `createPriceListId()`, `createMessageId()`, `createProofBundleId()`, etc.

---

## 6. What Still Needs Implementation

### Critical: Native Dependencies (npm packages to install)
These packages are referenced in code but not yet installed:

| Package | Purpose | Used By |
|---------|---------|---------|
| `react-native-nitro-tor` | Tor daemon in RN | TorManager |
| `react-native-libsignal-client` | Signal Protocol | SignalProtocolStore |
| `react-native-mymonero-core` | Monero crypto | MoneroCryptoImpl (placeholder) |
| `@ipfs-meshkit/meshkit` | IPFS S3 upload | IPFSStorage |
| `@ajna-inc/poe-proofs` | ZK location proofs | ZKProofManager |
| `@realreel/photo-attest` | C2PA photo signing | PhotoAttestation |
| `@digitalbazaar/did-method-key` | did:key | DIDManager |
| `react-native-quick-crypto` | WebCrypto polyfill | Payment crypto (HPKE) |
| `react-native-nitro-modules` | Nitro module support | Tor |

### Critical: Real Monero Library Integration
`MoneroCryptoImpl` in both iOS Swift and Android Kotlin is currently a **placeholder** returning dummy data. It needs to link against the actual Monero C++ library (`monero-core`) for:
- Mnemonic generation (25-word)
- Key derivation (spend key, view key, address from mnemonic)
- Subaddress creation
- Transaction creation and signing
- Fee estimation
- Address decoding

### Critical: iOS Xcode Project Integration
The SecureMemory Swift files need to be added to the Xcode project. With Expo managed workflow, this is handled by the config plugin (`withSecureMemory.ts`) during `expo prebuild`. However, the plugin needs to be tested.

### Missing: Runner Android Native Setup
The runner app currently has no `android` folder (only `ios`). If Android support is needed for runner, the native setup needs to be created (MainApplication, MainActivity, build.gradle, etc.).

### Missing: Exchange Offer Fetching
Exchange offers are currently hardcoded defaults. Real implementation would fetch from XmrBazaar and Haveno APIs.

### Missing: Runner Directory Discovery
Runner discovery via IPNS records is not yet implemented. The `runner_directory` table exists but is not populated.

---

## 7. Data Flow Summary

### Order Placement (Customer → Runner)
```
Customer selects items → Order in DB (pending_payment)
  → Runner selected from directory
  → Order encrypted with runner's Signal public key
  → AcceptXMR gateway returns subaddress + XMR amount
  → Customer wallet sends XMR (SecureMemory, biometric-auth)
  → Gateway detects tx → relay → Runner app notified
  → Runner: HPKE decrypt → record in DB → status: paid
```

### Order Fulfillment (Runner → Customer)
```
Runner accepts order → Signal session established
  → Runner procures items off-app
  → Runner captures delivery photo → PhotoAttestation.captureAndSign()
  → ZKProofManager.generateLocationProof() → sensor data → proof
  → If ZK fails: verifyCoarseGeohash() fallback (NOT ZK assurance)
  → Bundle encrypted (AES-256-GCM, order-derived key)
  → Upload to IPFS via Meshkit → CID
  → CID sent to customer via Signal Protocol / Relay
  → Order updated: proofCid, deliveredAt, status: delivered
```

### Delivery Confirmation (Customer)
```
Customer receives CID via relay
  → Retrieve from IPFS → decrypt with order-derived key
  → Verify ECDSA signature (device attestation)
  → Verify ZK proof OR coarse geohash (NOT ZK assurance)
  → Confirm receipt → status: confirmed → Signal session terminated
  → Relay queue deleted
```

---

## 8. Security Properties

| Property | Implementation |
|----------|---------------|
| Wallet secrets never in JS | SecureMemory native module, opaque handles |
| Biometric auth for secrets | iOS LAContext / Android BiometricPrompt |
| SQLCipher encryption | `PRAGMA key` on open, key in expo-secure-store |
| Tor-first networking | All .onion services, no clearnet without opt-in |
| E2EE messaging | Signal Protocol (libsignal Rust core) |
| Payment E2EE | HPKE X25519, AES-256-GCM |
| Photo authenticity | C2PA + Secure Enclave/StrongBox |
| Location verification | ZK proof (POE Protocol) or coarse geohash fallback |
| Discardable relay | No logs, no persistent state, TTL-based |
| Duplicate prevention | Atomic replay store with eventId deduplication |
| Data retention | purgeExpiredData(): messages 30 days, orders/swaps 90 days |

---

## 9. Build Configuration

### Customer App
- `apps/customer/app.json` — Expo SDK 57, SQLCipher enabled, Face ID/camera/location permissions
- `apps/customer/package.json` — All dependencies including `@damz/secure-memory`
- `apps/customer/index.js` — QuickCrypto bootstrap
- `apps/customer/ios/Podfile.properties.json` — `expo-sqlite.useSQLCipher: true`
- `apps/customer/android/` — Gradle build, MainApplication with SecureMemoryPackage

### Runner App
- `apps/runner/app.json` — Same configuration as customer
- `apps/runner/package.json` — Includes `react-native-nitro-tor`, `react-native-quick-crypto`, `@damz/secure-memory`
- `apps/runner/index.js` — QuickCrypto bootstrap (already existed)
- `apps/runner/ios/` — iOS project (minimal)

### Converter App
- `apps/converter/app.json` — Same configuration
- `apps/converter/package.json` — Standard dependencies
- `apps/converter/ios/` — iOS project (minimal)

---

## 10. Next Steps (Implementation Order)

1. **Install npm dependencies** — `react-native-nitro-tor`, `react-native-libsignal-client`, `react-native-mymonero-core`, `@ipfs-meshkit/meshkit`, `@ajna-inc/poe-proofs`, `@realreel/photo-attest`, `@digitalbazaar/did-method-key`, `react-native-quick-crypto`

2. **Implement real Monero C++ library** — Replace `MoneroCryptoImpl` placeholders in iOS Swift and Android Kotlin with actual Monero bindings

3. **Test Tor hidden service** — On physical devices, verify `.onion` connectivity and battery impact

4. **Test ZK proof performance** — Benchmark `@ajna-inc/poe-proofs` on target devices; verify < 5 second generation time

5. **Build runner Android native** — Create `android/` folder with MainApplication, MainActivity, build.gradle

6. **Test end-to-end order flow** — Customer order → payment → runner acceptance → delivery proof → customer confirmation on stagenet

7. **Implement exchange offer fetching** — Real API integration with XmrBazaar and Haveno

8. **Implement runner directory discovery** — IPNS-based runner advertisement and discovery