import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { PlatformSettings } from './PlatformSettings'

vi.mock('../store', () => ({
  useStore: vi.fn(),
}))

import { useStore } from '../store'

const mockStore = {
  settings: { feeAddress: '', minOrderZar: 'R50.00' },
  setSettings: vi.fn(),
  error: null,
  setError: vi.fn(),
  clearError: vi.fn(),
}

describe('PlatformSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(useStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockStore)
  })

  it('renders page title', () => {
    render(<PlatformSettings />)
    expect(screen.getByText(/platform settings/i)).toBeInTheDocument()
  })

  it('renders fee address input', () => {
    render(<PlatformSettings />)
    expect(screen.getByPlaceholderText(/84Wsptn/i)).toBeInTheDocument()
  })

  it('renders min order input', () => {
    render(<PlatformSettings />)
    expect(screen.getByPlaceholderText(/r50\.00/i)).toBeInTheDocument()
  })

  it('updates settings on input change', () => {
    render(<PlatformSettings />)
    const feeInput = screen.getByPlaceholderText(/84Wsptn/i)
    fireEvent.change(feeInput, { target: { value: '84WsptnNEW' } })
    expect(mockStore.setSettings).toHaveBeenCalledWith(
      expect.objectContaining({ feeAddress: '84WsptnNEW' })
    )
  })

  it('has save settings button', () => {
    render(<PlatformSettings />)
    expect(screen.getByRole('button', { name: /save settings/i })).toBeInTheDocument()
  })
})