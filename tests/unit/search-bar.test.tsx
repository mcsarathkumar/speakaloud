// The search bar: live "n/m", Next/Previous with wrap, Enter and Shift+Enter, Escape, that its keys never reach the
// reader's shortcuts, and that PdfSearch draws the matches and Close removes every one.
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import type { PageNav } from '../../src/pdf/PageControls'
import { ReaderShell } from '../../src/pdf/reader-shell'
import { SearchBar, SEARCH_DELAY_MS, type SearchNav } from '../../src/pdf/SearchBar'
import { PdfSearch, type SearchState } from '../../src/pdf/search-bands'
import type { PdfParagraph } from '../../src/pdf/pdf-text'

const fake = installChromeFake()
let sent: { type: string }[]
let root: HTMLElement

beforeEach(() => {
  fake.reset()
  vi.useFakeTimers()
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
})
afterEach(() => {
  act(() => render(null, root))
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** A nav over `count` matches for any non-blank query. */
function fakeNav(count: number): SearchNav & { at: number } {
  const nav = {
    at: 0,
    state: (): SearchState => (count ? { count, current: nav.at + 1 } : { count: 0, current: 0 }),
    search: vi.fn((q: string): SearchState => {
      nav.at = 0
      return q.trim() ? nav.state() : { count: 0, current: 0 }
    }),
    step: vi.fn((dir: 1 | -1): SearchState => {
      nav.at = (nav.at + dir + count) % count
      return nav.state()
    }),
    close: vi.fn(),
  }
  return nav
}

const input = () => root.querySelector<HTMLInputElement>('input[aria-label="Search in this file"]')!
const status = () => root.querySelector('[role="status"]')!.textContent
const button = (name: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
const type = (value: string) => {
  act(() => {
    input().value = value
    input().dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => void vi.advanceTimersByTime(SEARCH_DELAY_MS + 10))
}
const press = (key: string, init: KeyboardEventInit = {}, el: Element = input()) => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  act(() => void el.dispatchEvent(e))
  return e
}
const click = (name: string) => act(() => void button(name).click())

describe('SearchBar', () => {
  const mount = (nav: SearchNav, onClose = () => {}) => {
    const ref = { current: null as HTMLInputElement | null }
    act(() => render(<SearchBar nav={nav} onClose={onClose} input={ref} />, root))
  }

  it('shows 0/0, then the live result as you type, and clearing goes back to 0/0', () => {
    const nav = fakeNav(3)
    mount(nav)
    expect(status()).toBe('0/0')
    expect(document.activeElement).toBe(input())
    expect(input().placeholder).toBe('Search in this file')
    type('fox')
    expect(status()).toBe('1/3')
    type('')
    expect(status()).toBe('0/0')
    expect(nav.close).not.toHaveBeenCalled() // the header closes; clearing only searches for nothing
  })

  it('does not search on every key: it waits for typing to pause', () => {
    const nav = fakeNav(3)
    mount(nav)
    for (const v of ['f', 'fo', 'fox']) {
      act(() => {
        input().value = v
        input().dispatchEvent(new Event('input', { bubbles: true }))
      })
      act(() => void vi.advanceTimersByTime(SEARCH_DELAY_MS / 3))
    }
    expect(nav.search).not.toHaveBeenCalledWith('fox')
    act(() => void vi.advanceTimersByTime(SEARCH_DELAY_MS))
    expect(nav.search).toHaveBeenLastCalledWith('fox')
    expect(nav.search).not.toHaveBeenCalledWith('fo')
  })

  it('Next and Previous wrap round both ways; Enter is next, Shift+Enter previous', () => {
    mount(fakeNav(3))
    type('fox')
    click('Next match')
    click('Next match')
    expect(status()).toBe('3/3')
    click('Next match')
    expect(status()).toBe('1/3')
    click('Previous match')
    expect(status()).toBe('3/3')
    press('Enter')
    expect(status()).toBe('1/3')
    press('Enter', { shiftKey: true })
    expect(status()).toBe('3/3')
  })

  it('Enter right after typing searches first, so it shows the first match', () => {
    const nav = fakeNav(3)
    mount(nav)
    act(() => {
      input().value = 'fox'
      input().dispatchEvent(new Event('input', { bubbles: true }))
    })
    press('Enter')
    expect(status()).toBe('1/3')
    expect(nav.step).not.toHaveBeenCalled()
  })

  it('with no match the buttons are off and Enter does nothing', () => {
    const nav = fakeNav(0)
    mount(nav)
    type('zzz')
    expect(status()).toBe('0/0')
    expect(button('Next match').disabled).toBe(true)
    expect(button('Previous match').disabled).toBe(true)
    press('Enter')
    expect(nav.step).not.toHaveBeenCalled()
  })

  it('Escape and Close ask to close', () => {
    const onClose = vi.fn()
    mount(fakeNav(1), onClose)
    expect(press('Escape').defaultPrevented).toBe(true)
    click('Close search')
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})

describe('keys in the search field', () => {
  const nav: PageNav & { search: SearchNav } = {
    pageCount: 3,
    goToPage: vi.fn(),
    setZoom: vi.fn(),
    onPageInView: (cb) => (cb(1), () => {}),
    search: fakeNav(2),
  }
  const mountShell = async () => {
    act(() => render(
      <ReaderShell title="a.pdf" tabId={12} items={[{ id: 0, text: 'One.', paragraph: 0 }]} notice={null} localState={null}
        startIndexForPlay={() => 0} onSentence={() => {}} onIdle={() => {}} view={nav} />, root))
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
  }

  it('Space and Alt+W typed in it send no command, and Cmd/Ctrl+F opens the bar instead of Chrome\'s find', async () => {
    await mountShell()
    expect(input()).toBeNull()
    const cmdF = new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', metaKey: true, bubbles: true, cancelable: true })
    act(() => void document.body.dispatchEvent(cmdF))
    expect(cmdF.defaultPrevented).toBe(true)
    expect(input()).not.toBeNull()
    sent.length = 0
    expect(press(' ', { code: 'Space' }).defaultPrevented).toBe(false)
    expect(press('∑', { code: 'KeyW', altKey: true }).defaultPrevented).toBe(false)
    expect(sent).toEqual([])
    // Outside the field the shell is listening.
    press(' ', { code: 'Space' }, document.body)
    expect(sent.map((m) => m.type)).toEqual(['cmd/pause'])
  })

  it('the header button opens and closes it; closing removes the highlights and returns focus to the button', async () => {
    await mountShell()
    const open = root.querySelector<HTMLButtonElement>('button[aria-label="Search in file"]')!
    act(() => void open.click())
    expect(input()).not.toBeNull()
    press('Escape')
    expect(input()).toBeNull()
    expect(nav.search.close).toHaveBeenCalled()
    expect(document.activeElement).toBe(open)
  })
})

describe('PdfSearch', () => {
  const paras: PdfParagraph[] = [
    { page: 1, text: 'The quick brown fox.', itemIndexes: [0], ranges: [{ itemIndex: 0, start: 0, end: 20 }] },
    { page: 2, text: 'Another fox, a FOX.', itemIndexes: [0], ranges: [{ itemIndex: 0, start: 0, end: 19 }] },
  ]
  let pagesEl: HTMLElement
  let layout: ((num?: number) => void) | null
  const built = new Set<number>()
  const spans = new Map<number, HTMLElement[]>()

  const makePage = (n: number, text: string): void => {
    const el = document.createElement('div')
    el.className = 'os-page'
    el.dataset.page = String(n)
    el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 600, bottom: 800, width: 600, height: 800, x: 0, y: 0, toJSON() {} }) as DOMRect
    const layerEl = document.createElement('div')
    layerEl.className = 'textLayer'
    const span = document.createElement('span')
    span.textContent = text
    span.getBoundingClientRect = () => ({ left: 10, top: 20, right: 210, bottom: 34, width: 200, height: 14, x: 10, y: 20, toJSON() {} }) as DOMRect
    layerEl.append(span)
    el.append(layerEl)
    pagesEl.append(el)
    spans.set(n, [span])
  }
  const make = (reading: number | null = null) => {
    const pages = {
      set onLayout(cb: ((num?: number) => void) | null) { layout = cb },
      ensureRendered: vi.fn(async (n: number) => {
        built.add(n)
        layout?.(n)
        return spans.get(n) ?? []
      }),
      textDivsOf: (n: number) => (built.has(n) ? spans.get(n)! : null),
      firstVisiblePage: () => 1,
    }
    const follow = { userScroll: vi.fn() }
    const search = new PdfSearch(pagesEl, pages as never, paras, follow, () => reading)
    return { search, pages, follow }
  }
  const count = (kind: string) => pagesEl.querySelectorAll(`.os-bands--${kind} .os-band`).length

  beforeEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = '<div id="pages"></div>'
    pagesEl = document.getElementById('pages')!
    built.clear()
    makePage(1, 'The quick brown fox.')
    makePage(2, 'Another fox, a FOX.')
    Element.prototype.scrollIntoView = vi.fn()
  })

  it('draws only on pages with a text layer, the current match apart, and a page that gets one later gets its matches', async () => {
    const { search } = make()
    built.add(1)
    expect(search.search('fox')).toEqual({ count: 3, current: 1 })
    expect(count('search-current')).toBe(1) // page 1's match is the current one
    expect(count('search')).toBe(0) // page 2 has no text layer yet
    layout!(undefined) // a zoom
    expect(count('search-current')).toBe(1)
    built.add(2)
    layout!(2) // page 2's text layer is ready
    expect(count('search')).toBe(2)
    expect(search.step(1)).toEqual({ count: 3, current: 2 })
    expect(count('search')).toBe(2) // the other two
    expect(count('search-current')).toBe(1)
  })

  it('starts at the match nearest the reading, scrolls to it as the user\'s own scroll, and Close removes every band', async () => {
    const { search, follow } = make(2)
    built.add(1)
    expect(search.search('fox')).toEqual({ count: 3, current: 2 })
    await vi.waitFor(() => expect(follow.userScroll).toHaveBeenCalled())
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'instant' })
    expect(count('search') + count('search-current')).toBe(3)
    search.close()
    expect(pagesEl.querySelectorAll('.os-bands--search .os-band, .os-bands--search-current .os-band')).toHaveLength(0)
    expect(search.search('')).toEqual({ count: 0, current: 0 })
  })

  it('a new query clears the old matches', async () => {
    const { search } = make()
    built.add(1)
    built.add(2)
    search.search('fox')
    expect(count('search') + count('search-current')).toBe(3)
    expect(search.search('quick')).toEqual({ count: 1, current: 1 })
    expect(count('search')).toBe(0)
    expect(count('search-current')).toBe(1)
  })
})
