// Chrome closes the AUDIO_PLAYBACK offscreen document after ~30 s without audible output, also mid-read (muted, or
// no audio device as in headless Chrome). The worker must then report the read's true state (paused at the stored
// sentence) and every playback command must still do what the user meant.
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { FakeEvent, installChromeFake } from '../../support/chrome-fake'
import { DEFAULT_SETTINGS } from '../../../src/shared/settings'
import type { SentenceItem } from '../../../src/shared/types'

type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown
type FakePort = { name: string; sender: object; onDisconnect: FakeEvent<() => void> }

const fake = installChromeFake()
let listeners: Listener[]
let onConnect: FakeEvent<(port: FakePort) => void>
let sent: { type: string; [k: string]: unknown }[]
let tabSent: { tabId: number; msg: unknown }[]
let offscreenOpen: boolean
let createDocument: ReturnType<typeof vi.fn>

const OFFSCREEN_SENDER = { id: 'ext', url: 'chrome-extension://ext/src/offscreen/offscreen.html' }
const items: SentenceItem[] = [
  { id: 0, text: 'One.', paragraph: 0 },
  { id: 1, text: 'Two.', paragraph: 0 },
  { id: 2, text: 'Three.', paragraph: 1 },
]
const { voice, speed } = DEFAULT_SETTINGS
const state = (status: string, index: number) => ({ status, index, total: 3, voice, speed })

beforeEach(async () => {
  fake.reset()
  listeners = []
  sent = []
  tabSent = []
  offscreenOpen = false
  onConnect = new FakeEvent()
  createDocument = vi.fn(async () => { offscreenOpen = true })
  const c = globalThis.chrome as unknown as Record<string, unknown>
  c.runtime = {
    onMessage: { addListener: (l: Listener) => void listeners.push(l) },
    onConnect,
    onInstalled: new FakeEvent(),
    onStartup: new FakeEvent(),
    sendMessage: vi.fn(async (m: { type: string }) => {
      sent.push(m)
      if (!offscreenOpen) throw new Error('Could not establish connection. Receiving end does not exist.')
      return undefined
    }),
    getContexts: vi.fn(async () => (offscreenOpen ? [{ contextType: 'OFFSCREEN_DOCUMENT' }] : [])),
    getURL: (p: string) => `chrome-extension://ext/${p}`,
  }
  c.offscreen = { createDocument }
  ;(chrome.tabs as unknown as Record<string, unknown>).sendMessage = vi.fn(async (tabId: number, msg: unknown) => {
    tabSent.push({ tabId, msg })
  })
  vi.resetModules()
  await import('../../../src/background/index')
})

function dispatch(msg: unknown, sender: object = OFFSCREEN_SENDER): void {
  for (const l of listeners) l(msg, sender, () => {})
}
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)) }
const snapshot = async () => (await chrome.storage.session.get('snapshot')).snapshot

/** A document that announced a read on tab 5 and reached `status` at sentence 1, then was closed by Chrome. */
async function readThenClose(status: string): Promise<FakePort> {
  offscreenOpen = true
  const port: FakePort = { name: 'offscreen', sender: OFFSCREEN_SENDER, onDisconnect: new FakeEvent() }
  onConnect.dispatch(port)
  dispatch({ type: 'evt/doc', items, sourceTabId: 5 })
  dispatch({ type: 'evt/state', state: state(status, 1), sourceTabId: 5 })
  await flush()
  offscreenOpen = false
  sent.length = 0
  tabSent.length = 0
  return port
}

describe('the stored read', () => {
  it('keeps the status of the last evt/state with its index', async () => {
    await readThenClose('playing')
    expect(await snapshot()).toEqual({ items, index: 1, sourceTabId: 5, status: 'playing' })
  })
})

describe('Chrome closes the document mid-read', () => {
  it.each(['playing', 'loading'])('while %s: every UI and the source tab get paused at the stored sentence', async (status) => {
    const port = await readThenClose(status)
    port.onDisconnect.dispatch()
    await flush()
    const evt = { type: 'evt/state', state: state('paused', 1), sourceTabId: 5 }
    expect(sent).toEqual([evt])
    expect(tabSent).toEqual([{ tabId: 5, msg: evt }])
    expect(await snapshot()).toMatchObject({ index: 1, status: 'paused' })
    expect(createDocument).not.toHaveBeenCalled()
  })

  it('reports nothing when the read was already paused, or has ended', async () => {
    const port = await readThenClose('paused')
    port.onDisconnect.dispatch()
    await flush()
    expect(sent).toEqual([])
    expect(tabSent).toEqual([])
  })

  it('reports nothing while a document is still open (a new one, or the port alone dropped)', async () => {
    const port = await readThenClose('playing')
    offscreenOpen = true
    port.onDisconnect.dispatch()
    await flush()
    expect(sent).toEqual([])
    expect(await snapshot()).toMatchObject({ status: 'playing' })
  })

  it('ignores ports from other senders or with other names', async () => {
    await readThenClose('playing')
    const other = { name: 'offscreen', sender: { id: 'ext', url: 'chrome-extension://ext/src/popup/popup.html' }, onDisconnect: new FakeEvent<() => void>() }
    const named = { name: 'something', sender: OFFSCREEN_SENDER, onDisconnect: new FakeEvent<() => void>() }
    onConnect.dispatch(other)
    onConnect.dispatch(named)
    other.onDisconnect.dispatch()
    named.onDisconnect.dispatch()
    await flush()
    expect(sent).toEqual([])
  })
})

const pausedEvt = { type: 'evt/state', state: state('paused', 1), sourceTabId: 5 }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('Chrome still lists the closing document when its port disconnects', () => {
  it('checks once more shortly after, and then reports the read paused', async () => {
    const port = await readThenClose('playing')
    offscreenOpen = true // still listed
    port.onDisconnect.dispatch()
    await flush()
    expect(sent).toEqual([])
    offscreenOpen = false
    await sleep(350)
    await flush()
    expect(sent).toEqual([pausedEvt])
    expect(tabSent).toEqual([{ tabId: 5, msg: pausedEvt }])
    expect(await snapshot()).toMatchObject({ index: 1, status: 'paused' })
  })

  it('checks only once more: a document listed both times is open', async () => {
    const port = await readThenClose('playing')
    offscreenOpen = true
    const contexts = vi.mocked(chrome.runtime.getContexts)
    contexts.mockClear()
    port.onDisconnect.dispatch()
    await sleep(700)
    await flush()
    expect(contexts).toHaveBeenCalledTimes(2)
    expect(sent).toEqual([])
    expect(await snapshot()).toMatchObject({ status: 'playing' })
  })
})

describe('a resume while the closure is being handled', () => {
  /** Runs `then` right after the stored read has been written as paused. */
  function afterPausedWrite(then: () => void): void {
    const set = chrome.storage.session.set.bind(chrome.storage.session)
    const spy = vi.spyOn(chrome.storage.session, 'set').mockImplementation(async (values: Record<string, unknown>) => {
      await set(values)
      if ((values.snapshot as { status?: string } | undefined)?.status === 'paused') then()
    })
    onTestFinished(() => spy.mockRestore())
  }
  const pausedSent = () => sent.filter((m) => m.type === 'evt/state' && (m.state as { status: string }).status === 'paused')

  it('reports no stale paused when a new document is open by then', async () => {
    const port = await readThenClose('playing')
    afterPausedWrite(() => { offscreenOpen = true })
    port.onDisconnect.dispatch()
    await flush()
    expect(pausedSent()).toEqual([])
    expect(tabSent).toEqual([])
  })

  it('reports no stale paused when a new document is being created by then', async () => {
    const port = await readThenClose('playing')
    createDocument.mockImplementation(() => new Promise(() => {})) // never finishes: only `creating` says so
    afterPausedWrite(() => dispatch({ type: 'cmd/resume' }, {}))
    port.onDisconnect.dispatch()
    await flush()
    expect(createDocument).toHaveBeenCalledTimes(1)
    expect(pausedSent()).toEqual([])
    expect(tabSent).toEqual([])
  })
})

describe('commands after the document was closed while the stored read is playing (closure not seen)', () => {
  it('Pause reports paused at the stored sentence and creates no document', async () => {
    await readThenClose('playing')
    dispatch({ type: 'cmd/pause' }, {})
    await flush()
    const evt = { type: 'evt/state', state: state('paused', 1), sourceTabId: 5 }
    expect(sent).toEqual([evt])
    expect(tabSent).toEqual([{ tabId: 5, msg: evt }])
    expect(createDocument).not.toHaveBeenCalled()
    expect(await snapshot()).toMatchObject({ index: 1, status: 'paused' })
  })

  it('Pause on a read already stored as paused sends nothing', async () => {
    await readThenClose('paused')
    dispatch({ type: 'cmd/pause' }, {})
    await flush()
    expect(sent).toEqual([])
  })

  it('Stop reports idle to every UI and the source tab, and drops the stored read', async () => {
    await readThenClose('playing')
    dispatch({ type: 'cmd/stop' }, {})
    await flush()
    const evt = { type: 'evt/state', state: { status: 'idle', index: 0, total: 0, voice, speed }, sourceTabId: 5 }
    expect(sent).toEqual([evt])
    expect(tabSent).toEqual([{ tabId: 5, msg: evt }])
    expect(await snapshot()).toBeUndefined()
    expect(createDocument).not.toHaveBeenCalled()
  })

  it('Stop with nothing stored sends nothing', async () => {
    dispatch({ type: 'cmd/stop' }, {})
    await flush()
    expect(sent).toEqual([])
    expect(tabSent).toEqual([])
  })

  it.each(['cmd/resume', 'cmd/next', 'cmd/prev', 'cmd/next-paragraph', 'cmd/prev-paragraph'])(
    '%s restores the document at the stored sentence first, then runs', async (type) => {
      await readThenClose('playing')
      dispatch({ type }, {})
      await flush()
      expect(createDocument).toHaveBeenCalledTimes(1)
      expect(sent.map((m) => m.type)).toEqual(['cmd/restore', 'cmd/configure', type])
      expect(sent[0]).toEqual({ type: 'cmd/restore', items, index: 1, sourceTabId: 5 })
    },
  )

  it('a seek (cmd/jump) restores first, then jumps', async () => {
    await readThenClose('playing')
    dispatch({ type: 'cmd/jump', index: 2 }, {})
    await flush()
    expect(sent.map((m) => m.type)).toEqual(['cmd/restore', 'cmd/configure', 'cmd/jump'])
  })

})
