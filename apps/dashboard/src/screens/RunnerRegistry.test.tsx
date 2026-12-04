import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { RunnerRegistry } from './RunnerRegistry'

vi.mock('../store', () => ({
  useStore: vi.fn(),
}))

import { useStore } from '../store'

const createMockStore = (overrides: any = {}) => ({
  runners: [],
  loadingRunners: false,
  currentScreen: 'runner-registry',
  error: null,
  setRunners: vi.fn(),
  setLoadingRunners: vi.fn(),
  setCurrentScreen: vi.fn(),
  setError: vi.fn(),
  clearError: vi.fn(),
  ...overrides,
})

describe('RunnerRegistry', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders page title', () => {
    const mockStore = createMockStore()
    ;(useStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockStore)
    render(<RunnerRegistry />)
    expect(screen.getByText(/registered runners/i)).toBeInTheDocument()
  })

  it('renders table headers', () => {
    const mockStore = createMockStore()
    ;(useStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockStore)
    render(<RunnerRegistry />)
    expect(screen.getByText(/did/i)).toBeInTheDocument()
    expect(screen.getByText(/onion/i)).toBeInTheDocument()
    expect(screen.getByText(/display name/i)).toBeInTheDocument()
    expect(screen.getByText(/status/i)).toBeInTheDocument()
  })

  it('shows empty state when no runners', () => {
    const mockStore = createMockStore({ runners: [] })
    ;(useStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockStore)
    render(<RunnerRegistry />)
    expect(screen.getByText(/no runners registered yet/i)).toBeInTheDocument()
  })

  it('renders runner table rows when runners exist', () => {
    const mockStore = createMockStore({
      runners: [
        { id: '1', did: 'did:key:z6Mk1', onionAddress: 'abc123.onion', displayName: 'Runner One', status: 'approved', lastActiveAt: Date.now() },
      ],
    })
    ;(useStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockStore)
    render(<RunnerRegistry />)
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
    render(<RunnerRegistry />)
    expect(screen.getByRole('button', { name: /ban/i })).toBeInTheDocument()
  })

  it('calls setCurrentScreen with wipe-commands when Issue Wipe Command clicked', () => {
    const mockStore = createMockStore()
    ;(useStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockStore)
    render(<RunnerRegistry />)
    fireEvent.click(screen.getByRole('button', { name: /issue wipe command/i }))
    expect(mockStore.setCurrentScreen).toHaveBeenCalledWith('wipe-commands')
  })
})