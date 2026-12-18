/**
 * Managed app-data wipe commands (ADR-0029).
 *
 * The Admin issues a signed, target-bound, expiring command. The target app
 * fetches it with its own DID, verifies the Admin's Ed25519 signature, performs
 * the wipe and acknowledges `accepted` / `completed`.
 *
 * Wire signature payload (must match `services/admin/src/bin/admin_cli.rs`):
 *
 *   "DAMZ/wipe-command/v1" NUL id NUL target_did NUL target_app NUL scope NUL
 *   reason_code NUL nonce NUL issued_at NUL expires_at
 *
 * Admin request authentication signs:
 *
 *   timestamp (LE i64) || nonce (UTF-8) || app_role || body
 */

import { DIDManager } from '../did/DIDManager';

export type WipeApp = 'customer' | 'runner';
export type WipeAckStatus = 'accepted' | 'completed';

export interface WipeCommand {
  id: string;
  targetDid: string;
  targetApp: WipeApp;
  scope: 'app_data';
  reasonCode: string;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
  commandSignature: string;
}

interface RawWipeCommand {
  id?: unknown;
  target_did?: unknown;
  target_app?: unknown;
  scope?: unknown;
  reason_code?: unknown;
  nonce?: unknown;
  issued_at?: unknown;
  expires_at?: unknown;
  command_signature?: unknown;
}

export interface WipeTransport {
  httpGet(
    url: string,
    headers?: string,
    timeoutMs?: number,
  ): Promise<{ statusCode: number; body: string }>;
  httpPost(
    url: string,
    body: string,
    headers?: string,
    timeoutMs?: number,
  ): Promise<{ statusCode: number; body: string }>;
}

export interface WipeClientOptions {
  /** Admin service origin, e.g. `http://10.0.2.2:3002` or `http://admin…onion`. */
  adminBaseUrl: string;
  did: string;
  didPrivateKeyMultibase: string;
  appRole: WipeApp;
  transport: WipeTransport;
}

export function parseWipeCommand(value: unknown): WipeCommand {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Wipe command is not an object.');
  }
  const raw = value as RawWipeCommand;
  if (
    typeof raw.id !== 'string' ||
    raw.id.length === 0 ||
    typeof raw.target_did !== 'string' ||
    !raw.target_did.startsWith('did:key:z') ||
    (raw.target_app !== 'customer' && raw.target_app !== 'runner') ||
    raw.scope !== 'app_data' ||
    typeof raw.reason_code !== 'string' ||
    raw.reason_code.length === 0 ||
    typeof raw.nonce !== 'string' ||
    raw.nonce.length === 0 ||
    typeof raw.issued_at !== 'number' ||
    !Number.isSafeInteger(raw.issued_at) ||
    raw.issued_at <= 0 ||
    typeof raw.expires_at !== 'number' ||
    !Number.isSafeInteger(raw.expires_at) ||
    raw.expires_at <= raw.issued_at ||
    typeof raw.command_signature !== 'string' ||
    raw.command_signature.length === 0
  ) {
    throw new Error('Wipe command is malformed.');
  }
  return {
    id: raw.id,
    targetDid: raw.target_did,
    targetApp: raw.target_app,
    scope: raw.scope,
    reasonCode: raw.reason_code,
    nonce: raw.nonce,
    issuedAt: raw.issued_at,
    expiresAt: raw.expires_at,
    commandSignature: raw.command_signature,
  };
}

export function wipeCommandSignaturePayload(command: WipeCommand): Uint8Array {
  return new TextEncoder().encode(
    [
      'DAMZ/wipe-command/v1',
      command.id,
      command.targetDid,
      command.targetApp,
      command.scope,
      command.reasonCode,
      command.nonce,
      String(command.issuedAt),
      String(command.expiresAt),
    ].join('\0'),
  );
}

/** Verify the command was signed by the pinned Admin DID. */
export async function verifyWipeCommand(
  command: WipeCommand,
  adminDid: string,
): Promise<boolean> {
  return DIDManager.getInstance().verify(
    adminDid,
    base64ToBytes(command.commandSignature),
    wipeCommandSignaturePayload(command),
  );
}

/** Fetch the single pending command for this DID/role, or null. */
export async function fetchPendingWipeCommand(
  options: WipeClientOptions,
): Promise<WipeCommand | null> {
  const { url, headers } = await signedWipeRequest(options, '/sync/wipe', '');
  const response = await options.transport.httpGet(url, headers);
  if (response.statusCode !== 200) {
    throw new Error(`Wipe fetch failed with HTTP ${response.statusCode}.`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(response.body);
  } catch {
    throw new Error('Wipe fetch returned invalid JSON.');
  }
  if (parsed === null || typeof parsed !== 'object') {
    throw new Error('Wipe fetch returned an invalid response.');
  }
  if (!('id' in parsed)) {
    // The service returns {data:null,...} when there is nothing pending.
    return null;
  }
  return parseWipeCommand(parsed);
}

/** Acknowledge a command as this target app. */
export async function ackWipeCommand(
  options: WipeClientOptions,
  command: WipeCommand,
  status: WipeAckStatus,
): Promise<void> {
  const body = JSON.stringify({ status, nonce: command.nonce });
  const { url, headers } = await signedWipeRequest(
    options,
    `/sync/wipe/${command.id}/ack`,
    body,
  );
  const response = await options.transport.httpPost(url, body, headers);
  if (response.statusCode !== 200) {
    throw new Error(`Wipe acknowledgement failed with HTTP ${response.statusCode}.`);
  }
}

async function signedWipeRequest(
  options: WipeClientOptions,
  path: string,
  body: string,
): Promise<{ url: string; headers: string }> {
  const baseUrl = validateAdminOrigin(options.adminBaseUrl);
  const timestamp = Math.floor(Date.now() / 1000);
  const nonce = randomHex(16);
  const bodyBytes = new TextEncoder().encode(body);
  const appRoleBytes = new TextEncoder().encode(options.appRole);

  const payload = new Uint8Array(8 + nonce.length + appRoleBytes.length + bodyBytes.length);
  new DataView(payload.buffer).setBigInt64(0, BigInt(timestamp), true);
  payload.set(new TextEncoder().encode(nonce), 8);
  payload.set(appRoleBytes, 8 + nonce.length);
  payload.set(bodyBytes, 8 + nonce.length + appRoleBytes.length);

  const signature = await DIDManager.getInstance().sign(
    options.did,
    options.didPrivateKeyMultibase,
    payload,
  );

  return {
    url: `${baseUrl}${path}`,
    headers: JSON.stringify({
      'Content-Type': 'application/json',
      'X-DAMZ-DID': options.did,
      'X-DAMZ-Signature': bytesToBase64(signature),
      'X-DAMZ-Timestamp': String(timestamp),
      'X-DAMZ-Nonce': nonce,
      'X-DAMZ-App': options.appRole,
    }),
  };
}

function validateAdminOrigin(value: string): string {
  const parsed = new URL(value);
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Admin URL must use HTTP(S).');
  }
  if (
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    !['', '/'].includes(parsed.pathname)
  ) {
    throw new Error('Admin URL must contain only the service origin.');
  }
  return parsed.origin;
}

function randomHex(byteLength: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64(bytes: Uint8Array): string {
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

function base64ToBytes(encoded: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = encoded.replace(/=+$/, '');
  const output: number[] = [];
  let bits = 0;
  let accumulator = 0;
  for (const character of clean) {
    const digit = alphabet.indexOf(character);
    if (digit < 0) throw new Error('Invalid base64 value.');
    accumulator = (accumulator << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output.push((accumulator >> bits) & 0xff);
    }
  }
  return Uint8Array.from(output);
}
