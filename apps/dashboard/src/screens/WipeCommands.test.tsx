import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { WipeCommands } from './WipeCommands'

vi.mock('../store', () => ({
  useStore: vi.fn(),
}))

import { useStore } from '../store'

const mockStore = {
  wipeCommands: [] as { id: string; targetDid: string; targetApp: 'customer' | 'runner'; reason: string; nonce: string; issuedAt: number; expiresAt: number; status: 'pending' | 'accepted' | 'completed' | 'expired' | 'cancelled' }[],
  loadingWipeCommands: false,
  error: null,
  setWipeCommands: vi.fn(),
  setLoadingWipeCommands: vi.fn(),
  setError: vi.fn(),
  clearError: vi.fn(),
}

describe('WipeCommands', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(useStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockStore)
  })

  it('renders page title', () => {
    render(<WipeCommands />)
    expect(screen.getByRole('heading', { name: /wipe commands/i })).toBeInTheDocument()
  })

  it('shows empty state when no wipe commands', () => {
    mockStore.wipeCommands = []
    render(<WipeCommands />)
    expect(screen.getByText(/no pending wipe commands/i)).toBeInTheDocument()
  })

  it('shows the Admin CLI instruction instead of a browser-side issue form', () => {
    render(<WipeCommands />)
    expect(screen.getByText(/admin-cli -- wipe issue/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /refresh/i })).toBeInTheDocument()
  })

  it('renders wipe command rows when commands exist', () => {
    mockStore.wipeCommands = [
      { id: 'w1', targetDid: 'did:key:z6Mk1', targetApp: 'customer', reason: 'device_lost', nonce: 'n1', issuedAt: Date.now(), expiresAt: Date.now() + 86400, status: 'pending' },
    ]
    render(<WipeCommands />)
    expect(screen.getByText(/did:key:z6Mk1/i)).toBeInTheDocument()
    expect(screen.getByText(/pending/i)).toBeInTheDocument()
  })
})