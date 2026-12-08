// The thumbnails panel: a long document draws only the thumbnails near the panel's viewport, the page in view is marked,
// a click goes to the page; and the renderer draws one at a time and lets go of what is not wanted.
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Thumbnails, type ThumbSource } from '../../../../src/reader/header/Thumbnails'
import { ThumbnailRenderer } from '../../../../src/pages/pdf/thumbnails'

/** A fake IntersectionObserver: nothing intersects until a test says which elements do. */
class FakeIO {
  static all: FakeIO[] = []
  observed = new Set<Element>()
  constructor(private cb: IntersectionObserverCallback) {
    FakeIO.all.push(this)
  }
  observe(el: Element): void {
    this.observed.add(el)
  }
  disconnect(): void {
    this.observed.clear()
  }
  show(pages: number[], isIntersecting = true): void {
    const entries = [...this.observed]
      .filter((el) => pages.includes(Number((el as HTMLElement).dataset.page)))
      .map((target) => ({ target, isIntersecting }) as unknown as IntersectionObserverEntry)
    this.cb(entries, this as unknown as IntersectionObserver)
  }
}

let root: HTMLElement
let setCurrent: (n: number) => void
const goToPage = vi.fn()
const onClose = vi.fn()
const released = vi.fn()
const draw = vi.fn((_n: number, _c: HTMLCanvasElement) => () => released(_n))
const source: ThumbSource = { draw, ratio: () => 1.3 }
const nav = {
  pageCount: 300,
  goToPage,
  onPageInView: (cb: (n: number) => void) => {
    setCurrent = cb
    cb(1)
    return () => {}
  },
}
const mount = (focusCurrent = false) => act(() => render(<Thumbnails nav={nav} source={source} onClose={onClose} focusCurrent={focusCurrent} />, root))
const io = () => FakeIO.all.at(-1)!
const button = (n: number) => root.querySelector<HTMLButtonElement>(`button[aria-label="Page ${n}"]`)!

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', FakeIO)
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q }))
  FakeIO.all = []
  vi.clearAllMocks()
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
})
afterEach(() => {
  act(() => render(null, root))
  vi.unstubAllGlobals()
})

describe('thumbnails panel', () => {
  it('lists every page as a button with its number and draws none until they are near', () => {
    mount()
    expect(root.querySelectorAll('button')).toHaveLength(300)
    expect(button(7).textContent).toBe('7')
    expect(draw).not.toHaveBeenCalled()
  })

  it('300 pages: only the ones near the viewport are drawn, and let go of when they leave', () => {
    mount()
    act(() => io().show([1, 2, 3, 4, 5, 6, 7, 8]))
    expect(draw).toHaveBeenCalledTimes(8)
    expect(root.querySelectorAll('canvas')).toHaveLength(8)
    act(() => io().show([1, 2, 3], false))
    expect(released.mock.calls.map((c) => c[0])).toEqual([1, 2, 3])
    expect(root.querySelectorAll('canvas')).toHaveLength(5)
    act(() => io().show([4, 5])) // still near: not drawn twice
    expect(draw).toHaveBeenCalledTimes(8)
  })

  it('letting go of the panel lets go of every thumbnail', () => {
    mount()
    act(() => io().show([1, 2]))
    act(() => render(null, root))
    expect(released).toHaveBeenCalledTimes(2)
  })

  it('marks the page in view and follows it', () => {
    mount()
    expect(button(1).getAttribute('aria-current')).toBe('page')
    act(() => setCurrent(42))
    expect(button(42).getAttribute('aria-current')).toBe('page')
    expect(root.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    expect(button(1).getAttribute('aria-current')).toBeNull()
  })

  it('a click goes to the page and leaves the panel open on a wide window', () => {
    mount()
    act(() => button(3).click())
    expect(goToPage).toHaveBeenCalledWith(3)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('on a narrow window a click goes to the page and closes the panel', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: true, media: q }))
    mount()
    act(() => button(3).click())
    expect(goToPage).toHaveBeenCalledWith(3)
    expect(onClose).toHaveBeenCalled()
  })

  it('Escape closes; the arrow keys move between thumbnails; only the page in view is a tab stop', () => {
    mount()
    expect(root.querySelectorAll('button[tabindex="0"]')).toHaveLength(1)
    button(1).focus()
    act(() => void button(1).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })))
    expect(document.activeElement).toBe(button(2))
    act(() => void button(2).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    expect(onClose).toHaveBeenCalled()
  })
})

describe('keeping the page in view visible', () => {
  let sets: number[]
  beforeEach(() => {
    sets = []
    vi.useFakeTimers({ toFake: ['Date'] })
    Object.defineProperty(HTMLElement.prototype, 'scrollTop', { configurable: true, get: () => 100, set: (v: number) => { sets.push(v) } })
  })
  afterEach(() => {
    vi.useRealTimers()
    delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollTop
  })
  const panel = () => root.querySelector('.rd-thumbs')!

  it('scrolls to the current page on open and when the page in view changes', () => {
    mount()
    expect(sets.length).toBe(1)
    act(() => setCurrent(9))
    expect(sets.length).toBe(2)
  })

  it('leaves the panel alone for a few seconds after the user wheels, presses or types in it, then follows again', () => {
    mount()
    let next = 10
    for (const e of [new WheelEvent('wheel', { bubbles: true }), new MouseEvent('pointerdown', { bubbles: true }), new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })]) {
      sets.length = 0
      act(() => void panel().dispatchEvent(e))
      act(() => setCurrent(next++))
      expect(sets).toEqual([])
      vi.setSystemTime(Date.now() + 5000)
      act(() => setCurrent(next++))
      expect(sets.length).toBe(1)
    }
  })

  it('a click on a thumbnail, or a jump from outside the panel, scrolls at once', () => {
    mount()
    act(() => void panel().dispatchEvent(new WheelEvent('wheel', { bubbles: true })))
    sets.length = 0
    act(() => button(3).click())
    act(() => setCurrent(3))
    expect(sets.length).toBe(1)
    act(() => void panel().dispatchEvent(new WheelEvent('wheel', { bubbles: true })))
    act(() => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))) // the page field
    sets.length = 0
    act(() => setCurrent(14))
    expect(sets.length).toBe(1)
  })

  it('focuses the current thumbnail when asked (opened by keyboard)', () => {
    mount(true)
    expect(document.activeElement).toBe(button(1))
  })
})

describe('thumbnail renderer', () => {
  function fakeDoc() {
    const gates: (() => void)[] = []
    const renders: number[] = []
    const cancels: number[] = []
    const cleaned: number[] = []
    const doc = {
      getPage: vi.fn(async (num: number) => ({
        getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale }),
        cleanup: () => void cleaned.push(num),
        render: () => {
          renders.push(num)
          return { promise: new Promise<void>((r) => gates.push(r)), cancel: () => cancels.push(num) }
        },
      })),
    }
    return { doc: doc as never, gates, renders, cancels, cleaned }
  }
  const flush = () => new Promise((r) => setTimeout(r, 0))

  it('draws one at a time, about 130 CSS pixels wide', async () => {
    const f = fakeDoc()
    const r = new ThumbnailRenderer(f.doc)
    const canvases = [1, 2, 3].map(() => document.createElement('canvas'))
    canvases.forEach((c, i) => r.draw(i + 1, c))
    await flush()
    expect(f.renders).toEqual([1])
    expect(canvases[0]!.width).toBe(130 * (window.devicePixelRatio || 1))
    f.gates[0]!()
    await flush()
    expect(f.renders).toEqual([1, 2])
    expect(canvases[0]!.dataset.drawn).toBe('true')
  })

  it('drops a waiting job and cancels the one being drawn when they are let go of', async () => {
    const f = fakeDoc()
    const r = new ThumbnailRenderer(f.doc)
    const [a, b, c] = [1, 2, 3].map(() => document.createElement('canvas'))
    const stopA = r.draw(1, a!)
    const stopB = r.draw(2, b!)
    r.draw(3, c!)
    await flush()
    stopB() // never drawn
    stopA() // being drawn: cancelled and emptied
    expect(f.cancels).toEqual([1])
    expect(a!.width).toBe(0)
    f.gates[0]!()
    await flush()
    expect(f.renders).toEqual([1, 3])
  })

  it('cleans the page up once drawn, and when let go of', async () => {
    const f = fakeDoc()
    const r = new ThumbnailRenderer(f.doc)
    const stop = r.draw(1, document.createElement('canvas'))
    await flush()
    expect(f.cleaned).toEqual([])
    f.gates[0]!()
    await flush()
    expect(f.cleaned).toEqual([1])
    stop()
    expect(f.cleaned).toEqual([1, 1])
  })
})
