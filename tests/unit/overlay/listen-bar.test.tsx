import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOverlay, type Overlay } from '../../../src/content/overlay/host'
import type { PlaybackEvent } from '../../../src/shared/messages'
import { saveSettings } from '../../../src/shared/settings'
import type { PlaybackState } from '../../../src/shared/types'
import { extractPage } from '../../../src/text/extract'
import { installChromeFake } from '../../support/chrome-fake'

// jsdom's events are all untrusted: here they stand for the user's (see trust.test.tsx).
vi.mock('../../../src/content/overlay/is-trusted', () => ({ isTrusted: () => true }))

const fake = installChromeFake()
let overlay: Overlay
let sent: unknown[]

const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ') + '.'
const PAGE = `<article><h1>Title</h1><p>${words(449)}</p></article>` // 450 words: 3 min at 1×
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms))
const state = (status: PlaybackState['status'], total = 2): PlaybackEvent =>
  ({ type: 'evt/state', state: { status, index: 0, total, voice: 'v', speed: 1 }, sourceTabId: 1 })
const bar = () => document.querySelector('openspeech-listen')
const button = () => bar()!.shadowRoot!.querySelector('button')!
const build = vi.fn(() => {
  const d = extractPage(document)
  return 'error' in d ? null : d
})

async function mount(markup = PAGE): Promise<void> {
  document.body.innerHTML = markup
  sent = []
  overlay = createOverlay({ win: window, send: (m) => void sent.push(m) })
  overlay.show()
  overlay.setPreview(build)
  await wait()
}

beforeEach(() => {
  fake.reset()
  build.mockClear()
  document.documentElement.querySelectorAll('openspeech-overlay, openspeech-listen').forEach((e) => e.remove())
})
afterEach(() => overlay.destroy())

describe('the listening bar', () => {
  it('has its own shadow host right after the title and reads nothing by itself', async () => {
    await mount()
    expect(bar()!.previousElementSibling).toBe(document.querySelector('h1'))
    expect(button().textContent).toBe('Listen · 3 min')
    expect(sent).toEqual([])
    expect(document.querySelectorAll('openspeech-listen')).toHaveLength(1)
  })

  it('follows the saved speed, and says at least 1 min', async () => {
    await mount()
    await saveSettings({ speed: 1.5 })
    await wait()
    expect(button().textContent).toBe('Listen · 2 min')
    overlay.destroy()
    await mount('<h1>Title</h1><p>Short.</p>')
    expect(button().textContent).toBe('Listen · 1 min')
  })

  it('goes after a title outside the article', async () => {
    await mount(`<header><h1>Title</h1></header><article><p>${words(20)}</p></article>`)
    expect(bar()!.previousElementSibling).toBe(document.querySelector('h1'))
  })

  it('goes after the link around a title, not inside it', async () => {
    await mount('<a href="#top"><h1>Title</h1></a><p>Body.</p>')
    expect(bar()!.previousElementSibling).toBe(document.querySelector('a'))
  })

  it.each([
    ['no h1', '<article><h2>Title</h2><p>Body.</p></article>'],
    ['an h1 that is not read', '<nav><h1>Site</h1></nav><p>Body.</p>'],
    ['nothing to read', '<nav>Only a menu.</nav>'],
  ])('none with %s', async (_n, markup) => {
    await mount(markup)
    expect(bar()).toBeNull()
  })

  it('click reads the page; the label follows the read, and pauses and resumes it', async () => {
    await mount()
    button().click()
    expect(sent).toEqual([{ type: 'page/read' }])
    overlay.onEvent(state('playing'))
    expect(button().textContent).toBe('Pause')
    button().click()
    overlay.onEvent(state('paused'))
    expect(button().textContent).toBe('Resume')
    button().click()
    expect(sent.slice(1)).toEqual([{ type: 'cmd/pause' }, { type: 'cmd/resume' }])
    overlay.onEvent(state('idle'))
    expect(button().textContent).toBe('Listen · 3 min')
  })

  it('leaves with the layer (hide, pagehide) and comes back with it', async () => {
    await mount()
    overlay.hide()
    expect(bar()).toBeNull()
    overlay.show()
    expect(bar()).not.toBeNull()
    window.dispatchEvent(new Event('pagehide'))
    expect(bar()).toBeNull()
  })

  it('replaces the stale bar of an earlier content script, and returns after the page removed it', async () => {
    await mount()
    const second = createOverlay({ win: window, send: () => {} })
    expect(bar()).toBeNull()
    second.destroy()
    overlay.onEvent(state('paused'))
    expect(bar()).not.toBeNull()
  })

  const beside = () => bar()!.previousElementSibling!.id

  it.each(['flex', 'inline-flex', 'grid', 'inline-grid'])('goes after a %s title row, not into it', async (display) => {
    await mount(`<div id="row" style="display: ${display}"><h1>Title</h1><button>Languages</button></div><p>Body.</p>`)
    expect(beside()).toBe('row')
  })

  it('climbs out of nested rows', async () => {
    await mount('<div id="outer" style="display: flex"><div style="display: grid"><h1>Title</h1></div><button>x</button></div><p>Body.</p>')
    expect(beside()).toBe('outer')
  })

  it('stops at <body>, whatever its display', async () => {
    document.body.style.display = 'flex'
    await mount('<h1 id="t">Title</h1><p>Body.</p>')
    expect(beside()).toBe('t')
    expect(bar()!.parentElement).toBe(document.body)
    document.body.style.display = ''
  })

  it.each([
    ['a flex column', 'display: flex; flex-direction: column'],
    ['a one-column grid', 'display: grid; grid-template-columns: 600px'],
  ])('stays under the title in %s, which is no title row (climbing would put it after the text)', async (_n, style) => {
    await mount(`<main style="${style}"><h1 id="t">Title</h1><p>Body.</p></main>`)
    expect(beside()).toBe('t')
  })

  it.each([
    ['a full-bleed grid', 'display: grid; grid-template-columns: 372px 520px 372px'],
    ['a one-column grid with named lines', 'display: grid; grid-template-columns: [s] 600px [e]'],
    ['a wrapping flex container', 'display: flex; flex-wrap: wrap'],
    ['a flex row', 'display: flex'],
  ])('never climbs out of %s that holds the body too: the bar would land below the article', async (_n, style) => {
    await mount(`<div id="wrap" style="${style}"><h1 id="t">Title</h1><p>First.</p><p>Last.</p></div>`)
    expect(beside()).toBe('t')
  })

  it('knows a one-column grid by its track, whatever its lines are named', async () => {
    await mount('<div style="display: grid; grid-template-columns: [full-start main-start] 600px [main-end]"><h1 id="t">Title</h1><span></span></div><p>Body.</p>')
    expect(beside()).toBe('t')
  })

  it('still climbs out of a title row that holds a read subtitle in the title\'s <hgroup>', async () => {
    await mount('<div id="row" style="display: flex"><hgroup><h1>Title</h1><p>A subtitle.</p></hgroup><button>x</button></div><p>Body.</p>')
    expect(beside()).toBe('row')
  })

  it('is not shown at all where the layout would put it below the start of the text', async () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top = this.localName === 'openspeech-listen' ? 900 : this.localName === 'p' ? 100 : 40
      return { top, bottom: top + 30, height: 30, left: 0, right: 600, width: 600 } as DOMRect
    })
    await mount('<p>Breadcrumb.</p><h1>Title</h1><p>Body.</p>')
    expect(bar()).toBeNull()
    vi.restoreAllMocks()
  })

  it('stays when only text above the title is higher than it', async () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top = this.id === 'crumb' ? 10 : this.localName === 'openspeech-listen' ? 90 : 140
      return { top, bottom: top + 30, height: 30, left: 0, right: 600, width: 600 } as DOMRect
    })
    await mount('<p id="crumb">Breadcrumb.</p><h1>Title</h1><p>Body.</p>')
    expect(bar()).not.toBeNull()
    vi.restoreAllMocks()
  })

  it('appears when content arrives after content/show, without any user action', async () => {
    vi.useFakeTimers()
    document.body.innerHTML = '<div id="app"></div>'
    sent = []
    overlay = createOverlay({ win: window, send: (m) => void sent.push(m) })
    overlay.show()
    overlay.setPreview(build)
    await vi.advanceTimersByTimeAsync(100)
    document.querySelector('#app')!.innerHTML = PAGE
    await vi.advanceTimersByTimeAsync(2000)
    expect(bar()).toBeNull()
    expect(build).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1500)
    expect(button().textContent).toBe('Listen · 3 min')
    vi.useRealTimers()
  })

  it('gives up retrying a page that stays empty, and the pointer can still bring it later', async () => {
    vi.useFakeTimers()
    document.body.innerHTML = '<div id="app"></div>'
    overlay = createOverlay({ win: window, send: () => {} })
    overlay.show()
    overlay.setPreview(build)
    await vi.advanceTimersByTimeAsync(120_000)
    const tries = build.mock.calls.length
    expect(tries).toBeGreaterThan(1)
    expect(tries).toBeLessThanOrEqual(6)
    document.querySelector('#app')!.innerHTML = PAGE
    document.querySelector('p')!.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(100)
    expect(button().textContent).toBe('Listen · 3 min')
    vi.useRealTimers()
  })

  it('stops retrying once the layer is hidden', async () => {
    vi.useFakeTimers()
    document.body.innerHTML = '<div></div>'
    overlay = createOverlay({ win: window, send: () => {} })
    overlay.show()
    overlay.setPreview(build)
    await vi.advanceTimersByTimeAsync(100)
    overlay.hide()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(build).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })

  it('takes the theme setting', async () => {
    await mount()
    await saveSettings({ theme: 'dark' })
    await wait()
    expect(bar()!.shadowRoot!.querySelector('.os-root')!.getAttribute('data-theme')).toBe('dark')
  })

  it('the preview is built once while its blocks stay, and again after skipClutter changes', async () => {
    await mount()
    overlay.onEvent(state('paused'))
    overlay.onEvent(state('idle'))
    expect(build).toHaveBeenCalledTimes(1)
    await saveSettings({ skipClutter: false })
    await wait()
    expect(build).toHaveBeenCalledTimes(2)
    expect(build.mock.calls.at(-1)).toEqual([{ skipClutter: false }])
  })
})
