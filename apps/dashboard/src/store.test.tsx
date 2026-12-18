import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act } from 'react'

// Mock localStorage for Zustand persist middleware
const localStorageMock = (() => {
  let store: Record<string, string> = {}
  return {
    getItem: vi.fn((key: string) => store[key] || null),
    setItem: vi.fn((key: string, value: string) => {
      store[key] = value
    }),
    removeItem: vi.fn((key: string) => {
      delete store[key]
    }),
    clear: vi.fn(() => {
      store = {}
    }),
  }
})()

Object.defineProperty(window, 'localStorage', { value: localStorageMock })

import { useStore, type WipeCommand } from './store'

// Store tests — TDD: these define expected state behavior before implementation
describe('useStore', () => {
  beforeEach(() => {
    // Reset store to initial state before each test
    act(() => {
      useStore.setState({
        currentScreen: 'runner-registry',
        runners: [],
        events: [],
        settings: { feeAddress: '', minOrderZar: 'R50.00' },
        wipeCommands: [],
        error: null,
      })
    })
    vi.clearAllMocks()
  })

  it('initializes with runner-registry as current screen', () => {
    const { currentScreen } = useStore.getState()
    expect(currentScreen).toBe('runner-registry')
  })

  it('updates current screen', () => {
    act(() => {
      useStore.getState().setCurrentScreen('sse-monitor')
    })
    expect(useStore.getState().currentScreen).toBe('sse-monitor')
  })

  it('stores runners list', () => {
    const runners = [
      { id: '1', did: 'did:key:z6Mk1', onionAddress: 'abc123.onion', displayName: 'Runner One', status: 'approved' as const, lastActiveAt: Date.now() },
    ]
    act(() => {
      useStore.getState().setRunners(runners)
    })
    expect(useStore.getState().runners).toHaveLength(1)
    expect(useStore.getState().runners[0].did).toBe('did:key:z6Mk1')
  })

  it('stores SSE events', () => {
    const events = [
      { id: 'e1', type: 'strike.created', timestamp: Date.now(), message: 'Strike created' },
    ]
    act(() => {
      useStore.getState().setEvents(events)
    })
    expect(useStore.getState().events).toHaveLength(1)
  })

  it('stores platform settings', () => {
    act(() => {
      useStore.getState().setSettings({ feeAddress: '84Wsptn...', minOrderZar: '100.00' })
    })
    const { settings } = useStore.getState()
    expect(settings.feeAddress).toBe('84Wsptn...')
    expect(settings.minOrderZar).toBe('100.00')
  })

  it('stores wipe commands', () => {
    const commands: WipeCommand[] = [
      { id: 'w1', targetDid: 'did:key:z6Mk2', targetApp: 'customer', reason: 'device_lost', nonce: 'n1', issuedAt: Date.now(), expiresAt: Date.now() + 86400, status: 'pending' },
    ]
    act(() => {
      useStore.getState().setWipeCommands(commands)
    })
    expect(useStore.getState().wipeCommands).toHaveLength(1)
    expect(useStore.getState().wipeCommands[0].status).toBe('pending')
  })

  it('sets and clears error', () => {
    act(() => {
      useStore.getState().setError('Test error')
    })
    expect(useStore.getState().error).toBe('Test error')

    act(() => {
      useStore.getState().clearError()
    })
    expect(useStore.getState().error).toBeNull()
  })
})