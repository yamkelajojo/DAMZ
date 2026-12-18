import type { RelayClient } from '../relay/RelayClient';
import {
  openPaymentNotification,
  type PaymentConfirmedNotification,
} from './PaymentNotificationCrypto';

/**
 * Durable, atomic deduplication boundary supplied by the app's encrypted DB.
 * Store the accepted event as part of `recordIfNew`; the stored event is the
 * recovery source if the app closes after receiving or acknowledging an item.
 */
export interface PaymentNotificationReplayStore {
  recordIfNew(notification: PaymentConfirmedNotification): Promise<boolean>;
}

export interface ReceivePaymentNotificationOptions {
  relay: Pick<RelayClient, 'receiveNext' | 'acknowledge'>;
  recipientOnionHash: string;
  gatewayDid: string;
  runnerDid: string;
  runnerEd25519PrivateKeyMultibase: string;
  replayStore: PaymentNotificationReplayStore;
  /**
   * Reports an envelope that could not be authenticated or decrypted.
   *
   * The relay repeats the oldest item until it is acknowledged, so leaving a
   * permanently invalid envelope in place would block every later payment
   * forever (a single injected blob could wedge the inbox). Such an item is
   * reported here and then acknowledged. This is safe from a delivery
   * standpoint: authentication/decryption failures are deterministic for a
   * given blob, and an unauthenticated relay writer can already acknowledge or
   * discard items directly.
   */
  onInvalidEnvelope?: (info: { blobId: string; error: unknown }) => void | Promise<void>;
}

/**
 * Peeks one opaque envelope, authenticates/decrypts it, persists the event ID,
 * and acknowledges the relay item in that order. If the app closes before the
 * database write or acknowledgement, the relay presents the same item again.
 * Duplicate events are acknowledged and return null. A durable replay store
 * is mandatory; an in-memory set is not safe here.
 *
 * An envelope that fails authentication is acknowledged after being reported
 * to `onInvalidEnvelope`, so it cannot wedge the FIFO inbox.
 */
export async function receiveNextPaymentNotification({
  relay,
  recipientOnionHash,
  gatewayDid,
  runnerDid,
  runnerEd25519PrivateKeyMultibase,
  replayStore,
  onInvalidEnvelope,
}: ReceivePaymentNotificationOptions): Promise<PaymentConfirmedNotification | null> {
  const item = await relay.receiveNext(recipientOnionHash);
  if (item === null) return null;

  let notification: PaymentConfirmedNotification;
  try {
    notification = await openPaymentNotification(
      item.encryptedEnvelope,
      gatewayDid,
      runnerDid,
      runnerEd25519PrivateKeyMultibase,
    );
  } catch (error) {
    await onInvalidEnvelope?.({ blobId: item.blobId, error });
    await relay.acknowledge(recipientOnionHash, item.blobId);
    return null;
  }

  const wasNew = await replayStore.recordIfNew(notification);
  await relay.acknowledge(recipientOnionHash, item.blobId);
  return wasNew ? notification : null;
}
