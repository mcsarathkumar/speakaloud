import { beforeAll, describe, expect, it, vi } from 'vitest'

type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown
type AudioState = { muted: boolean; playbackRate: number; state: { status: string; voice: string; speed: number } }

let listener: Listener
const audioState = () =>
  (globalThis as unknown as { __openspeech: { audioState(): AudioState } }).__openspeech.audioState()
const send = (msg: object) => listener(msg, {}, () => {})
const configure = { type: 'cmd/configure', baseUrl: 'http://localhost:11434', voice: 'default', speed: 1 }

beforeAll(async () => {
  // The offscreen document only has chrome.runtime.
  vi.stubGlobal('chrome', {
    runtime: {
      onMessage: { addListener: (l: Listener) => void (listener = l) },
      sendMessage: vi.fn(async () => undefined),
    },
  })
  await import('../../src/offscreen/main')
})

describe('offscreen cmd/configure', () => {
  it('starts unmuted', () => {
    expect(audioState().muted).toBe(false)
  })

  it('applies muted when present and leaves it unchanged when absent', () => {
    send({ ...configure, muted: true })
    expect(audioState().muted).toBe(true)

    send({ ...configure, speed: 1.5 }) // an older worker's configure: no muted field
    expect(audioState().muted).toBe(true)
    expect(audioState().playbackRate).toBe(1.5)

    send({ ...configure, muted: false })
    expect(audioState().muted).toBe(false)

    send(configure)
    expect(audioState().muted).toBe(false)
  })

  it('ignores a non-boolean muted', () => {
    send({ ...configure, muted: true })
    send({ ...configure, muted: 'no' })
    expect(audioState().muted).toBe(true)
    send({ ...configure, muted: false })
  })

  it('muting does not change the playback state', () => {
    const before = audioState().state
    send({ ...configure, speed: before.speed, muted: true })
    expect(audioState().state).toEqual(before)
    send({ ...configure, speed: before.speed, muted: false })
  })
})

describe('offscreen cmd/read', () => {
  const items = ['One.', 'Two.', 'Three.', 'Four.'].map((text, id) => ({ id, text, paragraph: id }))
  const sentMessages = () => (chrome.runtime.sendMessage as unknown as { mock: { calls: [{ type: string }][] } }).mock.calls.map((c) => c[0])

  it('with paused: true loads the items paused at startIndex, synthesizes nothing and still emits evt/doc', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(() => {}))
    vi.mocked(chrome.runtime.sendMessage).mockClear()
    send({ type: 'cmd/read', items, sourceTabId: 7, startIndex: 2, paused: true })
    expect(audioState().state).toMatchObject({ status: 'paused', index: 2, total: 4 })
    expect(fetchSpy).not.toHaveBeenCalled()
    const msgs = sentMessages()
    expect(msgs[0]).toEqual({ type: 'evt/doc', items, sourceTabId: 7 })
    expect(msgs.filter((m) => m.type === 'evt/state').at(-1)).toMatchObject({ state: { status: 'paused', index: 2 }, sourceTabId: 7 })
    send({ type: 'cmd/stop' })
    fetchSpy.mockRestore()
  })

  it('without paused it plays from startIndex as before', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(() => {}))
    send({ type: 'cmd/read', items, sourceTabId: 7, startIndex: 1 })
    expect(audioState().state).toMatchObject({ status: 'loading', index: 1, total: 4 })
    expect(fetchSpy).toHaveBeenCalled()
    send({ type: 'cmd/stop' })
    fetchSpy.mockRestore()
  })

  it('paused: false plays too', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(() => {}))
    send({ type: 'cmd/read', items, sourceTabId: 7, paused: false })
    expect(audioState().state).toMatchObject({ status: 'loading', index: 0 })
    send({ type: 'cmd/stop' })
    fetchSpy.mockRestore()
  })
})

describe('offscreen cmd/read always reports the state it leaves (a rebuild with an unchanged position)', () => {
  const items = ['One.', 'Two.', 'Three.', 'Four.'].map((text, id) => ({ id, text, paragraph: id }))
  const states = () =>
    (chrome.runtime.sendMessage as unknown as { mock: { calls: [{ type: string; state?: { status: string; index: number } }][] } }).mock.calls
      .map((c) => c[0])
      .filter((m) => m.type === 'evt/state')

  it('a paused cmd/read with the same count and index still emits evt/state after evt/doc', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(() => {}))
    send({ type: 'cmd/read', items, sourceTabId: 7, startIndex: 2, paused: true })
    vi.mocked(chrome.runtime.sendMessage).mockClear()
    send({ type: 'cmd/read', items, sourceTabId: 7, startIndex: 2, paused: true })
    const msgs = (chrome.runtime.sendMessage as unknown as { mock: { calls: [{ type: string }][] } }).mock.calls.map((c) => c[0].type)
    expect(msgs).toEqual(['evt/doc', 'evt/state'])
    expect(states().at(-1)).toMatchObject({ state: { status: 'paused', index: 2, total: 4 }, sourceTabId: 7 })
    send({ type: 'cmd/stop' })
    fetchSpy.mockRestore()
  })

  it('a playing cmd/read with the same start index while loading still emits evt/state after evt/doc', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(() => {}))
    send({ type: 'cmd/read', items, sourceTabId: 7, startIndex: 1 })
    vi.mocked(chrome.runtime.sendMessage).mockClear()
    send({ type: 'cmd/read', items, sourceTabId: 7, startIndex: 1 })
    const msgs = (chrome.runtime.sendMessage as unknown as { mock: { calls: [{ type: string }][] } }).mock.calls.map((c) => c[0].type)
    expect(msgs[0]).toBe('evt/doc')
    expect(msgs).toContain('evt/state')
    expect(states().at(-1)).toMatchObject({ state: { status: 'loading', index: 1, total: 4 } })
    send({ type: 'cmd/stop' })
    fetchSpy.mockRestore()
  })
})
