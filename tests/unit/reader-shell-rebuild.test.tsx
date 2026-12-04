// Auto-Skip rebuilds mid-read (use-read-rebuild.ts): when the viewer hands the shell new items (and mapIndex), a read
// in progress restarts at the mapped sentence, paused stays paused, idle sends nothing.
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import type { PlaybackState, SentenceItem } from '../../src/shared/types'

const { ReaderShell } = await import('../../src/pdf/reader-shell')
type ShellProps = Parameters<typeof ReaderShell>[0]

const fake = installChromeFake()
type Msg = { type: string; [k: string]: unknown }
let sent: Msg[]
let listeners: ((m: unknown, s: unknown, r: () => void) => unknown)[]
let root: HTMLElement

const mk = (texts: string[]): SentenceItem[] => texts.map((text, id) => ({ id, text, paragraph: id }))
const OLD = mk(['A.', 'B.', 'C.', 'D.'])
const NEW = mk(['Head.', 'A.', 'B.', 'C.', 'D.', 'E.', 'F.'])
const TAB = 12

beforeEach(() => {
  fake.reset()
  sent = []
  listeners = []
  const c = globalThis.chrome as unknown as Record<string, unknown>
  c.runtime = {
    id: 'ext',
    onMessage: { addListener: (l: (typeof listeners)[number]) => listeners.push(l), removeListener: () => {} },
    sendMessage: vi.fn(async (m: Msg) => {
      sent.push(m)
      return m.type === 'cmd/get-snapshot' ? { state: { status: 'idle', index: 0, total: 0, voice: 'default', speed: 1 }, items: [], sourceTabId: null } : undefined
    }),
  }
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
})
afterEach(() => {
  act(() => render(null, root))
  vi.unstubAllGlobals()
})

const settle = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) })
const base = (p: Partial<ShellProps> = {}): ShellProps => ({
  title: 'a.pdf', tabId: TAB, items: OLD, notice: null, localState: null,
  startIndexForPlay: () => 0, onSentence: () => {}, onIdle: () => {}, ...p,
})
async function mount(p: Partial<ShellProps> = {}) {
  act(() => render(<ReaderShell {...base(p)} />, root))
  await settle()
}
const rerender = (p: Partial<ShellProps>) => act(() => render(<ReaderShell {...base(p)} />, root))
const evt = (m: object) => act(() => { for (const l of listeners) l(m, { id: 'ext' }, () => {}) })
const state = (status: PlaybackState['status'], index: number, total = OLD.length): PlaybackState => ({ status, index, total, voice: 'default', speed: 1 })
const reads = () => sent.filter((m) => m.type === 'cmd/read')

describe('ReaderShell: rebuilt items mid-read', () => {
  for (const status of ['playing', 'loading'] as const) {
    it(`while ${status}: exactly one cmd/read at mapIndex(index), not paused`, async () => {
      await mount()
      evt({ type: 'evt/state', state: state(status, 2), sourceTabId: TAB })
      evt({ type: 'evt/sentence', index: 2, sourceTabId: TAB })
      const mapIndex = vi.fn(() => 5)
      rerender({ items: NEW, mapIndex })
      await settle()
      expect(mapIndex).toHaveBeenCalledWith(2)
      expect(reads()).toEqual([{ type: 'cmd/read', items: NEW, sourceTabId: TAB, startIndex: 5 }])
    })
  }

  it('while paused: the same with paused: true', async () => {
    await mount()
    evt({ type: 'evt/sentence', index: 1, sourceTabId: TAB })
    evt({ type: 'evt/state', state: state('paused', 1), sourceTabId: TAB })
    rerender({ items: NEW, mapIndex: () => 5 })
    await settle()
    expect(reads()).toEqual([{ type: 'cmd/read', items: NEW, sourceTabId: TAB, startIndex: 5, paused: true }])
  })

  // state.index is where Play goes on from; the last evt/sentence can be one behind it: the next (prefetched)
  // sentence was selected but paused before its audio started, or the sentence ended just after Pause.
  for (const status of ['paused', 'playing'] as const) {
    it(`maps from the resume position (state.index), not the last evt/sentence: ${status}`, async () => {
      await mount()
      evt({ type: 'evt/state', state: state('playing', 1), sourceTabId: TAB })
      evt({ type: 'evt/sentence', index: 1, sourceTabId: TAB })
      evt({ type: 'evt/state', state: state('playing', 2), sourceTabId: TAB }) // no evt/sentence 2 yet
      if (status === 'paused') evt({ type: 'evt/state', state: state('paused', 2), sourceTabId: TAB })
      const mapIndex = vi.fn((i: number) => i)
      rerender({ items: NEW, mapIndex })
      await settle()
      expect(mapIndex).toHaveBeenCalledWith(2)
      expect(reads()[0]).toMatchObject({ startIndex: 2 })
    })
  }

  it('after an error with a document: paused: true; an error with nothing loaded sends nothing', async () => {
    await mount()
    evt({ type: 'evt/state', state: { ...state('error', 3), error: { kind: 'synthesis-failed', message: 'x' } }, sourceTabId: TAB })
    rerender({ items: NEW, mapIndex: () => 4 })
    await settle()
    expect(reads()).toEqual([{ type: 'cmd/read', items: NEW, sourceTabId: TAB, startIndex: 4, paused: true }])
    sent.length = 0
    evt({ type: 'evt/state', state: { ...state('error', 0, 0), error: { kind: 'synthesis-failed', message: 'x' } }, sourceTabId: TAB })
    rerender({ items: OLD, mapIndex: () => 1 })
    await settle()
    expect(reads()).toEqual([])
  })

  it('while idle: nothing is sent', async () => {
    await mount()
    rerender({ items: NEW, mapIndex: () => 5 })
    await settle()
    expect(reads()).toEqual([])
  })

  it('the first items (null to an array) send nothing, even while another read of this tab plays', async () => {
    await mount({ items: null })
    evt({ type: 'evt/state', state: state('playing', 2), sourceTabId: TAB })
    rerender({ items: NEW, mapIndex: () => 5 })
    await settle()
    expect(reads()).toEqual([])
  })

  it('a re-render with the same items array sends nothing', async () => {
    await mount()
    evt({ type: 'evt/state', state: state('playing', 2), sourceTabId: TAB })
    rerender({ items: OLD, title: 'b.pdf' })
    await settle()
    expect(reads()).toEqual([])
  })

  it('without mapIndex the index is kept (clamped to the new items)', async () => {
    await mount()
    evt({ type: 'evt/state', state: state('playing', 3), sourceTabId: TAB })
    evt({ type: 'evt/sentence', index: 3, sourceTabId: TAB })
    rerender({ items: mk(['A.', 'B.']) })
    await settle()
    expect(reads()).toEqual([{ type: 'cmd/read', items: mk(['A.', 'B.']), sourceTabId: TAB, startIndex: 1 }])
  })

  it('new items with nothing left to read stop a read in progress', async () => {
    await mount()
    evt({ type: 'evt/state', state: state('playing', 2), sourceTabId: TAB })
    rerender({ items: [], mapIndex: () => 0 })
    await settle()
    expect(reads()).toEqual([])
    expect(sent.filter((m) => m.type === 'cmd/stop')).toHaveLength(1)
  })

  it('a paused rebuild highlights the paused sentence again and a second rebuild maps from it', async () => {
    const onSentence = vi.fn()
    await mount({ onSentence })
    evt({ type: 'evt/sentence', index: 1, sourceTabId: TAB })
    evt({ type: 'evt/state', state: state('paused', 1), sourceTabId: TAB })
    rerender({ items: NEW, mapIndex: () => 2, onSentence })
    await settle()
    onSentence.mockClear()
    // what the offscreen answers to cmd/read { paused: true, startIndex: 2 }
    evt({ type: 'evt/doc', items: NEW, sourceTabId: TAB })
    evt({ type: 'evt/state', state: state('paused', 2, NEW.length), sourceTabId: TAB })
    expect(onSentence.mock.calls.map((c) => c[0])).toEqual([2])
    expect(root.querySelector('.rd-shell')!.getAttribute('data-position')).toBe(`3 / ${NEW.length}`)
    const mapIndex = vi.fn((i: number) => i - 1)
    sent.length = 0
    rerender({ items: OLD, mapIndex, onSentence })
    await settle()
    expect(mapIndex).toHaveBeenCalledWith(2)
    expect(reads()).toEqual([{ type: 'cmd/read', items: OLD, sourceTabId: TAB, startIndex: 1, paused: true }])
  })

  it('two toggles while paused at an unchanged position: the second maps from that position, not 0', async () => {
    const onSentence = vi.fn()
    await mount({ onSentence })
    evt({ type: 'evt/sentence', index: 2, sourceTabId: TAB })
    evt({ type: 'evt/state', state: state('paused', 2), sourceTabId: TAB })
    const same = mk(['A.', 'B.', 'C!', 'D.']) // a text rule changed one sentence: same count, same index
    rerender({ items: same, mapIndex: (i) => i, onSentence })
    await settle()
    expect(reads().at(-1)).toMatchObject({ startIndex: 2, paused: true })
    // the offscreen's answer: evt/doc, then the (forced) paused state at the same index
    evt({ type: 'evt/doc', items: same, sourceTabId: TAB })
    evt({ type: 'evt/state', state: state('paused', 2), sourceTabId: TAB })
    expect(onSentence).toHaveBeenLastCalledWith(2, expect.anything(), expect.anything())
    rerender({ items: OLD, mapIndex: (i) => i, onSentence })
    await settle()
    expect(reads().at(-1)).toMatchObject({ startIndex: 2, paused: true })
  })

  it('a later paused state (a plain pause) does not re-highlight', async () => {
    const onSentence = vi.fn()
    await mount({ onSentence })
    evt({ type: 'evt/doc', items: OLD, sourceTabId: TAB })
    evt({ type: 'evt/state', state: state('loading', 0), sourceTabId: TAB })
    evt({ type: 'evt/sentence', index: 0, sourceTabId: TAB })
    onSentence.mockClear()
    evt({ type: 'evt/state', state: state('paused', 0), sourceTabId: TAB })
    expect(onSentence).not.toHaveBeenCalled()
  })

  it('the Auto-Skip dialog saves through the settings only: no cmd/* is sent, and it opens outside the header', async () => {
    await mount()
    act(() => root.querySelector<HTMLButtonElement>('button[aria-label="Settings"]')!.click())
    const opener = [...root.querySelectorAll('button')].find((b) => b.textContent!.startsWith('Auto-Skip Content'))!
    act(() => opener.click())
    const dialog = root.querySelector('[role="dialog"]')!
    expect(dialog.closest('.rd-header')).toBeNull()
    const urls = [...dialog.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find((b) => b.textContent!.startsWith('URLs'))!
    act(() => urls.click())
    await settle()
    const stored = (await chrome.storage.sync.get('settings')).settings as { skip: Record<string, boolean> }
    expect(stored.skip.urls).toBe(false)
    expect(stored.skip.headers).toBe(true)
    expect(sent.filter((m) => m.type !== 'cmd/get-snapshot')).toEqual([])
    expect(urls.getAttribute('aria-checked')).toBe('false')
  })

  it('the "everything is skipped" notice has a button that opens the Auto-Skip dialog', async () => {
    await mount({ items: null, notice: { kind: 'all-skipped', message: 'Everything here is skipped by Auto-Skip Content.' } })
    const card = root.querySelector('.pdf-notice[data-notice-kind="all-skipped"]')!
    expect(card.textContent).toContain('Everything here is skipped by Auto-Skip Content.')
    const button = [...card.querySelectorAll('button')].find((b) => b.textContent === 'Auto-Skip settings')!
    expect(button).toBeDefined()
    act(() => button.click())
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('Auto-Skip Content')
  })

  it('a late evt/sentence of the old read (after the rebuild, before its evt/doc) is ignored', async () => {
    const onSentence = vi.fn()
    await mount({ onSentence })
    evt({ type: 'evt/state', state: state('playing', 1), sourceTabId: TAB })
    evt({ type: 'evt/sentence', index: 1, sourceTabId: TAB })
    rerender({ items: NEW, mapIndex: () => 2, onSentence })
    await settle()
    onSentence.mockClear()
    evt({ type: 'evt/sentence', index: 2, sourceTabId: TAB }) // the old queue moved on: an index into the OLD items
    expect(onSentence).not.toHaveBeenCalled()
    evt({ type: 'evt/doc', items: NEW, sourceTabId: TAB })
    evt({ type: 'evt/state', state: state('loading', 2, NEW.length), sourceTabId: TAB })
    evt({ type: 'evt/sentence', index: 2, sourceTabId: TAB })
    expect(onSentence.mock.calls.map((c) => c[0])).toEqual([2])
  })

  it('a highlight toggle between a rebuild and its evt/doc draws nothing (the index is of the old items)', async () => {
    const onSentence = vi.fn()
    await mount({ onSentence })
    evt({ type: 'evt/state', state: state('playing', 1), sourceTabId: TAB })
    evt({ type: 'evt/sentence', index: 1, sourceTabId: TAB })
    rerender({ items: NEW, mapIndex: () => 2, onSentence })
    await settle()
    onSentence.mockClear()
    await act(async () => { await chrome.storage.sync.set({ settings: { highlight: false } }) })
    await settle()
    expect(onSentence).not.toHaveBeenCalled()
  })
})

// Until the offscreen answers a rebuild, state.index and evt/sentence are still about the previous items.
describe('ReaderShell: a second rebuild before the first is answered', () => {
  const NEWER = mk(['Top.', 'Head.', 'A.', 'B.', 'C.', 'D.', 'E.', 'F.'])
  const plusOne = (i: number) => i + 1
  const answer = (items: SentenceItem[], index: number) => {
    evt({ type: 'evt/doc', items: structuredClone(items), sourceTabId: TAB })
    evt({ type: 'evt/state', state: state('paused', index, items.length), sourceTabId: TAB })
  }
  /** Paused at 2 in OLD, then rebuilt to NEW: cmd/read at 3 is on its way. */
  async function rebuilding(onSentence = vi.fn()) {
    await mount({ onSentence })
    evt({ type: 'evt/sentence', index: 2, sourceTabId: TAB })
    evt({ type: 'evt/state', state: state('paused', 2), sourceTabId: TAB })
    rerender({ items: NEW, mapIndex: plusOne, onSentence })
    await settle()
    expect(reads().at(-1)).toMatchObject({ startIndex: 3, paused: true })
    onSentence.mockClear()
    return onSentence
  }
  const again = async (items: SentenceItem[], onSentence: () => void) => {
    rerender({ items, mapIndex: plusOne, onSentence })
    await settle()
  }

  it('maps from the position it asked for, not the old read\'s index', async () => {
    const onSentence = await rebuilding()
    await again(NEWER, onSentence)
    expect(reads().at(-1)).toMatchObject({ items: NEWER, startIndex: 4, paused: true })
  })

  it('also between the answer\'s evt/doc and its state', async () => {
    const onSentence = await rebuilding()
    evt({ type: 'evt/doc', items: structuredClone(NEW), sourceTabId: TAB })
    await again(NEWER, onSentence)
    expect(reads().at(-1)).toMatchObject({ startIndex: 4 })
  })

  it('the first answer does not settle the second: its sentence is ignored and its index not used', async () => {
    const onSentence = await rebuilding()
    await again(NEWER, onSentence)
    answer(NEW, 3)
    expect(onSentence).not.toHaveBeenCalled() // NEW's index 3, while the spans are NEWER's
    await again(mk([...NEWER.map((i) => i.text), 'G.']), onSentence)
    expect(reads().at(-1)).toMatchObject({ startIndex: 5 })
  })

  it('a recreated offscreen document restores the old items first: that is not the answer', async () => {
    const onSentence = await rebuilding()
    answer(OLD, 2) // cmd/restore of the stored snapshot, before our cmd/read reaches the new document
    expect(onSentence).not.toHaveBeenCalled()
    await again(NEWER, onSentence)
    expect(reads().at(-1)).toMatchObject({ startIndex: 4 })
  })

  it('once answered, the next rebuild maps from the state again', async () => {
    const onSentence = await rebuilding()
    answer(NEW, 3)
    expect(onSentence.mock.calls.map((c) => c[0])).toEqual([3])
    evt({ type: 'evt/state', state: state('paused', 5, NEW.length), sourceTabId: TAB })
    await again(NEWER, onSentence)
    expect(reads().at(-1)).toMatchObject({ startIndex: 6 })
  })

  it('a read that ended is forgotten', async () => {
    const onSentence = await rebuilding()
    evt({ type: 'evt/state', state: state('idle', 0), sourceTabId: TAB })
    evt({ type: 'evt/state', state: state('playing', 1, NEW.length), sourceTabId: TAB })
    await again(NEWER, onSentence)
    expect(reads().at(-1)).toMatchObject({ startIndex: 2 })
  })
})
