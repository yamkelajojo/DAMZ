import { useEffect, useMemo, useState } from 'react'
import { useStore } from '../store'
import { adminRequest } from '../api'

/**
 * Polls the Admin sync endpoints and turns snapshot changes into events.
 *
 * The Admin service has no SSE endpoint yet, so the monitor uses the real
 * endpoints that exist rather than opening a connection to a route that would
 * always 404. When the service grows `/events`, this can switch to EventSource
 * without changing the event model.
 */
const POLL_INTERVAL_MS = 15_000

type Snapshot = {
  wipe: string
  disputes: string
  directory: string
  settings: string
}

function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}

function eventId(): string {
  return `${Date.now().toString()}-${Math.random().toString(36).slice(2)}`
}

export function SseMonitor() {
  const {
    events,
    setEvents,
    addEvent,
    loadingEvents,
    setLoadingEvents,
    error,
    setError,
  } = useStore()
  const now = useNow()

  useEffect(() => {
    let cancelled = false
    let previous: Snapshot | null = null

    const poll = async () => {
      setLoadingEvents(true)
      try {
        const [wipe, disputes, directory, settings] = await Promise.all([
          adminRequest('/admin/wipes'),
          adminRequest('/admin/disputes'),
          adminRequest('/sync/directory'),
          adminRequest('/sync/settings'),
        ])
        const next: Snapshot = {
          wipe: JSON.stringify(wipe),
          disputes: JSON.stringify(disputes),
          directory: JSON.stringify(directory),
          settings: JSON.stringify(settings),
        }

        if (previous) {
          const timestamp = Date.now()
          if (next.wipe !== previous.wipe) {
            addEvent({ id: eventId(), type: 'wipe.pending', timestamp, message: 'Wipe command queue changed' })
          }
          if (next.disputes !== previous.disputes) {
            addEvent({ id: eventId(), type: 'dispute.updated', timestamp, message: 'Dispute feed changed' })
          }
          if (next.directory !== previous.directory) {
            addEvent({ id: eventId(), type: 'runner.banned', timestamp, message: 'Runner directory changed' })
          }
          if (next.settings !== previous.settings) {
            addEvent({ id: eventId(), type: 'setting.changed', timestamp, message: 'Platform settings changed' })
          }
        }

        previous = next
        setError(null)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to poll the Admin service')
        }
      } finally {
        if (!cancelled) setLoadingEvents(false)
      }
    }

    void poll()
    const timer = setInterval(() => {
      if (!cancelled) void poll()
    }, POLL_INTERVAL_MS)

    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [addEvent, setLoadingEvents, setError])

  const eventCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    events.forEach((event) => {
      counts[event.type] = (counts[event.type] || 0) + 1
    })
    return counts
  }, [events])

  return (
    <div className="dashboard-page">
      <header className="page-header">
        <h1 className="page-title">Live Event Monitor</h1>
        <p className="page-description">
          Events polled from the DAMZ Admin service every {POLL_INTERVAL_MS / 1000}s (Tor .onion)
        </p>
      </header>

      <div className="stats-grid motion-stagger">
        {['strike.created', 'runner.banned', 'dispute.updated', 'setting.changed', 'wipe.pending'].map(
          (type) => {
            const count = eventCounts[type] || 0
            const typeLabels: Record<string, string> = {
              'strike.created': 'Strikes',
              'runner.banned': 'Bans',
              'dispute.updated': 'Disputes',
              'setting.changed': 'Settings',
              'wipe.pending': 'Wipe Commands',
            }
            return (
              <div key={type} className="stat-item">
                <div className="stat-value">{count}</div>
                <div className="stat-label">{typeLabels[type]}</div>
              </div>
            )
          }
        )}
      </div>

      <div>
        {loadingEvents && (
          <div className="loading-state animate-pulse">
            Polling events…
          </div>
        )}

        {events.length === 0 && (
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
            <p className="text-gray-500 text-sm">No events yet.</p>
            <p className="text-gray-500 text-xs">Changes from the Admin service appear here after the next poll.</p>
          </div>
        )}

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr className="border-b border-gray-200">
                <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Type</th>
                <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Time ago</th>
                <th className="text-left text-gray-500 text-xs font-medium px-4 py-3">Message</th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.id} className="motion-color border-b border-gray-100 hover:bg-gray-50">
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="text-sm text-gray-500">{event.type.replace(/\./g, ' ')}</div></td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="text-xs text-gray-400">
                      {Math.max(0, Math.round((now - event.timestamp) / 1000))}s ago
                    </div></td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="text-sm text-gray-600 line-clamp-2">{event.message}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="mt-6 flex gap-3">
        <button
          onClick={() => setEvents([])}
          className="action-button action-secondary action-compact motion-press motion-color"
        >
          Clear viewed events
        </button>
      </div>

      {error && (
        <div className="inline-alert inline-alert-error">
          <p className="inline-alert-copy">{error}</p>
        </div>
      )}
    </div>
  )
}
