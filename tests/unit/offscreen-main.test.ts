import { beforeAll, describe, expect, it, vi } from 'vitest'
import { FakeEvent } from '../support/chrome-fake'
import { makeWav } from '../support/mock-ollama'

type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown
type AudioState = { muted: boolean; playbackRate: number; state: { status: string; voice: string; speed: number } }

let listener: Listener
const ports: { name: string; onDisconnect: FakeEvent<() => void> }[] = []
let audio: HTMLAudioElement // the engine's element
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
      connect: vi.fn(({ name }: { name: string }) => {
        const port = { name, onDisconnect: new FakeEvent<() => void>() }
        ports.push(port)
        return port
      }),
    },
  })
  // jsdom implements no media playback and no object URLs; capture the element the engine creates.
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => {})
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  URL.createObjectURL = () => 'blob:fake'
  URL.revokeObjectURL = () => {}
  const create = vi.spyOn(document, 'createElement')
  await import('../../src/offscreen/main')
  audio = create.mock.results.map((r) => r.value as HTMLElement).find((el) => el instanceof HTMLAudioElement) as HTMLAudioElement
  create.mockRestore()
})

describe('the port the worker watches', () => {
  it('is opened on load, and reopened when the worker is stopped (the worker sees Chrome closing the document)', () => {
    expect(ports.map((p) => p.name)).toEqual(['offscreen'])
    vi.useFakeTimers({ now: Date.now() + 60_000 }) // long after the last connect: reconnects at once
    ports.at(-1)!.onDisconnect.dispatch()
    expect(ports.map((p) => p.name)).toEqual(['offscreen', 'offscreen'])
    vi.useRealTimers()
  })

  it('waits before reconnecting when the last connect was under a second ago (no spin)', () => {
    vi.useFakeTimers({ now: Date.now() + 120_000 })
    ports.at(-1)!.onDisconnect.dispatch()
    const count = ports.length
    for (let n = 1; n <= 3; n++) {
      vi.advanceTimersByTime(100)
      ports.at(-1)!.onDisconnect.dispatch() // dropped again at once
      expect(ports).toHaveLength(count + n - 1)
      vi.advanceTimersByTime(899)
      expect(ports).toHaveLength(count + n - 1)
      vi.advanceTimersByTime(1)
      expect(ports).toHaveLength(count + n)
    }
    vi.useRealTimers()
  })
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

describe('offscreen evt/timing', () => {
  const items = ['One.', 'Two.', 'Three.', 'Four.'].map((text, id) => ({ id, text, paragraph: id }))
  type Msg = { type: string; index?: number; sourceTabId?: number | null; speechEnd?: number; state?: { index: number } }
  const timings = () =>
    (chrome.runtime.sendMessage as unknown as { mock: { calls: [Msg][] } }).mock.calls.map((c) => c[0]).filter((m) => m.type === 'evt/timing')
  const wav = () => new Response(new Uint8Array(makeWav(200, 440, true)), { headers: { 'Content-Type': 'audio/wav' } })

  it('carries the index of the sentence whose audio is timed, and sourceTabId', async () => {
    // Only the sentence at the start index is synthesized: the next one stays loading.
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) =>
      String(init?.body).includes('Three.') ? Promise.resolve(wav()) : new Promise<Response>(() => {}))
    vi.mocked(chrome.runtime.sendMessage).mockClear()
    send({ type: 'cmd/read', items, sourceTabId: 7, startIndex: 2 })
    await vi.waitFor(() => expect(timings().some((t) => t.speechEnd !== undefined)).toBe(true))
    audio.dispatchEvent(new Event('playing'))
    for (const t of timings()) expect(t).toMatchObject({ type: 'evt/timing', index: 2, sourceTabId: 7 })
    expect(timings().at(-1)).toMatchObject({ position: 0, rate: expect.any(Number), at: expect.any(Number) })

    // The audio ends and the controller moves on while the next sentence is still being synthesized.
    audio.dispatchEvent(new Event('ended'))
    await vi.waitFor(() => expect(audioState().state).toMatchObject({ status: 'loading', index: 3 }))
    const count = timings().length
    audio.dispatchEvent(new Event('pause'))
    expect(timings()).toHaveLength(count)
    send({ type: 'cmd/stop' })
    fetchSpy.mockRestore()
  })

  it('a prefetched next sentence is timed under its own index', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => wav())
    send({ type: 'cmd/read', items, sourceTabId: 9 })
    await vi.waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    audio.dispatchEvent(new Event('playing'))
    expect(timings().at(-1)).toMatchObject({ index: 0, sourceTabId: 9 })
    vi.mocked(chrome.runtime.sendMessage).mockClear()
    audio.dispatchEvent(new Event('ended'))
    await vi.waitFor(() => expect(audioState().state).toMatchObject({ index: 1 }))
    audio.dispatchEvent(new Event('playing'))
    expect(timings().at(-1)).toMatchObject({ index: 1, sourceTabId: 9 })
    expect(timings().every((t) => t.index === 1)).toBe(true)
    send({ type: 'cmd/stop' })
    fetchSpy.mockRestore()
  })
})
