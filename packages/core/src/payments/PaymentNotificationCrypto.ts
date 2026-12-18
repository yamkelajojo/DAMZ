import {
  openHpkeAuth,
  sealHpkeAuth,
} from '../crypto/HpkeEnvelope';

const INFO_PREFIX = 'DAMZ/relay/payment-notification/v1';
export const MAX_PAYMENT_NOTIFICATION_BYTES = 64 * 1024;

export type { HpkeEnvelope } from '../crypto/HpkeEnvelope';

export interface PaymentConfirmedNotification {
  type: 'payment.confirmed';
  eventId: string;
  issuedAt: number;
  orderId: string;
  subaddress: string;
  txid: string;
  amountPiconero: string;
  confirmations: number;
}

/**
 * Encrypts and authenticates a payment event from Gateway DID to Runner DID.
 * The private Ed25519 DID keys are converted to the DID's derived X25519
 * agreement keys; no key material crosses the relay.
 */
export async function sealPaymentNotification(
  notification: PaymentConfirmedNotification,
  gatewayDid: string,
  gatewayEd25519PrivateKeyMultibase: string,
  runnerDid: string,
): Promise<string> {
  validateNotification(notification);
  const serialized = await sealHpkeAuth({
    plaintext: new TextEncoder().encode(JSON.stringify(notification)),
    info: contextInfo(gatewayDid, runnerDid),
    aad: additionalData(gatewayDid, runnerDid),
    senderDid: gatewayDid,
    senderEd25519PrivateKeyMultibase: gatewayEd25519PrivateKeyMultibase,
    recipientDid: runnerDid,
  });
  if (new TextEncoder().encode(serialized).byteLength > MAX_PAYMENT_NOTIFICATION_BYTES) {
    throw new Error('Payment notification envelope exceeds the relay size limit.');
  }
  return serialized;
}

/** Decrypts an HPKE Auth envelope and verifies it came from the pinned DID. */
export async function openPaymentNotification(
  serializedEnvelope: string,
  expectedGatewayDid: string,
  runnerDid: string,
  runnerEd25519PrivateKeyMultibase: string,
): Promise<PaymentConfirmedNotification> {
  if (new TextEncoder().encode(serializedEnvelope).byteLength > MAX_PAYMENT_NOTIFICATION_BYTES) {
    throw new Error('Payment notification envelope exceeds the relay size limit.');
  }
  const plaintext = await openHpkeAuth({
    serializedEnvelope,
    info: contextInfo(expectedGatewayDid, runnerDid),
    aad: additionalData(expectedGatewayDid, runnerDid),
    expectedSenderDid: expectedGatewayDid,
    recipientDid: runnerDid,
    recipientEd25519PrivateKeyMultibase: runnerEd25519PrivateKeyMultibase,
  });

  let notification: unknown;
  try {
    notification = JSON.parse(new TextDecoder().decode(plaintext));
  } catch {
    throw new Error('Payment notification payload is not valid JSON.');
  }
  validateNotification(notification);
  return notification;
}

function contextInfo(gatewayDid: string, runnerDid: string): Uint8Array {
  return new TextEncoder().encode(`${INFO_PREFIX}\0${gatewayDid}\0${runnerDid}`);
}

function additionalData(gatewayDid: string, runnerDid: string): Uint8Array {
  return new TextEncoder().encode(`gateway=${gatewayDid}\nrunner=${runnerDid}`);
}

function validateNotification(value: unknown): asserts value is PaymentConfirmedNotification {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Payment notification payload has an invalid format.');
  }
  const notification = value as Partial<PaymentConfirmedNotification>;
  if (
    notification.type !== 'payment.confirmed' ||
    typeof notification.eventId !== 'string' ||
    !isUuid(notification.eventId) ||
    !Number.isSafeInteger(notification.issuedAt) ||
    (notification.issuedAt ?? 0) <= 0 ||
    typeof notification.orderId !== 'string' ||
    notification.orderId.length === 0 ||
    typeof notification.subaddress !== 'string' ||
    notification.subaddress.length === 0 ||
    typeof notification.txid !== 'string' ||
    notification.txid.length === 0 ||
    typeof notification.amountPiconero !== 'string' ||
    !/^\d+$/.test(notification.amountPiconero) ||
    !Number.isSafeInteger(notification.confirmations) ||
    (notification.confirmations ?? 0) < 3
  ) {
    throw new Error('Payment notification payload is invalid.');
  }
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
