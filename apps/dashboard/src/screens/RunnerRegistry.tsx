import { useStore } from '../store'
import { useEffect } from 'react'

export function RunnerRegistry() {
  const {
    runners,
    setRunners,
    loadingRunners,
    setLoadingRunners,
    currentScreen,
    setCurrentScreen,
    error,
    setError,
    clearError,
  } = useStore()

  // Fetch runners from admin service .onion
  useEffect(() => {
    async function fetchRunners() {
      setError(null)
      setLoadingRunners(true)
      try {
        const response = await fetch('http://admin.onion:3002/sync/directory', {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
        })

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`)
        }

        const data = await response.json()
        setRunners(data.data || [])
        setLoadingRunners(false)
      } catch (err: any) {
        console.error('Failed to fetch runners:', err)
        setError(err.message || 'Failed to load runners')
        setLoadingRunners(false)
      }
    }

    fetchRunners()
  }, [setRunners, setLoadingRunners, setError, clearError])

  const refresh = () => {
    fetchRunners()
  }

  return (
    <div className="space-y-6">
      <header className="border-b border-gray-200 pb-6">
        <h1 className="text-3xl font-bold text-gray-900">Registered Runners</h1>
        <p className="text-gray-600 mt-1">View and manage runners registered with the DAMZ Admin service</p>
      </header>

      <div className="flex flex-col sm:flex-row gap-4 mb-6">
        <button
          onClick={refresh}
          className="motion-press motion-color inline-flex items-center gap-2 rounded-md border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
            <rect x="2" y="6" width="20" height="12" rx="2" ry="2" />
            <polygon points="22 6 12 18 2 6" />
          </svg>
          Refresh
        </button>

        <button
          onClick={() => setCurrentScreen('wipe-commands')}
          className="motion-press motion-color inline-flex items-center gap-2 rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-800"
        >
          Issue Wipe Command
        </button>
      </div>

      {/* Runners table */}
      <div className="overflow-x-auto">
        <table className="min-w-full">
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
                      <span className="motion-badge-in bg-gray-100 text-gray-600 px-2 py-1 rounded">approved</span>
                    )}
                    {runner.status === 'pending' && (
                      <span className="motion-badge-in bg-gray-100 text-gray-500 px-2 py-1 rounded">pending</span>
                    )}
                    {runner.status === 'banned' && (
                      <span className="motion-badge-in bg-gray-100 text-gray-800 px-2 py-1 rounded">banned</span>
                    )}
                  </span></td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <div className="text-sm text-gray-500">
                    {runner.lastActiveAt ? new Date(runner.lastActiveAt).toLocaleDateString() : 'never'}</div></td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <div className="flex gap-2">
                    {runner.status === 'approved' && (
                      <button
                        className="motion-press motion-color inline-flex items-center gap-1 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
                        onClick={() => {
                          if (window.confirm(`Ban runner ${runner.did}? This will prevent them from claiming orders.`)) {
                            setError(`Ban runner ${runner.did} — CLI preferred for security`)
                          }
                        }}
                      >
                        Ban
                      </button>
                    )}
                    {runner.status === 'banned' && (
                      <button
                        className="motion-press motion-color inline-flex items-center gap-1 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
                        onClick={() => {
                          setError(`Unban runner ${runner.did} — CLI preferred for security`)
                        }}
                      >
                        Unban
                      </button>
                    )}
                  </div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Empty state */}
      {runners.length === 0 && (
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
          <p className="text-gray-500 text-sm">No runners registered yet.</p>
          <p className="text-gray-500 text-xs mt-1">Use the admin CLI or add runners via the registry API.</p>
        </div>
      )}

      {/* Error handling */}
      {error && (
        <div className="mt-4 p-4 rounded-md bg-gray-50 border border-red-200">
          <p className="text-sm text-red-600">{error}</p>
        </div>
      )}
    </div>
  )
}