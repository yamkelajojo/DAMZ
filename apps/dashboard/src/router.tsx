import { createBrowserRouter, Outlet, NavLink, useLocation } from 'react-router-dom'
import { useEffect } from 'react'

import { RunnerRegistry } from './screens/RunnerRegistry'
import { SseMonitor } from './screens/SseMonitor'
import { PlatformSettings } from './screens/PlatformSettings'
import { WipeCommands } from './screens/WipeCommands'

// Purposeful navigation — four screens, one per admin task.
const NAV = [
  { to: '/runner-registry', label: 'Runner Registry' },
  { to: '/sse-monitor', label: 'Event Monitor' },
  { to: '/platform-settings', label: 'Platform Settings' },
  { to: '/wipe-commands', label: 'Wipe Commands' },
]

function DashboardLayout() {
  const location = useLocation()

  // Keep the document title in step with the active screen.
  useEffect(() => {
    const match = NAV.find((n) => location.pathname.startsWith(n.to))
    document.title = match ? `${match.label} — DAMZ Admin` : 'DAMZ Admin Dashboard'
  }, [location.pathname])

  return (
    <div className="flex min-h-screen">
      {/* Persistent sidebar layout — stays put while screens transition */}
      <aside className="w-64 shrink-0 border-r border-gray-200 bg-gray-50 flex flex-col">
        <div className="px-6 py-6 border-b border-gray-200">
          <div className="text-sm font-semibold text-gray-900">DAMZ</div>
          <div className="text-xs text-gray-500 mt-0.5">Admin dashboard</div>
        </div>
        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Admin sections">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                [
                  'motion-color motion-press block rounded-md px-3 py-2 text-sm',
                  isActive
                    ? 'bg-gray-200 text-gray-900 font-medium'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900',
                ].join(' ')
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="px-6 py-4 border-t border-gray-200 text-xs text-gray-400">
          Tor .onion only · single admin
        </div>
      </aside>

      {/* Screen area — each mounted screen fades in as one authored transition */}
      <main className="flex-1 min-w-0">
        <div className="mx-auto max-w-5xl px-10 py-10">
          <div key={location.pathname} className="motion-surface">
            <Outlet />
          </div>
        </div>
      </main>
    </div>
  )
}

export const router = createBrowserRouter([
  {
    path: '/',
    element: <DashboardLayout />,
    children: [
      { index: true, element: <RunnerRegistry /> },
      { path: 'runner-registry', element: <RunnerRegistry /> },
      { path: 'sse-monitor', element: <SseMonitor /> },
      { path: 'platform-settings', element: <PlatformSettings /> },
      { path: 'wipe-commands', element: <WipeCommands /> },
    ],
  },
])
