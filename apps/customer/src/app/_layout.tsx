import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ThemeProvider, ToastContainer } from '@damz/ui';
import { loadOrCreateDeviceIdentity } from '@damz/core';
import { getCustomerDatabase, purgeExpiredData, upsertDeviceIdentity } from '@damz/db';
import { CUSTOMER_IDENTITY_KEY } from '../services/identity';
import { ensureCustomerTorStarted, stopCustomerTor } from '../services/tor';

/**
 * Root layout.
 *
 * `ThemeProvider` owns the light / dark / system preference (persisted through
 * `expo-secure-store`) and exposes it to every screen through `useTheme`.
 * `ToastContainer` provides global toast notifications.
 *
 * Startup also runs the retention purge and makes sure this installation has a
 * persisted did:key identity. Both need the encrypted database, so they are
 * best-effort: a locked or unavailable keychain must not block the UI.
 */
export default function RootLayout() {
  useEffect(() => {
    void (async () => {
      const database = await getCustomerDatabase();
      await purgeExpiredData('customer');
      const identity = await loadOrCreateDeviceIdentity(CUSTOMER_IDENTITY_KEY);
      await upsertDeviceIdentity(database, {
        did: identity.did,
        publicKey: identity.publicKeyMultibase,
      });
    })().catch((error) => {
      console.warn('Customer startup tasks failed:', error);
    });
  }, []);

  useEffect(() => {
    void ensureCustomerTorStarted().catch(() => {
      // Screens that need Tor surface their own error state.
    });
    return () => {
      void stopCustomerTor();
    };
  }, []);

  return (
    <ThemeProvider>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false }} />
      <ToastContainer />
    </ThemeProvider>
  );
}
