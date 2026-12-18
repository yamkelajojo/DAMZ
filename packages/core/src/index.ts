/**
 * @damz/core — Core Cryptographic & Protocol Primitives
 *
 * Exports:
 * - SignalProtocolStore (E2EE messaging storage)
 * - TorManager (react-native-nitro-tor wrapper)
 * - MoneroWallet (react-native-mymonero-core wrapper)
 * - ZKProofManager (@ajna-inc/poe-proofs wrapper)
 * - PhotoAttestation (@realreel/photo-attest wrapper)
 * - DIDManager (@digitalbazaar/did-method-key wrapper)
 * - IPFSStorage (@ipfs-meshkit/meshkit + Helia wrapper)
 */

// SignalProtocolStore is intentionally not re-exported here: it depends on
// react-native-libsignal-client, which is not part of the current Android build.
// Messaging code imports it directly once that native module is usable.

// Tor Manager
export { TorManager } from './tor/TorManager';
export {
  decodeOnionBase32,
  normalizeOnionHost,
  recipientHashFromOnionAddress,
} from './tor/onion';

// Authenticated HPKE envelopes between did:key identities
export { openHpkeAuth, sealHpkeAuth } from './crypto/HpkeEnvelope';
export type {
  HpkeAuthOpenOptions,
  HpkeAuthSealOptions,
  HpkeEnvelope,
} from './crypto/HpkeEnvelope';

// Opaque encrypted message transport over a Tor hidden service.
export { RelayClient } from './relay/RelayClient';
export type { RelayInboxItem, RelayReceipt, RelayTransport } from './relay/RelayClient';

// Authenticated end-to-end encrypted payment event envelopes.
export {
  openPaymentNotification,
  sealPaymentNotification,
  MAX_PAYMENT_NOTIFICATION_BYTES,
} from './payments/PaymentNotificationCrypto';
export type {
  PaymentConfirmedNotification,
} from './payments/PaymentNotificationCrypto';
export { receiveNextPaymentNotification } from './payments/PaymentNotificationReceiver';
export type {
  PaymentNotificationReplayStore,
  ReceivePaymentNotificationOptions,
} from './payments/PaymentNotificationReceiver';

// Monero gateway HTTP client (customer side)
export { GatewayClient } from './payments/GatewayClient';
export type {
  GatewayPaymentRequest,
  GatewayPaymentStatus,
  RequestPaymentInput,
} from './payments/GatewayClient';

// Monero Wallet
export { MoneroWallet } from './monero/MoneroWallet';

// ZK Proof Manager
export { ZKProofManager, encodeGeohash } from './zk/ZKProofManager';
export type {
  LocationProofInput,
  LocationProofOutput,
  LocationProofSensorSample,
} from './zk/ZKProofManager';

// Photo Attestation
export { PhotoAttestation } from './photo/PhotoAttestation';

// DID Manager
export { DIDManager } from './did/DIDManager';
export type { DIDKeyPair } from './did/DIDManager';

// This installation's persisted did:key identity
export { loadOrCreateDeviceIdentity } from './identity/DeviceIdentity';
export type { DeviceIdentityOptions } from './identity/DeviceIdentity';

// Managed app-data wipe commands (ADR-0029)
export {
  ackWipeCommand,
  fetchPendingWipeCommand,
  parseWipeCommand,
  verifyWipeCommand,
  wipeCommandSignaturePayload,
} from './wipe/WipeCommand';
export type {
  WipeAckStatus,
  WipeApp,
  WipeClientOptions,
  WipeCommand,
  WipeTransport,
} from './wipe/WipeCommand';

// IPFS Storage
export { IPFSStorage } from './ipfs/IPFSStorage';
