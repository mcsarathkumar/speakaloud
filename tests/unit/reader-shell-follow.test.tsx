// The reader shell's "Scroll to listening" button and follow-scroll pause (with a fake IntersectionObserver), and auto
// speed wired through the saved settings.
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import { ReaderShell, type ReaderShellProps } from '../../src/reader/reader-shell'
import { FollowScroll } from '../../src/reader/follow-scroll'
import { SentenceTargets } from '../../src/formats/pdf/sentence-targets'
import type { PlaybackState, SentenceItem } from '../../src/shared/types'

type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown

const fake = installChromeFake()
let listeners: Listener[]
let sent: { type: string; [k: string]: unknown }[]
let root: HTMLElement

/** A fake IntersectionObserver: tests say when an observed element enters or leaves the viewport. */
class FakeIO {
  static all: FakeIO[] = []
  observed = new Set<Element>()
  disconnected = false
  constructor(private cb: IntersectionObserverCallback, public options?: IntersectionObserverInit) {
    FakeIO.all.push(this)
  }
  observe(el: Element) { this.observed.add(el) }
  unobserve(el: Element) { this.observed.delete(el) }
  disconnect() { this.disconnected = true; this.observed.clear() }
  takeRecords() { return [] }
  static live(): FakeIO[] { return FakeIO.all.filter((o) => !o.disconnected) }
  static watching(): Element[] { return FakeIO.live().flatMap((o) => [...o.observed]) }
  /** Reports `el` in or out of the viewport to every live observer watching it. */
  static set(el: Element, inView: boolean, rect: { bottom?: number } = {}, rootBounds: { top?: number } | null = null) {
    act(() => {
      for (const o of FakeIO.live()) {
        const entry = { target: el, isIntersecting: inView, boundingClientRect: { top: 900, bottom: 920, ...rect } /* below the viewport by default */, rootBounds }
        if (o.observed.has(el)) o.cb([entry as unknown as IntersectionObserverEntry], o as unknown as IntersectionObserver)
      }
    })
  }
}

const words = (n: number, w = 'word') => Array.from({ length: n }, () => w).join(' ') + '.'
const items: SentenceItem[] = [0, 1, 2, 3, 4, 5].map((i) => ({ id: i, text: words(300), paragraph: i }))
// Sentence i is item i of page 1 (sentences 0-3) or page 2 (4-5).
const spans = items.map((_, i) => ({ page: i < 4 ? 1 : 2, itemIndexes: [i < 4 ? i : i - 4] }))

beforeEach(() => {
  fake.reset()
  listeners = []
  sent = []
  FakeIO.all = []
  vi.stubGlobal('IntersectionObserver', FakeIO)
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
  document.body.innerHTML = '<div id="root"></div><main id="pages"></main>'
  root = document.getElementById('root')!
})
afterEach(() => {
  act(() => render(null, root))
  vi.unstubAllGlobals()
})

const settle = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) })
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const stored = async () => ((await chrome.storage.sync.get('settings')).settings ?? {}) as Record<string, unknown>
const cmds = () => sent.filter((m) => m.type !== 'cmd/get-snapshot')
const scrollBtn = () => [...root.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? '').endsWith('scroll to listening'))
const state = (status: PlaybackState['status'], index = 0): PlaybackState => ({ status, index, total: items.length, voice: 'default', speed: 1 })

function deliver(msg: unknown) {
  act(() => { for (const l of listeners) l(msg, { id: 'ext' }, () => {}) })
}
const sentence = (index: number) => deliver({ type: 'evt/sentence', index, sourceTabId: 12 })
const setState = (s: PlaybackState) => deliver({ type: 'evt/state', state: s, sourceTabId: 12 })

/** Text-layer spans for page `page` registered like the viewer does when it renders that page. */
function renderPage(targets: SentenceTargets, page: number): HTMLElement[] {
  const pagesEl = document.getElementById('pages')!
  const divs = spans.filter((s) => s.page === page).map((_, i) => {
    const s = document.createElement('span')
    s.textContent = `p${page} s${i}`
    s.scrollIntoView = vi.fn()
    pagesEl.append(s)
    return s
  })
  act(() => targets.register(page, divs))
  return divs
}

async function mount(p: Partial<ReaderShellProps> = {}) {
  const targets = new SentenceTargets()
  targets.setSpans(spans)
  const follow = new FollowScroll(window) // the shell attaches its listeners
  const onSentence = vi.fn()
  const props: ReaderShellProps = {
    title: 'long.pdf', tabId: 12, items, notice: null, localState: null, startIndexForPlay: () => 0,
    onSentence, onIdle: () => {}, clickDelayMs: 0, pages: document.getElementById('pages'), targets, follow, ...p,
  }
  act(() => render(<ReaderShell {...props} />, root))
  await settle()
  return { targets, follow, onSentence }
}
const wheel = () => act(() => { window.dispatchEvent(new WheelEvent('wheel', { deltaY: 600 })) })

describe('Scroll to listening', () => {
  it('shows the word being read: the first until the timing comes, then whichever the audio is at', async () => {
    await chrome.storage.sync.set({ settings: { followScroll: false } })
    const spoken: SentenceItem[] = [{ id: 0, text: 'Alpha beta, gamma.', paragraph: 0 }]
    const { targets } = await mount({ items: spoken })
    const page1 = renderPage(targets, 1)
    setState(state('playing'))
    sentence(0)
    FakeIO.set(page1[0]!, false)
    expect(scrollBtn()!.textContent).toBe('Alpha')
    const at = (position: number) =>
      deliver({ type: 'evt/timing', index: 0, duration: 10, position, rate: 1, at: Date.now(), playing: false, sourceTabId: 12 })
    at(3)
    expect(scrollBtn()!.textContent).toBe('beta')
    at(9.9)
    expect(scrollBtn()!.textContent).toBe('gamma')
    expect(scrollBtn()!.getAttribute('aria-label')).toBe('gamma, scroll to listening')
  })

  it('appears when the user scrolls the current sentence out of view, and goes when it returns or when idle', async () => {
    const { targets } = await mount()
    const page1 = renderPage(targets, 1)
    setState(state('playing'))
    sentence(0)
    expect(FakeIO.watching()).toEqual([page1[0]]) // the current sentence's first span, in the viewport (root: null)
    expect(FakeIO.live()[0]!.options?.root ?? null).toBeNull()
    FakeIO.set(page1[0]!, true)
    expect(scrollBtn()).toBeUndefined()

    wheel()
    FakeIO.set(page1[0]!, false)
    expect(scrollBtn()).toBeTruthy()
    expect(scrollBtn()!.dataset.direction).toBe('down') // the span is below the viewport
    FakeIO.set(page1[0]!, false, { bottom: -10 }, { top: 48 })
    expect(scrollBtn()!.dataset.direction).toBe('up')
    FakeIO.set(page1[0]!, true) // scrolled back
    expect(scrollBtn()).toBeUndefined()

    FakeIO.set(page1[0]!, false)
    expect(scrollBtn()).toBeTruthy()
    setState(state('paused'))
    expect(scrollBtn()).toBeTruthy() // paused still counts
    setState(state('idle'))
    expect(scrollBtn()).toBeUndefined()
    expect(FakeIO.watching()).toEqual([])
  })

  it('re-attaches the observer when the sentence changes, and when its page gets a text layer', async () => {
    const { targets } = await mount()
    const page1 = renderPage(targets, 1)
    setState(state('playing'))
    sentence(1)
    expect(FakeIO.watching()).toEqual([page1[1]])
    sentence(4) // page 2 has no text layer yet: no span to watch, which counts as out of view
    expect(FakeIO.watching()).toEqual([])
    const page2 = renderPage(targets, 2)
    expect(FakeIO.watching()).toEqual([page2[0]])
  })

  it('while the viewer follows by itself (no user scroll), a sentence out of view shows no button; a wheel does', async () => {
    const { targets } = await mount() // followScroll and highlight on (defaults)
    const page1 = renderPage(targets, 1)
    setState(state('playing'))
    sentence(0)
    FakeIO.set(page1[0]!, false) // e.g. a smooth follow-scroll on its way
    expect(scrollBtn()).toBeUndefined()
    sentence(4) // page 2 has no text layer yet: out of view, but the viewer is about to render and follow it
    expect(scrollBtn()).toBeUndefined()
    wheel() // now the user scrolled it away
    expect(scrollBtn()).toBeTruthy()
  })

  it('with follow-scroll off, shows whenever the current sentence is out of view (no scroll needed)', async () => {
    await chrome.storage.sync.set({ settings: { followScroll: false } })
    const { targets } = await mount()
    const page1 = renderPage(targets, 1)
    setState(state('playing'))
    sentence(0)
    FakeIO.set(page1[0]!, false)
    expect(scrollBtn()).toBeTruthy()
    sentence(4) // a page not rendered yet is out of view
    expect(scrollBtn()).toBeTruthy()
  })

  it('clicking it centres the current sentence and resumes following', async () => {
    const { targets, onSentence, follow } = await mount()
    const page1 = renderPage(targets, 1)
    setState(state('playing'))
    sentence(0)
    expect(onSentence).toHaveBeenLastCalledWith(0, expect.anything(), true)
    wheel()
    FakeIO.set(page1[0]!, false)
    sentence(1) // the user scrolled away: the viewer must not scroll back to it
    expect(onSentence).toHaveBeenLastCalledWith(1, expect.anything(), false)
    FakeIO.set(page1[1]!, false)
    act(() => scrollBtn()!.click())
    expect(page1[1]!.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'center' }))
    expect(follow.userScrolled).toBe(false)
    expect(scrollBtn()).toBeUndefined() // hidden at once: the viewer follows again (before the observer reports)
    FakeIO.set(page1[1]!, true)
    expect(scrollBtn()).toBeUndefined()
    sentence(2)
    expect(onSentence).toHaveBeenLastCalledWith(2, expect.anything(), true)
    expect(cmds()).toEqual([]) // nothing sent: scrolling is local
  })

  it('a click-to-jump resumes following', async () => {
    const { targets, onSentence } = await mount()
    const page1 = renderPage(targets, 1)
    setState(state('playing'))
    sentence(0)
    wheel()
    FakeIO.set(page1[0]!, false)
    sentence(1)
    expect(onSentence).toHaveBeenLastCalledWith(1, expect.anything(), false)
    FakeIO.set(page1[1]!, false)
    expect(scrollBtn()).toBeTruthy()
    act(() => { page1[3]!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail: 1 })) })
    expect(cmds()).toEqual([{ type: 'cmd/jump', index: 3 }])
    expect(scrollBtn()).toBeUndefined()
    sentence(3)
    expect(onSentence).toHaveBeenLastCalledWith(3, expect.anything(), true)
  })

  for (const [name, cmd, status] of [
    ['Resume', 'cmd/resume', 'paused'],
    ['Previous sentence', 'cmd/prev', 'playing'],
    ['Next sentence', 'cmd/next', 'playing'],
  ] as const) {
    it(`the pill's ${name} resumes following (${cmd}) and hides the button`, async () => {
      const { targets, onSentence } = await mount()
      const page1 = renderPage(targets, 1)
      setState(state('playing'))
      sentence(1)
      wheel()
      FakeIO.set(page1[1]!, false)
      sentence(2)
      expect(onSentence).toHaveBeenLastCalledWith(2, expect.anything(), false)
      FakeIO.set(page1[2]!, false)
      setState(state(status, 2))
      expect(scrollBtn()).toBeTruthy()
      act(() => root.querySelector<HTMLButtonElement>(`.rd-pill button[aria-label="${name}"]`)!.click())
      expect(cmds()).toEqual([{ type: cmd }])
      expect(scrollBtn()).toBeUndefined()
      sentence(3)
      expect(onSentence).toHaveBeenLastCalledWith(3, expect.anything(), true)
    })
  }

  for (const [name, cmd] of [['Pause', 'cmd/pause'], ['Close player', 'cmd/stop']] as const) {
    it(`the pill's ${name} does not resume following (${cmd})`, async () => {
      const { targets, follow, onSentence } = await mount()
      const page1 = renderPage(targets, 1)
      setState(state('playing'))
      sentence(1)
      wheel()
      FakeIO.set(page1[1]!, false)
      expect(follow.userScrolled).toBe(true)
      act(() => root.querySelector<HTMLButtonElement>(`.rd-pill button[aria-label="${name}"]`)!.click())
      expect(cmds()).toEqual([{ type: cmd }])
      expect(follow.userScrolled).toBe(true)
      expect(follow.paused).toBe(true)
      sentence(2)
      expect(onSentence).toHaveBeenLastCalledWith(2, expect.anything(), false)
    })
  }

  it('Mute does not resume following', async () => {
    const { targets, follow } = await mount()
    const page1 = renderPage(targets, 1)
    setState(state('playing'))
    sentence(0)
    wheel()
    FakeIO.set(page1[0]!, false)
    act(() => root.querySelector<HTMLButtonElement>('.rd-pill button[aria-label="Mute"]')!.click())
    expect(follow.userScrolled).toBe(true)
    expect(scrollBtn()).toBeTruthy()
  })

  it('Play from idle resumes following', async () => {
    const { targets, onSentence, follow } = await mount()
    renderPage(targets, 1)
    wheel()
    act(() => follow.setInView(false))
    expect(follow.paused).toBe(true)
    setState(state('idle'))
    act(() => root.querySelector<HTMLButtonElement>('button[aria-label="Play"]')!.click())
    expect(follow.userScrolled).toBe(false)
    setState(state('playing'))
    act(() => follow.setInView(false)) // out of view while the viewer brings the start into view
    expect(scrollBtn()).toBeUndefined() // Play resumed following: hidden
    setState(state('loading'))
    sentence(0)
    expect(onSentence).toHaveBeenLastCalledWith(0, expect.anything(), true)
  })
})

describe('auto speed through the saved settings', () => {
  const speedSaved = async () => {
    await wait(200) // speed saves are debounced (150 ms)
    return (await stored()).speed
  }

  it('steps 0.05 once at 650 words (300-word sentences: at the third) and again at 1,300, through settings only', async () => {
    await chrome.storage.sync.set({ settings: { autoSpeed: true, speed: 1 } })
    const onChanged = vi.fn()
    chrome.storage.onChanged.addListener(onChanged)
    await mount()
    setState(state('playing'))
    sentence(0)
    sentence(1)
    expect(await speedSaved()).toBe(1)
    sentence(2)
    expect(await speedSaved()).toBe(1.05)
    const writes = onChanged.mock.calls.length
    await wait(300) // the settings echo must not cause another step
    expect(onChanged.mock.calls.length).toBe(writes)
    expect(root.querySelector('.rd-pill__speed')?.textContent).toBe('1.05')
    sentence(3)
    expect(await speedSaved()).toBe(1.05)
    sentence(4)
    expect(await speedSaved()).toBe(1.1)
    expect(sent.some((m) => m.type === 'cmd/set-speed' || m.type === 'cmd/set-voice' || m.type === 'cmd/configure')).toBe(false)
  })

  it('off: never changes the speed', async () => {
    await chrome.storage.sync.set({ settings: { autoSpeed: false, speed: 1 } })
    await mount()
    setState(state('playing'))
    for (let i = 0; i < 6; i++) sentence(i)
    expect(await speedSaved()).toBe(1)
  })

  it('a backward jump does not count sentences twice', async () => {
    await chrome.storage.sync.set({ settings: { autoSpeed: true, speed: 1 } })
    await mount()
    setState(state('playing'))
    sentence(0)
    sentence(1) // 600
    sentence(0)
    sentence(1) // still 600, not 1,200
    expect(await speedSaved()).toBe(1)
    sentence(2) // 900
    expect(await speedSaved()).toBe(1.05)
    sentence(0)
    sentence(1)
    sentence(2)
    sentence(3) // 1,200
    expect(await speedSaved()).toBe(1.05)
  })

  it('a new read (evt/doc) and switching the toggle reset the count', async () => {
    await chrome.storage.sync.set({ settings: { autoSpeed: true, speed: 1 } })
    await mount()
    setState(state('playing'))
    for (const i of [0, 1, 2, 3]) sentence(i) // 1,200: one step, at sentence 2
    expect(await speedSaved()).toBe(1.05)
    deliver({ type: 'evt/doc', items, sourceTabId: 12 })
    setState(state('loading', 0))
    sentence(0) // 300 of the new read (without the reset, 0-2 would be counted already and nothing would change)
    sentence(1) // 600
    expect(await speedSaved()).toBe(1.05)
    sentence(2) // 900: the new read's first boundary
    expect(await speedSaved()).toBe(1.1)
    await act(async () => { await chrome.storage.sync.set({ settings: { autoSpeed: false, speed: 1 } }) })
    await act(async () => { await chrome.storage.sync.set({ settings: { autoSpeed: true, speed: 1 } }) })
    await settle()
    sentence(3) // 300 since the toggle came back on (without that reset: 1,200 of this read)
    sentence(4) // 600 (without it: 1,500, a second boundary)
    expect(await speedSaved()).toBe(1)
    sentence(5) // 900
    expect(await speedSaved()).toBe(1.05)
  })

  it('respects the cap and never lowers a faster speed', async () => {
    await chrome.storage.sync.set({ settings: { autoSpeed: true, speed: 2.5 } })
    await mount()
    setState(state('playing'))
    for (let i = 0; i < 6; i++) sentence(i)
    expect(await speedSaved()).toBe(2.5)
    await act(async () => { await chrome.storage.sync.set({ settings: { autoSpeed: true, speed: 2.8 } }) })
    deliver({ type: 'evt/doc', items, sourceTabId: 12 })
    for (let i = 0; i < 6; i++) sentence(i)
    expect(await speedSaved()).toBe(2.8)
  })
})
