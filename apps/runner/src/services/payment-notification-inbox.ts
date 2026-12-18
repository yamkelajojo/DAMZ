import { AppState } from 'react-native';
import {
  DIDManager,
  recipientHashFromOnionAddress,
  receiveNextPaymentNotification,
  RelayClient,
  TorManager,
  type DIDKeyPair,
  type PaymentConfirmedNotification,
} from '@damz/core';
import {
  getRunnerDatabase,
  getRunnerPaymentNotificationReplayStore,
  upsertDeviceIdentity,
} from '@damz/db';
import { ensureRunnerTorStarted } from './tor';
import { loadRunnerIdentity } from './identity';

const POLL_INTERVAL_MS = 15_000;
const RETRY_INTERVAL_MS = 30_000;

export type PaymentInboxStatus = 'not-configured' | 'starting' | 'ready' | 'error';

export interface PaymentInboxState {
  status: PaymentInboxStatus;
  runnerDid?: string;
  runnerOnionHash?: string;
}

export interface PaymentInboxHandlers {
  onStateChange(state: PaymentInboxState): void;
  onNotification(notification: PaymentConfirmedNotification): void;
}

export interface PaymentInboxController {
  retry(): void;
  stop(): void;
}

/**
 * Starts foreground Tor inbox polling for the Runner app. Notifications are
 * end-to-end encrypted, and each accepted event is durably deduplicated before
 * it reaches the UI. iOS may suspend polling while this app is in the
 * background; the relay inbox is checked again when the app becomes active.
 */
export function startPaymentNotificationInbox(
  handlers: PaymentInboxHandlers,
): PaymentInboxController {
  const relayUrl = process.env.EXPO_PUBLIC_DAMZ_RELAY_ONION_URL?.trim();
  const gatewayDid = process.env.EXPO_PUBLIC_DAMZ_GATEWAY_DID?.trim();
  const tor = TorManager.getInstance();

  let disposed = false;
  let connecting = false;
  let connectRequested = false;
  let polling = false;
  let runnerIdentity: DIDKeyPair | null = null;
  let relay: RelayClient | null = null;
  let recipientOnionHash: string | null = null;
  let replayStore: Awaited<ReturnType<typeof getRunnerPaymentNotificationReplayStore>> | null = null;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;

  const clearTimers = () => {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = undefined;
  };

  const schedulePoll = (delay = POLL_INTERVAL_MS) => {
    if (
      disposed ||
      pollTimer ||
      AppState.currentState !== 'active' ||
      !relay ||
      !runnerIdentity ||
      !recipientOnionHash ||
      !replayStore
    ) {
      return;
    }
    pollTimer = setTimeout(() => {
      pollTimer = undefined;
      void pollOnce();
    }, delay);
  };

  const pollOnce = async () => {
    if (
      disposed ||
      polling ||
      AppState.currentState !== 'active' ||
      !relay ||
      !runnerIdentity ||
      !recipientOnionHash ||
      !replayStore ||
      !gatewayDid
    ) {
      return;
    }

    polling = true;
    const activeIdentity = runnerIdentity;
    const activeRelay = relay;
    const activeRecipientHash = recipientOnionHash;
    const activeReplayStore = replayStore;
    try {
      const notification = await receiveNextPaymentNotification({
        relay: activeRelay,
        recipientOnionHash: activeRecipientHash,
        gatewayDid,
        runnerDid: activeIdentity.did,
        runnerEd25519PrivateKeyMultibase: activeIdentity.privateKeyMultibase,
        replayStore: activeReplayStore,
      });
      if (disposed) return;
      // The receiver has already persisted a new event before returning. If
      // iOS backgrounded the app during the request, the next foreground
      // connection restores it from the database instead of updating a
      // suspended screen here.
      if (AppState.currentState !== 'active') return;
      handlers.onStateChange({
        status: 'ready',
        runnerDid: activeIdentity.did,
        runnerOnionHash: activeRecipientHash,
      });
      if (notification) handlers.onNotification(notification);
      schedulePoll();
    } catch {
      // Do not forward transport or crypto error details to logs/UI. They may
      // contain relay or identity information; retry with a bounded cadence.
      if (!disposed && AppState.currentState === 'active') {
        handlers.onStateChange({
          status: 'error',
          runnerDid: activeIdentity.did,
          runnerOnionHash: activeRecipientHash,
        });
        schedulePoll(RETRY_INTERVAL_MS);
      }
    } finally {
      polling = false;
    }
  };

  const connect = async () => {
    if (disposed || !relayUrl || !gatewayDid) return;
    if (connecting) {
      // Preserve a foreground/retry request that arrives while a previous
      // connection attempt is unwinding after an app-state transition.
      connectRequested = true;
      return;
    }
    if (AppState.currentState !== 'active') return;

    connecting = true;
    connectRequested = false;
    handlers.onStateChange({ status: 'starting' });
    try {
      if (__DEV__) console.log('[DAMZ] Starting inbox connect', { relayUrl, gatewayDid, runnerIdentity: null });
      const relayClient = new RelayClient(relayUrl, tor);
      if (__DEV__) console.log('[DAMZ] RelayClient created', { relayUrl, tor: TorManager.getInstance().isTorRunning() });
      await DIDManager.getInstance().resolveDID(gatewayDid);
      if (__DEV__) console.log('[DAMZ] DID resolved:', gatewayDid);
      const identity = await loadRunnerIdentity();
      if (__DEV__) console.log('[DAMZ] Runner DID:', identity.did);
      if (__DEV__) console.log('[DAMZ] Runner identity loaded');
      const openedReplayStore = await getRunnerPaymentNotificationReplayStore();
      if (__DEV__) console.log('[DAMZ] ReplayStore opened');
      const latestNotification = await openedReplayStore.getLatest();
      if (latestNotification) handlers.onNotification(latestNotification);
      if (disposed) return;
      if (AppState.currentState !== 'active') return;

      // The Runner layout owns Tor's process-wide lifecycle; this only waits
      // for the shared start promise.
      const { onionAddress } = await ensureRunnerTorStarted();
      if (__DEV__) console.log('[DAMZ] Tor started, onionAddress:', onionAddress);
      if (!onionAddress) throw new Error('Tor did not return a Runner onion address.');
      const onionHash = await recipientHashFromOnionAddress(onionAddress);
      if (__DEV__) console.log('[DAMZ] Onion hash:', onionHash);

      if (disposed) {
        return;
      }
      if (AppState.currentState !== 'active') return;
      // Persist the non-secret identity metadata the rest of the app reads.
      // The private key stays in secure storage.
      await upsertDeviceIdentity(await getRunnerDatabase(), {
        did: identity.did,
        publicKey: identity.publicKeyMultibase,
        onionAddress,
      });
      if (__DEV__) console.log('[DAMZ] Device identity persisted');

      runnerIdentity = identity;
      recipientOnionHash = onionHash;
      replayStore = openedReplayStore;
      relay = relayClient;
      handlers.onStateChange({
        status: 'ready',
        runnerDid: identity.did,
        runnerOnionHash: onionHash,
      });
      if (__DEV__) console.log('[DAMZ] Inbox ready', { runnerDid: identity.did, runnerOnionHash: onionHash });
      void pollOnce();
    } catch (e) {
      if (!disposed) {
        handlers.onStateChange({ status: 'error' });
        if (__DEV__) console.error('[DAMZ] Inbox connect failed', e);
      }
    } finally {
      connecting = false;
      if (connectRequested && !disposed && AppState.currentState === 'active') {
        connectRequested = false;
        void connect();
      }
    }
  };
  if (!relayUrl || !gatewayDid) {
    handlers.onStateChange({ status: 'not-configured' });
    return { retry: () => undefined, stop: () => undefined };
  }

  const appStateSubscription = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') {
      if (runnerIdentity && relay && recipientOnionHash) {
        void pollOnce();
      } else {
        // connect() records this request if an earlier attempt is still
        // unwinding; otherwise it starts immediately.
        void connect();
      }
    } else {
      if (pollTimer) clearTimeout(pollTimer);
      pollTimer = undefined;
      // Drop the controller's key reference while inactive. An already-running
      // receive call retains its local reference until that request settles;
      // any accepted event is persisted before the call returns. The identity
      // is reloaded from device-only secure storage on foreground resume.
      runnerIdentity = null;
    }
  });

  void connect();

  return {
    retry: () => {
      void connect();
    },
    stop: () => {
      disposed = true;
      clearTimers();
      appStateSubscription.remove();
      runnerIdentity = null;
      relay = null;
      recipientOnionHash = null;
      replayStore = null;
      // Tor stays up: other screens and the app-level owner still use it.
    },
  };
}
