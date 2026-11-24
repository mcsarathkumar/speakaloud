import { describe, expect, it, vi } from 'vitest'
import { openReaderPanel } from '../../src/popup/panel-action'

describe('openReaderPanel', () => {
  it('calls sidePanel.open for the tab synchronously (inside the click gesture), then closes the popup', async () => {
    const order: string[] = []
    const open = vi.fn(async () => void order.push('opened'))
    const close = vi.fn(() => order.push('closed'))
    const p = openReaderPanel({ open, setOptions: vi.fn() }, 7, close)
    expect(open).toHaveBeenCalledWith({ tabId: 7 }) // before any await
    expect(await p).toBe('opened')
    expect(order).toEqual(['opened', 'closed'])
  })

  it('reports a failure and keeps the popup open when open rejects', async () => {
    const close = vi.fn()
    const r = await openReaderPanel({ open: vi.fn(async () => { throw new Error('no gesture') }), setOptions: vi.fn() }, 7, close)
    expect(r).toBe('failed')
    expect(close).not.toHaveBeenCalled()
  })

  it('without sidePanel.open: enables the panel for the tab and asks the user to open it from the side panel menu', async () => {
    const setOptions = vi.fn(async () => {})
    const close = vi.fn()
    expect(await openReaderPanel({ setOptions }, 7, close)).toBe('manual')
    expect(setOptions).toHaveBeenCalledWith({ tabId: 7, enabled: true })
    expect(close).not.toHaveBeenCalled()
  })

  it('without the sidePanel API at all: fails', async () => {
    expect(await openReaderPanel(undefined, 7, vi.fn())).toBe('failed')
  })
})
