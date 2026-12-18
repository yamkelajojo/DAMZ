import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider, ToastContainer } from '@damz/ui';
import { purgeExpiredData } from '@damz/db';
import { checkForWipeCommand } from '../services/wipe';
import { claimRunner } from '../services/runner-registry';
import { ensureRunnerTorStarted, stopRunnerTor } from '../services/tor';

/**
 * Root layout.
 *
 * `ThemeProvider` owns the light / dark / system preference (persisted through
 * `expo-secure-store`) and exposes it to every screen through `useTheme`.
 * `ToastContainer` provides global toast notifications.
 *
 * Tor is a process-wide singleton, so its lifecycle lives here: screens share
 * one daemon instead of starting and stopping it independently.
 */
export default function RootLayout() {
  useEffect(() => {
    void purgeExpiredData('runner').catch((error) => {
      console.warn('Runner retention purge failed:', error);
    });
  }, []);

  // ADR-0029: apps check for a wipe command on startup as well as on resume.
  useEffect(() => {
    const timer = setTimeout(() => {
      void checkForWipeCommand().then((state) => {
        if (__DEV__) console.log('[DAMZ] wipe check result:', state.result, state.error ?? '');
        if (state.result === 'error') console.warn('Wipe check failed:', state.error);
      });
    }, 3000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    void ensureRunnerTorStarted().catch(() => {
      // Screens that need Tor surface their own error state.
    });
    return () => {
      void stopRunnerTor();
    };
  }, []);

  useEffect(() => {
    void claimRunner()
      .then((result) => {
        if (__DEV__ && result.status !== 'not-configured') {
          console.log('[DAMZ] runner claim:', result.status, result.onionAddress ?? '');
        }
      })
      .catch((error) => {
        console.warn('Runner registry claim failed:', error);
      });
  }, []);

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <StatusBar style="auto" />
        <Stack screenOptions={{ headerShown: false }} />
        <ToastContainer />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
