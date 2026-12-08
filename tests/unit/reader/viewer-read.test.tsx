// The PDF viewer answers the worker's viewer/read (Alt+A, the context menu) like its pill's Play button: from the
// first sentence of the first page in view.
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../../support/chrome-fake'
import { ReaderShell, type ReaderShellProps } from '../../../src/reader/reader-shell'
import type { SentenceItem } from '../../../src/shared/types'

type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown

const fake = installChromeFake()
let listeners: Listener[]
let sent: { type: string; [k: string]: unknown }[]
let root: HTMLElement

const items: SentenceItem[] = [
  { id: 0, text: 'Reading a PDF.', paragraph: 0 },
  { id: 1, text: 'Second.', paragraph: 1 },
]
const WORKER = { id: 'ext', url: 'chrome-extension://ext/service-worker-loader.js' }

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
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
})
afterEach(() => {
  act(() => render(null, root))
  vi.unstubAllGlobals()
})

const settle = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) })
async function mount(p: Partial<ReaderShellProps> = {}) {
  const props: ReaderShellProps = {
    title: 'a.pdf', tabId: 12, items, notice: null, localState: null, startIndexForPlay: () => 0, onSentence: () => {}, onIdle: () => {}, ...p,
  }
  act(() => render(<ReaderShell {...props} />, root))
  await settle()
}
/** Delivers `msg` to every listener; returns what they returned and what they answered. */
function deliver(msg: unknown, sender: object = WORKER): { returned: unknown[]; answers: unknown[] } {
  const answers: unknown[] = []
  let returned: unknown[] = []
  act(() => {
    returned = listeners.map((l) => l(msg, sender, (r) => answers.push(r)))
  })
  return { returned, answers }
}
const reads = () => sent.filter((m) => m.type === 'cmd/read')

describe('viewer/read', () => {
  it.each(['page', 'selection', 'auto'])('mode %s reads the whole PDF as its own source, answering at once', async (mode) => {
    await mount()
    const { returned, answers } = deliver({ type: 'viewer/read', mode })
    expect(returned.every((r) => r === undefined)).toBe(true)
    expect(answers).toEqual([{ started: true }])
    expect(reads()).toEqual([{ type: 'cmd/read', items, sourceTabId: 12, startIndex: 0 }])
  })

  it('starts where Play would: the host start index (first sentence of the first page in view)', async () => {
    await mount({ startIndexForPlay: () => 1 })
    expect(deliver({ type: 'viewer/read', mode: 'auto' }).answers).toEqual([{ started: true }])
    expect(reads()).toEqual([{ type: 'cmd/read', items, sourceTabId: 12, startIndex: 1 }])
  })

  it('does not answer (no listener yet) and sends nothing before the tab id is known', async () => {
    await mount({ tabId: null })
    expect(deliver({ type: 'viewer/read', mode: 'auto' }).answers).toEqual([])
    expect(reads()).toEqual([])
  })

  it('answers started:false and sends nothing while the PDF has no sentences (loading or no text)', async () => {
    await mount({ items: null })
    const { answers } = deliver({ type: 'viewer/read', mode: 'auto' })
    expect(answers).toEqual([{ started: false }])
    expect(reads()).toEqual([])
  })

  it('uses the latest items after a re-render', async () => {
    await mount({ items: null })
    await mount({ items })
    expect(deliver({ type: 'viewer/read', mode: 'auto' }).answers).toEqual([{ started: true }])
    expect(reads()).toHaveLength(1)
  })

  it('ignores viewer/read from a content script (a tab sender) or another extension', async () => {
    await mount()
    const a = deliver({ type: 'viewer/read', mode: 'auto' }, { id: 'ext', tab: { id: 3 } })
    const b = deliver({ type: 'viewer/read', mode: 'auto' }, { id: 'other' })
    expect([...a.answers, ...b.answers]).toEqual([])
    expect(reads()).toEqual([])
  })

  it('still ignores cmd/* and tab/* and never returns true', async () => {
    await mount()
    const r = [
      ...deliver({ type: 'cmd/get-snapshot' }).returned,
      ...deliver({ type: 'tab/read', tabId: 12, mode: 'page' }).returned,
      ...deliver({ type: 'viewer/other' }).returned,
    ]
    expect(r.every((x) => x === undefined)).toBe(true)
    expect(reads()).toEqual([])
  })
})
