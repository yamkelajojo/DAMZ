import { loadOrCreateDeviceIdentity, type DIDKeyPair } from '@damz/core'

/** Secure-storage key for this Runner installation's did:key identity. */
export const RUNNER_IDENTITY_KEY = 'damz.runner.payment.identity.v1'

/** Load (or create once) the Runner's DID key pair. */
export function loadRunnerIdentity(): Promise<DIDKeyPair> {
  return loadOrCreateDeviceIdentity(RUNNER_IDENTITY_KEY)
}
