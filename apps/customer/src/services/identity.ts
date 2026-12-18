import { loadOrCreateDeviceIdentity, type DIDKeyPair } from '@damz/core'

/** Secure-storage key for this Customer installation's did:key identity. */
export const CUSTOMER_IDENTITY_KEY = 'damz.customer.identity.v1'

/** Load (or create once) the Customer's DID key pair. */
export function loadCustomerIdentity(): Promise<DIDKeyPair> {
  return loadOrCreateDeviceIdentity(CUSTOMER_IDENTITY_KEY)
}
