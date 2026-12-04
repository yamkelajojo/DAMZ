import { useStore } from '../store'
import { useEffect, useRef, useMemo } from 'react'

export function SseMonitor() {
  const {
    events,
    setEvents,
    loadingEvents,
    setLoadingEvents,
    currentScreen,
    setCurrentScreen,
    error,
    setError,
    clearError,
  } = useStore()

  // SSE connection and polling
  useEffect(() => {
    let eventSource: EventSource | null = null
    let pollingInterval: NodeJS.Timeout | null = null
    let mounted = true

    const initialize = async () => {
      setError(null)
      setLoadingEvents(true)

      try {
        // Option 1: True SSE (EventSource)
        eventSource = new EventSource('http://admin.onion:3002/events', {
          // WithCredentials: 'omit' — .onion boundary means we trust the connection
        })

        // Handle incoming events
        eventSource.onmessage = (event) => {
          if (!mounted) return

          const data = event.data
          const parsed = typeof data === 'string' ? JSON.parse(data) : data

          // Add to events list (prepend, keep last 50)
          setEvents((prev) => {
            const newEvent: SseEvent = {
              id: Date.now().toString() + Math.random().toString(36).slice(2),
              type: parsed.type || 'unknown',
              timestamp: parsed.timestamp || Date.now(),
              message: parsed.message || data,
            }
            // Keep only last 50 events
            const all = [newEvent, ...prev].slice(0, 50)
            return all
          })
        }

        eventSource.onerror = (err) => {
          console.error('SSE error:', err)
          eventSource?.close()
          startPolling()
        }

        eventSource.onopen = () => {
          // Connection open
        }

        eventSource.timeout = 15000 // 15 seconds

        setLoadingEvents(false)
      } catch (err: any) {
        console.error('SSE initialization failed:', err)
        setError(err.message || 'Failed to initialize SSE')
        setLoadingEvents(false)
        startPolling()
      }
    }

    // Start with SSE, fall back to polling
    const startPolling = () => {
      if (pollingInterval) clearInterval(pollingInterval)

      pollingInterval = setInterval(async () => {
        if (!mounted) return

        try {
          const response = await fetch('http://admin.onion:3002/sync/directory', {
            method: 'GET',
          })
          if (response.ok) {
            const data = await response.json()
            console.log('Polling interval triggered, response received')
          }
        } catch (err) {
          console.error('Polling error:', err)
        }
      }, 15000) // 15 seconds
    }

    initialize()

    // Cleanup on unmount
    return () => {
      mounted = false
      if (eventSource) {
        eventSource.close()
      }
      if (pollingInterval) {
        clearInterval(pollingInterval)
      }
    }
  }, [setEvents, setLoadingEvents, setError, clearError])

  // Compute stats for display
  const eventCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    events.forEach((event) => {
      counts[event.type] = (counts[event.type] || 0) + 1
    })
    return counts
  }, [events])

  return (
    <div className="space-y-6">
      <header className="border-b border-gray-200 pb-6">
        <h1 className="text-3xl font-bold text-gray-900">Live Event Monitor</h1>
        <p className="text-gray-600 mt-1">Real-time events from the DAMZ Admin service (Tor .onion)</p>
      </header>

      {/* Stats summary */}
      <div className="motion-stagger grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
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
              <div
                key={type}
                className="border rounded-md p-4 text-center"
                style={{ background: 'var(--gray-50)' }}
              >
                <div className="text-3xl font-bold text-gray-900">{count}</div>
                <div className="text-xs text-gray-500 mt-1">{typeLabels[type]}</div>
              </div>
            )
          }
        )}
      </div>

      {/* Events table */}
      <div>
        {loadingEvents && (
          <div className="animate-pulse flex h-64 items-center justify-center text-gray-500">
            Loading events…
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
            <p className="text-gray-500 text-xs">Events will appear here in real-time from the Admin service.</p>
          </div>
        )}

        <table className="min-w-full">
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
                  <div className="text-xs text-gray-400">{Math.round((Date.now() - event.timestamp) / 1000)}s ago</div></td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <div className="text-sm text-gray-600 line-clamp-2">{event.message}</div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Controls */}
      <div className="mt-6 flex gap-3">
        <button
          onClick={() => setEvents([])}
          className="motion-press motion-color inline-flex items-center gap-1 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
        >
          Clear viewed events
        </button>
        <button className="motion-press motion-color inline-flex items-center gap-1 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50" onClick={() => window.location.reload()}>
          Refresh
        </button>
      </div>
    </div>
  )
}

// SSE event type
type SseEvent = {
  id: string
  type: string
  timestamp: number
  message: string
}