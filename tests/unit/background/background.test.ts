import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeEvent, installChromeFake } from '../../support/chrome-fake'
import { DEFAULT_SETTINGS, saveSettings } from '../../../src/shared/settings'
import type { SentenceItem } from '../../../src/shared/types'
import { CONTENT_SCRIPT } from '../../../src/background/tabs'

type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown

const fake = installChromeFake()
let listeners: Listener[]
let sent: { type: string; [k: string]: unknown }[]
let offscreenOpen: boolean
let createDocument: ReturnType<typeof vi.fn>
const documentSnapshot = { state: { status: 'playing', index: 1, total: 3, voice: 'v', speed: 1 }, items: [], sourceTabId: 8 }

/**
 * Opt-in model of a freshly created offscreen document (its PlaybackController starts idle with the default voice
 * and speed 1). Like the real one, it emits its events while handling a command, i.e. before the sender's
 * sendMessage resolves (which takes a macrotask, as real IPC does).
 */
interface FreshDoc {
  status: string; index: number; voice: string; speed: number; items: SentenceItem[]; sourceTabId: number | null
  strayIdleOnRestore?: boolean
}
let simulateDoc = false
let freshDoc: FreshDoc | null = null
async function freshDocHandle(m: { type: string; [k: string]: unknown }): Promise<unknown> {
  const d = freshDoc!
  const state = () => ({ status: d.status, index: d.index, total: d.items.length, voice: d.voice, speed: d.speed })
  const emit = (evt: object) => dispatch(evt)
  if (m.type === 'cmd/configure') {
    const changed = m.voice !== d.voice || m.speed !== d.speed
    d.voice = m.voice as string
    d.speed = m.speed as number
    if (changed) emit({ type: 'evt/state', state: state(), sourceTabId: d.sourceTabId })
  } else if (m.type === 'cmd/restore') {
    if (d.strayIdleOnRestore) emit({ type: 'evt/state', state: state(), sourceTabId: d.sourceTabId })
    else {
      d.items = m.items as SentenceItem[]
      d.sourceTabId = m.sourceTabId as number | null
      emit({ type: 'evt/doc', items: d.items, sourceTabId: d.sourceTabId })
      d.status = 'paused'
      d.index = m.index as number
      emit({ type: 'evt/state', state: state(), sourceTabId: d.sourceTabId })
    }
  }
  await new Promise((r) => setTimeout(r, 0))
  return m.type === 'cmd/get-snapshot' ? { state: state(), items: d.items, sourceTabId: d.sourceTabId } : undefined
}

const items: SentenceItem[] = [
  { id: 0, text: 'One.', paragraph: 0 },
  { id: 1, text: 'Two.', paragraph: 0 },
  { id: 2, text: 'Three.', paragraph: 1 },
]

beforeEach(async () => {
  fake.reset()
  simulateDoc = false
  listeners = []
  sent = []
  offscreenOpen = false
  freshDoc = null
  createDocument = vi.fn(async () => {
    await Promise.resolve()
    offscreenOpen = true
    if (simulateDoc) freshDoc = { status: 'idle', index: 0, voice: 'default', speed: 1, items: [], sourceTabId: null }
  })
  const c = globalThis.chrome as unknown as Record<string, unknown>
  c.runtime = {
    onMessage: { addListener: (l: Listener) => void listeners.push(l) },
    onInstalled: new FakeEvent(),
    onStartup: new FakeEvent(),
    onConnect: new FakeEvent(),
    sendMessage: vi.fn(async (m: { type: string }) => {
      sent.push(m)
      if (!offscreenOpen) throw new Error('Could not establish connection. Receiving end does not exist.')
      if (freshDoc) return freshDocHandle(m)
      return m.type === 'cmd/get-snapshot' ? documentSnapshot : undefined
    }),
    getContexts: vi.fn(async () => (offscreenOpen ? [{ contextType: 'OFFSCREEN_DOCUMENT' }] : [])),
    getURL: (p: string) => `chrome-extension://ext/${p}`,
  }
  c.offscreen = { createDocument }
  vi.resetModules()
  await import('../../../src/background/index')
})

/** The offscreen document, the only legitimate sender of evt/* to the worker. */
const OFFSCREEN_SENDER = { id: 'ext', url: 'chrome-extension://ext/src/offscreen/offscreen.html' }

function dispatch(msg: unknown, sender: object = OFFSCREEN_SENDER): { returned: unknown; response: Promise<unknown> } {
  let resolve!: (r: unknown) => void
  const response = new Promise((r) => (resolve = r))
  let returned: unknown
  for (const l of listeners) {
    const r = l(msg, sender, resolve)
    if (r !== undefined) returned = r
  }
  return { returned, response }
}

const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)) }
const snapshot = async () => (await chrome.storage.session.get('snapshot')).snapshot
const badge = () => (chrome as unknown as { action: { badgeText: string; title: string; calls: string[] } }).action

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
      { type: 'cmd/configure', baseUrl: 'http://localhost:9999', model: 'phonon', voice: 'alba', speed: 1.5, muted: false, pronunciations: [] },
      { type: 'cmd/read', items, sourceTabId: 7 },
    ])
  })

  it('restores a persisted snapshot into a newly created document before re-sending', async () => {
    await chrome.storage.session.set({ snapshot: { items, index: 2, sourceTabId: 5 } })
    dispatch({ type: 'cmd/resume' })
    await flush()
    expect(sent.map((m) => m.type)).toEqual(['cmd/restore', 'cmd/configure', 'cmd/resume'])
    expect(sent[0]).toEqual({ type: 'cmd/restore', items, index: 2, sourceTabId: 5 })
  })

  it('a new document is configured with muted from settings, after the restore', async () => {
    await saveSettings({ muted: true, voice: 'alba' })
    sent.length = 0 // drop the settings-change push (no document yet)
    await chrome.storage.session.set({ snapshot: { items, index: 1, sourceTabId: 5 } })
    dispatch({ type: 'cmd/resume' })
    await flush()
    expect(sent.map((m) => m.type)).toEqual(['cmd/restore', 'cmd/configure', 'cmd/resume'])
    expect(sent[1]).toEqual({ type: 'cmd/configure', baseUrl: DEFAULT_SETTINGS.baseUrl, model: 'phonon', voice: 'alba', speed: 1, muted: true, pronunciations: [] })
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

  it('cmd/stop without a document clears the persisted snapshot and reports idle (no command to a document)', async () => {
    await chrome.storage.session.set({ snapshot: { items, index: 1, sourceTabId: 5 } })
    dispatch({ type: 'cmd/stop' })
    await flush()
    expect(await snapshot()).toBeUndefined()
    expect(createDocument).not.toHaveBeenCalled()
    expect(sent).toEqual([
      { type: 'evt/state', state: { status: 'idle', index: 0, total: 0, voice: DEFAULT_SETTINGS.voice, speed: DEFAULT_SETTINGS.speed }, sourceTabId: 5 },
    ])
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
    expect(sent.map((m) => m.type)).toEqual(['cmd/restore', 'cmd/configure', 'cmd/read', 'cmd/stop'])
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
    expect(await snapshot()).toEqual({ items, index: 2, sourceTabId: 4, status: 'paused' })
    dispatch({ type: 'evt/state', state: state('idle', 0), sourceTabId: 4 })
    await flush()
    expect(await snapshot()).toBeUndefined()
  })

  it('the URL of the tab read (sourceUrl) is removed with the snapshot when the read ends (idle)', async () => {
    await chrome.storage.session.set({ sourceUrl: { tabId: 4, url: 'http://localhost/4' } })
    dispatch({ type: 'evt/doc', items, sourceTabId: 4 })
    dispatch({ type: 'evt/state', state: state('idle', 0), sourceTabId: 4 })
    await flush()
    expect(await chrome.storage.session.get(null)).toEqual({})
  })

  it('cmd/stop with no document removes the snapshot and sourceUrl', async () => {
    await chrome.storage.session.set({ snapshot: { items, index: 1, sourceTabId: 4 }, sourceUrl: { tabId: 4, url: 'http://localhost/4' } })
    dispatch({ type: 'cmd/stop' })
    await flush()
    expect(await chrome.storage.session.get(null)).toEqual({})
  })

  it('cmd/stop while the document is being created removes the snapshot and sourceUrl', async () => {
    await chrome.storage.session.set({ snapshot: { items, index: 1, sourceTabId: 4 }, sourceUrl: { tabId: 4, url: 'http://localhost/4' } })
    dispatch({ type: 'cmd/resume' })
    dispatch({ type: 'cmd/stop' })
    await flush()
    expect(await chrome.storage.session.get(null)).toEqual({})
  })

  it('ignores evt/state when no document was announced', async () => {
    dispatch({ type: 'evt/state', state: state('paused', 2), sourceTabId: 4 })
    await flush()
    expect(await snapshot()).toBeUndefined()
  })

  it('a rebuilt read (evt/doc then a state at the same index) ends with that index, not 0', async () => {
    dispatch({ type: 'evt/doc', items, sourceTabId: 4 })
    dispatch({ type: 'evt/state', state: state('paused', 2), sourceTabId: 4 })
    await flush()
    dispatch({ type: 'evt/doc', items, sourceTabId: 4 }) // cmd/read { paused: true, startIndex: 2 } of the viewer
    dispatch({ type: 'evt/state', state: state('paused', 2), sourceTabId: 4 })
    await flush()
    expect(await snapshot()).toEqual({ items, index: 2, sourceTabId: 4, status: 'paused' })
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
    expect(sent).toEqual([
      { type: 'cmd/configure', baseUrl: 'http://127.0.0.1:1234', model: 'phonon', voice: 'marius', speed: 2, muted: false, pronunciations: [] },
    ])
  })

  it('carries muted from settings in the settings push', async () => {
    offscreenOpen = true
    await saveSettings({ muted: true })
    await flush()
    expect(sent).toEqual([{ type: 'cmd/configure', baseUrl: DEFAULT_SETTINGS.baseUrl, model: 'phonon', voice: 'default', speed: 1, muted: true, pronunciations: [] }])
    sent.length = 0
    await saveSettings({ muted: false })
    await flush()
    expect(sent).toEqual([{ type: 'cmd/configure', baseUrl: DEFAULT_SETTINGS.baseUrl, model: 'phonon', voice: 'default', speed: 1, muted: false, pronunciations: [] }])
  })

  it('a change to settings the document does not use (theme, auto-speed, highlight) sends no configure', async () => {
    offscreenOpen = true
    await saveSettings({ muted: true })
    await flush()
    sent.length = 0
    await saveSettings({ theme: 'dark' })
    await saveSettings({ autoSpeed: true })
    await saveSettings({ highlight: false, followScroll: false })
    await flush()
    expect(sent).toEqual([])
    await saveSettings({ speed: 1.5 })
    await flush()
    expect(sent).toEqual([{ type: 'cmd/configure', baseUrl: DEFAULT_SETTINGS.baseUrl, model: 'phonon', voice: 'default', speed: 1.5, muted: true, pronunciations: [] }])
  })

  it('a change to autoPlay, clickToListen or cursorColor sends no configure (they are the viewer\'s)', async () => {
    offscreenOpen = true
    await saveSettings({ muted: true })
    await flush()
    sent.length = 0
    await saveSettings({ autoPlay: true })
    await saveSettings({ clickToListen: false })
    await saveSettings({ cursorColor: 'green' })
    await flush()
    expect(sent).toEqual([])
  })

  it('a failed send (no receiver) does not throw', async () => {
    await saveSettings({ voice: 'marius' })
    await flush()
    expect(sent).toHaveLength(1)
  })
})

describe('tab/read', () => {
  type TabMsg = { tabId: number; msg: { type: string; [k: string]: unknown } }
  let tabSent: TabMsg[]
  let extractReply: unknown
  let executeScript: ReturnType<typeof vi.fn>
  const errorState = (error: object) => ({
    type: 'evt/state',
    state: { status: 'error', index: 0, total: 0, voice: DEFAULT_SETTINGS.voice, speed: DEFAULT_SETTINGS.speed, error },
    sourceTabId: 7,
  })

  beforeEach(() => {
    tabSent = []
    extractReply = { items }
    const tabs = chrome.tabs as unknown as Record<string, unknown>
    tabs.sendMessage = vi.fn(async (tabId: number, msg: TabMsg['msg']) => {
      tabSent.push({ tabId, msg })
      if (msg.type === 'content/extract') return extractReply
      return undefined
    })
    executeScript = vi.fn(async () => [])
    ;(chrome.scripting as unknown as Record<string, unknown>).executeScript = executeScript
  })

  it('injects the content script, extracts and sends cmd/read for that tab (no response channel kept open)', async () => {
    const d = dispatch({ type: 'tab/read', tabId: 7, mode: 'page' })
    expect(d.returned).toBeUndefined()
    await flush()
    expect(executeScript).toHaveBeenCalledWith({ target: { tabId: 7 }, files: [CONTENT_SCRIPT] })
    expect(tabSent).toEqual([{ tabId: 7, msg: { type: 'content/extract', mode: 'page' } }])
    // No document yet: the worker creates it and delivers the read exactly once.
    expect(createDocument).toHaveBeenCalledTimes(1)
    expect(sent.map((m) => m.type)).toEqual(['cmd/configure', 'cmd/read'])
    expect(sent[1]).toEqual({ type: 'cmd/read', items, sourceTabId: 7 })
  })

  it('passes the selection mode to the content script', async () => {
    dispatch({ type: 'tab/read', tabId: 7, mode: 'selection' })
    await flush()
    expect(tabSent[0]!.msg).toEqual({ type: 'content/extract', mode: 'selection' })
  })

  it('delivers cmd/read once when the document already exists', async () => {
    offscreenOpen = true
    dispatch({ type: 'tab/read', tabId: 7, mode: 'page' })
    await flush()
    expect(createDocument).not.toHaveBeenCalled()
    expect(sent).toEqual([{ type: 'cmd/read', items, sourceTabId: 7 }])
  })

  it('broadcasts a no-text error when the page cannot be injected (e.g. chrome:// pages)', async () => {
    executeScript.mockRejectedValueOnce(new Error('Cannot access a chrome:// URL'))
    dispatch({ type: 'tab/read', tabId: 7, mode: 'page' })
    await flush()
    expect(sent).toEqual([errorState({ kind: 'no-text', message: 'This page cannot be read.' })])
    expect(tabSent).toEqual([])
    expect(createDocument).not.toHaveBeenCalled()
  })

  it('shows "This page cannot be read" on the toolbar badge, and a later successful read clears it', async () => {
    executeScript.mockRejectedValueOnce(new Error('Cannot access a chrome:// URL'))
    dispatch({ type: 'tab/read', tabId: 7, mode: 'page' })
    await flush()
    expect(badge().badgeText).toBe('!')
    expect(badge().title).toBe('openspeech_phonon: This page cannot be read.')
    offscreenOpen = true
    dispatch({ type: 'evt/state', state: { status: 'loading', index: 0, total: 3, voice: 'v', speed: 1 }, sourceTabId: 7 })
    await flush()
    expect(badge().badgeText).toBe('')
    expect(badge().title).toBe('openspeech_phonon')
  })

  it('broadcasts the same error when the content script does not answer', async () => {
    ;(chrome.tabs as unknown as { sendMessage: ReturnType<typeof vi.fn> }).sendMessage.mockRejectedValueOnce(
      new Error('Receiving end does not exist.'),
    )
    dispatch({ type: 'tab/read', tabId: 7, mode: 'page' })
    await flush()
    expect(sent).toEqual([errorState({ kind: 'no-text', message: 'This page cannot be read.' })])
  })

  it('broadcasts the extraction error with the current voice and speed and does not read', async () => {
    await saveSettings({ voice: 'alba', speed: 2 })
    sent.length = 0
    const error = { kind: 'no-text', message: 'Nothing to read on this page.' }
    extractReply = { items: [], error }
    dispatch({ type: 'tab/read', tabId: 7, mode: 'page' })
    await flush()
    expect(sent).toEqual([
      { type: 'evt/state', state: { status: 'error', index: 0, total: 0, voice: 'alba', speed: 2, error }, sourceTabId: 7 },
    ])
    expect(createDocument).not.toHaveBeenCalled()
  })

  it('tells the previous source tab to clear its highlight before reading another tab', async () => {
    offscreenOpen = true
    await chrome.storage.session.set({ snapshot: { items, index: 1, sourceTabId: 5 } })
    dispatch({ type: 'tab/read', tabId: 7, mode: 'page' })
    await flush()
    expect(tabSent).toContainEqual({
      tabId: 5,
      msg: {
        type: 'evt/state',
        state: { status: 'idle', index: 0, total: 0, voice: DEFAULT_SETTINGS.voice, speed: DEFAULT_SETTINGS.speed },
        sourceTabId: 5,
      },
    })
    expect(sent).toEqual([{ type: 'cmd/read', items, sourceTabId: 7 }])
  })

  it('does not clear the tab it is about to read, and swallows a failed clear', async () => {
    offscreenOpen = true
    await chrome.storage.session.set({ snapshot: { items, index: 1, sourceTabId: 7 } })
    dispatch({ type: 'tab/read', tabId: 7, mode: 'page' })
    await flush()
    expect(tabSent.filter((m) => m.msg.type === 'evt/state')).toEqual([])

    const tabs = chrome.tabs as unknown as { sendMessage: ReturnType<typeof vi.fn> }
    tabs.sendMessage.mockImplementation(async (tabId: number, msg: TabMsg['msg']) => {
      if (msg.type === 'evt/state') throw new Error('No tab with id: 5')
      return extractReply
    })
    sent.length = 0
    await chrome.storage.session.set({ snapshot: { items, index: 1, sourceTabId: 5 } })
    dispatch({ type: 'tab/read', tabId: 7, mode: 'page' })
    await flush()
    expect(sent).toEqual([{ type: 'cmd/read', items, sourceTabId: 7 }])
  })
})

describe('source tab lifecycle', () => {
  type TabEvent = { dispatch(...a: unknown[]): void }
  const tabs = () => chrome.tabs as unknown as { onRemoved: TabEvent; onUpdated: TabEvent }

  beforeEach(async () => {
    offscreenOpen = true
    await chrome.storage.session.set({ snapshot: { items, index: 1, sourceTabId: 5 } })
  })

  it('stops playback when the source tab is closed', async () => {
    tabs().onRemoved.dispatch(5, { windowId: 1, isWindowClosing: false })
    await flush()
    expect(sent).toEqual([{ type: 'cmd/stop' }])
  })

  it('ignores other tabs being closed', async () => {
    tabs().onRemoved.dispatch(6, { windowId: 1, isWindowClosing: false })
    await flush()
    expect(sent).toEqual([])
  })

  it('a stop with no document still clears the persisted snapshot', async () => {
    offscreenOpen = false
    tabs().onRemoved.dispatch(5, { windowId: 1, isWindowClosing: false })
    await flush()
    expect(await snapshot()).toBeUndefined()
    expect(createDocument).not.toHaveBeenCalled()
  })

  it('stops playback when the source tab navigates to another URL', async () => {
    tabs().onUpdated.dispatch(5, { status: 'loading', url: 'http://localhost/other.html' }, { id: 5 })
    await flush()
    expect(sent).toEqual([{ type: 'cmd/stop' }])
  })

  it('stops when the source tab starts loading and the URL is not visible to the extension', async () => {
    tabs().onUpdated.dispatch(5, { status: 'loading' }, { id: 5 })
    await flush()
    expect(sent).toEqual([{ type: 'cmd/stop' }])
  })

  it('ignores loading events of other tabs, completed loads and same-document hash changes', async () => {
    await chrome.storage.session.set({ sourceUrl: { tabId: 5, url: 'http://localhost/a.html' } })
    tabs().onUpdated.dispatch(6, { status: 'loading', url: 'http://localhost/x' }, { id: 6 })
    tabs().onUpdated.dispatch(5, { status: 'complete' }, { id: 5 })
    tabs().onUpdated.dispatch(5, { title: 'New title' }, { id: 5 })
    tabs().onUpdated.dispatch(5, { status: 'loading', url: 'http://localhost/a.html#section' }, { id: 5 })
    await flush()
    expect(sent).toEqual([])
  })

  it('remembers the URL of the tab it reads', async () => {
    const tabs2 = chrome.tabs as unknown as Record<string, unknown>
    tabs2.sendMessage = vi.fn(async () => ({ items }))
    dispatch({ type: 'tab/read', tabId: 9, mode: 'page' })
    await flush()
    expect((await chrome.storage.session.get('sourceUrl')).sourceUrl).toEqual({ tabId: 9, url: 'http://localhost/9' })
  })
})

describe('event relay to the source tab', () => {
  let tabSent: { tabId: number; msg: unknown }[]
  beforeEach(() => {
    tabSent = []
    ;(chrome.tabs as unknown as Record<string, unknown>).sendMessage = vi.fn(async (tabId: number, msg: unknown) => {
      tabSent.push({ tabId, msg })
      throw new Error('Receiving end does not exist.') // a tab without the content script must not break anything
    })
  })

  it('relays evt/state, evt/sentence and evt/doc to sourceTabId', async () => {
    const evts = [
      { type: 'evt/doc', items, sourceTabId: 4 },
      { type: 'evt/state', state: { status: 'playing', index: 1, total: 3, voice: 'v', speed: 1 }, sourceTabId: 4 },
      { type: 'evt/sentence', index: 1, sourceTabId: 4 },
    ]
    for (const e of evts) expect(dispatch(e).returned).toBeUndefined()
    await flush()
    expect(tabSent).toEqual(evts.map((msg) => ({ tabId: 4, msg })))
  })

  it('evt/timing from the offscreen document is relayed to the source tab only: not persisted or shown on the badge', async () => {
    const state = { status: 'error', index: 1, total: 3, voice: 'v', speed: 1, error: { kind: 'no-text', message: 'x' } }
    dispatch({ type: 'evt/state', state, sourceTabId: 4 })
    await flush()
    tabSent.length = 0
    const set = vi.spyOn(chrome.storage.session, 'set')
    const remove = vi.spyOn(chrome.storage.session, 'remove')
    const before = { text: badge().badgeText, title: badge().title, calls: badge().calls.length }
    const timing = { type: 'evt/timing', index: 2, duration: 2, position: 0.5, rate: 1, at: 1, playing: true, sourceTabId: 4 }
    expect(dispatch(timing).returned).toBeUndefined()
    await flush()
    expect(tabSent).toEqual([{ tabId: 4, msg: timing }])
    expect(set).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect({ text: badge().badgeText, title: badge().title, calls: badge().calls.length }).toEqual(before)
    set.mockRestore()
    remove.mockRestore()
  })

  it('does not relay events without a source tab', async () => {
    dispatch({ type: 'evt/sentence', index: 1, sourceTabId: null })
    await flush()
    expect(tabSent).toEqual([])
  })
})

describe('page/* from the content script', () => {
  const PAGE_SENDER = { id: 'ext', url: 'http://localhost/a', tab: { id: 7 } }
  let tabSent: { tabId: number; msg: { type: string } }[]
  let calls: string[]
  beforeEach(() => {
    tabSent = []
    calls = []
    ;(chrome.tabs as unknown as Record<string, unknown>).sendMessage = vi.fn(async (tabId: number, msg: { type: string }) => {
      tabSent.push({ tabId, msg })
      return msg.type === 'content/extract' ? { items } : undefined
    })
    ;(chrome.sidePanel as unknown as Record<string, unknown>).open = vi.fn(async (o: { tabId: number }) => void calls.push(`open:${o.tabId}`))
  })

  it('page/read extracts the sender tab\'s page and reads it from startIndex', async () => {
    expect(dispatch({ type: 'page/read', startIndex: 2 }, PAGE_SENDER).returned).toBeUndefined()
    await flush()
    expect(tabSent).toEqual([{ tabId: 7, msg: { type: 'content/extract', mode: 'page' } }])
    expect(sent.map((m) => m.type)).toEqual(['cmd/configure', 'cmd/read'])
    expect(sent[1]).toEqual({ type: 'cmd/read', items, sourceTabId: 7, startIndex: 2 })
  })

  it.each([undefined, -1, 1.5, 'x'])('page/read with startIndex %s reads from the start', async (startIndex) => {
    dispatch({ type: 'page/read', startIndex }, PAGE_SENDER)
    await flush()
    expect(sent.at(-1)).toStrictEqual({ type: 'cmd/read', items, sourceTabId: 7 })
  })

  it('page/open-panel opens the side panel for the sender tab, synchronously (it needs the user gesture)', () => {
    dispatch({ type: 'page/open-panel' }, PAGE_SENDER)
    expect(calls).toEqual(['open:7'])
  })

  it('a double page/read starts one read; once it is done the tab can ask again', async () => {
    dispatch({ type: 'page/read' }, PAGE_SENDER)
    dispatch({ type: 'page/read' }, PAGE_SENDER)
    await flush()
    expect(tabSent.filter((t) => t.msg.type === 'content/extract')).toHaveLength(1)
    expect(sent.filter((m) => m.type === 'cmd/read')).toHaveLength(1)
    dispatch({ type: 'page/read' }, PAGE_SENDER)
    await flush()
    expect(sent.filter((m) => m.type === 'cmd/read')).toHaveLength(2)
  })

  it('one tab being read for does not hold up another', async () => {
    dispatch({ type: 'page/read' }, PAGE_SENDER)
    dispatch({ type: 'page/read' }, { ...PAGE_SENDER, tab: { id: 9 } })
    await flush()
    expect(tabSent.filter((t) => t.msg.type === 'content/extract').map((t) => t.tabId)).toEqual([7, 9])
  })

  describe('a failed page/read', () => {
    const error = { kind: 'no-text', message: 'Nothing to read on this page.' }
    const stateMessages = () => tabSent.filter((t) => t.msg.type === 'evt/state')
    beforeEach(() => {
      ;(chrome.tabs as unknown as Record<string, unknown>).sendMessage = vi.fn(async (tabId: number, msg: { type: string }) => {
        tabSent.push({ tabId, msg })
        return msg.type === 'content/extract' ? { items: [], error } : undefined
      })
    })

    it('is told to the tab that asked, as well as to the UI pages', async () => {
      await chrome.storage.session.set({ snapshot: { items, index: 0, sourceTabId: 3 } })
      dispatch({ type: 'page/read' }, PAGE_SENDER)
      await flush()
      const evt = expect.objectContaining({ type: 'evt/state', sourceTabId: 7, state: expect.objectContaining({ status: 'error', total: 0, error }) })
      expect(stateMessages()).toEqual([{ tabId: 7, msg: evt }])
      expect(sent).toEqual([evt])
    })

    it('is not sent to the tab whose read is loaded (it would take its highlight)', async () => {
      await chrome.storage.session.set({ snapshot: { items, index: 0, sourceTabId: 7 } })
      dispatch({ type: 'page/read' }, PAGE_SENDER)
      await flush()
      expect(stateMessages()).toEqual([])
      expect(sent.map((m) => m.type)).toEqual(['evt/state'])
    })

    it('a failed tab/read (side panel, shortcut) is not sent to the tab', async () => {
      dispatch({ type: 'tab/read', tabId: 7, mode: 'page' })
      await flush()
      expect(stateMessages()).toEqual([])
    })
  })

  it.each(['page/read', 'page/open-panel'])('%s without sender.tab is ignored', async (type) => {
    dispatch({ type }, { id: 'ext', url: 'chrome-extension://ext/src/pages/sidepanel/index.html' })
    await flush()
    expect(calls).toEqual([])
    expect(tabSent).toEqual([])
    expect(sent).toEqual([])
  })
})

describe('tab/open-pdf', () => {
  let update: ReturnType<typeof vi.fn>
  const VIEWER = 'chrome-extension://ext/src/pages/pdf/viewer.html'
  beforeEach(() => {
    update = vi.fn(async () => ({}))
    const tabs = chrome.tabs as unknown as Record<string, unknown>
    tabs.update = update
    ;(chrome.runtime as unknown as Record<string, unknown>).getURL = (p: string) => `chrome-extension://ext/${p}`
  })
  const withUrl = (url: string | undefined) => {
    ;(chrome.tabs as unknown as Record<string, unknown>).get = vi.fn(async (id: number) => ({ id, url }))
  }

  it('navigates that tab to the viewer with the encoded source URL (no response channel kept open)', async () => {
    withUrl('http://localhost:3000/docs/a b.pdf?x=1')
    expect(dispatch({ type: 'tab/open-pdf', tabId: 3 }).returned).toBeUndefined()
    await flush()
    expect(update).toHaveBeenCalledWith(3, {
      url: `${VIEWER}?src=${encodeURIComponent('http://localhost:3000/docs/a b.pdf?x=1')}`,
    })
  })

  it('accepts file URLs', async () => {
    withUrl('file:///Users/me/a.pdf')
    dispatch({ type: 'tab/open-pdf', tabId: 3 })
    await flush()
    expect(update).toHaveBeenCalledWith(3, { url: `${VIEWER}?src=${encodeURIComponent('file:///Users/me/a.pdf')}` })
  })

  it('ignores tabs whose URL is unknown, not a web or file URL, or already the viewer', async () => {
    for (const url of [undefined, 'chrome://settings/', `${VIEWER}?src=x`, 'javascript:alert(1)']) {
      withUrl(url)
      dispatch({ type: 'tab/open-pdf', tabId: 3 })
      await flush()
    }
    dispatch({ type: 'tab/open-pdf', tabId: 'x' })
    await flush()
    expect(update).not.toHaveBeenCalled()
  })
})

describe('a new reading source clears the previous one', () => {
  it('sends the previous source tab an idle state when evt/doc names another tab', async () => {
    const tabSent: { tabId: number; msg: { type: string; state?: { status: string }; sourceTabId?: unknown } }[] = []
    ;(chrome.tabs as unknown as Record<string, unknown>).sendMessage = vi.fn(async (tabId: number, msg: never) => {
      tabSent.push({ tabId, msg })
    })
    await chrome.storage.session.set({ snapshot: { items, index: 1, sourceTabId: 4 } })
    dispatch({ type: 'evt/doc', items, sourceTabId: 9 }) // e.g. the PDF viewer tab sent cmd/read itself
    await flush()
    const toOld = tabSent.filter((t) => t.tabId === 4)
    expect(toOld).toEqual([
      { tabId: 4, msg: { type: 'evt/state', state: expect.objectContaining({ status: 'idle' }), sourceTabId: 4 } },
    ])
    expect(((await snapshot()) as { sourceTabId?: number } | undefined)?.sourceTabId).toBe(9)
  })

  it('does not clear when the same tab reads again', async () => {
    const sendMessage = vi.fn(async () => undefined)
    ;(chrome.tabs as unknown as Record<string, unknown>).sendMessage = sendMessage
    await chrome.storage.session.set({ snapshot: { items, index: 1, sourceTabId: 9 } })
    dispatch({ type: 'evt/doc', items, sourceTabId: 9 })
    await flush()
    expect(sendMessage.mock.calls.filter((c) => (c as unknown[])[0] === 9 && ((c as unknown[])[1] as { type: string }).type === 'evt/state')).toEqual([])
  })
})

describe('error badge', () => {
  const state = (status: string, error?: object) => ({ status, index: 1, total: 3, voice: 'v', speed: 1, ...(error ? { error } : {}) })

  it('an offscreen evt/state error sets the badge and title; the next playing state clears both', async () => {
    dispatch({ type: 'evt/state', state: state('error', { kind: 'origin-blocked', message: 'Ollama rejected the extension origin (HTTP 403).' }), sourceTabId: 7 })
    await flush()
    expect(badge().badgeText).toBe('!')
    expect(badge().title).toBe('openspeech_phonon: Ollama rejected the extension origin (HTTP 403).')
    dispatch({ type: 'evt/state', state: state('playing'), sourceTabId: 7 })
    await flush()
    expect(badge().badgeText).toBe('')
    expect(badge().title).toBe('openspeech_phonon')
  })

  it('does not touch the badge again for every sentence once it is clear', async () => {
    for (let i = 0; i < 3; i++) dispatch({ type: 'evt/state', state: state('playing'), sourceTabId: 7 })
    await flush()
    expect(badge().calls.filter((c) => c.startsWith('badge:')).length).toBeLessThanOrEqual(1)
  })

  it('ignores an error evt/state from a sender other than the offscreen document', async () => {
    dispatch({ type: 'evt/state', state: state('error', { kind: 'no-text', message: 'x' }), sourceTabId: 7 }, { id: 'ext', url: 'chrome-extension://ext/src/popup/index.html' })
    await flush()
    expect(badge().badgeText).toBe('')
  })
})

describe('playback events from senders other than the offscreen document', () => {
  const VIEWER_SENDER = { id: 'ext', url: 'chrome-extension://ext/src/pages/pdf/viewer.html?src=x', tab: { id: 9 } }
  const POPUP_SENDER = { id: 'ext', url: 'chrome-extension://ext/src/popup/index.html' }
  const CONTENT_SENDER = { id: 'ext', url: 'http://localhost/page', tab: { id: 4 } }
  const foreign = [
    { type: 'evt/state', state: { status: 'error', index: 0, total: 0, voice: 'v', speed: 1, error: { kind: 'no-text', message: 'x' } }, sourceTabId: 9 },
    { type: 'evt/doc', items: items.slice(0, 1), sourceTabId: 9 },
    { type: 'evt/sentence', index: 2, sourceTabId: 9 },
  ]
  let tabSent: { tabId: number; msg: unknown }[]
  beforeEach(() => {
    tabSent = []
    ;(chrome.tabs as unknown as Record<string, unknown>).sendMessage = vi.fn(async (tabId: number, msg: unknown) => {
      tabSent.push({ tabId, msg })
    })
  })

  it('neither persists nor relays evt/state, evt/doc or evt/sentence from a page, popup or content script', async () => {
    const before = { items, index: 2, sourceTabId: 4 }
    await chrome.storage.session.set({ snapshot: before })
    for (const sender of [VIEWER_SENDER, POPUP_SENDER, CONTENT_SENDER, {}]) {
      for (const e of foreign) expect(dispatch(e, sender).returned).toBeUndefined()
    }
    await flush()
    expect(await snapshot()).toEqual(before)
    expect(tabSent).toEqual([])
  })

  it('still persists and relays the same events from the offscreen document', async () => {
    await chrome.storage.session.set({ snapshot: { items, index: 2, sourceTabId: 9 } })
    dispatch(foreign[2]!, OFFSCREEN_SENDER)
    dispatch({ type: 'evt/state', state: { status: 'paused', index: 1, total: 3, voice: 'v', speed: 1 }, sourceTabId: 9 }, OFFSCREEN_SENDER)
    await flush()
    expect(tabSent.map((t) => t.tabId)).toEqual([9, 9])
    expect(await snapshot()).toEqual({ items, index: 1, sourceTabId: 9, status: 'paused' })
    dispatch(foreign[1]!, { ...OFFSCREEN_SENDER, url: OFFSCREEN_SENDER.url + '#x' })
    await flush()
    expect(await snapshot()).toEqual({ items: items.slice(0, 1), index: 0, sourceTabId: 9 })
  })
})

describe('restoring a paused read into a recreated document', () => {
  const stored = { items, index: 2, sourceTabId: 5 }
  beforeEach(() => { simulateDoc = true })

  async function closeAndResume(settings: { voice?: string; speed?: number }) {
    if (Object.keys(settings).length > 0) await saveSettings(settings)
    await chrome.storage.session.set({ snapshot: stored })
    sent.length = 0
    dispatch({ type: 'cmd/resume' }, { id: 'ext', url: 'chrome-extension://ext/src/popup/index.html' })
    await flush()
  }

  it.each<[string, { voice?: string; speed?: number }]>([
    ['a non-default voice and speed 2', { voice: 'alba', speed: 2 }],
    ['the default settings', {}],
  ])('with %s: restore goes first, the snapshot survives and the document is paused at the stored index', async (_n, settings) => {
    await closeAndResume(settings)
    expect(sent.map((m) => m.type)).toEqual(['cmd/restore', 'cmd/configure', 'cmd/resume'])
    expect(sent[0]).toEqual({ type: 'cmd/restore', ...stored })
    expect(sent[1]).toMatchObject({ voice: settings.voice ?? 'default', speed: settings.speed ?? 1 })
    expect(await snapshot()).toEqual({ ...stored, status: 'paused' })
    const d = dispatch({ type: 'cmd/get-snapshot' }, { id: 'ext', url: 'chrome-extension://ext/src/popup/index.html' })
    expect(await d.response).toMatchObject({ state: { status: 'paused', index: 2, total: 3 }, items, sourceTabId: 5 })
  })

  it('an idle state arriving during the restore window does not clear the snapshot', async () => {
    createDocument.mockImplementationOnce(async () => {
      offscreenOpen = true
      freshDoc = { status: 'idle', index: 0, voice: 'default', speed: 1, items: [], sourceTabId: null, strayIdleOnRestore: true }
    })
    await closeAndResume({})
    expect(await snapshot()).toEqual(stored)
  })

  it('a genuine idle (end of document) after the restore still clears the snapshot', async () => {
    await closeAndResume({ voice: 'alba', speed: 2 })
    expect(await snapshot()).toEqual({ ...stored, status: 'paused' })
    dispatch({ type: 'evt/state', state: { status: 'idle', index: 0, total: 3, voice: 'alba', speed: 2 }, sourceTabId: 5 })
    await flush()
    expect(await snapshot()).toBeUndefined()
  })

  it('cmd/stop after the restore still clears the snapshot (the document answers with idle)', async () => {
    await closeAndResume({ voice: 'alba', speed: 2 })
    dispatch({ type: 'cmd/stop' }, { id: 'ext', url: 'chrome-extension://ext/src/popup/index.html' })
    dispatch({ type: 'evt/state', state: { status: 'idle', index: 0, total: 3, voice: 'alba', speed: 2 }, sourceTabId: 5 })
    await flush()
    expect(await snapshot()).toBeUndefined()
    expect(createDocument).toHaveBeenCalledTimes(1)
  })
})
