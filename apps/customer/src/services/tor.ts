import * as FileSystem from 'expo-file-system/legacy'
import { TorManager } from '@damz/core'

/**
 * App-level Tor lifecycle for the Customer app.
 *
 * Tor is a process-wide singleton, so screens share one memoised start
 * promise instead of starting and stopping it independently.
 */

const TOR_DATA_DIRECTORY = 'damz-tor'

let startPromise: Promise<{ onionAddress?: string }> | null = null

export function ensureCustomerTorStarted(): Promise<{ onionAddress?: string }> {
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
  if (!directoryUri) throw new Error('Customer document directory is unavailable.')

  const torDirectoryUri = `${directoryUri}${TOR_DATA_DIRECTORY}`
  const torDirectoryInfo = await FileSystem.getInfoAsync(torDirectoryUri)
  if (!torDirectoryInfo.exists) {
    await FileSystem.makeDirectoryAsync(torDirectoryUri, { intermediates: true })
  }

  return TorManager.getInstance().start({
    dataDir: fileUriToNativePath(torDirectoryUri),
    socksPort: 9050,
  })
}

export async function stopCustomerTor(): Promise<void> {
  startPromise = null
  await TorManager.getInstance().stop()
}

function fileUriToNativePath(uri: string): string {
  if (!uri.startsWith('file://')) throw new Error('Tor data directory is not a file URI.')
  return decodeURIComponent(new URL(uri).pathname)
}
