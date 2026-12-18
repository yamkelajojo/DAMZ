import { useCallback, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore, type Runner } from '../store'
import { adminRequest } from '../api'

/** The Admin API returns the `runner_registry` row shape (snake_case). */
type RunnerRow = {
  id: string
  runner_did: string
  display_name: string | null
  onion_address: string
  approved_at: number | null
  banned_at: number | null
  ban_reason: string | null
  last_active_at: number | null
}

function toRunner(row: RunnerRow): Runner {
  return {
    id: row.id,
    did: row.runner_did,
    onionAddress: row.onion_address,
    displayName: row.display_name,
    status: row.banned_at ? 'banned' : row.approved_at ? 'approved' : 'pending',
    lastActiveAt: row.last_active_at,
  }
}

export function RunnerRegistry() {
  const navigate = useNavigate()
  const {
    runners,
    setRunners,
    loadingRunners,
    setLoadingRunners,
    error,
    setError,
  } = useStore()

  const fetchRunners = useCallback(async () => {
    setError(null)
    setLoadingRunners(true)
    try {
      const response = await adminRequest<{ data: RunnerRow[] }>('/sync/directory')
      setRunners((response.data ?? []).map(toRunner))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load runners')
    } finally {
      setLoadingRunners(false)
    }
  }, [setRunners, setLoadingRunners, setError])

  useEffect(() => {
    void fetchRunners()
  }, [fetchRunners])

  return (
    <div className="dashboard-page">
      <header className="page-header">
        <h1 className="page-title">Registered Runners</h1>
        <p className="page-description">View and manage runners registered with the DAMZ Admin service</p>
      </header>

      <div className="page-actions">
        <button
          onClick={() => void fetchRunners()}
          disabled={loadingRunners}
          className="action-button action-secondary motion-press motion-color"
        >
          <svg className="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
            <rect x="2" y="6" width="20" height="12" rx="2" ry="2" />
            <polygon points="22 6 12 18 2 6" />
          </svg>
          {loadingRunners ? 'Refreshing…' : 'Refresh'}
        </button>

        <button
          onClick={() => navigate('/wipe-commands')}
          className="action-button action-primary motion-press motion-color"
        >
          Issue Wipe Command
        </button>
      </div>

      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr className="border-b border-gray-200">
              <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">DID</th>
              <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Onion</th>
              <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Display Name</th>
              <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Status</th>
              <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Last Active</th>
              <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {runners.map((runner) => (
              <tr key={runner.id} className="motion-color border-b border-gray-100 hover:bg-gray-50">
                <td className="px-4 py-3 whitespace-nowrap">
                  <div className="text-sm font-medium text-gray-900">{runner.did}</div></td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <div className="text-sm text-gray-500">{runner.onionAddress}</div></td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <div className="text-sm text-gray-500">{runner.displayName || '-'}</div></td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <span className="inline-flex items-center gap-2 text-xs">
                    {runner.status === 'approved' && (
                      <span className="status-chip is-approved motion-badge-in">approved</span>
                    )}
                    {runner.status === 'pending' && (
                      <span className="status-chip is-pending motion-badge-in">pending</span>
                    )}
                    {runner.status === 'banned' && (
                      <span className="status-chip is-banned motion-badge-in">banned</span>
                    )}
                  </span></td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <div className="text-sm text-gray-500">
                    {runner.lastActiveAt ? new Date(runner.lastActiveAt * 1000).toLocaleDateString() : 'never'}</div></td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <div className="flex gap-2">
                    <button
                      className="action-button action-secondary action-compact motion-press motion-color"
                      onClick={() =>
                        setError(
                          'Runner approval, bans and unbans are performed with the admin CLI against the Admin database.',
                        )
                      }
                    >
                      {runner.status === 'banned' ? 'Unban' : 'Ban'}
                    </button>
                  </div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {runners.length === 0 && !loadingRunners && (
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
          <p>No runners registered yet.</p>
          <p>Use the admin CLI or add runners via the registry API.</p>
        </div>
      )}

      {error && (
        <div className="inline-alert inline-alert-error">
          <p className="inline-alert-copy">{error}</p>
        </div>
      )}
    </div>
  )
}
