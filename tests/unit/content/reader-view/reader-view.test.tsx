// The reader view: a full-viewport article inside our shadow root, wired to the same read as the page's own layer.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOverlay, type Overlay } from '../../../../src/content/host'
import { CLICK_DELAY_MS } from '../../../../src/highlight/sentence-pointer'
import type { PlaybackStatus } from '../../../../src/shared/types'
import { saveSettings } from '../../../../src/shared/settings'
import { extractPage, type ReaderDoc } from '../../../../src/text/extract'
import { installChromeFake } from '../../../support/chrome-fake'

// jsdom's events are all untrusted: `user.acting` stands for the user's.
const user = vi.hoisted(() => ({ acting: true }))
vi.mock('../../../../src/content/is-trusted', () => ({ isTrusted: () => user.acting }))

const fake = installChromeFake()
let overlay: Overlay
let sent: { type: string }[]
const WIDE = window.innerWidth

const PAGE = '<article><h1>Moth notes</h1><p>Alpha one. Alpha two.</p><h2>Habitat</h2>' +
  '<ul><li>First item.</li><li>Second item.</li></ul><ol><li>Numbered.</li></ol>' +
  '<blockquote><p>A quoted line.</p></blockquote><p>&lt;img src=x onerror=boom&gt; stays text.</p></article>'
// Items: 0 title, 1 Alpha one, 2 Alpha two, 3 Habitat, 4 First, 5 Second, 6 Numbered, 7 quoted, 8 the markup text

const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms))
const afterClick = () => wait(CLICK_DELAY_MS + 60)
const host = () => document.querySelector('openspeech-overlay')!
const root = () => host().shadowRoot!
const view = () => root().querySelector<HTMLElement>('.os-reader')
const rail = (label: string) => root().querySelector<HTMLButtonElement>(`.os-rail button[aria-label="${label}"]`)!
const readerButton = () => rail('Reader view')
const closeButton = () => root().querySelector<HTMLButtonElement>('button.os-reader__close')!
const sentences = () => [...view()!.querySelectorAll<HTMLElement>('.os-reader__sentence')]
const current = () => view()!.querySelector('[data-current]')
const bands = () => root().querySelectorAll('[data-os-band]')
const bar = () => document.querySelector('openspeech-listen')!.shadowRoot!.querySelector<HTMLElement>('.os-root')!
const state = (status: PlaybackStatus, total = 9) =>
  ({ type: 'evt/state', state: { status, index: 0, total, voice: 'v', speed: 1 }, sourceTabId: 1 }) as const
const doc = (): ReaderDoc => extractPage(document) as ReaderDoc

const open = async () => {
  readerButton().click()
  await wait()
}
const playing = async (index = 1) => {
  overlay.setRead(doc())
  overlay.onEvent(state('playing'))
  overlay.onEvent({ type: 'evt/sentence', index, sourceTabId: 1 })
  await wait()
}
const click = (el: Element, init: MouseEventInit = {}) =>
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, cancelable: true, detail: 1, button: 0, ...init }))
const key = (key: string, target: EventTarget = view()!, type = 'keydown') => {
  const e = new KeyboardEvent(type, { key, bubbles: true, composed: true, cancelable: true })
  target.dispatchEvent(e)
  return e
}

let scrolls: ScrollToOptions[]
let pageScrolls: unknown[]
const setScroll = (y: number) => Object.defineProperty(window, 'scrollY', { configurable: true, value: y })

beforeEach(async () => {
  user.acting = true
  fake.reset()
  document.documentElement.querySelectorAll('openspeech-overlay, openspeech-listen').forEach((e) => e.remove())
  document.documentElement.lang = 'en'
  document.title = 'Moth notes - Site'
  document.body.innerHTML = PAGE
  Range.prototype.getClientRects = () => [{ left: 100, top: 100, right: 200, bottom: 120 }] as unknown as DOMRectList
  scrolls = []
  pageScrolls = []
  Element.prototype.scrollBy = function (this: Element, o?: ScrollToOptions | number) { scrolls.push(o as ScrollToOptions) } as Element['scrollBy']
  Element.prototype.scrollIntoView = vi.fn() as unknown as Element['scrollIntoView']
  window.scrollBy = (() => {}) as typeof window.scrollBy
  window.scrollTo = ((o: unknown) => { pageScrolls.push(o) }) as typeof window.scrollTo
  setScroll(0)
  sent = []
  overlay = createOverlay({ win: window, send: (m) => void sent.push(m) })
  overlay.show()
  overlay.setPreview(() => doc())
  await wait()
})
afterEach(async () => {
  overlay.destroy()
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: WIDE })
})

describe('the reader view', () => {
  it('opens from the rail\'s pressed button and shows the article, one span per sentence', async () => {
    expect(readerButton().getAttribute('aria-pressed')).toBe('false')
    expect(view()).toBeNull()
    await open()
    expect(readerButton().getAttribute('aria-pressed')).toBe('true')
    const dialog = view()!
    expect([dialog.getAttribute('role'), dialog.getAttribute('aria-modal')]).toEqual(['dialog', 'true'])
    expect(sentences().map((s) => s.textContent)).toEqual(doc().items.map((i) => i.text))
    const article = dialog.querySelector('article')!
    expect(article.getAttribute('lang')).toBe('en')
    expect([...article.children].map((c) => c.localName)).toEqual(['h1', 'p', 'h2', 'ul', 'ol', 'blockquote', 'p'])
    expect(article.querySelector('p')!.textContent).toBe('Alpha one. Alpha two.')
    expect(article.querySelectorAll('ul > li')).toHaveLength(2)
    expect(article.querySelector('blockquote p')!.textContent).toBe('A quoted line.')
    expect(article.querySelector('img')).toBeNull() // page text is only ever text
    expect(sent).toEqual([])
  })

  it('keeps one item per source item, nests lists and keeps the page\'s numbering', async () => {
    document.body.innerHTML = '<article><h1>Lists</h1>' +
      '<ol start="3"><li><p>Two paragraphs, first.</p><p>Two paragraphs, second.</p></li>' +
      '<li>Line one<br>line two</li>' +
      '<li hidden>Not shown.</li>' +
      '<li>Parent text.<ul><li>Child one.</li><li>Child two.</li></ul>Parent again.</li>' +
      '<li value="10">Ten.</li><li>Eleven.</li></ol>' +
      '<ol reversed><li>Last but one.</li><li>Last.</li></ol></article>'
    overlay.setPreview(() => doc())
    await wait()
    await open()
    const [ol, reversed] = [...view()!.querySelectorAll('article > ol')]
    const items = [...ol!.querySelectorAll(':scope > li')]
    expect(items.map((li) => li.getAttribute('value'))).toEqual(['3', '4', '5', '10', '11'])
    expect([...items[0]!.querySelectorAll(':scope > p')].map((x) => x.textContent))
      .toEqual(['Two paragraphs, first.', 'Two paragraphs, second.'])
    expect([...items[1]!.querySelectorAll(':scope > p')].map((x) => x.textContent)).toEqual(['Line one', 'line two'])
    expect([...items[2]!.children].map((c) => c.localName)).toEqual(['p', 'ul', 'p'])
    expect([...items[2]!.querySelectorAll(':scope > ul > li')].map((x) => x.textContent)).toEqual(['Child one.', 'Child two.'])
    expect(items[3]!.textContent).toBe('Ten.')
    expect(items[3]!.querySelector('p')).toBeNull() // a single paragraph is the item's own text
    expect([...reversed!.children].map((li) => li.getAttribute('value'))).toEqual(['2', '1'])
    expect(sentences().map((x) => x.textContent)).toEqual(doc().items.map((i) => i.text))
  })

  it('titles a page whose read text has no h1 with the document title', async () => {
    document.body.innerHTML = '<p>Only a paragraph.</p>'
    overlay.setRead(doc())
    overlay.onEvent(state('playing', 1))
    await open()
    expect(view()!.querySelector('h1')!.textContent).toBe('Moth notes - Site')
  })

  it('says so when there is nothing to read', async () => {
    overlay.setPreview(() => null)
    await wait()
    await open()
    expect(view()!.textContent).toContain('Nothing to read on this page.')
  })

  it('closes with the button and with the rail\'s button', async () => {
    await open()
    closeButton().click()
    expect(view()).toBeNull()
    await open()
    readerButton().click()
    expect(view()).toBeNull()
    expect(readerButton().getAttribute('aria-pressed')).toBe('false')
  })

  it('goes with the layer', async () => {
    await open()
    rail('Close').click()
    expect(document.querySelector('openspeech-overlay')).toBeNull()
    overlay.show()
    await wait()
    expect(view()).toBeNull()
  })

  it('follows the theme setting', async () => {
    await saveSettings({ theme: 'dark' })
    await wait()
    await open()
    expect(view()!.closest('.os-root')!.getAttribute('data-theme')).toBe('dark')
  })

  it('is reachable from the folded rail of a narrow window, which folds again', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 420 })
    // The page's lines reach into the rail's strip.
    Range.prototype.getClientRects = () => [{ left: 8, top: 100, right: 410, bottom: 120 }] as unknown as DOMRectList
    window.dispatchEvent(new Event('resize'))
    await wait()
    const toggle = () => root().querySelector<HTMLButtonElement>('.os-rail-toggle')!
    toggle().click()
    await wait()
    await open()
    await wait()
    expect(view()).not.toBeNull()
    expect(toggle()).not.toBeNull()
    expect(root().querySelector('.os-rail')).toBeNull()
    key('Escape')
    await wait()
    expect(root().activeElement).toBe(toggle())
  })
})

describe('highlighting and following', () => {
  it('marks the sentence being read and its word, and moves with it', async () => {
    await playing(2)
    await open()
    expect(current()!.textContent).toBe('Alpha two.')
    overlay.onEvent({
      type: 'evt/timing', index: 2, duration: 4, position: 0, rate: 1, at: Date.now(), playing: false, sourceTabId: 1,
    })
    await wait()
    expect(view()!.querySelector('.os-reader__word')!.textContent).toBe('Alpha')
    expect(current()!.textContent).toBe('Alpha two.')
    overlay.onEvent({ type: 'evt/sentence', index: 3, sourceTabId: 1 })
    await wait()
    expect(current()!.textContent).toBe('Habitat')
    expect(view()!.querySelectorAll('[data-current]')).toHaveLength(1)
    expect(view()!.querySelector('.os-reader__word')).toBeNull()
  })

  it('draws nothing over the page meanwhile, hides the listening bar, and both come back', async () => {
    await playing()
    expect(bands().length).toBeGreaterThan(0)
    await open()
    expect(bands()).toHaveLength(0)
    expect(bar().style.visibility).toBe('hidden')
    overlay.onEvent({ type: 'evt/sentence', index: 2, sourceTabId: 1 })
    expect(bands()).toHaveLength(0)
    closeButton().click()
    expect(bands().length).toBeGreaterThan(0)
    expect(bar().style.visibility).toBe('')
  })

  it('highlight off marks nothing', async () => {
    await saveSettings({ highlight: false })
    await wait()
    await playing()
    await open()
    expect(current()).toBeNull()
  })

  it('scrolls itself, not the page, to a sentence outside its comfortable middle', async () => {
    const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top = this.hasAttribute('data-current') ? 900 : 0
      return { top, bottom: top + (this.hasAttribute('data-current') ? 30 : 600), height: 600, left: 0, right: 0, width: 0 } as DOMRect
    })
    const into = vi.fn()
    Element.prototype.scrollIntoView = into as unknown as Element['scrollIntoView']
    await playing()
    await open()
    scrolls.length = 0
    into.mockClear()
    overlay.onEvent({ type: 'evt/sentence', index: 2, sourceTabId: 1 })
    await wait()
    expect(scrolls.at(-1)!.top).toBe(900 + 15 - 300)
    expect(into).not.toHaveBeenCalled()
    expect(pageScrolls).toEqual([])
    rects.mockRestore()
  })

  it('leaves the user\'s scroll position alone until "scroll to listening"', async () => {
    let top = 100
    const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const y = this.hasAttribute('data-current') ? top : 0
      return { top: y, bottom: y + (this.hasAttribute('data-current') ? 30 : 600), height: 600, left: 0, right: 0, width: 0 } as DOMRect
    })
    await playing()
    await open()
    top = 5000
    view()!.dispatchEvent(new WheelEvent('wheel', { bubbles: true, composed: true }))
    view()!.dispatchEvent(new Event('scroll'))
    await wait()
    const chip = () => root().querySelector<HTMLButtonElement>('.rd-scroll-to')
    expect(chip()).not.toBeNull()
    scrolls.length = 0
    overlay.onEvent({ type: 'evt/sentence', index: 2, sourceTabId: 1 })
    await wait()
    expect(scrolls).toEqual([])
    user.acting = false
    chip()!.click()
    expect(scrolls).toEqual([])
    user.acting = true
    chip()!.click()
    await wait()
    expect(scrolls).toHaveLength(1)
    rects.mockRestore()
  })
})

describe('focus and following after the view\'s own actions', () => {
  /** The current sentence far below, and the user having scrolled. */
  const scrolledAway = async () => {
    const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const y = this.hasAttribute('data-current') ? 5000 : 0
      return { top: y, bottom: y + (this.hasAttribute('data-current') ? 30 : 600), height: 600, left: 0, right: 0, width: 0 } as DOMRect
    })
    await playing()
    await open()
    view()!.dispatchEvent(new WheelEvent('wheel', { bubbles: true, composed: true }))
    view()!.dispatchEvent(new Event('scroll'))
    await wait()
    expect(chip()).not.toBeNull()
    return rects
  }
  const chip = () => root().querySelector<HTMLButtonElement>('.rd-scroll-to')

  it('"scroll to listening" leaves the view focused, so that keys keep scrolling it', async () => {
    const rects = await scrolledAway()
    chip()!.focus()
    chip()!.click()
    await wait()
    expect(chip()).toBeNull()
    expect(root().activeElement).toBe(view())
    rects.mockRestore()
  })

  it('so does dismissing the error message', async () => {
    await open()
    overlay.onEvent({
      type: 'evt/state', sourceTabId: 1,
      state: { status: 'error', index: 0, total: 0, voice: 'v', speed: 1, error: { kind: 'no-text', message: 'Nope.' } },
    })
    const dismiss = root().querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')!
    dismiss.focus()
    dismiss.click()
    await wait()
    expect(root().activeElement).toBe(view())
  })

  it('a new read is followed again', async () => {
    const rects = await scrolledAway()
    overlay.setRead(doc())
    await wait()
    expect(chip()).toBeNull()
    scrolls.length = 0
    overlay.onEvent(state('playing'))
    overlay.onEvent({ type: 'evt/sentence', index: 2, sourceTabId: 1 })
    await wait()
    expect(scrolls).toHaveLength(1)
    rects.mockRestore()
  })
})

describe('clicking a sentence', () => {
  it('jumps while a read is loaded', async () => {
    await playing()
    await open()
    click(sentences()[4]!)
    await afterClick()
    expect(sent).toEqual([{ type: 'cmd/jump', index: 4 }])
  })

  it('reads the page from there when nothing is loaded', async () => {
    await open()
    click(sentences()[5]!)
    await afterClick()
    expect(sent).toEqual([{ type: 'page/read', startIndex: 5 }])
  })

  it('finds the sentence again when the page changed since the view was drawn', async () => {
    await open()
    document.querySelector('h1')!.insertAdjacentHTML('afterend', '<p>Breaking news.</p>')
    click(sentences()[5]!)
    await afterClick()
    expect(sent).toEqual([{ type: 'page/read', startIndex: 6 }])
  })

  it('draws the page as it now is when the clicked sentence is no longer there', async () => {
    await open()
    document.querySelectorAll('li')[1]!.textContent = 'Rewritten item.'
    click(sentences()[5]!)
    await afterClick()
    expect(sent).toEqual([])
    expect(sentences()[5]!.textContent).toBe('Rewritten item.')
  })

  it('does nothing for the page\'s synthetic clicks', async () => {
    await playing()
    await open()
    user.acting = false
    click(sentences()[4]!)
    sentences()[4]!.click()
    await afterClick()
    expect(sent).toEqual([])
  })

  it('does nothing for a double click, a modified click or with click-to-listen off', async () => {
    await playing()
    await open()
    click(sentences()[4]!)
    click(sentences()[4]!, { detail: 2 })
    click(sentences()[4]!, { metaKey: true })
    await afterClick()
    await saveSettings({ clickToListen: false })
    await wait()
    click(sentences()[4]!)
    await afterClick()
    expect(sent).toEqual([])
  })

  it('a click still waiting when the view closes is dropped', async () => {
    await playing()
    await open()
    click(sentences()[4]!)
    closeButton().click()
    await afterClick()
    expect(sent).toEqual([])
  })
})

describe('the page behind', () => {
  it('is returned to at the same scroll position', async () => {
    setScroll(640)
    await open()
    expect(pageScrolls).toEqual([])
    setScroll(900) // e.g. the page scrolled itself
    closeButton().click()
    expect(pageScrolls).toEqual([{ left: 0, top: 640, behavior: 'instant' }])
  })

  it('cannot be scrolled by wheel or touch while the view is open, and can again afterwards', async () => {
    await open()
    const wheel = (target: EventTarget, type = 'wheel') => {
      const e = new Event(type, { bubbles: true, composed: true, cancelable: true })
      target.dispatchEvent(e)
      return e.defaultPrevented
    }
    expect(wheel(document.body)).toBe(true)
    expect(wheel(document.body, 'touchmove')).toBe(true)
    expect(wheel(readerButton())).toBe(true)
    expect(wheel(sentences()[0]!)).toBe(false) // the view's own scroll
    closeButton().click()
    expect(wheel(document.body)).toBe(false)
    expect(wheel(document.body, 'touchmove')).toBe(false)
  })

  it('is not scrolled by keys on a rail button', async () => {
    await open()
    expect(key('PageDown', readerButton()).defaultPrevented).toBe(true)
    expect(key(' ', readerButton()).defaultPrevented).toBe(false) // presses the button
    expect(key('PageDown', view()!).defaultPrevented).toBe(false) // scrolls the view
  })

  const listened = () => {
    const add = vi.spyOn(window, 'addEventListener')
    return { types: () => add.mock.calls.map((c) => c[0]), restore: () => add.mockRestore() }
  }

  it('is free again if our host is removed from it while the view is open, and nothing of ours comes back', async () => {
    await open()
    const seen = vi.fn()
    document.addEventListener('keydown', seen)
    host().remove() // a reloaded extension's new script, which also removes the old listening bar
    document.querySelector('openspeech-listen')?.remove()
    const added = listened()
    const wheel = new Event('wheel', { bubbles: true, cancelable: true })
    document.body.dispatchEvent(wheel)
    expect(wheel.defaultPrevented).toBe(false)
    expect(key('PageDown', document.body).defaultPrevented).toBe(false)
    expect(seen).toHaveBeenCalledTimes(1)
    expect(pageScrolls).toEqual([])
    await wait()
    expect(document.querySelector('openspeech-listen')).toBeNull()
    expect(added.types()).toEqual([])
    added.restore()
    document.removeEventListener('keydown', seen)
  })

  it.each([['an event', () => overlay.onEvent(state('idle'))], ['show', () => overlay.show()]])(
    'a live layer whose host the page removed comes back without the view on %s', async (_name, bring) => {
      await open()
      host().remove()
      document.body.dispatchEvent(new Event('wheel', { bubbles: true, cancelable: true }))
      const added = listened()
      bring()
      await wait()
      expect(host()).not.toBeNull()
      expect(view()).toBeNull()
      expect(readerButton().getAttribute('aria-pressed')).toBe('false')
      expect(bar().style.visibility).toBe('')
      expect(added.types().filter((t) => t === 'pointermove')).toHaveLength(1)
      added.restore()
    })

  it('is not modified: no element, attribute or style, open or closed', async () => {
    const snapshot = () => [...document.querySelectorAll('html, head, body, body *')]
      .filter((e) => !e.localName.startsWith('openspeech-'))
      .map((e) => `${e.localName} ${[...e.attributes].map((a) => `${a.name}=${a.value}`).join(' ')}`)
    const before = snapshot()
    const text = document.querySelector('article')!.outerHTML
    await open()
    expect(snapshot()).toEqual(before)
    closeButton().click()
    expect(snapshot()).toEqual(before)
    expect(document.querySelector('article')!.outerHTML).toBe(text)
  })

  it('does not get the keys typed in the view', async () => {
    const seen = vi.fn()
    document.addEventListener('keydown', seen)
    document.addEventListener('keyup', seen)
    await open()
    key('j')
    key('j', view()!, 'keyup')
    key('k', document.body)
    expect(seen).not.toHaveBeenCalled()
    key('Escape')
    expect(seen).not.toHaveBeenCalled()
    key('j', document.body)
    expect(seen).toHaveBeenCalledTimes(1)
    document.removeEventListener('keydown', seen)
    document.removeEventListener('keyup', seen)
  })

  it('Esc closes, but not a synthetic one', async () => {
    await open()
    user.acting = false
    key('Escape')
    expect(view()).not.toBeNull()
    user.acting = true
    key('Escape')
    expect(view()).toBeNull()
  })

  it('synthetic clicks neither open nor close it', async () => {
    user.acting = false
    readerButton().click()
    expect(view()).toBeNull()
    user.acting = true
    await open()
    user.acting = false
    closeButton().click()
    readerButton().click()
    expect(view()).not.toBeNull()
  })

  it('focus moves into the view, stays in our layer on Tab, and goes back to the button', async () => {
    readerButton().focus()
    await open()
    expect(root().activeElement).toBe(view())
    expect(key('Tab', view()!).defaultPrevented).toBe(true)
    expect(root().activeElement).toBe(closeButton())
    const shift = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, composed: true, cancelable: true })
    closeButton().dispatchEvent(shift)
    expect(root().activeElement).toBe(rail('Close'))
    key('Escape', rail('Close'))
    expect(root().activeElement).toBe(readerButton())
  })
})
