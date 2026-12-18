/**
 * @damz/secure-memory — TypeScript declarations
 *
 * Declares the SecureMemory native module interface for TypeScript.
 * All wallet secrets remain in native memory — NEVER cross to JavaScript.
 */

declare module 'react-native' {
  interface NativeModules {
    SecureMemory?: {
      generateWallet(config: {
        language: string;
        networkType: string;
        biometricPrompt: string;
      }): Promise<{ address: string; restoreHeight: number }>;

      restoreWallet(config: {
        mnemonicEntry: number;
        restoreHeight: number;
        networkType: string;
        biometricPrompt: string;
      }): Promise<{ address: string; restoreHeight: number }>;

      hasWallet(): Promise<boolean>;

      deleteWallet(config: { biometricPrompt: string }): Promise<void>;

      createSubaddress(config: {
        accountIndex: number;
        label: string;
      }): Promise<{ address: string; index: number }>;

      createTransaction(config: {
        destinationAddress: string;
        amountPiconero: string;
        priority: number;
        unlockTime: number;
        biometricPrompt: string;
      }): Promise<{ txHex: string; txid: string; fee: string }>;

      estimateFee(config: {
        amountPiconero: string;
        priority: number;
      }): Promise<string>;

      decodeAddress(address: string): Promise<{
        isValid: boolean;
        isSubaddress: boolean;
        networkType: string;
      }>;

      getPrimaryAddress(): Promise<string>;
      getRestoreHeight(): Promise<number>;
      setRestoreHeight(height: number): Promise<void>;

      exportRecoveryPhrase(config: {
        biometricPrompt: string;
      }): Promise<void>;

      verifyRecoveryPhrase(config: {
        biometricPrompt: string;
      }): Promise<boolean>;

      getPrivateViewKey(config: {
        pinEntry: number;
        biometricPrompt?: string;
      }): Promise<{ viewKeyHandle: number }>;

      syncWithGateway(config: {
        gatewayOnion: string;
        viewKeyHandle: number;
        lastSyncHeight: number;
      }): Promise<{ newHeight: number; transactions: any[] }>;

      /**
       * Erase DAMZ app-private data (Android managed installation only).
       * "data" keeps Tor state so the completion receipt can be sent;
       * "final" removes what is left.
       */
      wipeAppData(config: { phase?: 'data' | 'final' }): Promise<boolean>;
    };
  }
}

/**
 * Opaque handle types — NEVER unwrapped in JavaScript.
 * These are native-side integer references only.
 */
export class NativeMnemonicEntry {
  constructor(value: number) {
    Object.defineProperty(this, '__brand', { value: 'mnemonic', enumerable: false });
    this.__handle = value;
  }
  valueOf(): number { return this.__handle; }
}

export class NativePinEntry {
  constructor(value: number) {
    Object.defineProperty(this, '__brand', { value: 'pin', enumerable: false });
    this.__handle = value;
  }
  valueOf(): number { return this.__handle; }
}

export class NativeViewKeyHandle {
  constructor(value: number) {
    Object.defineProperty(this, '__brand', { value: 'viewKey', enumerable: false });
    this.__handle = value;
  }
  valueOf(): number { return this.__handle; }
}

/**
 * Create an opaque mnemonic entry handle from a native-side handle.
 * This is called by native UI after collecting the mnemonic, not by JS.
 */
export function createNativeMnemonicEntry(handle: number): NativeMnemonicEntry {
  return new NativeMnemonicEntry(handle);
}

/**
 * Create an opaque PIN entry handle from a native-side handle.
 * This is called by native UI after collecting the PIN, not by JS.
 */
export function createNativePinEntry(handle: number): NativePinEntry {
  return new NativePinEntry(handle);
}

/**
 * SecureMemory native module interface.
 * Exported as default from index.js.
 */
export interface SecureMemoryNativeModule {
  generateWallet(config: {
    language: string;
    networkType: string;
    biometricPrompt: string;
  }): Promise<{ address: string; restoreHeight: number }>;

  restoreWallet(config: {
    mnemonicEntry: number;
    restoreHeight: number;
    networkType: string;
    biometricPrompt: string;
  }): Promise<{ address: string; restoreHeight: number }>;

  hasWallet(): Promise<boolean>;

  deleteWallet(config: { biometricPrompt: string }): Promise<void>;

  createSubaddress(config: {
    accountIndex: number;
    label: string;
  }): Promise<{ address: string; index: number }>;

  createTransaction(config: {
    destinationAddress: string;
    amountPiconero: string;
    priority: number;
    unlockTime: number;
    biometricPrompt: string;
  }): Promise<{ txHex: string; txid: string; fee: string }>;

  estimateFee(config: {
    amountPiconero: string;
    priority: number;
  }): Promise<string>;

  decodeAddress(address: string): Promise<{
    isValid: boolean;
    isSubaddress: boolean;
    networkType: string;
  }>;

  getPrimaryAddress(): Promise<string>;
  getRestoreHeight(): Promise<number>;
  setRestoreHeight(height: number): Promise<void>;

  exportRecoveryPhrase(config: {
    biometricPrompt: string;
  }): Promise<void>;

  verifyRecoveryPhrase(config: {
    biometricPrompt: string;
  }): Promise<boolean>;

  getPrivateViewKey(config: {
    pinEntry: number;
    biometricPrompt?: string;
  }): Promise<{ viewKeyHandle: number }>;

  syncWithGateway(config: {
    gatewayOnion: string;
    viewKeyHandle: number;
    lastSyncHeight: number;
  }): Promise<{ newHeight: number; transactions: any[] }>;

  wipeAppData(config: { phase?: 'data' | 'final' }): Promise<boolean>;
}

export default SecureMemoryNativeModule;
