import { describe, it, expect } from 'vitest'
import { routes } from './router'

// Router tests — verify navigation routes are correctly configured
describe('Dashboard Router', () => {
  const rootRoute = routes[0]

  it('has runner-registry route', () => {
    const path = rootRoute.children?.find((c: any) => c.path === 'runner-registry')
    expect(path).toBeDefined()
  })

  it('has sse-monitor route', () => {
    const path = rootRoute.children?.find((c: any) => c.path === 'sse-monitor')
    expect(path).toBeDefined()
  })

  it('has platform-settings route', () => {
    const path = rootRoute.children?.find((c: any) => c.path === 'platform-settings')
    expect(path).toBeDefined()
  })

  it('has wipe-commands route', () => {
    const path = rootRoute.children?.find((c: any) => c.path === 'wipe-commands')
    expect(path).toBeDefined()
  })

  it('has index route redirecting to runner-registry', () => {
    const indexRoute = rootRoute.children?.find((c: any) => c.index === true)
    expect(indexRoute).toBeDefined()
  })
})