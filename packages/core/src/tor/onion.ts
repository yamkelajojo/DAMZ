/**
 * Tor v3 onion-address helpers.
 *
 * The relay addresses inboxes by `SHA-256(Tor v3 public key)`, so the same
 * derivation must be usable from the Runner (its own inbox) and the Customer
 * (a Runner's advertised onion in the directory).
 */

const ONION_V3_BASE32_LENGTH = 56;
const ONION_PUBLIC_KEY_BYTES = 32;
const ONION_CHECKSUM_BYTES = 2;
const ONION_VERSION_BYTE_INDEX = 34;
const ONION_VERSION = 3;

/** Decode the base32 (RFC 4648, lowercase, no padding) used by onion hosts. */
export function decodeOnionBase32(value: string): Uint8Array {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  const output: number[] = [];
  let accumulator = 0;
  let bits = 0;
  for (const character of value) {
    const digit = alphabet.indexOf(character);
    if (digit < 0) throw new Error('Tor returned an invalid onion hostname.');
    accumulator = (accumulator << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      output.push((accumulator >> bits) & 0xff);
      accumulator &= (1 << bits) - 1;
    }
  }
  if (bits !== 0) throw new Error('Tor returned an invalid onion hostname.');
  return Uint8Array.from(output);
}

/** Normalize native Tor's `host.onion:9050` / `http://host.onion` forms to a bare v3 host. */
export function normalizeOnionHost(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .split(/[/?#]/)[0]
    .replace(/:.*$/, '')
    .replace(/\.onion$/, '')
    .replace(/\.$/, '');
}

/**
 * `SHA-256(Tor v3 public key)` as 64 lowercase hex characters.
 *
 * Rejects anything that is not a 56-character v3 onion host: the address
 * encodes the public key (32 bytes), a checksum and a version byte.
 */
export async function recipientHashFromOnionAddress(onionAddress: string): Promise<string> {
  const host = normalizeOnionHost(onionAddress);
  if (host.length !== ONION_V3_BASE32_LENGTH) {
    throw new Error('Tor returned an invalid v3 onion address.');
  }

  const encoded = decodeOnionBase32(host);
  if (
    encoded.length !==
      ONION_PUBLIC_KEY_BYTES + ONION_CHECKSUM_BYTES + 1 ||
    encoded[ONION_VERSION_BYTE_INDEX] !== ONION_VERSION
  ) {
    throw new Error('Tor returned an invalid v3 onion address.');
  }

  const publicKey = encoded.subarray(0, ONION_PUBLIC_KEY_BYTES);
  const publicKeyBuffer = new ArrayBuffer(publicKey.byteLength);
  new Uint8Array(publicKeyBuffer).set(publicKey);
  const digest = new Uint8Array(
    await globalThis.crypto.subtle.digest('SHA-256', publicKeyBuffer),
  );
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
