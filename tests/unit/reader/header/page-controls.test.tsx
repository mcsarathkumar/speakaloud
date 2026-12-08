// The header's page field and zoom slider, and that keys typed in them never reach the reader's shortcuts.
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../../../support/chrome-fake'
import { PageControls, type PageNav } from '../../../../src/reader/header/PageControls'
import { ReaderShell } from '../../../../src/reader/reader-shell'

const fake = installChromeFake()
let sent: { type: string }[]
let root: HTMLElement
let percent = 113
let resized: () => void
let show: (page: number) => void
let nav: PageNav

beforeEach(() => {
  percent = 113
  fake.reset()
  sent = []
  const c = globalThis.chrome as unknown as Record<string, unknown>
  c.runtime = {
    id: 'ext',
    onMessage: { addListener: () => {}, removeListener: () => {} },
    sendMessage: vi.fn(async (m: { type: string }) => {
      sent.push(m)
      return m.type === 'cmd/get-snapshot'
        ? { state: { status: 'playing', index: 0, total: 1, voice: 'default', speed: 1 }, items: [], sourceTabId: 12 }
        : undefined
    }),
  }
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
  nav = {
    pageCount: 20,
    goToPage: vi.fn(),
    setZoom: vi.fn(),
    percentOf: () => percent,
    onResize: (cb) => {
      resized = cb
      return () => {}
    },
    onPageInView: (cb) => {
      show = cb
      cb(3)
      return () => {}
    },
  }
})
afterEach(() => {
  act(() => render(null, root))
  vi.unstubAllGlobals()
})

const field = () => root.querySelector<HTMLInputElement>('input[aria-label="Page"]')!
const type = (value: string) => act(() => {
  field().focus()
  field().value = value
  field().dispatchEvent(new Event('input', { bubbles: true }))
})
const press = (key: string, init: KeyboardEventInit = {}, el: Element = field()) => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  act(() => void el.dispatchEvent(e))
  return e
}
const mount = () => act(() => render(<PageControls nav={nav} />, root))

describe('page field', () => {
  it('shows the page in view out of the page count', () => {
    mount()
    expect(field().value).toBe('3')
    expect(root.textContent).toContain('/ 20')
    act(() => show(7))
    expect(field().value).toBe('7')
  })

  it('Enter jumps to the page, clamped to the document', () => {
    mount()
    for (const [typed, page] of [['5', 5], ['0', 1], ['999', 20]] as const) {
      type(typed)
      press('Enter')
      expect(nav.goToPage).toHaveBeenLastCalledWith(page)
    }
  })

  it('after Enter the field keeps focus with its text selected, so the next typing replaces it', () => {
    mount()
    type('5')
    press('Enter')
    expect(document.activeElement).toBe(field())
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, field().value.length])
    expect(field().value).not.toBe('')
  })

  it('text that is not a number jumps nowhere and the page in view comes back', () => {
    mount()
    type('abc')
    press('Enter')
    expect(nav.goToPage).not.toHaveBeenCalled()
    expect(field().value).toBe('3')
  })

  it('Escape, or leaving the field, restores the page in view; typing is not overwritten by scrolling', () => {
    mount()
    type('12')
    act(() => show(4))
    expect(field().value).toBe('12')
    press('Escape')
    expect(field().value).toBe('4')
    type('9')
    act(() => field().blur())
    expect(field().value).toBe('4')
    expect(nav.goToPage).not.toHaveBeenCalled()
  })
})

const slider = () => root.querySelector<HTMLInputElement>('input[type="range"][aria-label="Zoom"]')!
const button = (name: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
const shown = () => root.querySelector('.rd-zoom__value')!.textContent
const click = (name: string) => act(() => button(name).click())

describe('zoom slider', () => {
  it('starts on Fit, showing how large the page in view is drawn, and follows a resize', () => {
    mount()
    expect(shown()).toBe('113%')
    expect(button('Fit to width').getAttribute('aria-pressed')).toBe('true')
    percent = 63
    act(() => resized())
    expect(shown()).toBe('63%')
  })

  it('dragging applies the percentage; Fit puts it back', () => {
    mount()
    act(() => {
      slider().value = '175'
      slider().dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(nav.setZoom).toHaveBeenLastCalledWith(175)
    expect(shown()).toBe('175%')
    expect(button('Fit to width').getAttribute('aria-pressed')).toBe('false')
    click('Fit to width')
    expect(nav.setZoom).toHaveBeenLastCalledWith('fit')
    expect(shown()).toBe('113%')
  })

  it('minus and plus step by ten and stop at 50 and 300', () => {
    mount()
    click('Zoom in')
    expect(nav.setZoom).toHaveBeenLastCalledWith(120)
    click('Zoom out')
    expect(nav.setZoom).toHaveBeenLastCalledWith(110)
    for (let i = 0; i < 20; i++) click('Zoom out')
    expect(shown()).toBe('50%')
    expect(button('Zoom out').disabled).toBe(true)
    for (let i = 0; i < 30; i++) click('Zoom in')
    expect(shown()).toBe('300%')
    expect(button('Zoom in').disabled).toBe(true)
  })
})

describe('keys in the header controls', () => {
  it('Space and Alt+W typed in the page field or the zoom slider send no command', async () => {
    act(() => render(
      <ReaderShell title="a.pdf" tabId={12} items={[{ id: 0, text: 'One.', paragraph: 0 }]} notice={null} localState={null}
        startIndexForPlay={() => 0} onSentence={() => {}} onIdle={() => {}} view={nav} />, root))
    await act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) })
    sent.length = 0
    for (const el of [field(), slider()]) {
      expect(press(' ', { code: 'Space' }, el).defaultPrevented).toBe(false)
      expect(press('∑', { code: 'KeyW', altKey: true }, el).defaultPrevented).toBe(false)
    }
    expect(sent).toEqual([])
    // The same keys outside a control do send: the shell is listening.
    press(' ', { code: 'Space' }, document.body)
    expect(sent.map((m) => m.type)).toEqual(['cmd/pause'])
  })
})
