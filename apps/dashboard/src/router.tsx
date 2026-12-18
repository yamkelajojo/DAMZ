import { useEffect } from 'react'
import { createBrowserRouter, Outlet, NavLink, useLocation } from 'react-router-dom'

import { RunnerRegistry } from './screens/RunnerRegistry'
import { SseMonitor } from './screens/SseMonitor'
import { PlatformSettings } from './screens/PlatformSettings'
import { WipeCommands } from './screens/WipeCommands'
import { AdminKeyBar } from './AdminKeyBar'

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
    <div className="dashboard-layout">
      {/* Persistent sidebar layout — stays put while screens transition */}
      <aside className="dashboard-sidebar">
        <div className="dashboard-brand">
          <div className="dashboard-brand-name">DAMZ</div>
          <div className="dashboard-brand-caption">Admin dashboard</div>
        </div>
        <nav className="dashboard-nav" aria-label="Admin sections">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `dashboard-nav-link${isActive ? ' is-active' : ''}`}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="dashboard-sidebar-footer">
          Tor .onion only · single admin
        </div>
      </aside>

      {/* Screen area — each mounted screen fades in as one authored transition */}
      <main className="dashboard-main">
        <AdminKeyBar />
        <div className="dashboard-content">
          <div key={location.pathname} className="motion-surface">
            <Outlet />
          </div>
        </div>
      </main>
    </div>
  )
}

export const routes = [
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
]

export const router = createBrowserRouter(routes)
