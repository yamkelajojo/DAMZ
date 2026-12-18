import { describe, expect, it, vi } from 'vitest'
import { act, screen } from '@testing-library/react'

describe('dashboard entrypoint', () => {
  it('mounts the runner registry screen', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: [] }),
      }),
    )
    document.body.innerHTML = '<div id="root"></div>'

    await act(async () => {
      await import('./main')
    })

    expect(await screen.findByRole('heading', { name: 'Registered Runners' })).toBeInTheDocument()
  })
})
