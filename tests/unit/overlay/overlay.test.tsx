import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOverlay, type Overlay } from '../../../src/content/overlay/host'
import type { PlaybackEvent } from '../../../src/shared/messages'
import { saveSettings } from '../../../src/shared/settings'
import type { PlaybackState } from '../../../src/shared/types'
import { extractPage, type ReaderDoc } from '../../../src/text/extract'
import { installChromeFake } from '../../support/chrome-fake'

// jsdom's events are all untrusted: here they stand for the user's (see trust.test.tsx).
vi.mock('../../../src/content/overlay/is-trusted', () => ({ isTrusted: () => true }))

const fake = installChromeFake()
let overlay: Overlay
let sent: unknown[]
let doc: ReaderDoc
/** Where the stubbed layout puts every range: moved by tests to scroll the sentence out of view. */
let top: number
let scrollIntoView: ReturnType<typeof vi.fn>

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms))
const host = () => document.querySelector<HTMLElement>('openspeech-overlay')
const root = () => host()!.shadowRoot!
const bands = (kind = 'reading') => host()?.shadowRoot!.querySelectorAll<HTMLElement>(`[data-os-band="${kind}"]`) ?? []
const button = (name: string | RegExp) =>
  [...root().querySelectorAll('button')].find((b) => {
    const label = b.getAttribute('aria-label') ?? ''
    return typeof name === 'string' ? label === name : name.test(label)
  })
const press = (name: string | RegExp) => button(name)!.click()

const state = (status: PlaybackState['status'], total = 3): PlaybackEvent =>
  ({ type: 'evt/state', state: { status, index: 0, total, voice: 'v', speed: 1 }, sourceTabId: 1 })
const sentence = (index: number): PlaybackEvent => ({ type: 'evt/sentence', index, sourceTabId: 1 })
const playing = (index = 0) => {
  overlay.onEvent(state('playing'))
  overlay.onEvent(sentence(index))
}

beforeEach(async () => {
  fake.reset()
  document.documentElement.querySelectorAll('openspeech-overlay').forEach((e) => e.remove())
  document.body.innerHTML = '<p>Alpha beta gamma.</p><p>Delta epsilon.</p><p>Zeta eta.</p>'
  top = 300
  Range.prototype.getClientRects = function () {
    const r = { left: 10, top, right: 10 + this.toString().length * 5, bottom: top + 20 }
    return [r] as unknown as DOMRectList
  }
  scrollIntoView = vi.fn()
  Element.prototype.scrollIntoView = scrollIntoView as unknown as Element['scrollIntoView']
  doc = extractPage(document) as ReaderDoc
  sent = []
  overlay = createOverlay({ win: window, send: (m) => void sent.push(m) })
  overlay.show()
  overlay.setRead(doc)
  overlay.onEvent(state('idle', 0)) // over again: the tests start with an extraction in hand and nothing loaded
  await tick()
})
afterEach(() => overlay.destroy())

describe('the host', () => {
  it('is one openspeech-overlay child of <html> with an open shadow root and its own style', () => {
    expect(document.querySelectorAll('openspeech-overlay')).toHaveLength(1)
    expect(host()!.parentElement).toBe(document.documentElement)
    expect(root().querySelector('style')).not.toBeNull()
  })

  it('a second overlay (a new content script after an extension reload) removes the stale host', () => {
    const second = createOverlay({ win: window, send: () => {} })
    second.show()
    expect(document.querySelectorAll('openspeech-overlay')).toHaveLength(1)
    second.destroy()
  })

  it('destroy after an extension reload (no chrome.storage any more) removes all of it, and nothing comes back', async () => {
    document.body.innerHTML = '<h1>Title</h1><p>Body sentence.</p>'
    const dead = createOverlay({ win: window, send: () => {} })
    dead.show()
    dead.setPreview(() => extractPage(document) as ReaderDoc)
    await tick()
    expect(document.querySelector('openspeech-listen')).not.toBeNull()
    const storage = chrome.storage
    ;(chrome as unknown as { storage: unknown }).storage = undefined // an invalidated context
    try {
      expect(() => dead.destroy()).not.toThrow()
    } finally {
      ;(chrome as unknown as { storage: unknown }).storage = storage
    }
    window.dispatchEvent(new Event('resize'))
    window.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('pointermove'))
    await tick()
    expect(document.querySelector('openspeech-listen')).toBeNull()
    expect(document.querySelector('openspeech-overlay')).toBeNull()
  })

  it('hide removes it, show brings the same layer back, also after the page removed it', () => {
    overlay.hide()
    expect(host()).toBeNull()
    overlay.show()
    expect(host()).not.toBeNull()
    host()!.remove()
    overlay.show()
    expect(host()).not.toBeNull()
  })

  it('leaves the page body untouched', () => {
    const before = document.body.innerHTML
    playing()
    expect(document.body.innerHTML).toBe(before)
  })
})

describe('bands', () => {
  it('appear on evt/sentence, one padded box per line, and clear on idle (the rail stays)', () => {
    playing()
    expect(bands()).toHaveLength(1)
    const s = bands()[0]!.style
    expect([s.left, s.top, s.width, s.height]).toEqual(['6px', '297px', `${'Alpha beta gamma.'.length * 5 + 8}px`, '26px'])
    overlay.onEvent(state('idle'))
    expect(bands()).toHaveLength(0)
    expect(button('Play')).toBeDefined()
  })

  it('clear on error', () => {
    playing()
    overlay.onEvent(state('error'))
    expect(bands()).toHaveLength(0)
  })

  it('highlight: false draws none, live: switching it back on draws the current sentence', async () => {
    await saveSettings({ highlight: false })
    await tick()
    playing()
    expect(bands()).toHaveLength(0)
    await saveSettings({ highlight: true })
    await tick()
    expect(bands()).toHaveLength(1)
  })

  it('take their colour from cursorColor', async () => {
    await saveSettings({ cursorColor: 'pink' })
    await tick()
    expect(root().querySelector('.os-root')!.getAttribute('data-cursor')).toBe('pink')
  })

  it('are re-measured on scroll, once per frame', async () => {
    playing()
    top = 100
    window.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('scroll'))
    expect(bands()[0]!.style.top).toBe('297px')
    await tick()
    expect(bands()[0]!.style.top).toBe('97px')
    top = 200
    window.dispatchEvent(new Event('resize'))
    await tick()
    expect(bands()[0]!.style.top).toBe('197px')
  })

  it('a removed paragraph or an unknown index draws nothing and does not throw', () => {
    document.querySelector('p')!.remove()
    expect(() => playing(0)).not.toThrow()
    expect(bands()).toHaveLength(0)
    expect(() => overlay.onEvent(sentence(99))).not.toThrow()
    expect(() => window.dispatchEvent(new Event('scroll'))).not.toThrow()
  })

  it('leave out collapsed and removed ranges of a sentence, drawing the rest', () => {
    const live = doc.ranges[1]![0]!
    const removed = doc.ranges[2]![0]!
    overlay.setRead({ ...doc, ranges: [[document.createRange(), live, removed]] })
    document.querySelectorAll('p')[2]!.remove()
    playing(0)
    expect(bands()).toHaveLength(1)
    expect(bands()[0]!.style.width).toBe(`${'Delta epsilon.'.length * 5 + 8}px`)
  })

  it('a sentence without layout is neither drawn nor scrolled to', () => {
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList
    playing()
    expect(bands()).toHaveLength(0)
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('a late sentence event of the old read does not mark the new one, which starts as loading', () => {
    playing(0)
    overlay.setRead(doc)
    expect(button('Pause')).toBeDefined()
    overlay.onEvent(sentence(2)) // sent by the old read before the new one reached the audio document
    expect(bands()).toHaveLength(0)
    expect(scrollIntoView).not.toHaveBeenCalled()
    overlay.onEvent(state('loading'))
    overlay.onEvent(sentence(2))
    expect(bands()).toHaveLength(0)
    playing(1)
    expect(bands()).toHaveLength(1)
  })

  it('a new read clears them', () => {
    playing()
    overlay.setRead(doc)
    expect(bands()).toHaveLength(0)
  })
})

describe('the word box', () => {
  const timing = (index: number, position: number): PlaybackEvent =>
    ({ type: 'evt/timing', index, duration: 3, position, rate: 1, at: Date.now(), playing: false, sourceTabId: 1 })

  it('follows evt/timing of the sentence being read', () => {
    playing()
    overlay.onEvent(state('paused'))
    overlay.onEvent(timing(0, 0))
    expect(bands('word')).toHaveLength(1)
    expect(bands('word')[0]!.style.width).toBe(`${'Alpha'.length * 5 + 4}px`)
    overlay.onEvent(timing(0, 2.99))
    expect(bands('word')[0]!.style.width).toBe(`${'gamma.'.length * 5 + 4}px`)
    overlay.onEvent(sentence(1))
    expect(bands('word')).toHaveLength(0)
  })

  it('is cleared by idle', () => {
    playing()
    overlay.onEvent(state('paused'))
    overlay.onEvent(timing(0, 0))
    overlay.onEvent(state('idle'))
    expect(bands('word')).toHaveLength(0)
  })
})

describe('the rail', () => {
  it('idle: Play asks the worker to read the page; Previous and Next are disabled', () => {
    expect(button('Previous sentence')!.disabled).toBe(true)
    expect(button('Next sentence')!.disabled).toBe(true)
    press('Play')
    expect(sent).toEqual([{ type: 'page/read' }])
  })

  it.each(['playing', 'loading'] as const)('%s: Pause sends cmd/pause', (status) => {
    overlay.onEvent(state(status))
    press('Pause')
    expect(sent).toEqual([{ type: 'cmd/pause' }])
  })

  it('paused: Play resumes; Previous and Next move', () => {
    overlay.onEvent(state('paused'))
    press('Play')
    press('Previous sentence')
    press('Next sentence')
    expect(sent).toEqual([{ type: 'cmd/resume' }, { type: 'cmd/prev' }, { type: 'cmd/next' }])
  })

  it('speed (shown as 1.2×) and Settings open the side panel', async () => {
    await saveSettings({ speed: 1.2 })
    await tick()
    expect(button(/^Speed/)!.textContent).toBe('1.2×')
    press(/^Speed/)
    press('Settings')
    expect(sent).toEqual([{ type: 'page/open-panel' }, { type: 'page/open-panel' }])
  })

  it.each(['loading', 'playing', 'paused', 'error'] as const)('Close with a %s read stops it and hides the layer', (status) => {
    overlay.onEvent(state(status))
    press('Close')
    expect(sent).toEqual([{ type: 'cmd/stop' }])
    expect(host()).toBeNull()
  })

  it.each([['idle', 3], ['error', 0]] as const)('Close with nothing loaded (%s) sends nothing', (status, total) => {
    overlay.onEvent(state(status, total))
    press('Close')
    expect(sent).toEqual([])
    expect(host()).toBeNull()
  })
})

describe('follow-scroll', () => {
  it('scrolls a sentence outside the comfortable middle into view, not one inside it', () => {
    playing(0)
    expect(scrollIntoView).not.toHaveBeenCalled()
    top = 2000
    overlay.onEvent(sentence(1))
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(scrollIntoView.mock.contexts[0]).toBe(document.querySelectorAll('p')[1])
  })

  it('does not scroll when followScroll is off', async () => {
    await saveSettings({ followScroll: false })
    await tick()
    top = 2000
    playing()
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('after a user scroll away it stops following and offers "<first word>, scroll to listening"', async () => {
    playing(0)
    top = -500
    window.dispatchEvent(new Event('wheel'))
    window.dispatchEvent(new Event('scroll'))
    await tick()
    expect(button('Alpha, scroll to listening')).toBeDefined()
    overlay.onEvent(sentence(1))
    expect(scrollIntoView).not.toHaveBeenCalled()
    expect(button('Delta, scroll to listening')!.getAttribute('data-direction')).toBe('up')
    press('Delta, scroll to listening')
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(button(/scroll to listening/)).toBeUndefined()
  })
})

describe('the word on "scroll to listening"', () => {
  it('moves with the audio', async () => {
    playing(0)
    top = -500
    window.dispatchEvent(new Event('wheel'))
    window.dispatchEvent(new Event('scroll'))
    await tick()
    expect(button('Alpha, scroll to listening')).toBeDefined()
    overlay.onEvent({ type: 'evt/timing', index: 0, duration: 10, position: 9.9, rate: 1, at: Date.now(), playing: false, sourceTabId: 1 })
    await tick()
    expect(button('gamma, scroll to listening')).toBeDefined()
  })
})

describe('the rail\'s Close', () => {
  it('tells whoever made the layer; hiding it otherwise does not', () => {
    const onClose = vi.fn()
    overlay.destroy()
    overlay = createOverlay({ win: window, send: () => {}, onClose })
    overlay.show()
    overlay.hide()
    expect(onClose).not.toHaveBeenCalled()
    overlay.show()
    return tick().then(() => {
      press('Close')
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })
})

describe('leaving the page (back/forward cache)', () => {
  it('pagehide hides the layer and forgets the read: restored, it is idle and controls no other tab', () => {
    playing()
    window.dispatchEvent(new Event('pagehide'))
    expect(host()).toBeNull()
    overlay.show()
    expect(bands()).toHaveLength(0)
    expect(button('Pause')).toBeUndefined()
    expect(button('Next sentence')!.disabled).toBe(true)
    press('Close')
    expect(sent).toEqual([])
  })
})

describe('a failed read', () => {
  const failed = (message: string, total = 0): PlaybackEvent => ({
    type: 'evt/state', sourceTabId: 1,
    state: { status: 'error', index: 0, total, voice: 'v', speed: 1, error: { kind: 'no-text', message } },
  })
  const alert = () => root().querySelector('[role="alert"]')

  it('shows its message by the rail until dismissed; Play stays', () => {
    overlay.onEvent(failed('Nothing to read on this page.'))
    expect(alert()!.textContent).toBe('Nothing to read on this page.')
    expect(button('Play')).toBeDefined()
    press('Dismiss')
    expect(alert()).toBeNull()
  })

  it.each<[string, () => void]>([
    ['a new extraction', () => overlay.setRead(doc)],
    ['a new document', () => overlay.onEvent({ type: 'evt/doc', items: doc.items, sourceTabId: 1 })],
    ['a loading state', () => overlay.onEvent(state('loading'))],
    ['pressing Play again', () => press('Play')],
  ])('the message is cleared by %s', (_n, next) => {
    overlay.onEvent(failed('Nope.'))
    next()
    expect(alert()).toBeNull()
  })

  it('one that never started (no sentences) leaves a playing read and its bands alone', () => {
    playing()
    overlay.onEvent(failed('Select some text first.'))
    expect(bands()).toHaveLength(1)
    expect(button('Pause')).toBeDefined()
    expect(alert()!.textContent).toBe('Select some text first.')
  })

  it('mid-read: shows the message, and stopping the read removes it', () => {
    playing()
    overlay.onEvent(failed('Synthesis failed.', 3))
    expect(alert()!.textContent).toBe('Synthesis failed.')
    overlay.onEvent(state('idle'))
    expect(alert()).toBeNull()
  })
})

describe('with highlight off and followScroll on', () => {
  it('neither scrolls to the sentence nor offers the chip', async () => {
    await saveSettings({ highlight: false, followScroll: true })
    await tick()
    top = 2000
    playing()
    expect(scrollIntoView).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('wheel'))
    window.dispatchEvent(new Event('scroll'))
    await tick()
    expect(button(/scroll to listening/)).toBeUndefined()
  })
})

describe('with no current sentence', () => {
  it('a scroll or resize schedules no frame (no band work, no re-render)', () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame')
    window.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('resize'))
    expect(raf).not.toHaveBeenCalled()
    playing()
    window.dispatchEvent(new Event('resize'))
    expect(raf).toHaveBeenCalledTimes(1)
    raf.mockRestore()
  })
})
