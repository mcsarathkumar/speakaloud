import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../../support/chrome-fake'
import { useSettings } from '../../../src/ui/hooks'
import type { Settings } from '../../../src/shared/settings'

const fake = installChromeFake()
const sync = () => (globalThis as unknown as { chrome: { storage: { sync: { set(i: object): Promise<void>; data: Record<string, unknown> } } } }).chrome.storage.sync

let root: HTMLElement
let update: (p: Partial<Settings>) => void
let setSpy: ReturnType<typeof vi.spyOn>

function Harness() {
  const [, u] = useSettings()
  update = u
  return null
}

/** Lets the async saveSettings (load, then set) and the initial loadSettings finish. */
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })
const stored = () => (sync().data.settings as Settings | undefined)?.speed
const unmount = () => act(() => { render(null, root) })

beforeEach(async () => {
  fake.reset()
  vi.useFakeTimers()
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
  setSpy = vi.spyOn(sync(), 'set')
  act(() => { render(<Harness />, root) })
  await settle()
})
afterEach(() => {
  act(() => { render(null, root) })
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useSettings speed debounce', () => {
  it('saves once, 150 ms after a change', async () => {
    act(() => update({ speed: 2 }))
    await act(async () => { await vi.advanceTimersByTimeAsync(149) })
    expect(setSpy).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    await settle()
    expect(setSpy).toHaveBeenCalledOnce()
    expect(stored()).toBe(2)
  })

  it('several quick changes save once, with the last value', async () => {
    act(() => update({ speed: 1.2 }))
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    act(() => update({ speed: 1.7 }))
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    act(() => update({ speed: 2.4 }))
    await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    await settle()
    expect(setSpy).toHaveBeenCalledOnce()
    expect(stored()).toBe(2.4)
  })

  it('a pending speed is saved when the page unmounts before the debounce fires', async () => {
    act(() => update({ speed: 2.5 }))
    unmount()
    await settle()
    expect(setSpy).toHaveBeenCalledOnce()
    expect(stored()).toBe(2.5)
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(setSpy).toHaveBeenCalledOnce()
  })

  it.each([
    ['pagehide', () => window.dispatchEvent(new Event('pagehide'))],
    ['visibilitychange to hidden', () => {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
    }],
  ])('a pending speed is saved on %s, and not saved again when the timer would fire', async (_name, hide) => {
    act(() => update({ speed: 0.8 }))
    act(() => hide())
    await settle()
    expect(setSpy).toHaveBeenCalledOnce()
    expect(stored()).toBe(0.8)
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(setSpy).toHaveBeenCalledOnce()
  })

  it('pagehide writes the pending speed synchronously, from the settings already loaded (no read first)', () => {
    act(() => update({ speed: 2 }))
    expect(setSpy).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('pagehide'))
    expect(setSpy).toHaveBeenCalledOnce() // in the same task: a closing popup gets no later turn
    expect(setSpy.mock.calls[0]![0]).toEqual({ settings: expect.objectContaining({ speed: 2, voice: 'default' }) })
  })

  it('a non-speed change is written synchronously too, keeping a pending speed', () => {
    act(() => update({ speed: 1.5 }))
    act(() => update({ voice: 'alba' }))
    expect(setSpy).toHaveBeenCalledOnce()
    expect(setSpy.mock.calls[0]![0]).toEqual({ settings: expect.objectContaining({ speed: 1.5, voice: 'alba' }) })
  })

  it('visibilitychange to visible does not flush', async () => {
    act(() => update({ speed: 1.3 }))
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    await settle()
    expect(setSpy).not.toHaveBeenCalled()
  })

  it('removes the same pagehide and visibilitychange listeners it added, on unmount', () => {
    unmount()
    const winAdd = vi.spyOn(window, 'addEventListener')
    const docAdd = vi.spyOn(document, 'addEventListener')
    const winRemove = vi.spyOn(window, 'removeEventListener')
    const docRemove = vi.spyOn(document, 'removeEventListener')
    act(() => { render(<Harness />, root) })
    const added = (spy: typeof winAdd, type: string) => spy.mock.calls.find((c) => c[0] === type)?.[1]
    const pagehide = added(winAdd, 'pagehide')
    const visibility = added(docAdd, 'visibilitychange')
    expect(pagehide).toBeTypeOf('function')
    expect(visibility).toBeTypeOf('function')
    unmount()
    expect(winRemove).toHaveBeenCalledWith('pagehide', pagehide)
    expect(docRemove).toHaveBeenCalledWith('visibilitychange', visibility)
  })
})
