/**
 * @damz/secure-memory — JS entry point
 *
 * Exports the SecureMemory native module for use by MoneroWallet.
 * All wallet secrets remain in native memory — NEVER cross to JavaScript.
 */

import { NativeModules } from 'react-native';

const { SecureMemory } = NativeModules;

if (!SecureMemory) {
  throw new Error(
    'SecureMemory native module is not available. ' +
      'Ensure the native module is installed and linked for iOS and Android.'
  );
}

/**
 * Opaque handle types — NEVER unwrapped in JavaScript.
 * These are native-side integer references only.
 */
export class NativeMnemonicEntry {
  constructor(value) {
    Object.defineProperty(this, '__brand', { value: 'mnemonic', enumerable: false });
    this.__handle = value;
  }
  valueOf() { return this.__handle; }
}

export class NativePinEntry {
  constructor(value) {
    Object.defineProperty(this, '__brand', { value: 'pin', enumerable: false });
    this.__handle = value;
  }
  valueOf() { return this.__handle; }
}

export class NativeViewKeyHandle {
  constructor(value) {
    Object.defineProperty(this, '__brand', { value: 'viewKey', enumerable: false });
    this.__handle = value;
  }
  valueOf() { return this.__handle; }
}

/**
 * Create an opaque mnemonic entry handle from a native-side handle.
 * This is called by native UI after collecting the mnemonic, not by JS.
 */
export function createNativeMnemonicEntry(handle) {
  return new NativeMnemonicEntry(handle);
}

/**
 * Create an opaque PIN entry handle from a native-side handle.
 * This is called by native UI after collecting the PIN, not by JS.
 */
export function createNativePinEntry(handle) {
  return new NativePinEntry(handle);
}

/**
 * Export the native module directly for use by MoneroWallet.
 */
export default SecureMemory;

/**
 * Also export individual methods for direct access if needed.
 */
export const {
  generateWallet,
  restoreWallet,
  hasWallet,
  deleteWallet,
  createSubaddress,
  createTransaction,
  estimateFee,
  decodeAddress,
  getPrimaryAddress,
  getRestoreHeight,
  setRestoreHeight,
  exportRecoveryPhrase,
  verifyRecoveryPhrase,
  getPrivateViewKey,
  syncWithGateway,
  wipeAppData,
} = SecureMemory;
