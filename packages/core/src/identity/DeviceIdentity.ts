/**
 * DeviceIdentity — this installation's did:key identity.
 *
 * The private key is kept in platform secure storage; only the DID and public
 * key are ever written to the application database. Both the Customer and the
 * Runner app use the same helper so identity handling cannot drift between
 * them.
 */

import * as SecureStore from 'expo-secure-store';
import { DIDManager, type DIDKeyPair } from '../did/DIDManager';

export interface DeviceIdentityOptions {
  /**
   * Require biometrics before the key can be read back.
   *
   * Off by default: the DID key signs moderation/relay requests, not wallet
   * transactions (ADR-0028's biometric rule covers wallet secrets).
   */
  requireAuthentication?: boolean;
  authenticationPrompt?: string;
}

function storageOptions(
  options: DeviceIdentityOptions,
): SecureStore.SecureStoreOptions {
  const base: SecureStore.SecureStoreOptions = {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  };
  if (options.requireAuthentication) {
    return {
      ...base,
      requireAuthentication: true,
      authenticationPrompt:
        options.authenticationPrompt ?? 'Authenticate to access your DAMZ identity',
    };
  }
  return base;
}

function parseStoredIdentity(stored: string): DIDKeyPair {
  let identity: Partial<DIDKeyPair>;
  try {
    identity = JSON.parse(stored) as Partial<DIDKeyPair>;
  } catch {
    throw new Error('Stored device identity is malformed.');
  }
  if (
    typeof identity.did !== 'string' ||
    !identity.did.startsWith('did:key:z') ||
    typeof identity.publicKeyMultibase !== 'string' ||
    !identity.publicKeyMultibase.startsWith('z') ||
    typeof identity.privateKeyMultibase !== 'string' ||
    !identity.privateKeyMultibase.startsWith('z')
  ) {
    throw new Error('Stored device identity is incomplete.');
  }
  return identity as DIDKeyPair;
}

/** Load this installation's DID key pair, creating and persisting it once. */
export async function loadOrCreateDeviceIdentity(
  storageKey: string,
  options: DeviceIdentityOptions = {},
): Promise<DIDKeyPair> {
  const secureStorageOptions = storageOptions(options);
  const stored = await SecureStore.getItemAsync(storageKey, secureStorageOptions);
  if (stored) return parseStoredIdentity(stored);

  const identity = await DIDManager.getInstance().generateDID();
  await SecureStore.setItemAsync(
    storageKey,
    JSON.stringify(identity),
    secureStorageOptions,
  );
  return identity;
}
