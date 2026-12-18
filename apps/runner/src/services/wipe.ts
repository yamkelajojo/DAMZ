import { NativeModules } from 'react-native';
import {
  ackWipeCommand,
  fetchPendingWipeCommand,
  TorManager,
  verifyWipeCommand,
  type WipeClientOptions,
  type WipeCommand,
  type WipeTransport,
} from '@damz/core';
import { closeDatabases } from '@damz/db';
import { loadRunnerIdentity } from './identity';

/**
 * Managed app-data wipe client (ADR-0029).
 *
 * The command is authenticated against the pinned Admin DID before anything is
 * deleted. The DID private key needed for the completion receipt is held in
 * memory by this function; all on-disk copies are erased by the native handler.
 * This is best effort, not proof of physical erasure.
 */

const ADMIN_DID = process.env.EXPO_PUBLIC_DAMZ_ADMIN_DID?.trim();
const ADMIN_URL =
  process.env.EXPO_PUBLIC_DAMZ_ADMIN_URL?.trim() ??
  (__DEV__ ? 'http://10.0.2.2:3002' : '');

export type WipeCheckResult = 'none' | 'wiped' | 'not-configured' | 'error';

export interface WipeCheckState {
  result: WipeCheckResult;
  error?: string;
  command?: WipeCommand;
}

export async function checkForWipeCommand(): Promise<WipeCheckState> {
  if (!ADMIN_URL || !ADMIN_DID) {
    return { result: 'not-configured' };
  }
  const clearnetAllowed =
    __DEV__ || process.env.EXPO_PUBLIC_DAMZ_ALLOW_CLEARNET_ADMIN === '1';
  if (!clearnetAllowed && !ADMIN_URL.includes('.onion')) {
    return { result: 'error', error: 'Admin URL must be a .onion service outside development.' };
  }

  try {
    const identity = await loadRunnerIdentity();
    if (__DEV__) console.log('[DAMZ] wipe identity:', identity.did);
    const options: WipeClientOptions = {
      adminBaseUrl: ADMIN_URL,
      did: identity.did,
      didPrivateKeyMultibase: identity.privateKeyMultibase,
      appRole: 'runner',
      transport: transportFor(ADMIN_URL),
    };

    const command = await fetchPendingWipeCommand(options);
    if (!command) return { result: 'none' };

    if (command.targetDid !== identity.did || command.targetApp !== 'runner') {
      throw new Error('Wipe command is not for this installation.');
    }
    if (command.expiresAt * 1000 <= Date.now()) {
      throw new Error('Wipe command has expired.');
    }
    if (!(await verifyWipeCommand(command, ADMIN_DID))) {
      throw new Error('Wipe command signature is not from the pinned Admin DID.');
    }

    await ackWipeCommand(options, command, 'accepted');
    await closeDatabases();

    const native = NativeModules.SecureMemory;
    if (!native?.wipeAppData) {
      throw new Error('Native wipe handler is unavailable.');
    }
    await native.wipeAppData({ phase: 'data' });

    // The DID key is still in memory and Tor state was kept for this request.
    await ackWipeCommand(options, command, 'completed');

    await native.wipeAppData({ phase: 'final' });
    return { result: 'wiped', command };
  } catch (error) {
    return {
      result: 'error',
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function transportFor(baseUrl: string): WipeTransport {
  if (baseUrl.includes('.onion')) {
    return TorManager.getInstance();
  }

  // Development only: the emulator reaches the host's loopback via 10.0.2.2.
  return {
    httpGet: async (url, headers) => {
      const response = await fetch(url, {
        headers: headers ? (JSON.parse(headers) as Record<string, string>) : undefined,
      });
      return { statusCode: response.status, body: await response.text() };
    },
    httpPost: async (url, body, headers) => {
      const response = await fetch(url, {
        method: 'POST',
        body,
        headers: headers ? (JSON.parse(headers) as Record<string, string>) : undefined,
      });
      return { statusCode: response.status, body: await response.text() };
    },
  };
}
