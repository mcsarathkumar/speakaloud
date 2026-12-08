// The reader shell's keyboard shortcuts (Space, Alt+S/D/W/E): what each sends, that speed goes through the saved
// settings only, and that controls which own a key keep it.
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../../support/chrome-fake'
import { ReaderShell } from '../../../src/reader/reader-shell'
import { FollowScroll } from '../../../src/highlight/follow-scroll'
import type { PlaybackState, SentenceItem } from '../../../src/shared/types'

type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown
const fake = installChromeFake()
let listeners: Listener[]
let sent: { type: string; [k: string]: unknown }[]
let root: HTMLElement
const items: SentenceItem[] = [0, 1, 2].map((i) => ({ id: i, text: `Sentence ${i}.`, paragraph: i }))

beforeEach(() => {
  fake.reset()
  listeners = []
  sent = []
  const c = globalThis.chrome as unknown as Record<string, unknown>
  c.runtime = {
    id: 'ext',
    onMessage: { addListener: (l: Listener) => void listeners.push(l), removeListener: (l: Listener) => void (listeners = listeners.filter((x) => x !== l)) },
    sendMessage: vi.fn(async (m: { type: string }) => {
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
const cmds = () => sent.filter((m) => m.type !== 'cmd/get-snapshot')
const deliver = (msg: unknown) => act(() => { for (const l of listeners) l(msg, { id: 'ext' }, () => {}) })
const setState = (status: PlaybackState['status'], total = items.length) =>
  deliver({ type: 'evt/state', state: { status, index: 0, total, voice: 'default', speed: 1 }, sourceTabId: 12 })
const stored = async () => ((await chrome.storage.sync.get('settings')).settings ?? {}) as Record<string, unknown>

async function mount(start = 1, its: SentenceItem[] = items) {
  act(() => render(
    <ReaderShell title="a.pdf" tabId={12} items={its} notice={null} localState={null}
      startIndexForPlay={() => start} onSentence={() => {}} onIdle={() => {}} follow={new FollowScroll(window)} />, root))
  await settle()
}
/** Dispatches a keydown on `target`; returns whether the page's default was prevented. */
function press(init: KeyboardEventInit, target: EventTarget = document.body): boolean {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  act(() => { target.dispatchEvent(e) })
  return e.defaultPrevented
}
const SPACE = { key: ' ', code: 'Space' }
const alt = (code: string, key = code.slice(3).toLowerCase()) => ({ altKey: true, code, key })

describe('ReaderShell keyboard shortcuts', () => {
  it('Space while idle starts reading at the page in view', async () => {
    await mount(1)
    expect(press(SPACE)).toBe(true)
    expect(cmds()).toEqual([expect.objectContaining({ type: 'cmd/read', startIndex: 1, sourceTabId: 12 })])
  })
  it('Space while playing pauses and prevents the page scroll', async () => {
    await mount()
    setState('playing')
    expect(press(SPACE)).toBe(true)
    expect(cmds()).toEqual([{ type: 'cmd/pause' }])
  })
  it('Space while loading pauses', async () => {
    await mount()
    setState('loading')
    press(SPACE)
    expect(cmds()).toEqual([{ type: 'cmd/pause' }])
  })
  it('Space while paused resumes', async () => {
    await mount()
    setState('paused')
    press(SPACE)
    expect(cmds()).toEqual([{ type: 'cmd/resume' }])
  })
  it('Space after an error mid-read resumes; after an error with no sentences it starts again', async () => {
    await mount()
    setState('error', 3)
    press(SPACE)
    expect(cmds()).toEqual([{ type: 'cmd/resume' }])
    sent.length = 0
    setState('error', 0)
    press(SPACE)
    expect(cmds()).toEqual([expect.objectContaining({ type: 'cmd/read' })])
  })
  it('Space resumes following', async () => {
    const follow = new FollowScroll(window)
    act(() => render(<ReaderShell title="a" tabId={12} items={items} notice={null} localState={null} startIndexForPlay={() => 0} onSentence={() => {}} onIdle={() => {}} follow={follow} />, root))
    await settle()
    setState('paused')
    act(() => { window.dispatchEvent(new WheelEvent('wheel', { deltaY: 500 })) })
    expect(follow.userScrolled).toBe(true)
    press(SPACE)
    expect(follow.userScrolled).toBe(false)
  })
  it('Space on the focused Next button only activates the button (no pause)', async () => {
    await mount()
    setState('playing')
    const next = root.querySelector<HTMLButtonElement>('button[aria-label="Next sentence"]')!
    next.focus()
    expect(press(SPACE, next)).toBe(false)
    act(() => next.click()) // what the browser does on Space keyup
    expect(cmds()).toEqual([{ type: 'cmd/next' }])
  })
  it('Space in the voice search types a space and sends nothing', async () => {
    await mount()
    setState('playing')
    root.querySelector<HTMLButtonElement>('button[aria-label^="Voice:"]')!.click()
    await settle()
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Search voices"]')!
    expect(input).toBeTruthy()
    input.focus()
    expect(press(SPACE, input)).toBe(false)
    expect(cmds()).toEqual([])
  })
  it('Alt+D twice without a render saves speed 1.1 and sends no cmd/set-speed', async () => {
    await mount()
    act(() => {
      for (let i = 0; i < 2; i++) document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...alt('KeyD', '∂') }))
    })
    await act(async () => { await new Promise((r) => setTimeout(r, 1200)) })
    expect((await stored()).speed).toBe(1.1)
    expect(cmds().map((m) => m.type)).not.toContain('cmd/set-speed')
    expect(cmds()).toEqual([])
  })
  it('Alt+S steps down, and at the 0.5 floor stays 0.5', async () => {
    await chrome.storage.sync.set({ settings: { speed: 0.5 } })
    await mount()
    press(alt('KeyS', 'ß'))
    await act(async () => { await new Promise((r) => setTimeout(r, 1200)) })
    expect((await stored()).speed).toBe(0.5)
    await chrome.storage.sync.set({ settings: { speed: 1 } })
    await settle()
    press(alt('KeyS', 'ß'))
    await act(async () => { await new Promise((r) => setTimeout(r, 1200)) })
    expect((await stored()).speed).toBe(0.95)
  })
  it('Alt+E and Alt+W send nothing while idle; while playing they send next and prev', async () => {
    await mount()
    press(alt('KeyE'))
    press(alt('KeyW'))
    expect(cmds()).toEqual([])
    setState('playing')
    press(alt('KeyE'))
    press(alt('KeyW'))
    expect(cmds()).toEqual([{ type: 'cmd/next' }, { type: 'cmd/prev' }])
  })
  it('Alt+E resumes following', async () => {
    const follow = new FollowScroll(window)
    act(() => render(<ReaderShell title="a" tabId={12} items={items} notice={null} localState={null} startIndexForPlay={() => 0} onSentence={() => {}} onIdle={() => {}} follow={follow} />, root))
    await settle()
    setState('playing')
    act(() => { window.dispatchEvent(new WheelEvent('wheel', { deltaY: 500 })) })
    press(alt('KeyE'))
    expect(follow.userScrolled).toBe(false)
  })
  it('Space with nothing to read is not claimed, so the page scrolls as usual', async () => {
    await mount(0, [])
    expect(press(SPACE)).toBe(false)
    expect(cmds()).toEqual([])
  })
  it('Space with items is claimed', async () => {
    await mount()
    expect(press(SPACE)).toBe(true)
  })
  it('clamps at 0.5: two Alt+S then Alt+D without a render give 0.55', async () => {
    await chrome.storage.sync.set({ settings: { speed: 0.5 } })
    await mount()
    act(() => {
      for (const k of [alt('KeyS', 'ß'), alt('KeyS', 'ß'), alt('KeyD', '∂')]) document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...k }))
    })
    await act(async () => { await new Promise((r) => setTimeout(r, 1200)) })
    expect((await stored()).speed).toBe(0.55)
  })
  it('clamps at 3: two Alt+D then Alt+S without a render give 2.95', async () => {
    await chrome.storage.sync.set({ settings: { speed: 3 } })
    await mount()
    act(() => {
      for (const k of [alt('KeyD', '∂'), alt('KeyD', '∂'), alt('KeyS', 'ß')]) document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...k }))
    })
    await act(async () => { await new Promise((r) => setTimeout(r, 1200)) })
    expect((await stored()).speed).toBe(2.95)
  })
  it('Alt+A is not handled in the page (the manifest command owns it)', async () => {
    await mount()
    expect(press(alt('KeyA'))).toBe(false)
    expect(cmds()).toEqual([])
  })
})
