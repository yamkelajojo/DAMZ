/**
 * Authenticated HPKE (RFC 9180, Auth mode) between two did:key identities.
 *
 * The Ed25519 DID keys are converted to their X25519 key-agreement keys on both
 * sides; no key material is serialized into the envelope. The wire format is
 * the one used for Gateway payment notifications (`version`/`enc`/`ciphertext`
 * JSON), with caller-provided `info` and AAD so different message types cannot
 * be re-interpreted as one another.
 */

import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { Aes256Gcm, CipherSuite, HkdfSha256 } from '@hpke/core';
import { DhkemX25519HkdfSha256 } from '@hpke/dhkem-x25519';
import * as base58btc from 'base58-universal';

const ENVELOPE_VERSION = 1;
const ED25519_PUBLIC_HEADER = [0xed, 0x01];
const ED25519_PRIVATE_HEADER = [0x80, 0x26];

export interface HpkeEnvelope {
  version: 1;
  enc: string;
  ciphertext: string;
}

export interface HpkeAuthSealOptions {
  plaintext: Uint8Array;
  /** Domain separation; both sides must supply identical bytes. */
  info: Uint8Array;
  /** Additional authenticated data; both sides must supply identical bytes. */
  aad: Uint8Array;
  senderDid: string;
  senderEd25519PrivateKeyMultibase: string;
  recipientDid: string;
}

export interface HpkeAuthOpenOptions {
  serializedEnvelope: string;
  info: Uint8Array;
  aad: Uint8Array;
  expectedSenderDid: string;
  recipientDid: string;
  recipientEd25519PrivateKeyMultibase: string;
}

export async function sealHpkeAuth({
  plaintext,
  info,
  aad,
  senderDid,
  senderEd25519PrivateKeyMultibase,
  recipientDid,
}: HpkeAuthSealOptions): Promise<string> {
  const suite = createSuite();
  const recipientPublicKey = await suite.kem.deserializePublicKey(
    ed25519DidToX25519PublicKey(recipientDid),
  );
  const senderKeys = await deriveX25519KeyPair(senderDid, senderEd25519PrivateKeyMultibase);

  const context = await suite.createSenderContext({
    recipientPublicKey,
    senderKey: senderKeys,
    info,
  });
  const ciphertext = await context.seal(plaintext, aad);
  const envelope: HpkeEnvelope = {
    version: ENVELOPE_VERSION,
    enc: encodeBase64(new Uint8Array(context.enc)),
    ciphertext: encodeBase64(new Uint8Array(ciphertext)),
  };
  return JSON.stringify(envelope);
}

/**
 * Decrypt an envelope and authenticate that it came from `expectedSenderDid`.
 *
 * Throws when the envelope is malformed, was sealed by another DID, or does not
 * decrypt with the supplied recipient key.
 */
export async function openHpkeAuth({
  serializedEnvelope,
  info,
  aad,
  expectedSenderDid,
  recipientDid,
  recipientEd25519PrivateKeyMultibase,
}: HpkeAuthOpenOptions): Promise<Uint8Array> {
  const envelope = parseEnvelope(serializedEnvelope);
  const suite = createSuite();
  const recipientKeys = await deriveX25519KeyPair(
    recipientDid,
    recipientEd25519PrivateKeyMultibase,
  );
  const senderPublicKey = await suite.kem.deserializePublicKey(
    ed25519DidToX25519PublicKey(expectedSenderDid),
  );
  const context = await suite.createRecipientContext({
    recipientKey: recipientKeys.privateKey,
    senderPublicKey,
    enc: decodeBase64(envelope.enc),
    info,
  });
  const plaintext = await context.open(decodeBase64(envelope.ciphertext), aad);
  return new Uint8Array(plaintext);
}

export function parseEnvelope(value: string): HpkeEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('HPKE envelope is not valid JSON.');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as HpkeEnvelope).version !== ENVELOPE_VERSION ||
    typeof (parsed as HpkeEnvelope).enc !== 'string' ||
    typeof (parsed as HpkeEnvelope).ciphertext !== 'string'
  ) {
    throw new Error('HPKE envelope has an unsupported format.');
  }
  return parsed as HpkeEnvelope;
}

function createSuite(): CipherSuite {
  if (!globalThis.crypto?.subtle) {
    throw new Error(
      'WebCrypto is unavailable. Install the native crypto bootstrap before using HPKE envelopes.',
    );
  }
  return new CipherSuite({
    kem: new DhkemX25519HkdfSha256(),
    kdf: new HkdfSha256(),
    aead: new Aes256Gcm(),
  });
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

type KemPublicKey = Awaited<ReturnType<CipherSuite['kem']['deserializePublicKey']>>;
type KemPrivateKey = Awaited<ReturnType<CipherSuite['kem']['deserializePrivateKey']>>;

async function deriveX25519KeyPair(
  ed25519Did: string,
  ed25519PrivateKeyMultibase: string,
): Promise<{ publicKey: KemPublicKey; privateKey: KemPrivateKey }> {
  const ed25519PublicKeyMultibase = publicMultibaseFromDid(ed25519Did);
  const ed25519PublicBytes = decodeMultibaseKey(
    ed25519PublicKeyMultibase,
    ED25519_PUBLIC_HEADER,
  );
  const ed25519PrivateBytes = decodeMultibaseKey(
    ed25519PrivateKeyMultibase,
    ED25519_PRIVATE_HEADER,
  );
  if (
    ed25519PublicBytes.length !== 32 ||
    ![32, 64].includes(ed25519PrivateBytes.length)
  ) {
    throw new Error('DID key material has an invalid length.');
  }
  if (
    ed25519PrivateBytes.length === 64 &&
    !equalBytes(ed25519PrivateBytes.subarray(32), ed25519PublicBytes)
  ) {
    throw new Error('DID private key does not contain the DID public key.');
  }

  // Digital Bazaar's Ed25519VerificationKey2020 format contains the 32-byte
  // seed (and commonly its 32-byte public key suffix). Its X25519 conversion
  // is clamp(SHA-512(seed)[0..32]); derive that value with WebCrypto so this
  // module does not pull Node's `crypto` into the React Native bundle.
  const digest = new Uint8Array(
    await globalThis.crypto.subtle.digest(
      'SHA-512',
      toArrayBuffer(ed25519PrivateBytes.subarray(0, 32)),
    ),
  );
  const privateKeyBytes = digest.slice(0, 32);
  privateKeyBytes[0] &= 248;
  privateKeyBytes[31] &= 127;
  privateKeyBytes[31] |= 64;
  const expectedPublicKeyBytes = ed25519.utils.toMontgomery(ed25519PublicBytes);
  const publicKeyBytes = x25519.getPublicKey(privateKeyBytes);
  if (!equalBytes(publicKeyBytes, expectedPublicKeyBytes)) {
    throw new Error('DID public and private key-agreement material do not match.');
  }

  const suite = createSuite();
  const publicKey = await suite.kem.deserializePublicKey(publicKeyBytes);
  const privateKey = await suite.kem.deserializePrivateKey(privateKeyBytes);
  return { publicKey, privateKey };
}

function publicMultibaseFromDid(did: string): string {
  const prefix = 'did:key:';
  const publicKey = did.startsWith(prefix) ? did.slice(prefix.length) : '';
  decodeMultibaseKey(publicKey, ED25519_PUBLIC_HEADER);
  return publicKey;
}

function ed25519DidToX25519PublicKey(did: string): Uint8Array {
  const ed25519PublicKeyMultibase = publicMultibaseFromDid(did);
  const ed25519PublicKeyBytes = decodeMultibaseKey(
    ed25519PublicKeyMultibase,
    ED25519_PUBLIC_HEADER,
  );
  const x25519PublicKeyBytes = ed25519.utils.toMontgomery(ed25519PublicKeyBytes);
  if (x25519PublicKeyBytes.length !== 32) {
    throw new Error('DID public key could not be converted to X25519.');
  }
  return x25519PublicKeyBytes;
}

function decodeMultibaseKey(value: string, expectedHeader: number[]): Uint8Array {
  if (!value.startsWith('z')) throw new Error('Expected base58btc multibase key material.');
  let decoded: Uint8Array;
  try {
    decoded = base58btc.decode(value.slice(1));
  } catch {
    throw new Error('DID key material is not valid base58btc.');
  }
  if (
    decoded.length < expectedHeader.length ||
    !expectedHeader.every((byte, index) => decoded[index] === byte)
  ) {
    throw new Error('DID key material has an unexpected multicodec header.');
  }
  return decoded.subarray(expectedHeader.length);
}

function encodeBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let encoded = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const remaining = bytes.length - index;
    const first = bytes[index];
    const second = remaining > 1 ? bytes[index + 1] : 0;
    const third = remaining > 2 ? bytes[index + 2] : 0;
    encoded += alphabet[first >> 2];
    encoded += alphabet[((first & 0x03) << 4) | (second >> 4)];
    encoded += remaining > 1 ? alphabet[((second & 0x0f) << 2) | (third >> 6)] : '=';
    encoded += remaining > 2 ? alphabet[third & 0x3f] : '=';
  }
  return encoded;
}

function decodeBase64(encoded: string): Uint8Array {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    throw new Error('HPKE envelope contains invalid base64.');
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const outputLength =
    (encoded.length / 4) * 3 - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0);
  const decoded = new Uint8Array(outputLength);
  let outputIndex = 0;
  for (let index = 0; index < encoded.length; index += 4) {
    const first = alphabet.indexOf(encoded[index]);
    const second = alphabet.indexOf(encoded[index + 1]);
    const third = encoded[index + 2] === '=' ? 0 : alphabet.indexOf(encoded[index + 2]);
    const fourth = encoded[index + 3] === '=' ? 0 : alphabet.indexOf(encoded[index + 3]);
    if (first < 0 || second < 0 || third < 0 || fourth < 0) {
      throw new Error('HPKE envelope contains invalid base64.');
    }
    if (outputIndex < outputLength) decoded[outputIndex++] = (first << 2) | (second >> 4);
    if (outputIndex < outputLength) decoded[outputIndex++] = ((second & 0x0f) << 4) | (third >> 2);
    if (outputIndex < outputLength) decoded[outputIndex++] = ((third & 0x03) << 6) | fourth;
  }
  return decoded;
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) mismatch |= left[index] ^ right[index];
  return mismatch === 0;
}
