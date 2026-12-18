import { useState } from 'react'
import { adminDid, configureAdminPrivateKey, configureAdminSigner } from './api'

/**
 * In-memory Admin signing key entry.
 *
 * The Admin API requires DID signatures on every request. The key is kept only
 * in this page's memory: no local storage, no Zustand persistence, no logging.
 */
export function AdminKeyBar() {
  const [did, setDid] = useState('')
  const [privateKey, setPrivateKey] = useState('')
  const [configuredDid, setConfiguredDid] = useState<string | null>(() => adminDid())
  const [error, setError] = useState<string | null>(null)

  const unlock = async (event: React.FormEvent) => {
    event.preventDefault()
    try {
      const resolvedDid = await configureAdminPrivateKey(
        privateKey.trim(),
        did.trim() || undefined,
      )
      setConfiguredDid(resolvedDid)
      setPrivateKey('')
      setDid('')
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load the Admin key')
    }
  }

  if (configuredDid) {
    return (
      <div className="admin-key-bar">
        <span className="text-xs text-gray-500">
          Admin session: <span className="font-mono">{configuredDid}</span>
        </span>
        <button
          className="action-button action-secondary action-compact motion-press motion-color"
          onClick={() => {
            configureAdminSigner(null)
            setConfiguredDid(null)
          }}
        >
          Lock
        </button>
      </div>
    )
  }

  return (
    <form className="admin-key-bar" onSubmit={unlock}>
      <input
        className="dashboard-input admin-key-input"
        placeholder="Admin DID (optional; derived from the key)"
        value={did}
        onChange={(event) => setDid(event.target.value)}
        autoComplete="off"
        spellCheck={false}
      />
      <input
        className="dashboard-input admin-key-input"
        placeholder="Admin private key (multibase, z…)"
        type="password"
        value={privateKey}
        onChange={(event) => setPrivateKey(event.target.value)}
        autoComplete="off"
        spellCheck={false}
      />
      <button className="action-button action-primary action-compact motion-press motion-color">
        Unlock
      </button>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </form>
  )
}
