import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SseMonitor } from './SseMonitor'

vi.mock('../store', () => ({
  useStore: vi.fn(),
}))

import { useStore } from '../store'

const mockStore = {
  events: [] as { id: string; type: string; timestamp: number; message: string }[],
  loadingEvents: false,
  error: null,
  setEvents: vi.fn(),
  addEvent: vi.fn(),
  setLoadingEvents: vi.fn(),
  setError: vi.fn(),
  clearError: vi.fn(),
}

describe('SseMonitor', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(useStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockStore)
  })

  it('renders page title', () => {
    render(<SseMonitor />)
    expect(screen.getByText(/live event monitor/i)).toBeInTheDocument()
  })

  it('shows empty state when no events', () => {
    mockStore.events = []
    render(<SseMonitor />)
    expect(screen.getByText(/no events yet/i)).toBeInTheDocument()
  })

  it('renders event rows when events exist', () => {
    mockStore.events = [
      { id: 'e1', type: 'strike.created', timestamp: Date.now(), message: 'Strike created for runner' },
    ]
    render(<SseMonitor />)
    expect(screen.getByText(/Strike created for runner/i)).toBeInTheDocument()
  })

  it('clears events when Clear viewed events clicked', () => {
    render(<SseMonitor />)
    fireEvent.click(screen.getByRole('button', { name: /clear viewed events/i }))
    expect(mockStore.setEvents).toHaveBeenCalledWith([])
  })
})