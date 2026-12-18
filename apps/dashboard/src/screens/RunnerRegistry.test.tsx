import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { RunnerRegistry } from './RunnerRegistry'

vi.mock('../store', () => ({
  useStore: vi.fn(),
}))

import { useStore } from '../store'

const createMockStore = (overrides: any = {}) => ({
  runners: [],
  loadingRunners: false,
  error: null,
  setRunners: vi.fn(),
  setLoadingRunners: vi.fn(),
  setError: vi.fn(),
  ...overrides,
})

function LocationDisplay() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname}</div>
}

function renderScreen() {
  return render(
    <MemoryRouter>
      <RunnerRegistry />
      <LocationDisplay />
    </MemoryRouter>,
  )
}

describe('RunnerRegistry', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders page title', () => {
    const mockStore = createMockStore()
    ;(useStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockStore)
    renderScreen()
    expect(screen.getByText(/registered runners/i)).toBeInTheDocument()
  })

  it('renders table headers', () => {
    const mockStore = createMockStore()
    ;(useStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockStore)
    renderScreen()
    expect(screen.getByText(/did/i)).toBeInTheDocument()
    expect(screen.getByText(/onion/i)).toBeInTheDocument()
    expect(screen.getByText(/display name/i)).toBeInTheDocument()
    expect(screen.getByText(/status/i)).toBeInTheDocument()
  })

  it('shows empty state when no runners', () => {
    const mockStore = createMockStore({ runners: [] })
    ;(useStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockStore)
    renderScreen()
    expect(screen.getByText(/no runners registered yet/i)).toBeInTheDocument()
  })

  it('renders runner table rows when runners exist', () => {
    const mockStore = createMockStore({
      runners: [
        { id: '1', did: 'did:key:z6Mk1', onionAddress: 'abc123.onion', displayName: 'Runner One', status: 'approved', lastActiveAt: Date.now() },
      ],
    })
    ;(useStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockStore)
    renderScreen()
    expect(screen.getByText(/did:key:z6Mk1/i)).toBeInTheDocument()
    expect(screen.getByText(/abc123\.onion/i)).toBeInTheDocument()
  })

  it('has ban button for approved runner', () => {
    const mockStore = createMockStore({
      runners: [
        { id: '1', did: 'did:key:z6Mk1', onionAddress: 'abc123.onion', displayName: 'Runner One', status: 'approved', lastActiveAt: Date.now() },
      ],
    })
    ;(useStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockStore)
    renderScreen()
    expect(screen.getByRole('button', { name: /ban/i })).toBeInTheDocument()
  })

  it('navigates to wipe-commands when Issue Wipe Command clicked', () => {
    const mockStore = createMockStore()
    ;(useStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockStore)
    renderScreen()
    fireEvent.click(screen.getByRole('button', { name: /issue wipe command/i }))
    expect(screen.getByTestId('location')).toHaveTextContent('/wipe-commands')
  })

  it('Refresh is callable without a reference error', () => {
    const mockStore = createMockStore()
    ;(useStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockStore)
    renderScreen()
    expect(() =>
      fireEvent.click(screen.getByRole('button', { name: /refresh/i })),
    ).not.toThrow()
  })
})
