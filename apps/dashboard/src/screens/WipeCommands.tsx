import { useCallback, useEffect } from 'react'
import { useStore, type WipeCommand } from '../store'
import { adminRequest } from '../api'

/** `/admin/wipes` returns the Admin's own view of the wipe queue. */
type WipeCommandRow = {
  id: string
  target_did: string
  target_app: 'customer' | 'runner'
  scope: string
  reason_code: string
  issued_at: number
  expires_at: number
  nonce: string
  status: WipeCommand['status']
  accepted_at: number | null
  completed_at: number | null
  command_signature: string
}

function toWipeCommand(row: WipeCommandRow): WipeCommand {
  return {
    id: row.id,
    targetDid: row.target_did,
    targetApp: row.target_app,
    reason: row.reason_code,
    nonce: row.nonce,
    issuedAt: row.issued_at,
    expiresAt: row.expires_at,
    status: row.status,
  }
}

export function WipeCommands() {
  const {
    wipeCommands,
    setWipeCommands,
    loadingWipeCommands,
    setLoadingWipeCommands,
    error,
    setError,
  } = useStore()

  const fetchWipeCommands = useCallback(async () => {
    setError(null)
    setLoadingWipeCommands(true)
    try {
      const response = await adminRequest<{ data: WipeCommandRow[] }>('/admin/wipes')
      setWipeCommands((response.data ?? []).map(toWipeCommand))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load wipe commands')
    } finally {
      setLoadingWipeCommands(false)
    }
  }, [setWipeCommands, setLoadingWipeCommands, setError])

  useEffect(() => {
    void fetchWipeCommands()
  }, [fetchWipeCommands])

  return (
    <div className="dashboard-page">
      <header className="page-header">
        <h1 className="page-title">Wipe Commands</h1>
        <p className="page-description">View managed Android app-data wipe commands (ADR-0029)</p>
      </header>

      <div className="surface-panel">
        <h2 className="section-title">Issue Wipe Command</h2>
        <p className="form-helper">
          Wipe commands are issued with the Admin CLI after re-authentication and an explicit
          target confirmation. This dashboard is deliberately read-only for them: a browser
          form must not be able to queue a destructive command.
        </p>
        <code className="block text-xs text-gray-600 whitespace-pre-wrap">
          {`cargo run --bin admin-cli -- wipe issue --target-did did:key:z6Mk… --app customer --reason security_incident --confirm-target did:key:z6Mk…`}
        </code>
        <button
          onClick={() => void fetchWipeCommands()}
          disabled={loadingWipeCommands}
          className="action-button action-secondary motion-press motion-color mt-3"
        >
          {loadingWipeCommands ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      <div>
        {loadingWipeCommands && (
          <div className="loading-state animate-pulse">
            Loading wipe commands…
          </div>
        )}

        {wipeCommands.length === 0 && !loadingWipeCommands && (
          <div className="empty-state">
            <svg
              className="mx-auto mb-4 h-12 w-12 text-gray-400"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path d="M9 19v-6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v6" />
              <path d="M15 5v6a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2v-6" />
              <line x1="10" y1="11" x2="10" y2="17" />
              <line x1="14" y1="11" x2="14" y2="17" />
            </svg>
            <p className="text-gray-500 text-sm">No pending wipe commands.</p>
            <p className="text-gray-500 text-xs">
              Wipe commands are issued by the Admin and target specific app installations.
            </p>
          </div>
        )}

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr className="border-b border-gray-200">
                <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Target DID</th>
                <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">App</th>
                <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Reason</th>
                <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Issued</th>
                <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Expires</th>
                <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Nonce</th>
                <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {wipeCommands.map((cmd) => (
                <tr key={cmd.id} className="motion-color border-b border-gray-100 hover:bg-gray-50">
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="text-sm font-medium text-gray-900">{cmd.targetDid}</div></td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="text-sm text-gray-500">{cmd.targetApp}</div></td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="text-sm text-gray-500">{cmd.reason || '-'}</div></td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="text-sm text-gray-500">
                      {cmd.issuedAt ? new Date(cmd.issuedAt * 1000).toLocaleString() : '-'}
                    </div></td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="text-sm text-gray-400">
                      {cmd.expiresAt ? new Date(cmd.expiresAt * 1000).toLocaleString() : '-'}
                    </div></td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="text-xs text-gray-400 font-mono">{cmd.nonce.slice(0, 12)}…</div></td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span className={`status-chip${cmd.status === 'pending' ? ' is-pending motion-badge-in' : ''}${cmd.status === 'completed' ? ' is-completed' : ''}`}>
                      {cmd.status}
                    </span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {error && (
        <div className="inline-alert inline-alert-error">
          <p className="inline-alert-copy">{error}</p>
        </div>
      )}
    </div>
  )
}
