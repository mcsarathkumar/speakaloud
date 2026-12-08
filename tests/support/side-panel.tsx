// Shared harness of the side panel tests: a chrome fake with a runtime, one active tab and a mounted <SidePanel />.
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, vi } from 'vitest'
import { SidePanel } from '../../src/pages/sidepanel/SidePanel'
import type { Snapshot } from '../../src/shared/messages'
import type { PlaybackState, PlaybackStatus, SentenceItem } from '../../src/shared/types'
import { FakeEvent, installChromeFake } from './chrome-fake'

type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown
export interface Tab { id: number; url?: string }

export const items: SentenceItem[] = [
  { id: 0, text: 'One.', paragraph: 0 },
  { id: 1, text: 'Two.', paragraph: 0 },
  { id: 2, text: 'Three.', paragraph: 1 },
]
export const st = (status: PlaybackStatus, index = 0, total = 3): PlaybackState =>
  ({ status, index, total, voice: 'default', speed: 1 })

export const h = {
  listeners: [] as Listener[],
  sent: [] as { type: string; [k: string]: unknown }[],
  snapshot: { state: st('idle', 0, 0), items: [], sourceTabId: null } as Snapshot,
  tab: { id: 5 } as Tab,
}

let el: HTMLElement
export const root = () => el
export const panel = () => el.querySelector<HTMLElement>('.panel')!
export const main = () => el.querySelector<HTMLButtonElement>('.rd-pill__main button')!
export const button = (label: string) => el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
export const commands = () => h.sent.filter((m) => m.type !== 'cmd/get-snapshot')
export const settle = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) })
export async function mount(): Promise<void> {
  act(() => render(<SidePanel />, el))
  await settle()
}
export const unmount = () => act(() => render(null, el))
/** Delivers a broadcast like chrome.runtime.onMessage would; returns what each listener returned. */
export async function deliver(msg: unknown): Promise<unknown[]> {
  let out: unknown[] = []
  act(() => {
    out = h.listeners.map((l) => l(msg, { id: 'ext' }, () => {}))
  })
  await settle()
  return out
}

export function setupSidePanel(): void {
  const fake = installChromeFake()
  beforeEach(() => {
    fake.reset()
    h.listeners = []
    h.sent = []
    h.snapshot = { state: st('idle', 0, 0), items: [], sourceTabId: null }
    h.tab = { id: 5 }
    const c = globalThis.chrome as unknown as Record<string, unknown>
    c.runtime = {
      onMessage: {
        addListener: (l: Listener) => void h.listeners.push(l),
        removeListener: (l: Listener) => void (h.listeners = h.listeners.filter((x) => x !== l)),
      },
      sendMessage: vi.fn(async (m: { type: string }) => {
        h.sent.push(m)
        return m.type === 'cmd/get-snapshot' ? structuredClone(h.snapshot) : undefined
      }),
      openOptionsPage: vi.fn(async () => {}),
    }
    c.permissions = {
      contains: vi.fn(async () => true), request: vi.fn(async () => true),
      onAdded: new FakeEvent(), onRemoved: new FakeEvent(),
    }
    const tabs = chrome.tabs as unknown as Record<string, unknown>
    tabs.query = vi.fn(async () => [{ ...h.tab }])
    tabs.get = vi.fn(async (id: number) => ({ ...h.tab, id }))
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    Element.prototype.scrollIntoView = () => {}
    history.replaceState(null, '', '/')
    document.documentElement.removeAttribute('data-theme')
    document.body.innerHTML = '<div id="root"></div>'
    el = document.getElementById('root')!
  })
  afterEach(() => {
    unmount()
    vi.unstubAllGlobals()
  })
}
