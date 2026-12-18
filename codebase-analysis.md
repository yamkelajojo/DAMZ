# DAMZ Codebase Analysis

## Repository Overview

**Type**: React Native (Expo SDK 57) monorepo with Turborepo-style workspace
**Working Directory**: `C:\Users\Acer\Documents\Software\2026\DAMZ`
**Package Manager**: Bun `1.1.0`
**Platform**: Windows (win32), but target is iOS + Android

### Top-Level Structure

```
damz/
├── apps/                    # Three Expo apps (Customer, Runner, Converter)
├── packages/                # Shared libraries
│   ├── core/               # Crypto & protocol primitives
│   ├── ui/                 # Design system components
│   ├── db/                 # WatermelonDB + SQLCipher database
│   └── types/              # Shared TypeScript types & Zod schemas
├── services/               # Server-side infrastructure
│   ├── admin/              # Admin CLI service
│   ├── gateway/            # AcceptXMR .onion gateway
│   ├── pinner/             # IPFS pinner .onion
│   └── relay/              # Discardable relay .onion
├── docs/                   # Architecture docs & ADRs
├── scripts/                # Utility scripts (mkp224o, monero-stagenet)
├── ARCHITECTURE.md         # High-level architecture diagram
├── SPEC.md                 # Technical specification (145+ pages)
├── DEVELOPMENT.md          # Development workflow guide
├── build_summary.md        # Build logs (stale emulator note)
├── db_layout_and_arch.md  # Database layout specification
```

---

## Apps Analysis

### 1. `apps/customer/`

**Status**: Scaffold only — no real product screens built yet.

- `src/app/index.tsx` — Placeholder HomeScreen displaying "DAMZ Customer" with text: "Scaffold only — no product screens have been built yet."
- `src/app/_layout.tsx` — Root layout with `ThemeProvider` (light/dark persistence via `expo-secure-store`) and `expo-router` Stack (no headers)
- `package.json` Dependencies:
  - `expo`: ~55.0.0, `react-native`: 0.83.0
  - Key libraries: `react-native-nitro-tor`, `react-native-libsignal-client`, `expo-sqlite`, `expo-secure-store`, `react-native-mymonero-core`, `@ipfs-meshkit/meshkit`, `@ajna-inc/poe-proofs`, `@realreel/photo-attest`, `nativewind`, `react-native-reusables`, `react-native-reanimated`, `react-native-gesture-handler`
- `app.json`: Expo config with SQLCipher permissions, camera, Face ID support
- **State**: Pure placeholder; real screens (product catalog, order flow) need to be built

### 2. `apps/runner/`

**Status**: Core functionality partially implemented — payment inbox, Tor, DID display.

- `src/app/index.tsx` — HomeScreen with:
  - Payment notification inbox (start/ready/error states)
  - Runner DID and relay recipient hash display
  - Retry connection button on error
  - Latest payment confirmed notification card
- `src/app/_layout.tsx` — Root layout with `SafeAreaProvider` + `ThemeProvider` + `expo-router` Stack
- `src/services/payment-notification-inbox.ts` — Starts Tor, manages inbox state, handles connection lifecycle
- `index.js` — Native bootstrap: installs native crypto runtime before Expo Router starts
- `package.json` Dependencies (similar to customer, plus `env.example` with relay URL and Gateway DID config)
- **State**: Has functional payment inbox, Tor service management, and Runner DID display. Missing: order management, catalog, delivery flow.

### 3. `apps/converter/`

**Status**: Scaffold only — no real conversion screens built yet.

- `src/app/index.tsx` — Placeholder HomeScreen displaying "DAMZ Converter" with text: "Scaffold only — no product screens have been built yet."
- `src/app/_layout.tsx` — Root layout with `ThemeProvider` + `expo-router` Stack (no headers)
- **State**: Pure placeholder; real ZAR↔XMR conversion UI needed

---

## Packages Analysis

### 1. `packages/core/` — Core Cryptographic & Protocol Primitives

**Key exports** (from `index.ts`):
- `SignalProtocolStore` — E2EE messaging storage over SQLCipher
- `TorManager` — `react-native-nitro-tor` wrapper
- `RelayClient` — Cwtch-style discardable relay over Tor
- `MoneroWallet` — `react-native-mymonero-core` wrapper with SecureMemory native module
- `ZKProofManager` — `@ajna-inc/poe-proofs` wrapper for location proofs
- `PhotoAttestation` — `@realreel/photo-attest` wrapper for hardware-bound signing
- `IPFSStorage` — `@ipfs-meshkit/meshkit` + Helia wrapper
- Payment notification crypto (HPKE X25519)

#### SignalProtocolStore (`src/signal/SignalProtocolStore.ts`)

- TypeScript implementation over `expo-sqlite` with SQLCipher for encrypted storage
- `expo-secure-store` for long-term identity keys
- Key features:
  - Ed25519 identity key pair generation via `react-native-libsignal-client`
  - CSPRNG-based registration ID generation (rejects `Math.random()`)
  - Prekey, session, and sender key management
  - TOFU (Trust on First Use) identity trust model
  - `clearAllData()` for wiping all signal state
- **Critical**: SQLCipher key must be a 64-char hex string (32 bytes), derived from `crypto.getRandomValues()` and stored in `expo-secure-store`
- **Requires**: `expo-sqlite` plugin option `useSQLCipher: true` + native rebuild

#### TorManager (`src/tor/TorManager.ts`)

- Singleton wrapper for `react-native-nitro-tor`
- `start(config)` — starts Tor daemon with hidden service, returns onion address
- `httpGet/httpPost/httpPut` — HTTP requests over Tor
- **TLS policy**: Validates certs for clearnet, relaxed only for `.onion` hosts (self-signed certs, address-authenticated via onion address)
- **Known limitations** (explicitly thrown errors if supplied):
  - `controlPort` — not supported by `react-native-nitro-tor@0.6.1`
  - `hiddenServiceDir` — library manages its own directory
- **Battery concern**: Foreground service with persistent notification recommended (ADR-0022)
- **Platform support**: iOS, macOS, Android (arm64-v8a, x86_64, x86, armeabi-v7a)

#### MoneroWallet (`src/monero/MoneroWallet.ts`)

- JavaScript façade over native `SecureMemory` TurboModule
- **ADR-0028 Invariant**: mnemonic seed, spend/private-view keys, and PIN NEVER represented as JavaScript strings/typed arrays
- All wallet secrets remain in native memory (Keychain/Keystore + mlock)
- Biometric authentication required for any secret access
- 25-word mnemonic is canonical backup; display/entry/restore native-only
- Methods:
  - `generateWallet()`, `restoreWallet()`, `hasWallet()`, `deleteWallet()`
  - `createSubaddress()`, `createTransaction()`, `estimateFee()`, `decodeAddress()`
  - `exportRecoveryPhrase()`, `verifyRecoveryPhrase()` — native UI, zero mnemonic to JS
  - `getPrivateViewKey()` — PIN-derived HKDF, native-only, returns opaque handle
  - `syncWithGateway()` — view key handle passed to native, no secrets in JS
- **Critical spec** (`SecureMemoryNativeSpec.ts`): Interfaces that iOS (Swift) and Android (Kotlin) native modules must implement
- **Opaque handle types**: `NativeMnemonicEntry`, `NativePinEntry`, `NativeViewKeyHandle` — nominal typing via unique symbol brands

#### ZKProofManager (`src/zk/ZKProofManager.ts`)

- Wrapper for `@ajna-inc/poe-proofs` npm package (`^0.2.1`)
- **`generateLocationProof(input)`** — requires sensor data (GPS, magnetometer, barometer)
  - Validates that sensor data is not fabricated defaults
  - Generates POE Protocol location proof
  - Returns `isValid`, `confidenceScore`, `proof`, `publicInputs`, and validation flags
- **`verifyLocationProof(proof, publicInputs)`** — verifies proof using node backend + `snarkjs`
- **`verifyCoarseGeohash(runnerGeohash, deliveryGeohash, radiusMeters)`** — explicit non-ZK fallback (ADR-0027)
  - Uses geohash prefix matching with radius-based precision calculation
  - Conservative: can reject valid pairs near cell boundaries
- **Sensor requirements**: altitude, gpsAccuracy, pressurePa, magneticField {x,y,z}
- **Geohash alphabet**: `0123456789bcdefghjkmnpqrstuvwxyz` (omits a, i, l, o)
- **`createProofInput()`** static helper to construct input from measured sensor data

#### PhotoAttestation (`src/photo/PhotoAttestation.ts`)

- Wrapper for `@realreel/photo-attest` npm package (`^1.0.0`)
- **Hardware-bound C2PA capture signing**:
  - iOS: ECDSA P-256 keypair in Secure Enclave (private key never leaves chip)
  - Android: Keypair in AndroidKeyStore with StrongBox (fallback TEE)
- **`captureAndSign(options)`**: Takes photo, signs with device attestation
  - Requires: `mediaPath`, `certChainPEM`, `capturerUuid`
  - Returns: `uri` (signed media path), `manifestId`, `metadata` (timestamp, GPS optional)
- **`initialize()`**: Generates hardware key if not present
- **`enroll(challengeBase64)`**: Generate key and get CSR for server
- **`verifyAttestation()`**: Throws (not implemented) — caller must use external c2pa reader
- **`isAvailable()`**: Checks hardware support
- **Platform requirements**: iOS 16.0+, Android minSdkVersion 28

#### RelayClient (`src/relay/RelayClient.ts`)

- Cwtch-style discardable relay over Tor hidden services
- **Protocol**:
  - `PUT /blob/{recipientOnionHash}` — enqueue encrypted blob (opaque bytes), headers: `X-Expiry`
  - `GET /inbox/{recipientHash}` — fetch next inbox item (204 = empty)
  - `POST /inbox/{recipientHash}/ack/{blobId}` — acknowledge processed item (204)
- **Transport**: Already-encrypted envelopes (Signal ciphertext or HPKE envelope). Relay never sees plaintext.
- **Receipt**: Returns `{ blob_id, expires_at }`
- **Inbox item**: Returns `{ blob_id, payload_base64 }` — decoded via `TextDecoder` + `decodeBase64`
- **TTL**: Default 7 days (configurable 1 to 60 days × 24 × 60 × 60)
- **Max blob size**: 64KB
- **Recipient hash**: 64 hex characters (hash of recipient's Tor public key — relay cannot map to identity)
- **Transport interface**: Uses `TorManager` instance by default, but injectable for testing

#### PaymentNotificationCrypto (`src/payments/PaymentNotificationCrypto.ts`)

- HPKE (Hybrid Public-Key Encryption) for encrypted payment notifications
- **Suite**: `DhkemX25519HkdfSha256` + `HkdfSha256` + `Aes256Gcm`
- **`sealPaymentNotification(notification, gatewayDid, gatewayEd25519PrivateKeyMultibase, runnerDid)`**:
  - Converts ED25519 DID keys to X25519 agreement keys
  - Creates sender context, seals plaintext (notification JSON) with AES-256-GCM
  - Returns HPKE envelope: `{ version, enc: base64, ciphertext: base64 }`
- **`openPaymentNotification(serializedEnvelope, expectedGatewayDid, runnerDid, runnerEd25519PrivateKeyMultibase)`**:
  - Derives recipient context using runner's private key
  - Opens envelope, decrypts, parses JSON notification
  - Validates: type=`payment.confirmed`, eventId UUID, issuedAt timestamp, orderId UUID, subaddress, txid, amount, confirmations >= 3
- **DID key conversion**: Ed25519 → X25519 via `clamp(SHA-512(seed)[0..32])`
- **Size limit**: 64KB max envelope size
- **Critical**: Runner's Ed25519 private key multibase must be provided for decryption

#### IPFSStorage (`src/ipfs/IPFSStorage.ts`)

- `@ipfs-meshkit/meshkit` with S3 backend (MinIO behind Tor)
- Client-side AES-256-GCM encryption before upload
- **No IPFS daemon on mobile** — S3 backend only
- Feature flag `useHelia` for full IPFS node opt-in (v2)
- **Storage abstraction** in `packages/core/storage` with `StorageBackend` trait

### 2. `packages/ui/` — Shared Design System

**Exports** (from `index.ts`):
- `ThemeProvider, useTheme, useColorScheme` — light/dark/theme with `expo-secure-store` persistence
- Tokens: `export * from './tokens'` — TypeScript constants for non-CSS usage
- Primitives: `Button`, `Card`, `Input`, `Sheet`, `Toast`
- Utilities: `export * from './utils/cn'` — class name utility

**`ThemeProvider.tsx`** — Owns light/dark/system preference persistence through `expo-secure-store`, exposes theme context to all screens.

**`global.css`** — Shared Tailwind CSS variables for theming (light/dark color variables, fonts, spacing). Used by every app via `withNativeWind()`.

**Tokens** (`src/tokens/index.ts`) — TypeScript constants for colors, spacing, etc.

**Components**:
- `Button.tsx`, `Card.tsx`, `Input.tsx`, `Sheet.tsx`, `Toast.tsx` — basic UI primitives
- All apps use these via `@damz/ui` import path (`"@damz/ui": ["packages/ui/src"]` in tsconfig)

### 3. `packages/db/` — WatermelonDB + SQLCipher Database

**Key exports** (from `index.ts`):
- `getCustomerDatabase()`, `getRunnerDatabase()` — lazy-initializing database promises
- `getDatabase(persona)` — get DB for 'customer' or 'runner'
- `seedCatalogItems(persona)` — seeds the 8 catalog items once on first launch
- `initializeDatabase(persona)` — key + schema + seed
- `closeDatabases()` — on app termination
- `resetDatabase(persona)` — for testing or user-initiated wipe
- `purgeExpiredData(persona)` — retention-based cleanup (ADR-0012)

**Database Schema** (`src/schemas/schema.ts`) — 30+ tables:

| Category | Tables |
|---|---|
| Identity | `identity`, `contacts` |
| Catalog & Orders | `catalog_items`, `price_lists`, `runner_prices`, `orders`, `order_items` |
| Converter | `swaps`, `exchange_offers`, `swap_events` |
| Messaging | `payment_events`, `messages`, `disputes` |
| Proofs & Storage | `proof_bundles`, `wallet_metadata` |
| System | `strikes` (Customer only), `runner_directory`, `platform_settings`, `sync_state` |

**Critical schema details**:
- `orders` table: wide table with customer money (ZAR), delivery (runner writes: geohash, proof_cid), timestamps
- `proof_bundles`: Runner writes CID, capture geohash, signature_valid; Customer writes verified_at, verification_result, verification_note
- `strikes`: Customer device only — **Runner app excludes this table** (`RUNNER_MODELS = MODELS.filter(m => m.table !== 'strikes')`)
- `runner_directory`: Both apps — runner ads availability
- `platform_settings`: Key-value store for app configuration
- `swap_events`: Audit trail for converter transactions

**`ExpoSQLiteAdapter`** (`src/adapters/ExpoSQLiteAdapter.ts`):
- WatermelonDB `DatabaseAdapter` using `expo-sqlite` with SQLCipher
- **Key flow**: `normalizeCipherKey()` → `openDatabaseAsync()` → `_applyEncryptionKey()` (`PRAGMA key = "x'…'"`) → `_setUpSchema()` → verify `cipher_version`
- **Migration system**: `schemaMigrations` with version tracking via `PRAGMA user_version`
- **v2 migration**: Creates `swaps`, `exchange_offers`, `swap_events` tables
- **v3 migration**: Adds `purge_after` column to `swaps` table, backfills `completed_at + 90days`
- **`fixArgs()`**: Maps booleans to `0/1` (SQLite has no native boolean)
- **`batch()`**: Uses `encodeBatch` from watermelondb — must include `id`, `_status`, `_changed`
- **`unsafeExecute()`**: Runs statements in single transaction (VACUUM cannot run inside)
- **`vacuum()`**: Runs after write transaction (SQLite rejects VACUUM inside transaction)

**Role-scoped models**:
- `CUSTOMER_MODELS` = all 31 models
- `RUNNER_MODELS` = all 31 models except `Strike` (table: `strikes`)

**`PaymentNotificationReplayStore`** (`src/payment-notification-replay.ts`):
- WatermelonDB-backed durable replay store
- `getLatest()` — fetches most recent gateway payment event (sorted by `observed_at` desc, take 20)
- `recordIfNew(notification)` — atomic insert with deduplication via `detail` field `eventId` matching
- Stores events in `payment_events` table with `provider='gateway'`, `kind='payment.confirmed'`

### 4. `packages/types/` — Shared TypeScript Types & Zod Schemas

**Purpose**: Single source of truth for all domain types, derived from `DB_LAYOUT_AND_ARCH.md` schema.

**Primitive types**:
- `DID` — `did:key:z6Mk...` format validation
- `OnionAddress` — `^[a-z2-7]{56}\.onion$` (v3)
- `CID` — `^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{58,})$` — fixed earlier CID pattern that was rejecting meshkit raw CIDs
- `MoneroAddress` — `^[48][a-zA-Z0-9]{94}$`
- `MoneroSubaddress` — `^8[a-zA-Z0-9]{94}$`
- `MoneroTxid` — `^[a-f0-9]{64}$`
- `Money` — decimal string regex `^\d+(\.\d{1,2})?$`
- `Timestamp` — positive integer
- `UUID` — standard UUID v4
- `Geohash` — `^[0123456789bcdefghjkmnpqrstuvwxyz]{1,12}$` (omits a,i,l,o)

**Enums**:
- `OrderStatus` — pending_payment, paid, accepted, in_transit, delivered, confirmed, cancelled, expired
- `DisputeState` — none, open, resolved, dismissed
- `PaymentEventKind` — requested, seen, confirmed, expired
- `MessageDirection` — inbound, outbound
- `MessageDeliveryState` — queued, sent, delivered, failed
- `VerificationResult` — accepted, rejected
- `DisputeReason` — non_delivery, wrong_item, other
- `DisputeStatus` — draft, submitted, open, resolved, dismissed
- `StrikeReason` — no_show, false_claim, abusive
- `CancelledBy` — customer, runner
- `CancelReason` — cannot_fulfil, customer_cancelled, payment_expired
- `CatalogItemId` — the 8 catalog items
- `PaymentProviderKind` — mock, moneropay, acceptxmr
- `SyncSource` — strikes, settings, directory, disputes
- `SwapDirection` — btc_to_xmr, xmr_to_btc, zar_to_xmr, xmr_to_zar
- `SwapStatus` — pending, deposit_waiting, executing, completed, refunded, failed, expired
- `ExchangeOfferSource` — xmrbazaar, haveno
- `ExchangeOfferDirection` — zar_to_xmr, xmr_to_zar
- `SwapEventKind` — created, deposit_seen, htlc_locked, executing, completed, refunded, failed, expired

**Domain models** (Zod schemas matching DB schema):
- `Identity`, `Contact`, `CatalogItem`, `PriceList`, `RunnerPrice`, `Order`, `OrderItem`, `PaymentEvent`, `Message`, `ProofBundle`, `WalletMetadata`, `Strike`, `RunnerDirectory`, `PlatformSetting`, `Dispute`, `SyncState`

**Converter types**:
- `SwapDirection`, `SwapStatus`, `Swap`, `ExchangeOffer`, `ExchangeOfferSource`, `ExchangeOfferDirection`, `SwapEvent`, `SwapEventKind`

**API types**:
- `PaymentRequest` — `{ subaddress, amountXmr, expiresAt }`
- `PaymentStatus` — pending, confirmed, expired
- `PaymentProvider` interface — `requestPayment`, `checkStatus`, `onPaymentUpdate`

**Utility functions**:
- `createOrderId()` — `crypto.randomUUID()`
- `createPriceListId(runnerDID, publishedAt)` — `'${runnerDID}:${publishedAt}'`
- `createRunnerPriceId(priceListId, itemId)` — `'${priceListId}:${itemId}'`
- `createMessageId()` — `crypto.randomUUID()`
- `createProofBundleId()` — `crypto.randomUUID()`
- `createStrikeId()` — `crypto.randomUUID()`
- `createDisputeId()` — `crypto.randomUUID()`
- `createSyncStateId(source)` — returns source string

---

## Services Analysis

### `services/gateway/` — AcceptXMR Gateway (.onion)

- Custom Rust gateway using `acceptxmr` library (ADR-0009)
- **Endpoints**:
  - `POST /receive` → returns subaddress + amount in XMR
  - `GET /receive/:address` → payment status
  - Callback to relay on payment confirmation
- **Deployment**: Same VPS as admin service + relay, all Rust, single binary or small set
- **monerod**: Runs alongside (RPC over localhost)
- **View-only mode**: Gateway only needs view key + primary address; spend key stays offline

### `services/relay/` — Discardable Relay (.onion)

- Cwtch-inspired minimal relay
- **No logs, no analytics, no persistent state**
- **Designed to be replaced** — multiple community-run relays, any one can serve any message
- **Protocol**:
  - `PUT /blob/{recipient_onion_hash}` — body: encrypted_blob, header: `X-Expiry` (seconds), response: `202 Accepted, {blob_id}`
  - `GET /blob/{blob_id}` — response: `200 OK, encrypted_blob` (deleted after retrieval or expiry)
- **Never sees plaintext**: Recipient onion hash is hash of recipient's Tor public key

### `services/pinner/` — IPFS Pinner (.onion)

- Self-hosted IPFS pinning service behind Tor
- MinIO backend

### `services/admin/` — Admin CLI

- Signed, target-DID-bound, expiring commands
- `wipe_pending` table for best-effort app-data erasure (ADR-0029)
- Admin API over Tor with startup/resume polling fallback to `wipe.pending` SSE wake-up event
- Native app handler: stops wallet work, zeroizes live wallet-secret buffers, deletes SQLCipher DB and sidecars, clears app-private caches/content

---

## Key Engineering Themes

### 1. **Native-Only Secret Management (ADR-0028)**
- Wallet secrets (mnemonic, spend key, view key) NEVER cross to JavaScript
- All seed/key-dependent operations run in native `SecureMemory` module
- Opaque handles only in JavaScript; actual key material never exposed
- Biometric authentication required for secret access
- Recovery phrase UI rendered natively, zeroed after display

### 2. **Tor-First Network Stack**
- `react-native-nitro-tor` runs daemon inside the app
- Hidden services (.onion) for all infrastructure: relay, gateway, pinner
- Clearnet cert validation relaxed only for `.onion` (address-authenticated, not PKI)
- Circuit rotation not supported by library v0.6.1 (known limitation, ADR-0022)

### 3. **SQLCipher-Everything**
- All databases encrypted with SQLCipher (32-byte key via `expo-sqlite` + `PRAGMA key`)
- Key management via `expo-secure-store` with authentication requirement
- Key derivation: `crypto.getRandomValues()` → 32 hex chars
- Migration system tracks schema version via `PRAGMA user_version`

### 4. **Role-Scoped Writes**
- Customer vs Runner database models differ (`RUNNER_MODELS` excludes `strikes`)
- Write responsibilities divided: Customer writes money/orders, Runner writes delivery/proofs
- Application layer enforces role boundaries

### 5. **Defense-in-Depth Cryptography**
- Signal Protocol E2EE for messaging (libsignal Rust core)
- HPKE X25519 for payment notifications
- AES-256-GCM for envelope encryption
- Ed25519 for DIDs and attestation
- ZK proofs for location verification (POE Protocol)
- C2PA hardware-bound signing for photo authenticity

### 6. **Explicit Non-ZK Fallbacks**
- Coarse geohash check (`verifyCoarseGeohash`) when ZK proving fails or exceeds 5 seconds
- Must never be described as ZK assurance
- Geohash prefix matching with radius-based precision calculation

### 7. **Discardable Relay Design**
- No logs, no persistent state, no analytics
- Multiple community-run relays; any one can serve any message
- Recipient identity mapped via onion hash (relay cannot map to identity)
- Blobs have TTL and are deleted after retrieval or expiry

---

## Current State Assessment

### What's Built (Functional)
- ✅ Database schema with 30+ tables and WatermelonDB models
- ✅ SQLCipher encryption adapter with migration system
- ✅ Signal Protocol store with SQLCipher encryption
- ✅ Tor daemon management via `react-native-nitro-tor`
- ✅ Monero wallet façade with native SecureMemory module spec
- ✅ ZK location proof generation and verification
- ✅ Hardware-bound photo attestation wrapper
- ✅ HPKE encrypted payment notifications
- ✅ Discardable relay client over Tor hidden services
- ✅ Type definitions and Zod schemas for all domain types
- ✅ Theme system with light/dark persistence
- ✅ Basic UI primitives (Button, Card, Input, Sheet, Toast)
- ✅ Catalog item seeding (8 items)
- ✅ Payment notification replay store with deduplication

### What's Placeholders (Need Building)
- ❌ Customer product catalog & order screens
- ❌ Runner order management & delivery flow
- ❌ Converter ZAR↔XMR UI
- ❌ End-to-end order lifecycle (placement → fulfillment → confirmation)
- ❌ IPFS storage integration (meshkit Helia vs S3)
- ❌ Runner directory discovery and advertising
- ❌ Dispute flow implementation
- ❌ Admin CLI implementation

### Known Limitations (From Code & Docs)
1. `react-native-nitro-tor` control port not supported (circuit rotation ADR-0022)
2. `hiddenServiceDir` managed by library (not configurable)
3. Battery drain from persistent Tor foreground service
4. SQLCipher requires `useSQLCipher: true` + native rebuild
5. `react-native-libsignal-client` requires `npx pod-install` and manual native config
6. `SecureMemory` native module not yet implemented (iOS Swift + Android Kotlin)
7. `@realreel/photo-attest` verifyAttestation not implemented (manual verification required)
8. Mopro/GPU ZK backend unvalidated (ADR-0030 capability gate needed)
9. Haveno/XmrBazaar P2P integrations not coded
10. Exchange offer fetching from xmrbazaar/haveno not implemented

---

## Integration Points & Data Flow

### Order Placement Flow (Customer)
1. Customer selects items → order created in DB
2. Runner discovered via relay (Tor onion service discovery)
3. Order encrypted with runner's Signal Protocol public key
4. AcceptXMR gateway returns per-order subaddress + XMR amount
5. Customer's native wallet sends XMR to subaddress (SecureMemory)
6. AcceptXMR detects tx, calls relay, runner's app notified
7. Runner's app decrypts order details

### Order Fulfillment Flow (Runner)
1. Runner accepts order → Signal Protocol session established
2. Runner procures items off-app
3. Runner takes delivery photo → `@realreel/photo-attest` signs
4. ZK location proof generated (or coarse geohash fallback)
5. Photo hash signed with hardware key
6. Delivery-evidence bundle encrypted with AES-256-GCM (order-derived key)
7. Upload to IPFS via Meshkit → receives CID
8. CID sent to customer via Signal Protocol

### Delivery Confirmation (Customer)
1. Receive CID via relay
2. Retrieve encrypted bundle from IPFS
3. Decrypt locally with order-derived key
4. Verify ECDSA signature (device attestation)
5. Verify ZK proof when present; coarse geohash fallback only
6. Confirm receipt → Signal Protocol session terminated → relay queue deleted

---

## Recommended Next Steps

1. **Build real screens** for Customer (catalog, order placement) and Converter (ZAR↔XMR)
2. **Implement SecureMemory native module** (iOS Swift + Android Kotlin) — critical path
3. **Test Tor hidden service** connectivity on physical devices
4. **Integrate AcceptXMR gateway** with stagenet for payment testing
5. **Implement ZK location proof** benchmarking on target devices
6. **Build Runner delivery flow** (photo → proof → encryption → IPFS → Signal)
7. **Create Admin CLI** for device data wipe capability
8. **Set up stagenet monerod** for payment integration testing

---

## Files of Note (for further exploration)

- `CONTEXT.md` — May have session context
- `DECISION_MEMO.md` — Key design decisions
- `GATES.md` — Completion gates/criteria
- `ROADMAP.md` — Project roadmap
- `DB_LAYOUT_AND_ARCH.md` — Database architecture details
- `DB_ARC_AND_TEST_PLANNING.md` — Architecture and testing plan
- `THREAT-MODEL.md` — Security threat model
- `build_summary.md` — Build logs (note: stale emulator info)
- `build-customer.log`, `build-customer2.log`, `build-customer3.log` — Build output logs