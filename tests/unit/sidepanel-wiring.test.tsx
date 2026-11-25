// The side panel page: snapshot on mount, evt/* updates, jumps, and the listener rules shared by all UI pages.
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeEvent, installChromeFake } from '../support/chrome-fake'
import { SidePanel } from '../../src/sidepanel/SidePanel'
import type { Snapshot } from '../../src/shared/messages'
import type { PlaybackState, PlaybackStatus, SentenceItem } from '../../src/shared/types'

type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown

const fake = installChromeFake()
let listeners: Listener[]
let sent: { type: string; [k: string]: unknown }[]
let snapshot: Snapshot
let root: HTMLElement

const items: SentenceItem[] = [
  { id: 0, text: 'One.', paragraph: 0 },
  { id: 1, text: 'Two.', paragraph: 0 },
  { id: 2, text: 'Three.', paragraph: 1 },
]
const other: SentenceItem[] = [{ id: 0, text: 'Other document.', paragraph: 0 }]
const st = (status: PlaybackStatus, index = 0, total = 3): PlaybackState => ({ status, index, total, voice: 'default', speed: 1 })

beforeEach(() => {
  fake.reset()
  listeners = []
  sent = []
  snapshot = { state: st('idle', 0, 0), items: [], sourceTabId: null }
  const c = globalThis.chrome as unknown as Record<string, unknown>
  c.runtime = {
    onMessage: {
      addListener: (l: Listener) => void listeners.push(l),
      removeListener: (l: Listener) => void (listeners = listeners.filter((x) => x !== l)),
    },
    sendMessage: vi.fn(async (m: { type: string }) => {
      sent.push(m)
      return m.type === 'cmd/get-snapshot' ? structuredClone(snapshot) : undefined
    }),
  }
  const tabs = chrome.tabs as unknown as Record<string, unknown>
  tabs.query = vi.fn(async () => [{ id: 5 }])
  tabs.onActivated = new FakeEvent()
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  Element.prototype.scrollIntoView = () => {}
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
})
afterEach(() => {
  act(() => render(null, root))
  vi.unstubAllGlobals()
})

const settle = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) })
async function mount() {
  act(() => render(<SidePanel />, root))
  await settle()
}
/** Delivers a broadcast like chrome.runtime.onMessage would; returns what each listener returned. */
async function deliver(msg: unknown): Promise<unknown[]> {
  let out: unknown[] = []
  act(() => {
    out = listeners.map((l) => l(msg, { id: 'ext' }, () => {}))
  })
  await settle()
  return out
}
const texts = () => [...root.querySelectorAll('button[data-index]')].map((b) => b.textContent)
const current = () => [...root.querySelectorAll('[aria-current="true"]')].map((b) => b.textContent)
const status = () => root.querySelector('.transport')!.getAttribute('data-status')
const commands = () => sent.filter((m) => m.type !== 'cmd/get-snapshot')

describe('SidePanel', () => {
  it('on mount asks for the snapshot and shows its sentences, marking the snapshot position of an active read', async () => {
    snapshot = { state: st('paused', 1), items, sourceTabId: 9 }
    await mount()
    expect(sent[0]).toEqual({ type: 'cmd/get-snapshot' })
    expect(texts()).toEqual(['One.', 'Two.', 'Three.'])
    expect(current()).toEqual(['Two.'])
    expect(status()).toBe('paused')
  })

  it('idle with nothing read: no list, a hint how to start, and the shared controls', async () => {
    await mount()
    expect(texts()).toEqual([])
    expect(root.textContent).toMatch(/Nothing is being read/)
    expect(root.querySelector('.transport')).not.toBeNull()
    expect(root.querySelector('select')).not.toBeNull() // VoiceSelect
    expect(root.querySelector('input[type="range"]')).not.toBeNull() // SpeedSlider
    await vi.waitFor(async () => {
      await settle()
      expect(root.querySelector('.health-banner')).not.toBeNull()
    })
  })

  it('evt/doc replaces the items (any source tab); evt/sentence moves the mark; evt/state does not', async () => {
    snapshot = { state: st('playing', 0), items, sourceTabId: 9 }
    await mount()
    await deliver({ type: 'evt/sentence', index: 2, sourceTabId: 9 })
    expect(current()).toEqual(['Three.'])
    await deliver({ type: 'evt/state', state: st('paused', 1), sourceTabId: 9 })
    expect(current()).toEqual(['Three.']) // state.index may run ahead of the sentence actually spoken
    expect(status()).toBe('paused')

    await deliver({ type: 'evt/doc', items: other, sourceTabId: 42 })
    expect(texts()).toEqual(['Other document.'])
    expect(current()).toEqual([])
    await deliver({ type: 'evt/sentence', index: 0, sourceTabId: 42 })
    expect(current()).toEqual(['Other document.'])
  })

  it('idle or error clears the mark but keeps the text', async () => {
    snapshot = { state: st('playing', 1), items, sourceTabId: 9 }
    await mount()
    await deliver({ type: 'evt/state', state: st('idle', 0, 0), sourceTabId: 9 })
    expect(current()).toEqual([])
    expect(texts()).toHaveLength(3)
  })

  it('a live event newer than the snapshot reply wins', async () => {
    let answer!: (s: Snapshot) => void
    ;(chrome.runtime as unknown as { sendMessage: unknown }).sendMessage = vi.fn((m: { type: string }) => {
      sent.push(m)
      return new Promise((r) => (answer = r))
    })
    act(() => render(<SidePanel />, root))
    await deliver({ type: 'evt/doc', items: other, sourceTabId: 1 })
    await deliver({ type: 'evt/state', state: st('playing', 0, 1), sourceTabId: 1 })
    await act(async () => answer({ state: st('paused', 1), items, sourceTabId: 9 }))
    await settle()
    expect(texts()).toEqual(['Other document.'])
    expect(status()).toBe('playing')
  })

  it('clicking a sentence while reading sends cmd/jump with its index', async () => {
    snapshot = { state: st('playing', 0), items, sourceTabId: 9 }
    await mount()
    act(() => (root.querySelectorAll('button[data-index]')[2] as HTMLButtonElement).click())
    expect(commands()).toEqual([{ type: 'cmd/jump', index: 2 }])
  })

  it('clicking a sentence while idle sends nothing and shows a hint', async () => {
    snapshot = { state: st('playing', 0), items, sourceTabId: 9 }
    await mount()
    await deliver({ type: 'evt/state', state: st('idle', 0, 0), sourceTabId: 9 })
    act(() => (root.querySelectorAll('button[data-index]')[2] as HTMLButtonElement).click())
    await settle()
    expect(commands()).toEqual([])
    expect(root.querySelector('[role="status"].reader-hint')?.textContent).toMatch(/Start reading/)
  })

  it('never answers or keeps a channel open for cmd/*, tab/* or evt/*, and never sends evt/*', async () => {
    snapshot = { state: st('playing', 0), items, sourceTabId: 9 }
    await mount()
    const returned = [
      ...(await deliver({ type: 'cmd/get-snapshot' })),
      ...(await deliver({ type: 'cmd/jump', index: 1 })),
      ...(await deliver({ type: 'tab/read', tabId: 5, mode: 'page' })),
      ...(await deliver({ type: 'evt/sentence', index: 1, sourceTabId: 9 })),
      ...(await deliver(null)),
    ]
    expect(returned.every((r) => r === undefined)).toBe(true)
    expect(current()).toEqual(['Two.'])
    expect(sent.some((m) => m.type.startsWith('evt/'))).toBe(false)
  })

  // A click inside a side panel grants no activeTab: reading a tab from here would fail on ordinary sites.
  const readButtons = () =>
    [...root.querySelectorAll('button')].filter((b) => /^Read (page|selection)$/.test(b.textContent ?? '') ||
      b.getAttribute('aria-label') === 'Read selection')
  const startHint = () => root.querySelector('[role="status"].reader-start')
  const button = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!

  it.each([
    ['idle', st('idle', 0, 0)],
    ['error', { ...st('error', 0, 0), error: { kind: 'unreachable' as const, message: 'Ollama is not running.' } }],
  ])('%s: no read buttons; a status hint names the three ways to start', async (_name, state) => {
    snapshot = { state, items, sourceTabId: 9 }
    await mount()
    expect(readButtons()).toEqual([])
    expect(root.querySelector('button[data-main]')).toBeNull()
    const hint = startHint()?.textContent ?? ''
    expect(hint).toMatch(/Alt\+A/)
    expect(hint).toMatch(/right-click menu/)
    expect(hint).toMatch(/toolbar button/)
    expect(commands()).toEqual([])
  })

  it('error mid-read (total > 0): Retry resumes and there is no start hint', async () => {
    snapshot = { state: { ...st('error', 1, 3), error: { kind: 'synthesis-failed', message: 'x' } }, items, sourceTabId: 9 }
    await mount()
    const main = root.querySelector<HTMLButtonElement>('button[data-main]')!
    expect(main.textContent).toBe('Retry')
    expect(startHint()).toBeNull()
    act(() => main.click())
    expect(commands()).toEqual([{ type: 'cmd/resume' }])
  })

  it('error: Stop stays usable', async () => {
    snapshot = { state: { ...st('error', 0, 0), error: { kind: 'unreachable', message: 'x' } }, items, sourceTabId: 9 }
    await mount()
    expect(button('Stop').disabled).toBe(false)
    act(() => button('Stop').click())
    expect(commands()).toEqual([{ type: 'cmd/stop' }])
  })

  it.each([
    ['loading', 'Pause'],
    ['playing', 'Pause'],
    ['paused', 'Resume'],
  ] as const)('%s: the main %s button and navigation are there, no read buttons, no start hint', async (status, label) => {
    snapshot = { state: st(status, 1), items, sourceTabId: 9 }
    await mount()
    const main = root.querySelector<HTMLButtonElement>('button[data-main]')!
    expect(main.textContent).toBe(label)
    for (const l of ['Previous paragraph', 'Previous sentence', 'Next sentence', 'Next paragraph', 'Stop']) {
      expect(button(l).disabled).toBe(false)
    }
    expect(readButtons()).toEqual([])
    expect(startHint()).toBeNull()
    act(() => main.click())
    expect(commands()).toEqual([{ type: label === 'Pause' ? 'cmd/pause' : 'cmd/resume' }])
  })

  it('removes its listener on unmount', async () => {
    await mount()
    expect(listeners).toHaveLength(1)
    act(() => render(null, root))
    expect(listeners).toHaveLength(0)
  })
})
