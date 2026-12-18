import { ed25519 } from '@noble/curves/ed25519.js'
import * as base58btc from 'base58-universal'

/**
 * Signed access to the DAMZ Admin API.
 *
 * The Admin service authenticates every request with a `did:key` Ed25519
 * signature over `timestamp (little-endian i64) || nonce (UTF-8) || body`
 * (see `services/admin/src/auth.rs`). This browser app therefore needs the
 * Admin's signing key. It is held in memory only: never written to
 * localStorage, the Zustand persist store, or a log.
 *
 * The dashboard is served over Tor to the single Admin, so this is the same
 * trust boundary as the `.onion` itself. If a hardware-backed signer becomes
 * available, `configureAdminSigner` accepts one and the private key never has
 * to enter the page.
 */

const ED25519_PUBLIC_HEADER = [0xed, 0x01]
const ED25519_PRIVATE_HEADER = [0x80, 0x26]

export interface AdminSigner {
  did: string
  sign: (payload: Uint8Array) => Promise<Uint8Array>
}

let signer: AdminSigner | null = null

export const ADMIN_BASE_URL: string =
  (import.meta.env?.VITE_DAMZ_ADMIN_URL as string | undefined)?.replace(/\/+$/, '') ??
  'http://admin.onion:3002'

export function configureAdminSigner(next: AdminSigner | null): void {
  signer = next
}

export function hasAdminSigner(): boolean {
  return signer !== null
}

export function adminDid(): string | null {
  return signer?.did ?? null
}

/**
 * Build an in-memory signer from an Ed25519 private key in multibase form
 * (`z…`, multicodec 0x80 0x26, 32-byte seed or seed||public key).
 *
 * The DID is derived from the key rather than trusted from the input, and an
 * explicitly supplied DID must match it.
 */
export async function configureAdminPrivateKey(
  privateKeyMultibase: string,
  expectedDid?: string,
): Promise<string> {
  const decoded = decodeMultibase(privateKeyMultibase, ED25519_PRIVATE_HEADER)
  if (decoded.length !== 32 && decoded.length !== 64) {
    throw new Error('Admin private key must contain a 32-byte seed or 64-byte key')
  }
  const seed = decoded.subarray(0, 32)
  const publicKey = ed25519.getPublicKey(seed)
  const did = publicKeyToDid(publicKey)
  if (expectedDid && expectedDid !== did) {
    throw new Error('Admin DID does not match the supplied private key')
  }

  configureAdminSigner({
    did,
    sign: async (payload) => ed25519.sign(payload, seed),
  })
  return did
}

function publicKeyToDid(publicKey: Uint8Array): string {
  const multicodec = new Uint8Array(ED25519_PUBLIC_HEADER.length + publicKey.length)
  multicodec.set(ED25519_PUBLIC_HEADER)
  multicodec.set(publicKey, ED25519_PUBLIC_HEADER.length)
  return `did:key:z${base58btc.encode(multicodec)}`
}

function decodeMultibase(value: string, expectedHeader: number[]): Uint8Array {
  if (!value.startsWith('z')) throw new Error('Expected base58btc multibase key material')
  const decoded = base58btc.decode(value.slice(1))
  if (
    decoded.length < expectedHeader.length ||
    !expectedHeader.every((byte, index) => decoded[index] === byte)
  ) {
    throw new Error('Key material has an unexpected multicodec header')
  }
  return decoded.subarray(expectedHeader.length)
}

function randomNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function timestampBytes(timestamp: number): Uint8Array {
  const bytes = new Uint8Array(8)
  new DataView(bytes.buffer).setBigInt64(0, BigInt(timestamp), true)
  return bytes
}

export type AdminRequestInit = {
  method?: 'GET' | 'POST'
  /** Raw request body. It is signed together with the timestamp and nonce. */
  body?: string
}

export class AdminApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'AdminApiError'
  }
}

/**
 * Perform a DID-signed request against the Admin service and return parsed JSON.
 *
 * Throws `AdminApiError` for non-2xx responses so screens can show the real
 * status instead of silently rendering an empty table.
 */
export async function adminRequest<T = unknown>(
  path: string,
  init: AdminRequestInit = {},
): Promise<T> {
  const activeSigner = signer
  if (!activeSigner) {
    throw new AdminApiError('Admin signing key is not configured.', 0)
  }

  const body = init.body ?? ''
  const timestamp = Math.floor(Date.now() / 1000)
  const nonce = randomNonce()
  const payload = new Uint8Array([
    ...timestampBytes(timestamp),
    ...new TextEncoder().encode(nonce),
    ...new TextEncoder().encode(body),
  ])
  const signature = await activeSigner.sign(payload)

  const response = await fetch(`${ADMIN_BASE_URL}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-DAMZ-DID': activeSigner.did,
      'X-DAMZ-Signature': encodeBase64(signature),
      'X-DAMZ-Timestamp': String(timestamp),
      'X-DAMZ-Nonce': nonce,
    },
    body: init.body,
  })

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new AdminApiError(
      `Admin request ${path} failed with HTTP ${response.status}${detail ? `: ${detail}` : ''}`,
      response.status,
    )
  }
  return (await response.json()) as T
}
