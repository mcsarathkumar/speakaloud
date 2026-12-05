import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createContentHandler, mayShowByItself } from '../../src/content/handler'
import { createOverlay, type Overlay } from '../../src/content/overlay/host'
import type { ReaderDoc } from '../../src/text/extract'
import { installChromeFake } from '../support/chrome-fake'

/** Stands in for a user's event where a test needs one (jsdom's own are all untrusted). */
const real = vi.hoisted(() => ({ trust: false }))
vi.mock('../../src/content/overlay/is-trusted', () => ({ isTrusted: (e: Event) => real.trust || e.isTrusted }))

const html = readFileSync(resolve(process.cwd(), 'tests/fixtures/article.html'), 'utf8')

type Spies = { [K in keyof Overlay]: ReturnType<typeof vi.fn<Overlay[K]>> }
const spyOverlay = (): Spies => ({
  show: vi.fn<Overlay['show']>(), hide: vi.fn<Overlay['hide']>(), setRead: vi.fn<Overlay['setRead']>(),
  onEvent: vi.fn<Overlay['onEvent']>(), destroy: vi.fn<Overlay['destroy']>(), setPreview: vi.fn<Overlay['setPreview']>(),
})
let layer: Spies
let created: number
let handler: ReturnType<typeof createContentHandler>

const loadOptions = async () => ({})
/** The read last given to the layer. */
const readOf = () => layer.setRead.mock.calls.at(-1)![0] as ReaderDoc
const make = (opts: () => Promise<{ skipClutter?: boolean }> = loadOptions) =>
  createContentHandler({ doc: document, loadOptions: opts, createOverlay: () => { created++; return layer } })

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
  layer = spyOverlay()
  created = 0
  handler = make()
})

describe('content/show and content/hide', () => {
  it.each(['content/show', 'content/hide'])('%s: no reply, no error, the page untouched', async (type) => {
    const before = document.body.innerHTML
    const reply = vi.fn()
    expect(handler.handle({ type }, reply)).toBeUndefined()
    await new Promise((r) => setTimeout(r, 0))
    expect(reply).not.toHaveBeenCalled()
    expect(document.body.innerHTML).toBe(before)
  })

  it('show mounts the layer (once) and shows it; hide hides it', async () => {
    await call({ type: 'content/show' })
    await call({ type: 'content/show' })
    expect(created).toBe(1)
    expect(layer.show).toHaveBeenCalledTimes(2)
    await call({ type: 'content/hide' })
    expect(layer.hide).toHaveBeenCalledTimes(1)
  })

  it('hide with no layer mounts none', async () => {
    await call({ type: 'content/hide' })
    expect(created).toBe(0)
  })
})

describe("Chrome's built-in PDF viewer (a PDF document)", () => {
  beforeEach(() => Object.defineProperty(document, 'contentType', { configurable: true, get: () => 'application/pdf' }))
  afterEach(() => { delete (document as { contentType?: string }).contentType })

  it('gets no layer from the toolbar button, a read or all-sites mode; a read is still answered', async () => {
    load('<html><body></body></html>') // what the viewer's tab holds: nothing to read
    handler = createContentHandler({
      doc: document, loadOptions, createOverlay: () => { created++; return layer }, mayAutoShow: async () => true,
    })
    await call({ type: 'content/show' })
    for (const mode of ['selection', 'page']) {
      expect((await call({ type: 'content/extract', mode })).reply).toMatchObject({ items: [], error: { kind: 'no-text' } })
    }
    await handler.autoShow()
    expect(created).toBe(0)
  })
})

describe('the page preview', () => {
  const build = () => layer.setPreview.mock.calls.at(-1)![0]

  it('content/show gives the layer a page extraction to preview, and starts nothing', async () => {
    await call({ type: 'content/show' })
    expect(layer.setPreview).toHaveBeenCalledTimes(1)
    expect(build()({})!.items[0]!.text).toBe('The Headline')
    expect(layer.setRead).not.toHaveBeenCalled()
    await call({ type: 'content/show' })
    expect(layer.setPreview).toHaveBeenCalledTimes(2) // the toolbar button again: a fresh one
  })

  it('the preview of a page with nothing to read is null', async () => {
    load('<nav>Menu</nav>')
    await call({ type: 'content/show' })
    expect(build()({})).toBeNull()
  })

  it('a read started without content/show gets one too, once', async () => {
    await call({ type: 'content/extract', mode: 'page' })
    await call({ type: 'content/extract', mode: 'page' })
    expect(layer.setPreview).toHaveBeenCalledTimes(1)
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

  it('mounts the layer and hands it each new read, ranges included', async () => {
    const { reply } = await call({ type: 'content/extract', mode: 'page' })
    expect(created).toBe(1)
    expect(layer.show).toHaveBeenCalled()
    expect(readOf().ranges).toHaveLength((reply as { items: unknown[] }).items.length)
    await call({ type: 'content/extract', mode: 'page' })
    expect(layer.setRead).toHaveBeenCalledTimes(2)
    expect(created).toBe(1)
  })
})

describe('extraction options and multi-range sentences', () => {
  const cited = '<html><body><p>A fact<sup class="reference">[1]</sup> here.</p></body></html>'
  const texts = (reply: unknown) => (reply as { items: { text: string }[] }).items.map((i) => i.text)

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

  it('gives the layer every range of a sentence', async () => {
    load(cited)
    await call({ type: 'content/extract', mode: 'page' })
    expect(readOf().ranges[0]!.map(String)).toEqual(['A fact', ' here.'])
  })
})

describe('playback events', () => {
  it.each([
    { type: 'evt/sentence', index: 1, sourceTabId: 1 },
    { type: 'evt/state', state: { status: 'idle', index: 0, total: 0, voice: 'v', speed: 1 }, sourceTabId: 1 },
    { type: 'evt/doc', items: [], sourceTabId: 1 },
    { type: 'evt/timing', index: 1, duration: 2, position: 0, rate: 1, at: 1, playing: true, sourceTabId: 1 },
  ])('$type goes to the layer', async (msg) => {
    await call({ type: 'content/extract', mode: 'page' })
    expect((await call(msg)).returned).toBeUndefined()
    expect(layer.onEvent.mock.calls).toEqual([[msg]])
  })

  it('events before the layer is mounted are ignored and mount none', async () => {
    await call({ type: 'evt/sentence', index: 0, sourceTabId: 1 })
    expect(created).toBe(0)
  })

  it('ignores commands, tab requests and unknown messages without keeping a channel open', async () => {
    await call({ type: 'content/show' })
    for (const msg of [{ type: 'cmd/get-snapshot' }, { type: 'tab/read', tabId: 1, mode: 'page' }, { type: 'page/read' }, { type: 1 }, null, 'x']) {
      expect((await call(msg)).returned).toBeUndefined()
    }
    expect(layer.onEvent).not.toHaveBeenCalled()
  })

  it('a layer that throws is contained, and extraction still answers', async () => {
    for (const f of [layer.show, layer.setRead, layer.onEvent]) f.mockImplementation(() => { throw new Error('boom') })
    const { reply } = await call({ type: 'content/extract', mode: 'page' })
    expect((reply as { items: unknown[] }).items.length).toBeGreaterThan(0)
    expect(() => handler.handle({ type: 'evt/sentence', index: 1, sourceTabId: 1 }, () => {})).not.toThrow()
  })
})

describe('a failed extraction keeps the current read', () => {
  it('a failing "Read selection" while the page read plays does not replace the layer\'s read', async () => {
    await call({ type: 'content/extract', mode: 'page' })
    document.getSelection()?.removeAllRanges()
    const { reply } = await call({ type: 'content/extract', mode: 'selection' })
    expect((reply as { error?: unknown }).error).toBeTruthy()
    expect(layer.setRead).toHaveBeenCalledTimes(1)
  })
})

describe('stale ranges', () => {
  it('a removed paragraph never makes the handler throw, with the real layer too', async () => {
    installChromeFake()
    const real = createOverlay({ win: window, send: () => {} })
    handler = createContentHandler({ doc: document, loadOptions, createOverlay: () => real })
    await call({ type: 'content/extract', mode: 'page' })
    for (const p of document.querySelectorAll('article p')) p.remove()
    for (let i = 0; i < 10; i++) {
      expect(() => handler.handle({ type: 'evt/sentence', index: i, sourceTabId: 1 }, () => {})).not.toThrow()
    }
    real.destroy()
  })
})

describe('showing by itself (all-sites mode)', () => {
  const words = (n: number) => `<html><body><article><p>${'word '.repeat(n - 1)}end.</p></article></body></html>`
  let allowed: boolean
  beforeEach(() => {
    allowed = true
    handler = createContentHandler({
      doc: document, loadOptions, createOverlay: () => { created++; return layer }, mayAutoShow: async () => allowed,
    })
  })

  it('shows the layer, with a preview, on a page of at least 150 words, and reads nothing', async () => {
    load(words(150))
    await handler.autoShow()
    expect(layer.show).toHaveBeenCalledTimes(1)
    expect(layer.setPreview).toHaveBeenCalledTimes(1)
    expect(layer.setRead).not.toHaveBeenCalled()
  })

  it('shows nothing on a shorter page, or one with nothing to read', async () => {
    for (const page of [words(149), '<nav>Menu</nav>']) {
      load(page)
      await handler.autoShow()
    }
    expect(created).toBe(0)
  })

  it('shows nothing unless allowed (flag on, top frame), or when that cannot be told', async () => {
    load(words(200))
    allowed = false
    await handler.autoShow()
    handler = createContentHandler({
      doc: document, loadOptions, createOverlay: () => { created++; return layer },
      mayAutoShow: async () => { throw new Error('Extension context invalidated.') },
    })
    await expect(handler.autoShow()).resolves.toBeUndefined()
    expect(created).toBe(0)
  })

  it('per-tab activation shows a short page regardless', async () => {
    load(words(5))
    await handler.autoShow()
    await call({ type: 'content/show' })
    expect(layer.show).toHaveBeenCalledTimes(1)
  })

  it('does not even copy a page Readability does not take for an article, however many words it has', async () => {
    load(`<html><body>${'<div><button>Open</button> Inbox row with a few words</div>'.repeat(60)}</body></html>`)
    const copy = vi.spyOn(document, 'cloneNode')
    const walk = vi.spyOn(document, 'createTreeWalker')
    await handler.autoShow()
    expect(copy).not.toHaveBeenCalled()
    expect(walk).not.toHaveBeenCalled()
    copy.mockRestore()
    walk.mockRestore()
    expect(created).toBe(0)
  })

  it('does not even extract a page with clearly too little text', async () => {
    load(`<html><body><p>${'a'.repeat(299)}</p></body></html>`)
    const walk = vi.spyOn(document, 'createTreeWalker')
    await handler.autoShow()
    expect(walk).not.toHaveBeenCalled()
    walk.mockRestore()
    expect(created).toBe(0)
  })

  it('the short-text bound lets through text without spaces, left to the word count', async () => {
    load(`<html><body><article><p>${'これは長い文章です。'.repeat(160)}</p></article></body></html>`)
    const walk = vi.spyOn(document, 'createTreeWalker')
    await handler.autoShow()
    expect(walk).toHaveBeenCalled()
    walk.mockRestore()
    expect(layer.show).toHaveBeenCalledTimes(1)
  })

  it('hands its extraction to the preview instead of extracting twice; later previews are fresh', async () => {
    load(words(200))
    await handler.autoShow()
    const build = layer.setPreview.mock.calls[0]![0]
    const walk = vi.spyOn(document, 'createTreeWalker')
    expect(build({ skipClutter: true })!.items.length).toBeGreaterThan(0)
    expect(walk).not.toHaveBeenCalled()
    build({ skipClutter: true })
    expect(walk).toHaveBeenCalled()
    walk.mockRestore()
  })

  it('extracts again when the preview wants other options than the check used', async () => {
    load(words(200))
    await handler.autoShow()
    const walk = vi.spyOn(document, 'createTreeWalker')
    layer.setPreview.mock.calls[0]![0]({ skipClutter: false })
    expect(walk).toHaveBeenCalled()
    walk.mockRestore()
  })

  it('a layer the user closed stays closed for this document; the toolbar button still shows it', async () => {
    load(words(200))
    let close = (): void => {}
    handler = createContentHandler({
      doc: document, loadOptions, mayAutoShow: async () => true,
      createOverlay: (onClose) => { close = onClose; return layer },
    })
    await handler.autoShow()
    close()
    await handler.autoShow() // a back/forward cache restore
    expect(layer.show).toHaveBeenCalledTimes(1)
    await call({ type: 'content/show' })
    expect(layer.show).toHaveBeenCalledTimes(2)
    await handler.autoShow()
    expect(layer.show).toHaveBeenCalledTimes(2)
  })

  it('may only show by itself in a top frame with the flag on', async () => {
    const top = {} as { top: unknown }
    top.top = top
    const frame = { top }
    const on = vi.fn(async () => true)
    expect(await mayShowByItself(top, on)).toBe(true)
    expect(await mayShowByItself(top, async () => false)).toBe(false)
    on.mockClear()
    expect(await mayShowByItself(frame, on)).toBe(false)
    expect(on).not.toHaveBeenCalled()
  })

  it('gives way to a message that arrived while it was deciding', async () => {
    load(words(200))
    const auto = handler.autoShow()
    await call({ type: 'content/hide' })
    await auto
    expect(created).toBe(0)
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
    delete (globalThis as Record<string, unknown>).__openspeechRetire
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

  it('after a reload the new script destroys the old layer and stops listening for its page, before making its own', async () => {
    const made: ReturnType<typeof spyOverlay>[] = []
    vi.doMock('../../src/content/overlay/host', () => ({
      createOverlay: () => {
        made.push(spyOverlay())
        return made.at(-1)!
      },
    }))
    const get = vi.fn(async () => ({}))
    const show = (c: ReturnType<typeof fakeChrome>) =>
      (c.runtime.onMessage.addListener.mock.calls[0]![0] as (m: unknown, s: unknown, r: () => void) => void)(
        { type: 'content/show' }, {}, () => {})
    const old = fakeChrome()
    vi.stubGlobal('chrome', { ...old, storage: { local: { get } } })
    await inject()
    show(old)
    expect(made).toHaveLength(1)
    old.runtime.id = undefined
    const fresh = fakeChrome()
    vi.stubGlobal('chrome', { ...fresh, storage: { local: { get } } })
    await inject()
    expect(made[0]!.destroy).toHaveBeenCalledTimes(1)
    get.mockClear()
    real.trust = true
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    await new Promise((r) => setTimeout(r, 0))
    real.trust = false
    // Only the live script asks (the dead ones of the tests before this one are of other module instances).
    expect(made[0]!.show).toHaveBeenCalledTimes(1)
    show(fresh)
    expect(made).toHaveLength(2)
    vi.doUnmock('../../src/content/overlay/host')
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

  it('asks whether to show by itself on injection and on a back/forward cache restore only', async () => {
    const get = vi.fn(async () => ({}))
    vi.stubGlobal('chrome', { ...fakeChrome(), storage: { local: { get } } })
    await inject()
    expect(get).toHaveBeenCalledWith('allSites')
    get.mockClear()
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }))
    await new Promise((r) => setTimeout(r, 0))
    expect(get).not.toHaveBeenCalled()
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })) // the page's own
    await new Promise((r) => setTimeout(r, 0))
    expect(get).not.toHaveBeenCalled()
    real.trust = true
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    await new Promise((r) => setTimeout(r, 0))
    expect(get).toHaveBeenCalled()
    real.trust = false
    vi.unstubAllGlobals()
  })
})
