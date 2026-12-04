// The PDF viewer's reader shell: header and theme control, the player pill wired to this tab and to the saved
// settings, notices, and the sentence hover tint and click-to-jump over the text layer.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import { ReaderShell, type ReaderShellProps } from '../../src/pdf/reader-shell'
import { CLICK_DELAY_MS, SentenceTargets } from '../../src/pdf/sentence-pointer'
import type { Notice } from '../../src/pdf/notice'
import type { PlaybackState, SentenceItem } from '../../src/shared/types'

type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown

const fake = installChromeFake()
let listeners: Listener[]
let sent: { type: string; [k: string]: unknown }[]
let root: HTMLElement

const items: SentenceItem[] = [
  { id: 0, text: 'One two three.', paragraph: 0 },
  { id: 1, text: 'Four five.', paragraph: 0 },
  { id: 2, text: 'Six.', paragraph: 1 },
]
// Sentence 0 = page 1 items 0-1, sentence 1 = page 1 items 1-2 (item 1 shared: sentence 0 wins), sentence 2 = page 2 item 0.
const spans = [
  { page: 1, itemIndexes: [0, 1] },
  { page: 1, itemIndexes: [1, 2] },
  { page: 2, itemIndexes: [0] },
]

beforeEach(() => {
  fake.reset()
  listeners = []
  sent = []
  const c = globalThis.chrome as unknown as Record<string, unknown>
  c.runtime = {
    id: 'ext',
    onMessage: {
      addListener: (l: Listener) => void listeners.push(l),
      removeListener: (l: Listener) => void (listeners = listeners.filter((x) => x !== l)),
    },
    sendMessage: vi.fn(async (m: { type: string }) => {
      sent.push(m)
      return m.type === 'cmd/get-snapshot'
        ? { state: { status: 'idle', index: 0, total: 0, voice: 'default', speed: 1 }, items: [], sourceTabId: null }
        : undefined
    }),
  }
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('data-cursor')
  document.body.innerHTML = '<div id="root"></div><main id="pages"></main>'
  root = document.getElementById('root')!
  getSelection()?.removeAllRanges()
})
/** Tests stub these on `document`; afterEach puts the originals back (jsdom has elementFromPoint, no caret API). */
type CaretStubs = { elementFromPoint: Document['elementFromPoint']; caretPositionFromPoint?: unknown; caretRangeFromPoint?: unknown }
const doc = document as unknown as CaretStubs
const originalElementFromPoint = document.elementFromPoint
afterEach(() => {
  act(() => render(null, root))
  vi.unstubAllGlobals()
  doc.elementFromPoint = originalElementFromPoint
  delete doc.caretPositionFromPoint
  delete doc.caretRangeFromPoint
})

const settle = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) })
const frame = () => act(async () => { await new Promise((r) => setTimeout(r, 50)) })

async function mount(p: Partial<ReaderShellProps> = {}) {
  const props: ReaderShellProps = {
    title: 'report.pdf', tabId: 12, items, notice: null, localState: null,
    startIndexForPlay: () => 0, onSentence: () => {}, onIdle: () => {}, clickDelayMs: 0, ...p,
  }
  act(() => render(<ReaderShell {...props} />, root))
  await settle()
}
function deliver(msg: unknown, sender: object = { id: 'ext' }): unknown[] {
  let returned: unknown[] = []
  act(() => { returned = listeners.map((l) => l(msg, sender, () => {})) })
  return returned
}
const playing = (index = 0): PlaybackState => ({ status: 'playing', index, total: items.length, voice: 'default', speed: 1 })
const cmds = () => sent.filter((m) => m.type !== 'cmd/get-snapshot')
const button = (name: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)
const stored = async () => ((await chrome.storage.sync.get('settings')).settings ?? {}) as Record<string, unknown>

/** Two pages of text-layer spans registered with a SentenceTargets, as the viewer does when it renders them. */
function buildPages(): { pagesEl: HTMLElement; targets: SentenceTargets; span: (page: number, item: number) => HTMLElement } {
  const pagesEl = document.getElementById('pages')!
  const targets = new SentenceTargets()
  const layers: HTMLElement[][] = []
  for (const [page, texts] of [[1, ['One two', 'three. Four', 'five.', 'unmapped']], [2, ['Six.']]] as const) {
    const pageEl = document.createElement('div')
    pageEl.className = 'os-page'
    const layer = document.createElement('div')
    layer.className = 'textLayer'
    const divs = texts.map((t) => {
      const s = document.createElement('span')
      s.textContent = t
      layer.append(s)
      return s
    })
    pageEl.append(layer)
    pagesEl.append(pageEl)
    layers[page] = divs
    targets.register(page, divs)
  }
  targets.setSpans(spans)
  return { pagesEl, targets, span: (page, item) => layers[page]![item]! }
}
const move = (el: Element) => el.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }))
const click = (el: Element, init: MouseEventInit = {}) =>
  act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail: 1, ...init })) })
const hovered = (pagesEl: HTMLElement) => [...pagesEl.querySelectorAll('.os-hover')].map((e) => e.textContent)

describe('ReaderShell: header, theme and pill', () => {
  it('shows the file title and the pill, without dead header buttons', async () => {
    await mount()
    expect(root.querySelector('.rd-header')?.textContent).toContain('report.pdf')
    expect(root.querySelector('.rd-pill[role="group"]')).toBeTruthy()
    expect(root.querySelector('.rd-header')?.querySelectorAll('button[aria-label="Search"], button[aria-label="Share"]').length).toBe(0)
  })

  it('has a Settings button in the header that opens the menu outside the header', async () => {
    await mount()
    const opener = button('Settings')!
    expect(opener.closest('.rd-header')).toBeTruthy()
    expect(opener.getAttribute('aria-haspopup')).toBe('dialog')
    expect(opener.getAttribute('aria-expanded')).toBe('false')
    expect(root.querySelector('[role="radio"]')).toBeNull() // the theme control moved into the menu
    act(() => opener.click())
    const menu = root.querySelector('[role="dialog"][aria-label="Settings"]')!
    expect(menu.closest('.rd-header')).toBeNull() // the header is its own stacking context, under the pill
    expect(opener.getAttribute('aria-expanded')).toBe('true')
    act(() => opener.click())
    expect(root.querySelector('[role="dialog"]')).toBeNull()
  })

  it('applies the theme, and the theme control saves it and changes data-theme', async () => {
    await mount()
    expect(document.documentElement.getAttribute('data-theme')).toBe('light') // system, jsdom: no dark preference
    act(() => button('Settings')!.click())
    const radio = (name: string) =>
      [...root.querySelectorAll<HTMLButtonElement>('[role="dialog"][aria-label="Settings"] [role="radio"]')].find((b) => b.textContent === name)!
    act(() => radio('Dark').click())
    await settle()
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect((await stored()).theme).toBe('dark')
    act(() => radio('Light').click())
    await settle()
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    expect((await stored()).theme).toBe('light')
  })

  it('follows a theme saved elsewhere (another tab or the options page)', async () => {
    await mount()
    await act(async () => { await chrome.storage.sync.set({ settings: { theme: 'dark' } }) })
    await settle()
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
  })

  it('data-cursor follows the cursor colour: default, the menu, and a change saved elsewhere', async () => {
    const cursor = () => document.documentElement.getAttribute('data-cursor')
    await mount()
    expect(cursor()).toBe('blue')
    act(() => button('Settings')!.click())
    act(() => button('Green')!.click())
    await settle()
    expect(cursor()).toBe('green')
    expect((await stored()).cursorColor).toBe('green')
    await act(async () => { await chrome.storage.sync.set({ settings: { cursorColor: 'orange' } }) })
    await settle()
    expect(cursor()).toBe('orange')
    expect(cmds()).toEqual([])
  })

  it('Play from idle starts at the host start index', async () => {
    const start = vi.fn(() => 2)
    await mount({ startIndexForPlay: start })
    act(() => button('Play')!.click())
    expect(start).toHaveBeenCalled()
    expect(cmds()).toEqual([{ type: 'cmd/read', items, sourceTabId: 12, startIndex: 2 }])
  })

  it('Play is disabled while there is nothing to read', async () => {
    await mount({ items: null })
    expect(button('Play')!.disabled).toBe(true)
  })

  it('mute, speed and voice go through the saved settings, never cmd/set-*', async () => {
    await mount()
    act(() => button('Mute')!.click())
    await settle()
    expect((await stored()).muted).toBe(true)
    expect(button('Unmute')).toBeTruthy()
    expect(sent.some((m) => m.type.startsWith('cmd/set-'))).toBe(false)
  })

  it('shows the saved speed on the speed chip', async () => {
    await chrome.storage.sync.set({ settings: { speed: 1.5 } })
    await mount()
    expect(button('Speed: 1.5')).toBeTruthy()
  })

  it('follows evt/state and evt/sentence for this tab only', async () => {
    const onSentence = vi.fn()
    await mount({ onSentence })
    deliver({ type: 'evt/state', state: playing(), sourceTabId: 99 })
    expect(button('Pause')).toBeNull()
    deliver({ type: 'evt/sentence', index: 1, sourceTabId: 99 })
    expect(onSentence).not.toHaveBeenCalled()
    deliver({ type: 'evt/state', state: playing(), sourceTabId: 12 })
    expect(button('Pause')).toBeTruthy()
    expect(root.querySelector('.rd-shell')?.getAttribute('data-position')).toBe('1 / 3')
    deliver({ type: 'evt/sentence', index: 1, sourceTabId: 12 })
    expect(onSentence).toHaveBeenCalledWith(1, expect.objectContaining({ highlight: true }), true) // true: follow (the user has not scrolled away)
  })

  it('Close stops reading and collapses into a "Listen (show player)" button that restores the pill', async () => {
    await mount()
    deliver({ type: 'evt/state', state: playing(), sourceTabId: 12 })
    act(() => button('Close player')!.click())
    expect(cmds()).toEqual([{ type: 'cmd/stop' }])
    expect(root.querySelector('.rd-pill')).toBeNull()
    const show = button('Listen (show player)')!
    expect(show.tagName).toBe('BUTTON')
    // WCAG 2.5.3 (label in name): the accessible name contains the visible label.
    expect(show.getAttribute('aria-label')!.toLowerCase()).toContain(show.textContent!.trim().toLowerCase())
    expect(show.textContent!.trim()).toBe('Listen')
    act(() => show.click())
    expect(root.querySelector('.rd-pill')).toBeTruthy()
  })

  it('moves focus to "Listen (show player)" on Close and back to the main button on restore', async () => {
    await mount()
    act(() => button('Close player')!.click())
    await settle()
    expect(document.activeElement).toBe(button('Listen (show player)'))
    act(() => button('Listen (show player)')!.click())
    await settle()
    expect(document.activeElement).toBe(button('Play'))
  })

  it('a new read resets the words left to its start, before the first evt/sentence', async () => {
    await mount()
    deliver({ type: 'evt/state', state: playing(), sourceTabId: 12 })
    deliver({ type: 'evt/sentence', index: 2, sourceTabId: 12 }) // 1 word left
    act(() => button('Speed: 1')!.click())
    await settle()
    const sub = () => root.querySelector('.rd-speed__sub')?.textContent
    expect(sub()).toBe('About 0s left')
    deliver({ type: 'evt/state', state: { ...playing(), status: 'idle' }, sourceTabId: 12 })
    deliver({ type: 'evt/doc', items, sourceTabId: 12 })
    deliver({ type: 'evt/state', state: { ...playing(0), status: 'loading' }, sourceTabId: 12 })
    expect(sub()).toBe('About 2s left') // 6 words from sentence 0
  })

  it('a new read started at a later sentence counts the words from there', async () => {
    await mount()
    deliver({ type: 'evt/doc', items, sourceTabId: 12 })
    deliver({ type: 'evt/state', state: { ...playing(1), status: 'loading' }, sourceTabId: 12 })
    act(() => button('Speed: 1')!.click())
    await settle()
    expect(root.querySelector('.rd-speed__sub')?.textContent).toBe('About 1s left') // 3 words: 1.2 s
  })

  it('reopens the collapsed pill when a read starts (Alt+A, the context menu)', async () => {
    await mount()
    act(() => button('Close player')!.click())
    expect(root.querySelector('.rd-pill')).toBeNull()
    await settle()
    expect(document.activeElement).toBe(button('Listen (show player)'))
    deliver({ type: 'evt/state', state: playing(), sourceTabId: 12 })
    expect(root.querySelector('.rd-pill')).toBeTruthy()
    await settle()
    expect(document.activeElement).toBe(button('Pause')) // focus was on "Listen (show player)": it follows to the pill
  })
})

describe('ReaderShell: notices and errors', () => {
  it('announces loading politely', async () => {
    await mount({ items: null, notice: { kind: 'loading', message: 'Opening the PDF…' } })
    const card = root.querySelector('.pdf-notice[data-notice-kind="loading"]')!
    expect(card.querySelector('[role="status"]')?.textContent).toBe('Opening the PDF…')
  })

  it('announces a load error as an alert, with its detail and debug note', async () => {
    const notice: Notice = { kind: 'invalid', message: 'This file is not a valid PDF.', detail: 'More.', debug: 'XHR failed' }
    await mount({ items: null, notice })
    const card = root.querySelector('.pdf-notice[data-notice-kind="invalid"]')!
    expect(card.querySelector('[role="alert"]')?.textContent).toBe('This file is not a valid PDF.')
    expect(card.textContent).toContain('More.')
    expect(card.querySelector('small')?.textContent).toBe('XHR failed')
  })

  it('runs the notice action (the file permission button) and shows its result', async () => {
    const run = vi.fn(async () => 'Declined.')
    await mount({ items: null, notice: { kind: 'file-permission', message: 'Needs permission.', action: { label: 'Allow access to local files', run } } })
    const b = [...root.querySelectorAll('button')].find((x) => x.textContent === 'Allow access to local files')!
    act(() => b.click())
    expect(run).toHaveBeenCalledTimes(1)
    await settle()
    expect(root.querySelector('.pdf-notice [role="status"]')?.textContent).toBe('Declined.')
  })

  it('shows the no-text message once, with the error state and no Play', async () => {
    const message = 'This PDF has no text layer. OCR is not supported yet.'
    const localState: PlaybackState = { status: 'error', index: 0, total: 0, voice: 'default', speed: 1, error: { kind: 'no-text', message } }
    await mount({ items: null, notice: { kind: 'no-text', message }, localState })
    expect(root.querySelector('.pdf-notice[data-notice-kind="no-text"] [role="alert"]')?.textContent).toBe(message)
    expect(root.querySelector('.rd-shell')?.getAttribute('data-status')).toBe('error')
    expect(root.querySelector('.rd-shell')?.getAttribute('data-error-kind')).toBe('no-text')
    expect(root.querySelectorAll('.rd-error').length).toBe(0)
    expect(button('Play')!.disabled).toBe(true)
  })

  it('shows a start-up failure (no-text kind, no notice) as an error card', async () => {
    const localState: PlaybackState = { status: 'error', index: 0, total: 0, voice: 'default', speed: 1, error: { kind: 'no-text', message: 'Boom.' } }
    await mount({ items: null, notice: null, localState })
    expect(root.querySelector('.rd-error [role="alert"]')?.textContent).toBe('Boom.')
  })

  it('de-duplicates by kind, not by text: an error with the same words as another notice still shows', async () => {
    await mount({ notice: { kind: 'partial', message: 'Blocked.' } })
    const state: PlaybackState = { ...playing(), status: 'error', error: { kind: 'origin-blocked', message: 'Blocked.' } }
    deliver({ type: 'evt/state', state, sourceTabId: 12 })
    expect(root.querySelector('.rd-error[data-error-kind="origin-blocked"]')).toBeTruthy()
  })

  it('shows a playback error with its fix', async () => {
    await mount()
    const state: PlaybackState = { ...playing(), status: 'error', error: { kind: 'origin-blocked', message: 'Blocked.', fix: 'OLLAMA_ORIGINS=…' } }
    deliver({ type: 'evt/state', state, sourceTabId: 12 })
    const card = root.querySelector('.rd-error[data-error-kind="origin-blocked"]')!
    expect(card.querySelector('[role="alert"]')?.textContent).toBe('Blocked.')
    expect(card.querySelector('pre')?.textContent).toBe('OLLAMA_ORIGINS=…')
  })

  it('shows the Ollama health banner when Ollama is unreachable', async () => {
    await mount()
    await vi.waitFor(async () => {
      await settle()
      expect(root.querySelector('.rd-card--health .health-banner[data-health-kind="unreachable"]')).toBeTruthy()
    })
  })
})

describe('ReaderShell: hover tint and click-to-jump', () => {
  it('tints only the hovered sentence\'s spans and clears on leave', async () => {
    const { pagesEl, targets, span } = buildPages()
    await mount({ pages: pagesEl, targets })
    move(span(1, 0))
    await frame()
    expect(hovered(pagesEl)).toEqual(['One two', 'three. Four'])
    move(span(1, 2))
    await frame()
    // Sentence 1 covers items 1 and 2 (item 1 is shared): all of its spans are tinted, sentence 0's others are not.
    expect(hovered(pagesEl)).toEqual(['three. Four', 'five.'])
    expect(span(1, 0).classList.contains('os-hover')).toBe(false)
    act(() => { pagesEl.dispatchEvent(new MouseEvent('pointerleave')) })
    await frame()
    expect(hovered(pagesEl)).toEqual([])
  })

  it('does no DOM work while the hovered sentence is unchanged, and ignores unmapped spans', async () => {
    const { pagesEl, targets, span } = buildPages()
    await mount({ pages: pagesEl, targets })
    move(span(1, 0))
    await frame()
    const mutations: MutationRecord[] = []
    const mo = new MutationObserver((m) => mutations.push(...m))
    mo.observe(pagesEl, { attributes: true, subtree: true })
    move(span(1, 1)) // the shared item: still sentence 0
    move(span(1, 0))
    await frame()
    await act(async () => { await Promise.resolve() })
    expect(mo.takeRecords().length + mutations.length).toBe(0)
    mo.disconnect()
    move(span(1, 3)) // unmapped item
    await frame()
    expect(hovered(pagesEl)).toEqual([])
  })

  it('a plain click on a sentence while idle starts reading there', async () => {
    const { pagesEl, targets, span } = buildPages()
    await mount({ pages: pagesEl, targets })
    click(span(2, 0))
    expect(cmds()).toEqual([{ type: 'cmd/read', items, sourceTabId: 12, startIndex: 2 }])
  })

  it('a plain click while playing jumps there', async () => {
    const { pagesEl, targets, span } = buildPages()
    await mount({ pages: pagesEl, targets })
    deliver({ type: 'evt/state', state: playing(), sourceTabId: 12 })
    click(span(1, 2))
    expect(cmds()).toEqual([{ type: 'cmd/jump', index: 1 }])
  })

  it('a click that ends a text selection, a modified, double or right click sends nothing', async () => {
    const { pagesEl, targets, span } = buildPages()
    await mount({ pages: pagesEl, targets })
    const range = document.createRange()
    range.setStart(span(1, 0).firstChild!, 0)
    range.setEnd(span(1, 0).firstChild!, 3)
    getSelection()!.addRange(range)
    click(span(1, 0))
    getSelection()!.removeAllRanges()
    click(span(1, 0), { detail: 2 })
    click(span(1, 0), { shiftKey: true })
    click(span(1, 0), { button: 2 })
    expect(cmds()).toEqual([])
  })

  it('a click on a mapped span inside a link does not jump (the link wins)', async () => {
    // The viewer renders no annotation layer today; this guards a future one (or any link around the text).
    const { pagesEl, targets, span } = buildPages()
    await mount({ pages: pagesEl, targets })
    const s = span(1, 0)
    const a = document.createElement('a')
    a.href = '#x'
    s.before(a)
    a.append(s)
    click(s)
    expect(cmds()).toEqual([])
    a.before(s) // the same span outside the link jumps
    click(s)
    expect(cmds()).toEqual([{ type: 'cmd/read', items, sourceTabId: 12, startIndex: 0 }])
  })

  it('a selection made while the jump is pending cancels it', async () => {
    const { pagesEl, targets, span } = buildPages()
    await mount({ pages: pagesEl, targets, clickDelayMs: 40 })
    click(span(1, 0))
    const range = document.createRange()
    range.setStart(span(1, 0).firstChild!, 0)
    range.setEnd(span(1, 0).firstChild!, 3)
    getSelection()!.addRange(range)
    await frame()
    expect(cmds()).toEqual([])
  })

  it('waits long enough for a slow double-click (macOS allows long intervals)', () => {
    expect(CLICK_DELAY_MS).toBe(300)
  })

  it('re-hit-tests the hover on scroll at the last pointer position, and stops after unmount', async () => {
    const { pagesEl, targets, span } = buildPages()
    await mount({ pages: pagesEl, targets })
    span(1, 0).dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 30, clientY: 40 }))
    await frame()
    expect(hovered(pagesEl)).toEqual(['One two', 'three. Four'])
    const at = vi.fn((_x: number, _y: number): Element | null => span(2, 0))
    doc.elementFromPoint = at
    act(() => { window.dispatchEvent(new Event('scroll')) })
    await frame()
    expect(at).toHaveBeenCalledWith(30, 40)
    expect(hovered(pagesEl)).toEqual(['Six.'])
    at.mockImplementation(() => document.body) // scrolled off the pages: the tint goes
    act(() => { window.dispatchEvent(new Event('scroll')) })
    await frame()
    expect(hovered(pagesEl)).toEqual([])
    act(() => render(null, root))
    at.mockClear()
    act(() => { window.dispatchEvent(new Event('scroll')) })
    await frame()
    expect(at).not.toHaveBeenCalled()
  })

  it('reads the pointer position when the scroll frame runs, not when the scroll happened', async () => {
    const { pagesEl, targets, span } = buildPages()
    await mount({ pages: pagesEl, targets })
    span(1, 0).dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 30, clientY: 40 }))
    await frame()
    const at = vi.fn((_x: number, _y: number): Element | null => span(2, 0))
    doc.elementFromPoint = at
    act(() => { window.dispatchEvent(new Event('scroll')) })
    span(2, 0).dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 70, clientY: 80 })) // same frame
    await frame()
    expect(at.mock.calls).toEqual([[70, 80]])
    expect(hovered(pagesEl)).toEqual(['Six.'])
  })

  it('does not re-hit-test on scroll after the pointer left the pages', async () => {
    const { pagesEl, targets, span } = buildPages()
    await mount({ pages: pagesEl, targets })
    move(span(1, 0))
    await frame()
    act(() => { pagesEl.dispatchEvent(new MouseEvent('pointerleave')) })
    const at = vi.fn((): Element | null => span(2, 0))
    doc.elementFromPoint = at
    act(() => { window.dispatchEvent(new Event('scroll')) })
    await frame()
    expect(at).not.toHaveBeenCalled()
    expect(hovered(pagesEl)).toEqual([])
  })

  it('a click on the background or an unmapped span sends nothing', async () => {
    const { pagesEl, targets, span } = buildPages()
    await mount({ pages: pagesEl, targets })
    click(pagesEl)
    click(span(1, 3))
    click(pagesEl.querySelector('.os-page')!)
    expect(cmds()).toEqual([])
  })

  it('the second click of a double-click cancels the pending jump', async () => {
    const { pagesEl, targets, span } = buildPages()
    await mount({ pages: pagesEl, targets, clickDelayMs: 40 })
    click(span(1, 0))
    click(span(1, 0), { detail: 2 })
    await frame()
    expect(cmds()).toEqual([])
    click(span(1, 0))
    await frame()
    expect(cmds()).toEqual([{ type: 'cmd/read', items, sourceTabId: 12, startIndex: 0 }])
  })

  it('pages without a text layer yet have nothing mapped and do not throw', async () => {
    const pagesEl = document.getElementById('pages')!
    const targets = new SentenceTargets()
    targets.setSpans(spans)
    const page = document.createElement('div')
    page.className = 'os-page'
    pagesEl.append(page)
    await mount({ pages: pagesEl, targets })
    move(page)
    await frame()
    click(page)
    expect(targets.elementsOf(2)).toEqual([])
    expect(cmds()).toEqual([])
  })
})

describe('ReaderShell: the sentence at the character under the pointer', () => {
  // Page 1 item 1 is "three. Four": sentence 0 ends with "three." ([0, 6)), sentence 1 starts with "Four" ([7, 11)).
  const exact = [
    { page: 1, itemIndexes: [0, 1], parts: [{ itemIndex: 0, from: 0, to: 7 }, { itemIndex: 1, from: 0, to: 6 }] },
    { page: 1, itemIndexes: [1, 2], parts: [{ itemIndex: 1, from: 7, to: 11 }, { itemIndex: 2, from: 0, to: 5 }] },
    { page: 2, itemIndexes: [0], parts: [{ itemIndex: 0, from: 0, to: 4 }] },
  ]
  /** The caret lands at character 2 left of x = 50 and at character 9 right of it, in the text node of `el()`. */
  const caretIn = (el: () => HTMLElement) => (x: number) => ({ node: el().firstChild!, offset: x < 50 ? 2 : 9 })
  const moveAt = (el: Element, x: number) => el.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: 10 }))

  for (const api of ['caretPositionFromPoint', 'caretRangeFromPoint'] as const) {
    it(`hovers and jumps to the sentence under the pointer on a line shared by two sentences (${api})`, async () => {
      const { pagesEl, targets, span } = buildPages()
      targets.setSpans(exact)
      const caret = caretIn(() => span(1, 1))
      if (api === 'caretPositionFromPoint') doc.caretPositionFromPoint = (x: number) => { const c = caret(x); return { offsetNode: c.node, offset: c.offset } }
      else doc.caretRangeFromPoint = (x: number) => { const c = caret(x); const r = document.createRange(); r.setStart(c.node, c.offset); return r }
      await mount({ pages: pagesEl, targets })
      moveAt(span(1, 1), 20) // over "three."
      await frame()
      expect(hovered(pagesEl)).toEqual(['One two', 'three. Four'])
      moveAt(span(1, 1), 80) // over "Four"
      await frame()
      expect(hovered(pagesEl)).toEqual(['three. Four', 'five.'])
      act(() => { span(1, 1).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail: 1, clientX: 80, clientY: 10 })) })
      expect(cmds()).toEqual([{ type: 'cmd/read', items, sourceTabId: 12, startIndex: 1 }])
      deliver({ type: 'evt/state', state: playing(1), sourceTabId: 12 })
      act(() => { span(1, 1).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail: 1, clientX: 20, clientY: 10 })) })
      expect(cmds().at(-1)).toEqual({ type: 'cmd/jump', index: 0 })
    })
  }

  it('falls back to the span\'s earliest sentence when the caret is in another node or there is no caret API', async () => {
    const { pagesEl, targets, span } = buildPages()
    targets.setSpans(exact)
    await mount({ pages: pagesEl, targets })
    moveAt(span(1, 1), 80) // no caret API in jsdom
    await frame()
    expect(hovered(pagesEl)).toEqual(['One two', 'three. Four'])
    doc.caretPositionFromPoint = () => ({ offsetNode: span(1, 2).firstChild!, offset: 1 }) // a neighbour's text
    moveAt(span(1, 1), 81)
    await frame()
    expect(hovered(pagesEl)).toEqual(['One two', 'three. Four'])
  })
})

const snapshotOf = (status: PlaybackState['status'], index: number, sourceTabId: number | null) => {
  const send = chrome.runtime.sendMessage as unknown as ReturnType<typeof vi.fn>
  send.mockImplementation(async (m: { type: string }) => {
    sent.push(m)
    return m.type === 'cmd/get-snapshot' ? { state: { ...playing(index), status }, items, sourceTabId } : undefined
  })
}
const reads = () => sent.filter((m) => m.type === 'cmd/read')
const rerender = (p: Partial<ReaderShellProps>) =>
  act(() => render(<ReaderShell title="report.pdf" tabId={12} items={items} notice={null} localState={null} startIndexForPlay={() => 0} onSentence={() => {}} onIdle={() => {}} {...p} />, root))
const saved = (settings: object) => chrome.storage.sync.set({ settings })

describe('ReaderShell: Click to Listen', () => {
  it('off: no hover tint and a plain click sends nothing', async () => {
    await saved({ clickToListen: false })
    const { pagesEl, targets, span } = buildPages()
    await mount({ pages: pagesEl, targets })
    move(span(1, 0))
    await frame()
    click(span(2, 0))
    await frame()
    expect(hovered(pagesEl)).toEqual([])
    expect(cmds()).toEqual([])
    expect(pagesEl.classList.contains('rd-no-click')).toBe(true) // no pointer cursor either
  })

  it('switched off while hovering clears the tint; switched on again it works', async () => {
    const { pagesEl, targets, span } = buildPages()
    await mount({ pages: pagesEl, targets })
    move(span(1, 0))
    await frame()
    expect(hovered(pagesEl).length).toBeGreaterThan(0)
    await act(async () => { await saved({ clickToListen: false }) })
    await settle()
    expect(hovered(pagesEl)).toEqual([])
    await act(async () => { await saved({ clickToListen: true }) })
    await settle()
    expect(pagesEl.classList.contains('rd-no-click')).toBe(false)
    click(span(2, 0))
    expect(cmds()).toEqual([{ type: 'cmd/read', items, sourceTabId: 12, startIndex: 2 }])
  })
})

describe('ReaderShell: highlight toggled while reading', () => {
  it('redraws (or clears) the current sentence without scrolling', async () => {
    const onSentence = vi.fn()
    await mount({ onSentence })
    deliver({ type: 'evt/state', state: playing(1), sourceTabId: 12 })
    deliver({ type: 'evt/sentence', index: 1, sourceTabId: 12 })
    onSentence.mockClear()
    await act(async () => { await saved({ highlight: false }) })
    await settle()
    expect(onSentence.mock.calls).toEqual([[1, expect.objectContaining({ highlight: false }), false]])
    onSentence.mockClear()
    await act(async () => { await saved({ highlight: true }) })
    await settle()
    expect(onSentence.mock.calls).toEqual([[1, expect.objectContaining({ highlight: true }), false]])
  })

  it('does nothing while idle, or for settings loaded with the highlight already off', async () => {
    await saved({ highlight: false })
    const onSentence = vi.fn()
    await mount({ onSentence })
    await act(async () => { await saved({ highlight: true }) })
    await settle()
    expect(onSentence).not.toHaveBeenCalled()
  })
})

describe('ReaderShell: Auto-Play', () => {
  const READ = { type: 'cmd/read', items, sourceTabId: 12, startIndex: 0 }

  it('starts reading exactly once, and not again for rebuilt items', async () => {
    await saved({ autoPlay: true })
    await mount()
    expect(reads()).toEqual([READ])
    rerender({ items: items.slice(0, 2) }) // an Auto-Skip rebuild before any evt/state: still idle
    await settle()
    expect(reads()).toEqual([READ])
  })

  it('waits for the items and the tab', async () => {
    await saved({ autoPlay: true })
    await mount({ items: null, tabId: null })
    expect(reads()).toEqual([])
    rerender({ items: null })
    await settle()
    expect(reads()).toEqual([])
    rerender({})
    await settle()
    expect(reads()).toEqual([READ])
  })

  it('waits for the snapshot reply', async () => {
    await saved({ autoPlay: true })
    let reply = (_: unknown) => {}
    const send = chrome.runtime.sendMessage as unknown as ReturnType<typeof vi.fn>
    send.mockImplementation((m: { type: string }) => {
      sent.push(m)
      return m.type === 'cmd/get-snapshot' ? new Promise((r) => { reply = r }) : Promise.resolve()
    })
    await mount()
    expect(reads()).toEqual([])
    reply({ state: { ...playing(), status: 'idle' }, items: [], sourceTabId: null })
    await settle()
    expect(reads()).toEqual([READ])
  })

  it('Play pressed before the snapshot reply is the only read', async () => {
    await saved({ autoPlay: true })
    let reply = (_: unknown) => {}
    const send = chrome.runtime.sendMessage as unknown as ReturnType<typeof vi.fn>
    send.mockImplementation((m: { type: string }) => {
      sent.push(m)
      return m.type === 'cmd/get-snapshot' ? new Promise((r) => { reply = r }) : Promise.resolve()
    })
    await mount()
    act(() => button('Play')!.click())
    reply({ state: { ...playing(), status: 'idle' }, items: [], sourceTabId: null })
    await settle()
    expect(reads()).toEqual([READ])
  })

  it('starts when the snapshot fails', async () => {
    await saved({ autoPlay: true })
    const send = chrome.runtime.sendMessage as unknown as ReturnType<typeof vi.fn>
    send.mockImplementation(async (m: { type: string }) => {
      sent.push(m)
      if (m.type === 'cmd/get-snapshot') throw new Error('no worker')
    })
    await mount()
    expect(reads()).toEqual([READ])
  })

  it('sends nothing when the snapshot shows this tab paused', async () => {
    await saved({ autoPlay: true })
    snapshotOf('paused', 1, 12)
    await mount()
    expect(reads()).toEqual([])
    deliver({ type: 'evt/state', state: { ...playing(), status: 'idle' }, sourceTabId: 12 })
    await settle()
    expect(reads()).toEqual([]) // decided once: stopping later does not start it
  })

  for (const status of ['playing', 'paused', 'loading'] as const) {
    it(`never replaces another tab's read: the snapshot shows it ${status}`, async () => {
      await saved({ autoPlay: true })
      snapshotOf(status, 1, 99)
      await mount()
      expect(reads()).toEqual([])
      deliver({ type: 'evt/state', state: { ...playing(), status: 'idle' }, sourceTabId: 99 })
      rerender({ items: items.slice(0, 2) })
      await settle()
      expect(reads()).toEqual([]) // decided "no" for this document
    })
  }

  for (const status of ['playing', 'paused'] as const) {
    it(`never replaces a read started elsewhere while this PDF was loading (${status})`, async () => {
      await saved({ autoPlay: true })
      await mount({ items: null })
      deliver({ type: 'evt/state', state: { ...playing(), status }, sourceTabId: 99 })
      rerender({})
      await settle()
      expect(reads()).toEqual([])
    })
  }

  it('a finished or failed-to-start read of another tab does not hold it back', async () => {
    await saved({ autoPlay: true })
    snapshotOf('idle', 0, 99)
    await mount({ items: null })
    deliver({ type: 'evt/state', state: { status: 'error', index: 0, total: 0, voice: 'default', speed: 1 }, sourceTabId: 99 })
    rerender({})
    await settle()
    expect(reads()).toEqual([READ])
  })

  it('off: nothing, and switching it on later does not start the open document', async () => {
    await mount()
    await act(async () => { await saved({ autoPlay: true }) })
    await settle()
    expect(reads()).toEqual([])
  })

  it('everything skipped at open: items brought back by a switch (a rebuild) do not start', async () => {
    await saved({ autoPlay: true })
    const notice: Notice = { kind: 'all-skipped', message: 'Everything here is skipped by Auto-Skip Content.' }
    await mount({ items: null, notice })
    rerender({})
    await settle()
    expect(reads()).toEqual([])
  })
})

describe('ReaderShell: UI listener rule', () => {
  it('registers one listener and never returns true for cmd/*, tab/* or evt/*', async () => {
    await mount()
    expect(listeners).toHaveLength(1)
    const r = [
      ...deliver({ type: 'cmd/get-snapshot' }),
      ...deliver({ type: 'cmd/read', items, sourceTabId: 12 }),
      ...deliver({ type: 'tab/read', tabId: 12, mode: 'page' }),
      ...deliver({ type: 'evt/state', state: playing(), sourceTabId: 12 }),
    ]
    expect(r.every((x) => x === undefined)).toBe(true)
    expect(cmds()).toEqual([])
  })
})

describe('viewer.css', () => {
  const css = readFileSync(path.resolve(import.meta.dirname, '../../src/pdf/viewer.css'), 'utf8')
  it('draws the hover tint and the reading band as page bands, not as span backgrounds', () => {
    // sentence-bands.ts draws one box per line; the spans keep their classes but get no background of their own.
    expect(css).not.toMatch(/\.textLayer span\.os-(hover|reading)[^{]*{[^}]*background/)
    const rule = (sel: RegExp) => { const at = css.search(sel); expect(at, String(sel)).toBeGreaterThanOrEqual(0); return css.slice(at, css.indexOf('}', at)) }
    expect(rule(/\.os-bands\s*{/)).toMatch(/mix-blend-mode:\s*multiply/)
    expect(rule(/\.os-bands\s*{/)).toMatch(/pointer-events:\s*none/)
    expect(rule(/\.os-bands--hover \.os-band\s*{/)).toContain('var(--os-page-hover)')
    expect(rule(/\.os-bands--reading \.os-band\s*{/)).toContain('var(--os-page-band)')
  })
  it('draws the estimated word in --os-page-word and never animates a band', () => {
    const rule = (sel: RegExp) => { const at = css.search(sel); expect(at, String(sel)).toBeGreaterThanOrEqual(0); return css.slice(at, css.indexOf('}', at)) }
    expect(rule(/\.os-bands--word \.os-band\s*{/)).toContain('var(--os-page-word)')
    const bandRules = [...css.matchAll(/([^{}]*\.os-band\b[^{}]*){([^}]*)}/g)].map((m) => m[2]!)
    expect(bandRules.length).toBeGreaterThan(0)
    for (const body of bandRules) expect(body).not.toMatch(/transition|animation/)
  })
  it('gives the popovers\' ancestors no transform, filter, will-change, contain, perspective or backdrop-filter', () => {
    // The pill's popovers are position: fixed in viewport coordinates, rendered inside .rd-pill inside .rd-pill-host
    // inside .rd-shell (#shell, body, html). Any of these properties on an ancestor makes it their containing block.
    const files = ['src/pdf/viewer.css', 'src/reader/reader.css', 'src/ui-kit/components.css']
      .map((f) => readFileSync(path.resolve(import.meta.dirname, '../..', f), 'utf8'))
    const ANCESTORS = new Set(['.rd-pill', '.rd-pill-host', '.rd-shell', '#shell', 'body', 'html', ':root'])
    const BAD = /(^|[;{\s])(transform|filter|will-change|contain|perspective|backdrop-filter|-webkit-backdrop-filter)\s*:/
    /** Rules whose subject (the last compound of a selector, without pseudo-classes) is a popover ancestor. */
    const offending = (css: string): string[] =>
      [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+){([^{}]*)}/g)]
        .filter(([, sel, body]) => BAD.test(body!) && sel!.split(',').some((one) => {
          const subject = one.trim().split(/[\s>+~]+/).at(-1)!.replace(/(::?[\w-]+(\([^)]*\))?|\[[^\]]*\])+$/g, '')
          return subject.split(/(?=[.#])/).some((part) => ANCESTORS.has(part)) || ANCESTORS.has(subject)
        }))
        .map(([, sel]) => sel!.trim())
    // The check itself: it flags an ancestor (also with a pseudo-class or in a list) and passes descendants.
    expect(offending('.rd-pill:hover { filter: blur(2px) }')).toHaveLength(1)
    expect(offending('.a, .rd-pill-host { will-change: transform; }')).toHaveLength(1)
    expect(offending('@media (max-width: 400px) { .rd-shell { contain: paint } }')).toHaveLength(1)
    expect(offending('.rd-pill .os-iconbtn--accent:hover { filter: brightness(1.1) }')).toEqual([])
    expect(offending('.rd-scroll-to[data-direction="up"] svg { transform: rotate(180deg) }')).toEqual([])
    for (const css of files) expect(offending(css)).toEqual([])
  })
  it('lets the window scroll a wide page horizontally (no overflow clipping on #pages)', () => {
    const rule = css.slice(css.search(/#pages\s*{/), css.indexOf('}', css.search(/#pages\s*{/)))
    expect(rule).not.toMatch(/overflow/)
  })
  it('keeps text selectable and pages white', () => {
    expect(css).not.toMatch(/user-select:\s*none/)
    expect(css).toMatch(/\.os-page\s*{[^}]*background:\s*#fff/)
  })
})
