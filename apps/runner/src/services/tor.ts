import * as FileSystem from 'expo-file-system/legacy'
import { TorManager, normalizeOnionHost } from '@damz/core'

/**
 * App-level Tor lifecycle.
 *
 * Tor is a process-wide singleton, so screens must not each start and stop it:
 * unmounting one screen used to shut Tor down while another screen was still
 * polling through it. The Runner layout owns the lifecycle and screens share
 * the memoised start promise.
 */

const TOR_DATA_DIRECTORY = 'damz-tor'

let startPromise: Promise<{ onionAddress?: string }> | null = null

export function ensureRunnerTorStarted(): Promise<{ onionAddress?: string }> {
  if (!startPromise) {
    startPromise = startTor().catch((error) => {
      startPromise = null
      throw error
    })
  }
  return startPromise
}

async function startTor(): Promise<{ onionAddress?: string }> {
  const directoryUri = FileSystem.documentDirectory
  if (!directoryUri) throw new Error('Runner document directory is unavailable.')

  const torDirectoryUri = `${directoryUri}${TOR_DATA_DIRECTORY}`
  const torDirectoryInfo = await FileSystem.getInfoAsync(torDirectoryUri)
  if (!torDirectoryInfo.exists) {
    await FileSystem.makeDirectoryAsync(torDirectoryUri, { intermediates: true })
  }

  const result = await TorManager.getInstance().start({
    dataDir: fileUriToNativePath(torDirectoryUri),
    socksPort: 9050,
  });
  const host = result.onionAddress ? normalizeOnionHost(result.onionAddress) : '';
  return { onionAddress: host ? `${host}.onion` : undefined };
}

export async function stopRunnerTor(): Promise<void> {
  startPromise = null
  await TorManager.getInstance().stop()
}

function fileUriToNativePath(uri: string): string {
  if (!uri.startsWith('file://')) throw new Error('Tor data directory is not a file URI.')
  return decodeURIComponent(new URL(uri).pathname)
}
