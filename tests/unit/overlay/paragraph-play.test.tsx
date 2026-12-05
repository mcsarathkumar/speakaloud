import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOverlay, type Overlay } from '../../../src/content/overlay/host'
import type { PlaybackEvent } from '../../../src/shared/messages'
import { saveSettings } from '../../../src/shared/settings'
import type { PlaybackState } from '../../../src/shared/types'
import { extractPage, type ReaderDoc } from '../../../src/text/extract'
import { installChromeFake } from '../../support/chrome-fake'
import { at, lineTop, stubLayout } from '../../support/page-layout'

// jsdom's events are all untrusted: here they stand for the user's (see trust.test.tsx).
vi.mock('../../../src/content/overlay/is-trusted', () => ({ isTrusted: () => true }))

const fake = installChromeFake()
let overlay: Overlay
let sent: unknown[]

// Items: 0 title, 1 "Alpha beta.", 2 "Gamma delta.", 3 "Epsilon zeta."
const PAGE = '<h1>Title here</h1><p>Alpha beta. Gamma delta.</p><p>Epsilon zeta.</p><aside><p>Not read.</p></aside>'

const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms))
const state = (status: PlaybackState['status'], total = 4): PlaybackEvent =>
  ({ type: 'evt/state', state: { status, index: 0, total, voice: 'v', speed: 1 }, sourceTabId: 1 })
const para = (n: number) => document.querySelectorAll('p')[n]!
const root = () => document.querySelector('openspeech-overlay')!.shadowRoot!
const play = () => root().querySelector<HTMLButtonElement>('button[aria-label="Play from this paragraph"]')
const move = async (target: Element, p: { x: number; y: number }) => {
  target.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, composed: true, clientX: p.x, clientY: p.y }))
  await wait()
}
const build = () => {
  const d = extractPage(document)
  return 'error' in d ? null : d
}

async function mount(left?: number): Promise<void> {
  document.body.innerHTML = PAGE
  stubLayout(left)
  sent = []
  overlay = createOverlay({ win: window, send: (m) => void sent.push(m) })
  overlay.show()
  overlay.setPreview(build)
  await wait()
}

beforeEach(async () => {
  fake.reset()
  document.documentElement.querySelectorAll('openspeech-overlay, openspeech-listen').forEach((e) => e.remove())
  await mount()
})
afterEach(() => {
  overlay.destroy()
  vi.restoreAllMocks()
})

describe('paragraph play', () => {
  it('hovering a paragraph shows one button left of its first line', async () => {
    expect(play()).toBeNull()
    await move(para(1), at(2, 3))
    expect(root().querySelectorAll('button[aria-label="Play from this paragraph"]')).toHaveLength(1)
    // 28px, 6px left of the text, centred on the line.
    expect(play()!.style.left).toBe('66px')
    expect(play()!.style.top).toBe(`${lineTop(2) - 4}px`)
  })

  it('with no room left of the text it follows the end of the last line, covering none', async () => {
    overlay.destroy()
    await mount(10)
    await move(para(1), { x: 20, y: at(2, 0).y })
    expect(play()!.style.left).toBe(`${10 + 'Epsilon zeta.'.length * 5 + 6}px`)
    expect(play()!.style.top).toBe(`${lineTop(2) - 4}px`)
    // The pointer can still get there.
    await move(document.body, { x: 78, y: at(2, 0).y })
    expect(play()).not.toBeNull()
  })

  it('none when there is room on neither side: it never sits on text or leaves the viewport', async () => {
    overlay.destroy()
    await mount(10)
    Element.prototype.getBoundingClientRect = () => ({ left: 10, top: 0, right: 80, bottom: 900 }) as DOMRect
    await move(para(1), { x: 20, y: at(2, 0).y })
    expect(play()).toBeNull()
  })

  it('moves with its paragraph when the page shifted without a scroll or resize', async () => {
    await move(para(1), at(2, 3))
    stubLayout(200) // e.g. an image loaded above or beside
    await move(para(1), { x: 220, y: at(2, 0).y })
    expect(play()!.style.left).toBe('166px')
  })

  it('without a loaded read it reads the page from the paragraph\'s first sentence', async () => {
    await move(para(1), at(2, 3))
    play()!.click()
    expect(sent).toEqual([{ type: 'page/read', startIndex: 3 }])
  })

  it('the start index is of the page as it is at the click', async () => {
    await move(para(1), at(2, 3))
    document.querySelector('h1')!.insertAdjacentHTML('afterend', '<div>Late sentence.</div>')
    play()!.click()
    expect(sent).toEqual([{ type: 'page/read', startIndex: 4 }])
  })

  it.each(['playing', 'paused'] as const)('with a %s read it jumps within the read\'s items', async (status) => {
    // A read of another shape than the page preview: the second paragraph only.
    const all = build()!
    const only: ReaderDoc = { ...all, items: all.items.slice(3), ranges: all.ranges.slice(3), blocks: all.blocks.slice(3) }
    overlay.setRead(only)
    overlay.onEvent(state(status, 1))
    await move(para(0), at(1, 2))
    expect(play()).toBeNull() // not part of this read
    await move(para(1), at(2, 3))
    play()!.click()
    expect(sent).toEqual([{ type: 'cmd/jump', index: 0 }])
  })

  it('shows with clickToListen off', async () => {
    await saveSettings({ clickToListen: false })
    await move(para(1), at(2, 3))
    expect(play()).not.toBeNull()
  })

  it('none on text that is not read', async () => {
    await move(document.querySelector('aside p')!, at(3, 1))
    expect(play()).toBeNull()
  })

  it('goes when the pointer leaves the paragraph, not on the way to the button or on it', async () => {
    await move(para(1), at(2, 3))
    await move(document.body, { x: 80, y: at(2, 0).y }) // the gap between button and text
    expect(play()).not.toBeNull()
    await move(document.querySelector('openspeech-overlay')!, { x: 70, y: at(2, 0).y })
    expect(play()).not.toBeNull()
    await move(document.body, { x: 400, y: 600 })
    expect(play()).toBeNull()
  })

  it('goes when the pointer leaves the window, and with the layer', async () => {
    await move(para(1), at(2, 3))
    window.dispatchEvent(new MouseEvent('mouseout', { relatedTarget: null }))
    expect(play()).toBeNull()
    await move(para(1), at(2, 3))
    overlay.hide()
    overlay.show()
    expect(play()).toBeNull()
  })

  it('a preview whose blocks left the page is rebuilt on next use', async () => {
    await move(para(1), at(2, 3))
    document.body.innerHTML = PAGE // the page re-rendered: every block is new
    const later = Date.now() + 5000 // automatic rebuilds are spaced out
    vi.spyOn(Date, 'now').mockReturnValue(later)
    await move(para(1), at(2, 3))
    expect(play()).not.toBeNull()
    play()!.click()
    expect(sent).toEqual([{ type: 'page/read', startIndex: 3 }])
  })

  it('in a block with several paragraphs (<br>), plays the one at the pointer\'s height', async () => {
    overlay.destroy()
    await mount()
    document.body.innerHTML = '<p>First one.<br>Second one.</p>'
    Range.prototype.getClientRects = function () {
      const top = this.toString().startsWith('First') ? 100 : 130
      return [{ left: 100, top, right: 200, bottom: top + 20 }] as unknown as DOMRectList
    }
    overlay.setPreview(build)
    await move(para(0), { x: 120, y: 140 })
    play()!.click()
    expect(sent).toEqual([{ type: 'page/read', startIndex: 1 }])
  })
})
