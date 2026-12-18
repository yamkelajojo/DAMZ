import { DIDManager, type DIDKeyPair, TorManager } from '@damz/core';
import { loadRunnerIdentity } from './identity';
import { ensureRunnerTorStarted } from './tor';

const ADMIN_URL =
  process.env.EXPO_PUBLIC_DAMZ_ADMIN_URL?.trim() ??
  (__DEV__ ? 'http://10.0.2.2:3002' : '');
const DISPLAY_NAME =
  process.env.EXPO_PUBLIC_DAMZ_RUNNER_DISPLAY_NAME?.trim() ?? 'DAMZ Runner';

export type RunnerClaimStatus = 'claimed' | 'already-claimed' | 'not-configured';

export interface RunnerClaimResult {
  status: RunnerClaimStatus;
  runnerDid?: string;
  onionAddress?: string;
}

export interface HttpPostTransport {
  httpPost(
    url: string,
    body: string,
    headers?: string,
    timeoutMs?: number,
  ): Promise<{ statusCode: number; body: string }>;
}

export interface RunnerRegistryDeps {
  adminBaseUrl?: string;
  identity?: DIDKeyPair;
  onionAddress?: string;
  loadIdentity?: () => Promise<DIDKeyPair>;
  ensureTorStarted?: () => Promise<{ onionAddress?: string }>;
  transport?: HttpPostTransport;
  sign?: (did: string, privateKey: string, data: Uint8Array) => Promise<Uint8Array>;
  now?: () => number;
  nonce?: () => string;
}

export async function claimRunner(
  deps: RunnerRegistryDeps = {},
): Promise<RunnerClaimResult> {
  const baseUrl = deps.adminBaseUrl ?? ADMIN_URL;
  if (!baseUrl) return { status: 'not-configured' };

  const clearnetAllowed =
    __DEV__ || process.env.EXPO_PUBLIC_DAMZ_ALLOW_CLEARNET_ADMIN === '1';
  if (!clearnetAllowed && !baseUrl.includes('.onion')) {
    throw new Error('Admin URL must be a .onion service outside development.');
  }

  const identity =
    deps.identity ?? await (deps.loadIdentity ?? loadRunnerIdentity)();
  const onionAddress =
    deps.onionAddress ??
    (await (deps.ensureTorStarted ?? ensureRunnerTorStarted)()).onionAddress;
  if (!onionAddress) throw new Error('Runner Tor onion address is unavailable.');

  const body = JSON.stringify({
    runner_did: identity.did,
    display_name: DISPLAY_NAME,
    onion_address: onionAddress,
  });
  const timestamp = deps.now ? deps.now() : Math.floor(Date.now() / 1000);
  const nonce = deps.nonce ? deps.nonce() : randomHex(16);
  const bodyBytes = new TextEncoder().encode(body);
  const nonceBytes = new TextEncoder().encode(nonce);
  const payload = new Uint8Array(8 + nonceBytes.length + bodyBytes.length);
  new DataView(payload.buffer).setBigInt64(0, BigInt(timestamp), true);
  payload.set(nonceBytes, 8);
  payload.set(bodyBytes, 8 + nonceBytes.length);

  const sign = deps.sign ??
    ((did: string, privateKey: string, data: Uint8Array) =>
      DIDManager.getInstance().sign(did, privateKey, data));
  const signature = await sign(identity.did, identity.privateKeyMultibase, payload);
  const headers = JSON.stringify({
    'Content-Type': 'application/json',
    'X-DAMZ-DID': identity.did,
    'X-DAMZ-Signature': bytesToBase64(signature),
    'X-DAMZ-Timestamp': String(timestamp),
    'X-DAMZ-Nonce': nonce,
  });

  const transport = deps.transport ?? transportFor(baseUrl);
  const response = await transport.httpPost(
    `${normalizeBaseUrl(baseUrl)}/runners/claim`,
    body,
    headers,
  );
  if (response.statusCode !== 200 && response.statusCode !== 201) {
    throw new Error(`Runner claim failed with HTTP ${response.statusCode}.`);
  }

  const parsed: unknown = JSON.parse(response.body);
  if (parsed === null || typeof parsed !== 'object' || !('status' in parsed)) {
    throw new Error('Runner claim returned an invalid response.');
  }
  const status = (parsed as { status?: unknown }).status;
  if (status !== 'claimed' && status !== 'already-claimed') {
    throw new Error('Runner claim returned an unknown status.');
  }

  return { status, runnerDid: identity.did, onionAddress };
}

function normalizeBaseUrl(value: string): string {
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

function transportFor(baseUrl: string): HttpPostTransport {
  if (baseUrl.includes('.onion')) return TorManager.getInstance();

  return {
    httpPost: async (url, body, headers, timeoutMs) => {
      const response = await fetch(url, {
        method: 'POST',
        body,
        headers: headers ? (JSON.parse(headers) as Record<string, string>) : undefined,
        signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined,
      });
      return { statusCode: response.status, body: await response.text() };
    },
  };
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
