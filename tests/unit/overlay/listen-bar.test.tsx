import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOverlay, type Overlay } from '../../../src/content/overlay/host'
import type { PlaybackEvent } from '../../../src/shared/messages'
import { saveSettings } from '../../../src/shared/settings'
import type { PlaybackState } from '../../../src/shared/types'
import { extractPage } from '../../../src/text/extract'
import { installChromeFake } from '../../support/chrome-fake'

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
