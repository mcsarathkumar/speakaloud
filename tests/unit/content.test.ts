import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createContentHandler, type HighlightLike } from '../../src/content/handler'
import { Highlighter } from '../../src/text/highlight'

const html = readFileSync(resolve(process.cwd(), 'tests/fixtures/article.html'), 'utf8')

let hl: { show: ReturnType<typeof vi.fn>; clear: ReturnType<typeof vi.fn> }
let handler: ReturnType<typeof createContentHandler>

const loadOptions = async () => ({})
const shown = (call: unknown) => (call as Range[]).map(String).join('')

function load(markup: string) {
  document.open()
  document.write(markup)
  document.close()
}

/** Runs one message through the handler; resolves with what it replied (or undefined) and what it returned. */
async function call(msg: unknown): Promise<{ returned: unknown; reply: unknown }> {
  let reply: unknown
  let done!: () => void
  const replied = new Promise<void>((r) => (done = r))
  const returned = handler.handle(msg, (r) => { reply = r; done() })
  if (returned === true) await replied
  return { returned, reply }
}

beforeEach(() => {
  load(html)
  hl = { show: vi.fn(), clear: vi.fn() }
  handler = createContentHandler({ doc: document, loadOptions, makeHighlighter: async () => hl as HighlightLike })
})

describe('content/show and content/hide', () => {
  it.each(['content/show', 'content/hide'])('%s is accepted: no reply, no error, the page untouched', async (type) => {
    const before = document.body.innerHTML
    const reply = vi.fn()
    expect(handler.handle({ type }, reply)).toBeUndefined()
    await new Promise((r) => setTimeout(r, 0))
    expect(reply).not.toHaveBeenCalled()
    expect(document.body.innerHTML).toBe(before)
  })
})

describe('content/extract', () => {
  it('answers asynchronously with the items only (no ranges, nothing else)', async () => {
    const { returned, reply } = await call({ type: 'content/extract', mode: 'page' })
    expect(returned).toBe(true)
    expect(Object.keys(reply as object)).toEqual(['items'])
    const r = reply as { items: { id: number; text: string; paragraph: number }[] }
    expect(r.items[0]).toEqual({ id: 0, text: 'The Headline', paragraph: 0 })
    expect(r.items.map((i) => i.text)).toContain('Third paragraph ends it.')
    // Structured-clone safe: plain data only.
    expect(JSON.parse(JSON.stringify(reply))).toEqual(reply)
  })

  it('answers a page with nothing to read with a no-text error', async () => {
    load('<html><body><nav><a href="#">Home</a> <a href="#">About</a></nav></body></html>')
    const { reply } = await call({ type: 'content/extract', mode: 'page' })
    expect(reply).toEqual({ items: [], error: { kind: 'no-text', message: 'Nothing to read on this page.' } })
  })

  it('answers an empty selection with a no-text error', async () => {
    document.getSelection()?.removeAllRanges()
    const { reply } = await call({ type: 'content/extract', mode: 'selection' })
    expect(reply).toEqual({ items: [], error: { kind: 'no-text', message: 'Select some text first.' } })
  })

  it('reads the selection in selection mode', async () => {
    const p = [...document.querySelectorAll('p')].find((e) => e.textContent === 'Third paragraph ends it.')!
    const range = document.createRange()
    range.selectNodeContents(p)
    document.getSelection()!.removeAllRanges()
    document.getSelection()!.addRange(range)
    const { reply } = await call({ type: 'content/extract', mode: 'selection' })
    expect((reply as { items: { text: string }[] }).items.map((i) => i.text)).toEqual(['Third paragraph ends it.'])
  })

  it('clears an earlier highlight when extracting again', async () => {
    await call({ type: 'content/extract', mode: 'page' })
    hl.clear.mockClear()
    await call({ type: 'content/extract', mode: 'page' })
    expect(hl.clear).toHaveBeenCalled()
  })
})

describe('extraction options and multi-range sentences', () => {
  const cited = '<html><body><p>A fact<sup class="reference">[1]</sup> here.</p></body></html>'
  const texts = (reply: unknown) => (reply as { items: { text: string }[] }).items.map((i) => i.text)
  const make = (opts: () => Promise<{ skipClutter?: boolean }>) =>
    createContentHandler({ doc: document, loadOptions: opts, makeHighlighter: async () => hl as HighlightLike })

  it('passes the loaded options to extraction', async () => {
    load(cited)
    handler = make(async () => ({ skipClutter: false }))
    expect(texts((await call({ type: 'content/extract', mode: 'page' })).reply)).toEqual(['A fact[1] here.'])
  })

  it('uses the defaults when the options cannot be loaded', async () => {
    load(cited)
    handler = make(async () => { throw new Error('no storage') })
    expect(texts((await call({ type: 'content/extract', mode: 'page' })).reply)).toEqual(['A fact here.'])
  })

  it('shows every range of a sentence', async () => {
    load(cited)
    await call({ type: 'content/extract', mode: 'page' })
    await call({ type: 'evt/sentence', index: 0, sourceTabId: 1 })
    expect((hl.show.mock.calls[0]![0] as Range[]).map(String)).toEqual(['A fact', ' here.'])
  })
})

describe('playback events', () => {
  beforeEach(async () => {
    await call({ type: 'content/extract', mode: 'page' })
  })

  it('evt/sentence shows the range of that sentence', async () => {
    expect((await call({ type: 'evt/sentence', index: 1, sourceTabId: 1 })).returned).toBeUndefined()
    expect(hl.show).toHaveBeenCalledTimes(1)
    expect(shown(hl.show.mock.calls[0]![0])).toBe('First paragraph is short.')
    await call({ type: 'evt/sentence', index: 3, sourceTabId: 1 })
    expect(shown(hl.show.mock.calls[1]![0])).toBe('It has a bold phrase inside the sentence that continues on.')
  })

  it.each(['idle', 'error'])('evt/state %s clears the highlight', async (status) => {
    await call({ type: 'evt/state', state: { status, index: 0, total: 0, voice: 'v', speed: 1 }, sourceTabId: 1 })
    expect(hl.clear).toHaveBeenCalledTimes(1)
  })

  it.each(['loading', 'playing', 'paused'])('evt/state %s leaves the highlight alone (it follows evt/sentence only)', async (status) => {
    await call({ type: 'evt/state', state: { status, index: 4, total: 8, voice: 'v', speed: 1 }, sourceTabId: 1 })
    expect(hl.clear).not.toHaveBeenCalled()
    expect(hl.show).not.toHaveBeenCalled()
  })

  it('ignores evt/timing', async () => {
    const msg = { type: 'evt/timing', index: 1, duration: 2, position: 0, rate: 1, at: 1, playing: true, sourceTabId: 1 }
    expect((await call(msg)).returned).toBeUndefined()
    expect(hl.show).not.toHaveBeenCalled()
    expect(hl.clear).not.toHaveBeenCalled()
  })

  it('an index with no range shows nothing and does not throw', async () => {
    await call({ type: 'evt/sentence', index: 99, sourceTabId: 1 })
    await call({ type: 'evt/sentence', index: -1, sourceTabId: 1 })
    expect(hl.show.mock.calls.every((c) => c[0] === undefined)).toBe(true)
  })

  it('ignores commands, tab requests and unknown messages without keeping a channel open', async () => {
    for (const msg of [{ type: 'cmd/get-snapshot' }, { type: 'tab/read', tabId: 1, mode: 'page' }, { type: 1 }, null, 'x']) {
      expect((await call(msg)).returned).toBeUndefined()
    }
    expect(hl.show).not.toHaveBeenCalled()
  })
})

describe('a failed extraction keeps the current read', () => {
  it('a failing "Read selection" while the page read plays keeps its items, ranges and highlight', async () => {
    await call({ type: 'content/extract', mode: 'page' })
    hl.clear.mockClear()
    document.getSelection()?.removeAllRanges()
    const { reply } = await call({ type: 'content/extract', mode: 'selection' })
    expect((reply as { error?: unknown }).error).toBeTruthy()
    expect(hl.clear).not.toHaveBeenCalled()
    await call({ type: 'evt/sentence', index: 1, sourceTabId: 1 })
    expect(shown(hl.show.mock.calls.at(-1)![0])).toBe('First paragraph is short.')
  })
})

describe('content script install (src/content/index.ts)', () => {
  type FakeRuntime = { id?: string; onMessage: { addListener: ReturnType<typeof vi.fn> } }
  const fakeChrome = (): { runtime: FakeRuntime } => ({ runtime: { id: 'ext', onMessage: { addListener: vi.fn() } } })
  const inject = async () => {
    vi.resetModules()
    await import('../../src/content/index')
  }

  beforeEach(() => {
    delete (globalThis as Record<string, unknown>).__openspeechContent
  })

  it('a second injection into a live page installs no second listener', async () => {
    const c = fakeChrome()
    vi.stubGlobal('chrome', c)
    await inject()
    await inject()
    expect(c.runtime.onMessage.addListener).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })

  it('after an extension reload or update (old runtime invalidated) a new injection installs a fresh listener', async () => {
    const old = fakeChrome()
    vi.stubGlobal('chrome', old)
    await inject()
    old.runtime.id = undefined // what Chrome does to the old context's runtime once the extension reloads
    const fresh = fakeChrome()
    vi.stubGlobal('chrome', fresh)
    await inject()
    expect(fresh.runtime.onMessage.addListener).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })

  it('treats a runtime whose id getter throws as dead', async () => {
    const old = fakeChrome()
    vi.stubGlobal('chrome', old)
    await inject()
    Object.defineProperty(old.runtime, 'id', { get: () => { throw new Error('Extension context invalidated.') } })
    const fresh = fakeChrome()
    vi.stubGlobal('chrome', fresh)
    await inject()
    expect(fresh.runtime.onMessage.addListener).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })
})

describe('stale ranges', () => {
  it('a removed paragraph never makes the handler throw, with the real highlighter too', async () => {
    handler = createContentHandler({ doc: document, loadOptions, makeHighlighter: async () => new Highlighter(window) })
    await call({ type: 'content/extract', mode: 'page' })
    for (const p of document.querySelectorAll('article p')) p.remove()
    for (let i = 0; i < 10; i++) {
      expect(() => handler.handle({ type: 'evt/sentence', index: i, sourceTabId: 1 }, () => {})).not.toThrow()
    }
  })

  it('a highlighter that throws is contained', async () => {
    hl.show.mockImplementation(() => { throw new Error('boom') })
    hl.clear.mockImplementation(() => { throw new Error('boom') })
    await call({ type: 'content/extract', mode: 'page' })
    expect(() => handler.handle({ type: 'evt/sentence', index: 1, sourceTabId: 1 }, () => {})).not.toThrow()
    expect(() =>
      handler.handle({ type: 'evt/state', state: { status: 'idle', index: 0, total: 0, voice: 'v', speed: 1 }, sourceTabId: 1 }, () => {}),
    ).not.toThrow()
  })

  it('events before any extraction and with highlighting disabled are harmless', async () => {
    handler = createContentHandler({ doc: document, loadOptions, makeHighlighter: async () => null })
    expect(() => handler.handle({ type: 'evt/sentence', index: 0, sourceTabId: 1 }, () => {})).not.toThrow()
    await call({ type: 'content/extract', mode: 'page' })
    expect(() => handler.handle({ type: 'evt/sentence', index: 0, sourceTabId: 1 }, () => {})).not.toThrow()
  })
})
