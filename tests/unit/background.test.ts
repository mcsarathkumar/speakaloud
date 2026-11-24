import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import { DEFAULT_SETTINGS, saveSettings } from '../../src/shared/settings'
import type { SentenceItem } from '../../src/shared/types'

type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown

const fake = installChromeFake()
let listeners: Listener[]
let sent: { type: string; [k: string]: unknown }[]
let offscreenOpen: boolean
let createDocument: ReturnType<typeof vi.fn>
const documentSnapshot = { state: { status: 'playing', index: 1, total: 3, voice: 'v', speed: 1 }, items: [], sourceTabId: 8 }

const items: SentenceItem[] = [
  { id: 0, text: 'One.', paragraph: 0 },
  { id: 1, text: 'Two.', paragraph: 0 },
  { id: 2, text: 'Three.', paragraph: 1 },
]

beforeEach(async () => {
  fake.reset()
  listeners = []
  sent = []
  offscreenOpen = false
  createDocument = vi.fn(async () => {
    await Promise.resolve()
    offscreenOpen = true
  })
  const c = globalThis.chrome as unknown as Record<string, unknown>
  c.runtime = {
    onMessage: { addListener: (l: Listener) => void listeners.push(l) },
    sendMessage: vi.fn(async (m: { type: string }) => {
      sent.push(m)
      if (!offscreenOpen) throw new Error('Could not establish connection. Receiving end does not exist.')
      return m.type === 'cmd/get-snapshot' ? documentSnapshot : undefined
    }),
    getContexts: vi.fn(async () => (offscreenOpen ? [{ contextType: 'OFFSCREEN_DOCUMENT' }] : [])),
  }
  c.offscreen = { createDocument }
  vi.resetModules()
  await import('../../src/background/index')
})

function dispatch(msg: unknown): { returned: unknown; response: Promise<unknown> } {
  let resolve!: (r: unknown) => void
  const response = new Promise((r) => (resolve = r))
  let returned: unknown
  for (const l of listeners) {
    const r = l(msg, { id: 'ext' }, resolve)
    if (r !== undefined) returned = r
  }
  return { returned, response }
}

const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)) }
const snapshot = async () => (await chrome.storage.session.get('snapshot')).snapshot

describe('worker command routing', () => {
  it('creates the offscreen document for a cmd/* and re-sends configure then the command', async () => {
    await saveSettings({ baseUrl: 'http://localhost:9999', voice: 'alba', speed: 1.5 })
    sent.length = 0 // drop the settings-change push (no document yet)
    dispatch({ type: 'cmd/read', items, sourceTabId: 7 })
    await flush()
    expect(createDocument).toHaveBeenCalledTimes(1)
    const arg = createDocument.mock.calls[0]![0]
    expect(arg.reasons).toEqual(['AUDIO_PLAYBACK'])
    expect(arg.url).toBe('src/offscreen/offscreen.html')
    expect(typeof arg.justification).toBe('string')
    expect(sent).toEqual([
      { type: 'cmd/configure', baseUrl: 'http://localhost:9999', voice: 'alba', speed: 1.5 },
      { type: 'cmd/read', items, sourceTabId: 7 },
    ])
  })

  it('restores a persisted snapshot into a newly created document before re-sending', async () => {
    await chrome.storage.session.set({ snapshot: { items, index: 2, sourceTabId: 5 } })
    dispatch({ type: 'cmd/resume' })
    await flush()
    expect(sent.map((m) => m.type)).toEqual(['cmd/configure', 'cmd/restore', 'cmd/resume'])
    expect(sent[1]).toEqual({ type: 'cmd/restore', items, index: 2, sourceTabId: 5 })
  })

  it('does nothing extra when the document already exists (it handles the broadcast itself)', async () => {
    offscreenOpen = true
    dispatch({ type: 'cmd/next' })
    await flush()
    expect(createDocument).not.toHaveBeenCalled()
    expect(sent).toEqual([])
  })

  it('creates only one document for concurrent commands', async () => {
    dispatch({ type: 'cmd/next' })
    dispatch({ type: 'cmd/prev' })
    await flush()
    expect(createDocument).toHaveBeenCalledTimes(1)
    expect(sent.filter((m) => m.type === 'cmd/configure')).toHaveLength(1)
    // Both broadcasts happened before the document existed, so both are re-sent, in order.
    expect(sent.map((m) => m.type)).toEqual(['cmd/configure', 'cmd/next', 'cmd/prev'])
  })

  it.each(['cmd/stop', 'cmd/pause', 'cmd/get-snapshot'])('never creates a document for %s', async (type) => {
    dispatch({ type })
    await flush()
    expect(createDocument).not.toHaveBeenCalled()
    expect(sent).toEqual([])
  })

  it('cmd/stop without a document clears the persisted snapshot', async () => {
    await chrome.storage.session.set({ snapshot: { items, index: 1, sourceTabId: 5 } })
    dispatch({ type: 'cmd/stop' })
    await flush()
    expect(await snapshot()).toBeUndefined()
    expect(createDocument).not.toHaveBeenCalled()
    expect(sent).toEqual([])
  })

  it.each(['cmd/stop', 'cmd/pause'])('delivers %s that arrives while the document is being created', async (type) => {
    dispatch({ type: 'cmd/read', items, sourceTabId: 7 })
    dispatch({ type })
    await flush()
    expect(createDocument).toHaveBeenCalledTimes(1)
    expect(sent.map((m) => m.type)).toEqual(['cmd/configure', 'cmd/read', type])
  })

  it('a stop during creation leaves no persisted snapshot', async () => {
    // The fake has no offscreen document, so its `evt/state idle` never arrives; the worker's own
    // handling of the delivered stop must leave the snapshot cleared.
    await chrome.storage.session.set({ snapshot: { items, index: 1, sourceTabId: 5 } })
    dispatch({ type: 'cmd/read', items, sourceTabId: 7 })
    dispatch({ type: 'cmd/stop' })
    await flush()
    expect(sent.map((m) => m.type)).toEqual(['cmd/configure', 'cmd/restore', 'cmd/read', 'cmd/stop'])
    expect(await snapshot()).toBeUndefined()
  })
})

describe('cmd/get-snapshot fallback', () => {
  it('answers paused at the stored index when no document exists', async () => {
    await chrome.storage.session.set({ snapshot: { items, index: 2, sourceTabId: 5 } })
    const d = dispatch({ type: 'cmd/get-snapshot' })
    expect(d.returned).toBe(true)
    expect(await d.response).toEqual({
      state: { status: 'paused', index: 2, total: 3, voice: DEFAULT_SETTINGS.voice, speed: DEFAULT_SETTINGS.speed },
      items,
      sourceTabId: 5,
    })
  })

  it('answers idle with no items when nothing is persisted', async () => {
    const d = dispatch({ type: 'cmd/get-snapshot' })
    expect(await d.response).toEqual({
      state: { status: 'idle', index: 0, total: 0, voice: DEFAULT_SETTINGS.voice, speed: DEFAULT_SETTINGS.speed },
      items: [],
      sourceTabId: null,
    })
  })

  it('relays to the document when one exists, so the caller always gets the document state', async () => {
    offscreenOpen = true
    await chrome.storage.session.set({ snapshot: { items, index: 2, sourceTabId: 5 } })
    const d = dispatch({ type: 'cmd/get-snapshot' })
    expect(d.returned).toBe(true)
    expect(await d.response).toEqual(documentSnapshot)
    expect(createDocument).not.toHaveBeenCalled()
  })

  it('falls back to storage when the document does not answer the relay', async () => {
    offscreenOpen = true
    const runtime = chrome.runtime as unknown as { sendMessage: ReturnType<typeof vi.fn> }
    runtime.sendMessage.mockRejectedValueOnce(new Error('The message port closed before a response was received.'))
    await chrome.storage.session.set({ snapshot: { items, index: 2, sourceTabId: 5 } })
    const d = dispatch({ type: 'cmd/get-snapshot' })
    expect(await d.response).toMatchObject({ state: { status: 'paused', index: 2 }, sourceTabId: 5 })
  })
})

describe('snapshot persistence', () => {
  const state = (status: string, index: number) => ({
    status, index, total: 3, voice: 'v', speed: 1,
  })

  it('writes items on evt/doc, the index on evt/state and clears on idle', async () => {
    dispatch({ type: 'evt/doc', items, sourceTabId: 4 })
    dispatch({ type: 'evt/state', state: state('loading', 0), sourceTabId: 4 })
    dispatch({ type: 'evt/state', state: state('playing', 1), sourceTabId: 4 })
    dispatch({ type: 'evt/state', state: state('paused', 2), sourceTabId: 4 })
    await flush()
    expect(await snapshot()).toEqual({ items, index: 2, sourceTabId: 4 })
    dispatch({ type: 'evt/state', state: state('idle', 0), sourceTabId: 4 })
    await flush()
    expect(await snapshot()).toBeUndefined()
  })

  it('ignores evt/state when no document was announced', async () => {
    dispatch({ type: 'evt/state', state: state('paused', 2), sourceTabId: 4 })
    await flush()
    expect(await snapshot()).toBeUndefined()
  })

  it('a new evt/doc replaces the previous document', async () => {
    dispatch({ type: 'evt/doc', items, sourceTabId: 4 })
    dispatch({ type: 'evt/state', state: state('paused', 2), sourceTabId: 4 })
    dispatch({ type: 'evt/doc', items: items.slice(0, 1), sourceTabId: 9 })
    await flush()
    expect(await snapshot()).toEqual({ items: items.slice(0, 1), index: 0, sourceTabId: 9 })
  })
})

describe('settings push', () => {
  it('re-sends cmd/configure when settings change', async () => {
    offscreenOpen = true
    await saveSettings({ baseUrl: 'http://127.0.0.1:1234', voice: 'marius', speed: 2 })
    await flush()
    expect(sent).toEqual([{ type: 'cmd/configure', baseUrl: 'http://127.0.0.1:1234', voice: 'marius', speed: 2 }])
  })

  it('a failed send (no receiver) does not throw', async () => {
    await saveSettings({ voice: 'marius' })
    await flush()
    expect(sent).toHaveLength(1)
  })
})
