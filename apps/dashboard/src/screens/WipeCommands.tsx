import { useStore } from '../store'
import { useEffect, useRef } from 'react'

export function WipeCommands() {
  const {
    wipeCommands,
    setWipeCommands,
    loadingWipeCommands,
    setLoadingWipeCommands,
    currentScreen,
    setCurrentScreen,
    error,
    setError,
    clearError,
    settings,
  } = useStore()

  // Fetch pending wipe commands from admin service
  useEffect(() => {
    async function fetchWipeCommands() {
      setError(null)
      setLoadingWipeCommands(true)
      try {
        const response = await fetch('http://admin.onion:3002/sync/wipe', {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
        })

        if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`)

        const data = await response.json()
        setWipeCommands(data.data || [])
        setLoadingWipeCommands(false)
      } catch (err: any) {
        console.error('Failed to fetch wipe commands:', err)
        setError(err.message || 'Failed to load wipe commands')
        setLoadingWipeCommands(false)
      }
    }

    fetchWipeCommands()
  }, [setWipeCommands, setLoadingWipeCommands, setError, clearError])

  // Issue new wipe command
  const handleIssueWipe = async () => {
    setError(null)
    try {
      const targetDid = window.prompt('Enter target DID:')
      if (!targetDid) return

      const appType = window.prompt('App type (customer/runner):')
      if (!appType || !['customer', 'runner'].includes(appType)) return

      const reasonOptions: Record<string, string> = {
        device_lost: 'Device Lost',
        device_retired: 'Device Retired',
        security_incident: 'Security Incident',
      }
      const reason = window.prompt(
        'Reason (device_lost/device_retired/security_incident):'
      )
      if (!reason || !Object.keys(reasonOptions).includes(reason)) return

      const expiresAt = Math.floor(Date.now() / 1000) + 72 * 60 * 60

      const response = await fetch('http://admin.onion:3002/sync/wipe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          targetDid,
          targetApp: appType as 'customer' | 'runner',
          reason,
          expiresAt,
        }),
      })

      if (!response.ok) {
        const errText = await response.text()
        throw new Error(`HTTP ${response.status}: ${errText}`)
      }

      const result = await response.json()
      setError(null)
      alert(`Wipe command issued: ${result.id || 'unknown'}`)
      fetchWipeCommands()
    } catch (err: any) {
      console.error('Failed to issue wipe command:', err)
      setError(err.message || 'Failed to issue wipe command')
      alert(`Failed to issue wipe command: ${err.message}`)
    }
  }

  return (
    <div className="space-y-6">
      <header className="border-b border-gray-200 pb-6">
        <h1 className="text-3xl font-bold text-gray-900">Wipe Commands</h1>
        <p className="text-gray-600 mt-1">Issue and manage managed Android app-data wipe commands (ADR-0029)</p>
      </header>

      <div className="border rounded-md p-6 bg-gray-50">
        <h2 className="text-lg font-medium text-gray-700 mb-4">Issue New Wipe Command</h2>
        <button
          onClick={handleIssueWipe}
          className="motion-press motion-color w-full rounded-md bg-gray-900 py-2 text-lg font-medium text-white hover:bg-gray-800 mb-4"
        >
          Issue Wipe Command
        </button>
        <p className="text-xs text-gray-500">
          Only verified managed Android installations receive wipe commands.
          iOS and unmanaged Android are excluded. Command expires in 72 hours.
        </p>
      </div>

      <div>
        {loadingWipeCommands && (
          <div className="animate-pulse flex h-64 items-center justify-center text-gray-500">
            Loading wipe commands…
          </div>
        )}

        {wipeCommands.length === 0 && (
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

        <table className="min-w-full">
          <thead>
            <tr className="border-b border-gray-200">
              <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Target DID</th>
              <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">App</th>
              <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Reason</th>
              <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Expires</th>
              <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Status</th>
              <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Actions</th>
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
                  <div className="text-sm text-gray-500">{reasonMap[cmd.reason] || cmd.reason}</div></td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <div className="text-sm text-gray-400">
                    {cmd.expiresAt ? new Date(cmd.expiresAt * 1000).toLocaleString() : '-'}
                  </div></td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1 text-xs">
                    {cmd.status === 'pending' && (
                      <span className="motion-badge-in bg-gray-100 text-gray-600 px-2 py-1 rounded">pending</span>
                    )}
                    {cmd.status === 'accepted' && (
                      <span className="bg-gray-100 text-gray-500 px-2 py-1 rounded">accepted</span>
                    )}
                    {['accepted', 'completed'].includes(cmd.status) && (
                      <span className="bg-gray-100 text-gray-400 px-2 py-1 rounded">{cmd.status}</span>
                    )}
                  </span></td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <div className="flex gap-2">
                    {cmd.status === 'pending' && (
                      <button
                        className="motion-press motion-color inline-flex items-center gap-1 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
                        onClick={() => {
                          setError(`Acknowledge wipe ${cmd.id} — API call pending (target app must acknowledge)`)
                        }}
                      >
                        Acknowledge
                      </button>
                    )}
                    {['accepted', 'completed'].includes(cmd.status) && (
                      <span className="text-xs text-gray-400">{cmd.status}</span>
                    )}
                  </div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {error && (
        <div className="mt-4 p-4 rounded-md bg-gray-50 border border-red-200">
          <p className="text-sm text-red-600">{error}</p>
        </div>
      )}
    </div>
  )
}

const reasonMap: Record<string, string> = {
  device_lost: 'device_lost',
  device_retired: 'device_retired',
  security_incident: 'security_incident',
}