// The shell's word highlight wiring: evt/timing of this tab drives the word box; a timing never outlives its read
// (idle, a new read, a sentence loading) and never draws on items an Auto-Skip rebuild has replaced.
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import type { PdfSentenceSpan } from '../../src/pdf/pdf-items'
import type { PlaybackState, SentenceItem } from '../../src/shared/types'

const { ReaderShell } = await import('../../src/pdf/reader-shell')
type ShellProps = Parameters<typeof ReaderShell>[0]

const fake = installChromeFake()
type Msg = { type: string; [k: string]: unknown }
let listeners: ((m: unknown, s: unknown, r: () => void) => unknown)[]
let root: HTMLElement

const TEXTS = ['One two.', 'Three four.', 'Five six.']
const mk = (texts: string[]): SentenceItem[] => texts.map((text, id) => ({ id, text, paragraph: id }))
const spanOf = (text: string): PdfSentenceSpan => ({
  page: 1,
  itemIndexes: [0],
  source: { para: { page: 1, text, itemIndexes: [0], ranges: [{ itemIndex: 0, start: 0, end: text.length }] }, start: 0, end: text.length, cuts: [] },
})
const ITEMS = mk(TEXTS)
const SPANS = TEXTS.map(spanOf)
const TAB = 12
const drawWord = vi.fn()
const clearWord = vi.fn()

beforeEach(() => {
  fake.reset()
  listeners = []
  drawWord.mockClear()
  clearWord.mockClear()
  const c = globalThis.chrome as unknown as Record<string, unknown>
  c.runtime = {
    id: 'ext',
    onMessage: { addListener: (l: (typeof listeners)[number]) => listeners.push(l), removeListener: () => {} },
    sendMessage: vi.fn(async (m: Msg) =>
      m.type === 'cmd/get-snapshot' ? { state: { status: 'idle', index: 0, total: 0, voice: 'default', speed: 1 }, items: [], sourceTabId: null } : undefined),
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
  title: 'a.pdf', tabId: TAB, items: ITEMS, notice: null, localState: null,
  startIndexForPlay: () => 0, onSentence: () => {}, onIdle: () => {},
  spanAt: (i) => SPANS[i], drawWord, clearWord, ...p,
})
const mount = async (p: Partial<ShellProps> = {}) => {
  act(() => render(<ReaderShell {...base(p)} />, root))
  await settle()
}
const evt = (m: object) => act(() => { for (const l of listeners) l(m, { id: 'ext' }, () => {}) })
const state = (status: PlaybackState['status'], index: number): PlaybackState => ({ status, index, total: ITEMS.length, voice: 'default', speed: 1 })
/** A paused-clock timing at the start of sentence `index` of tab `tab`. */
const timing = (index: number, tab = TAB) =>
  ({ type: 'evt/timing', index, duration: 2, position: 0, rate: 1, at: Date.now(), playing: false, sourceTabId: tab })
const playSentence = (i: number) => {
  evt({ type: 'evt/state', state: state('playing', i), sourceTabId: TAB })
  evt(timing(i))
  evt({ type: 'evt/sentence', index: i, sourceTabId: TAB })
}

describe('ReaderShell: estimated word', () => {
  it('draws the first word of the sentence from its timing, and clears when the read ends', async () => {
    await mount()
    playSentence(1)
    expect(drawWord).toHaveBeenLastCalledWith(1, SPANS[1], 0, 5)
    clearWord.mockClear()
    evt({ type: 'evt/state', state: state('idle', 0), sourceTabId: TAB })
    expect(clearWord).toHaveBeenCalled()
  })

  it('ignores another tab\'s timings', async () => {
    await mount()
    evt({ type: 'evt/state', state: state('playing', 0), sourceTabId: TAB })
    evt(timing(0, 99))
    evt({ type: 'evt/sentence', index: 0, sourceTabId: TAB })
    expect(drawWord).not.toHaveBeenCalled()
  })

  it('does not reuse a timing once the sentence loads again (a replay of the same index)', async () => {
    await mount()
    playSentence(0)
    drawWord.mockClear()
    evt({ type: 'evt/state', state: state('loading', 0), sourceTabId: TAB })
    evt({ type: 'evt/state', state: state('playing', 0), sourceTabId: TAB })
    evt({ type: 'evt/sentence', index: 0, sourceTabId: TAB })
    expect(drawWord).not.toHaveBeenCalled()
  })

  it('never draws an old read\'s timing on rebuilt items', async () => {
    await mount()
    playSentence(1)
    drawWord.mockClear()
    const items = mk(['Head.', ...TEXTS])
    const spans = items.map((x) => spanOf(x.text))
    act(() => render(<ReaderShell {...base({ items, spanAt: (i) => spans[i], mapIndex: (i) => i + 1 })} />, root))
    await settle()
    evt(timing(1)) // late, from the old read's audio
    expect(drawWord).not.toHaveBeenCalled()
    evt({ type: 'evt/doc', items, sourceTabId: TAB })
    evt({ type: 'evt/state', state: state('playing', 2), sourceTabId: TAB })
    evt(timing(2))
    evt({ type: 'evt/sentence', index: 2, sourceTabId: TAB })
    expect(drawWord).toHaveBeenLastCalledWith(2, spans[2], 0, 5)
  })
})
