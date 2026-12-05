// The side panel page: snapshot on mount, evt/* updates, jumps, the player pill and the listener rules of UI pages.
// The panel's tab and its actions are in sidepanel-tab.test.tsx.
import { act } from 'preact/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { Snapshot } from '../../src/shared/messages'
import type { PlaybackState } from '../../src/shared/types'
import {
  button, commands, deliver, h, items, main, mount, panel, root, settle, setupSidePanel, st, unmount,
} from '../support/side-panel'

setupSidePanel()

const other = [{ id: 0, text: 'Other document.', paragraph: 0 }]
const texts = () => [...root().querySelectorAll('button[data-index]')].map((b) => b.textContent)
const current = () => [...root().querySelectorAll('.reader [aria-current="true"]')].map((b) => b.textContent)
const status = () => panel().getAttribute('data-status')

describe('SidePanel', () => {
  it('on mount asks for the snapshot and shows its sentences, marking the snapshot position of an active read', async () => {
    h.snapshot = { state: st('paused', 1), items, sourceTabId: 9 }
    await mount()
    expect(h.sent[0]).toEqual({ type: 'cmd/get-snapshot' })
    expect(texts()).toEqual(['One.', 'Two.', 'Three.'])
    expect(current()).toEqual(['Two.'])
    expect(status()).toBe('paused')
    expect(panel().getAttribute('data-position')).toBe('2 / 3')
  })

  it('idle with nothing read: no list, a hint how to start, and the player pill', async () => {
    await mount()
    expect(texts()).toEqual([])
    expect(root().textContent).toMatch(/Nothing is being read/)
    expect(root().querySelector('.rd-pill')).not.toBeNull()
    expect(button('Voice: default')).not.toBeNull()
    expect(button('Speed: 1')).not.toBeNull()
    expect(panel().getAttribute('data-position')).toBeNull()
    await vi.waitFor(async () => {
      await settle()
      expect(root().querySelector('.health-banner')).not.toBeNull()
    })
  })

  it('evt/doc replaces the items (any source tab); evt/sentence moves the mark; evt/state does not', async () => {
    h.snapshot = { state: st('playing', 0), items, sourceTabId: 9 }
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
    h.snapshot = { state: st('playing', 1), items, sourceTabId: 9 }
    await mount()
    await deliver({ type: 'evt/state', state: st('idle', 0, 0), sourceTabId: 9 })
    expect(current()).toEqual([])
    expect(texts()).toHaveLength(3)
  })

  it('a live event newer than the snapshot reply wins', async () => {
    let answer!: (s: Snapshot) => void
    ;(chrome.runtime as unknown as { sendMessage: unknown }).sendMessage = vi.fn((m: { type: string }) => {
      h.sent.push(m)
      return new Promise((r) => (answer = r))
    })
    await mount()
    await deliver({ type: 'evt/doc', items: other, sourceTabId: 1 })
    await deliver({ type: 'evt/state', state: st('playing', 0, 1), sourceTabId: 1 })
    await act(async () => answer({ state: st('paused', 1), items, sourceTabId: 9 }))
    await settle()
    expect(texts()).toEqual(['Other document.'])
    expect(status()).toBe('playing')
  })

  it('clicking a sentence while reading sends cmd/jump with its index', async () => {
    h.snapshot = { state: st('playing', 0), items, sourceTabId: 9 }
    await mount()
    act(() => (root().querySelectorAll('button[data-index]')[2] as HTMLButtonElement).click())
    expect(commands()).toEqual([{ type: 'cmd/jump', index: 2 }])
  })

  it('clicking a sentence while idle sends nothing and shows a hint', async () => {
    h.snapshot = { state: st('playing', 0), items, sourceTabId: 9 }
    await mount()
    await deliver({ type: 'evt/state', state: st('idle', 0, 0), sourceTabId: 9 })
    act(() => (root().querySelectorAll('button[data-index]')[2] as HTMLButtonElement).click())
    await settle()
    expect(commands()).toEqual([])
    expect(root().querySelector('[role="status"].reader-hint')?.textContent).toMatch(/Start reading/)
  })

  it('never answers or keeps a channel open for cmd/*, tab/* or evt/*, and never sends evt/*', async () => {
    h.snapshot = { state: st('playing', 0), items, sourceTabId: 9 }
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
    expect(h.sent.some((m) => m.type.startsWith('evt/'))).toBe(false)
  })

  it.each([
    ['idle', st('idle', 0, 0)],
    ['error', { ...st('error', 0, 0), error: { kind: 'unreachable' as const, message: 'Ollama is not running.' } }],
  ])('%s: Play reads the panel tab (never cmd/*); a status hint names the other ways to start', async (_name, state) => {
    h.snapshot = { state, items, sourceTabId: 5 }
    await mount()
    const hint = root().querySelector('[role="status"].reader-start')?.textContent ?? ''
    expect(hint).toMatch(/Play/)
    expect(hint).toMatch(/Alt\+A/)
    expect(hint).toMatch(/right-click menu/)
    expect(button('Previous sentence').disabled).toBe(true)
    expect(button('Next sentence').disabled).toBe(true)
    expect(commands()).toEqual([])
    expect(main().getAttribute('aria-label')).toBe('Play')
    act(() => main().click())
    expect(commands()).toEqual([{ type: 'tab/read', tabId: 5, mode: 'page' }])
  })

  it('error mid-read (total > 0): Retry resumes and there is no start hint', async () => {
    h.snapshot = { state: { ...st('error', 1, 3), error: { kind: 'synthesis-failed', message: 'x' } }, items, sourceTabId: 9 }
    await mount()
    expect(main().getAttribute('aria-label')).toBe('Retry')
    expect(root().querySelector('.reader-start')).toBeNull()
    act(() => main().click())
    expect(commands()).toEqual([{ type: 'cmd/resume' }])
  })

  it('shows a playback error with its fix', async () => {
    h.snapshot = {
      state: { ...st('error', 0, 0), error: { kind: 'unreachable', message: 'Ollama is not running.', fix: 'ollama serve' } },
      items: [], sourceTabId: 5,
    }
    await mount()
    const card = root().querySelector('.panel-error')!
    expect(card.querySelector('[role="alert"]')!.textContent).toBe('Ollama is not running.')
    expect(card.querySelector('.panel-fix')!.textContent).toBe('ollama serve')
    expect(panel().getAttribute('data-error-kind')).toBe('unreachable')
  })

  it('a tab that cannot be scripted: says what to do about it', async () => {
    await mount()
    await deliver({
      type: 'evt/state', sourceTabId: 5,
      state: { ...st('error', 0, 0), error: { kind: 'no-text', message: 'This page cannot be read.' } },
    })
    expect(root().querySelector('.panel-error [role="alert"]')!.textContent).toBe(
      'This page cannot be read. If it is a web page or a PDF, click the openspeech_phonon toolbar button on it first.',
    )
  })

  it.each([
    ['playing', st('playing', 1)],
    ['paused', st('paused', 1)],
  ])('%s: the pill close button sends cmd/stop and the pill stays', async (_name, state) => {
    h.snapshot = { state, items, sourceTabId: 9 }
    await mount()
    act(() => button('Close player').click())
    expect(commands()).toEqual([{ type: 'cmd/stop' }])
    expect(root().querySelector('.rd-pill')).not.toBeNull()
  })

  it('idle: nothing to stop or dismiss, so the pill close button is disabled', async () => {
    await mount()
    expect(button('Close player').disabled).toBe(true)
    act(() => button('Close player').click())
    expect(commands()).toEqual([])
  })

  const failed: PlaybackState = { ...st('error', 0, 0), error: { kind: 'unreachable', message: 'Ollama is not running.' } }
  const card = () => root().querySelector('.panel-error')

  it('close dismisses an error with nothing loaded, even when no document answers with a new state', async () => {
    await mount()
    await deliver({ type: 'evt/state', state: failed, sourceTabId: 5 })
    expect(card()).not.toBeNull()
    expect(button('Close player').disabled).toBe(false)
    act(() => button('Close player').click())
    await settle()
    expect(card()).toBeNull()
    expect(status()).toBe('idle')
    expect(panel().getAttribute('data-error-kind')).toBeNull()
    expect(button('Close player').disabled).toBe(true)
    expect(commands()).toEqual([{ type: 'cmd/stop' }]) // resets a document that is in that error
  })

  it('close on a failed read shows the read loaded underneath and does not stop it', async () => {
    await mount()
    await deliver({ type: 'evt/state', state: failed, sourceTabId: 5 })
    h.snapshot = { state: st('playing', 1), items, sourceTabId: 9 }
    act(() => button('Close player').click())
    await settle()
    expect(card()).toBeNull()
    expect(status()).toBe('playing')
    expect(current()).toEqual(['Two.'])
    expect(commands()).toEqual([])
  })

  const switchTo = async (id: number) => {
    h.tab = { id }
    act(() => (chrome.tabs.onActivated as unknown as { dispatch(a: object): void }).dispatch({ tabId: id, windowId: 1 }))
    await settle()
  }

  it("another tab's error is not shown; it is back on its own tab", async () => {
    await mount()
    await deliver({ type: 'evt/state', state: failed, sourceTabId: 5 })
    await switchTo(8)
    expect(card()).toBeNull()
    expect(status()).toBe('idle')
    expect(panel().getAttribute('data-error-kind')).toBeNull()
    expect(main().getAttribute('aria-label')).toBe('Play')
    expect(button('Close player').disabled).toBe(true)
    expect(root().querySelector('[aria-live]')!.textContent).not.toContain('Ollama')
    await switchTo(5)
    expect(card()).not.toBeNull()
    expect(status()).toBe('error')
  })

  it("another tab's failed read does not hide the read loaded underneath", async () => {
    await mount()
    await deliver({ type: 'evt/state', state: failed, sourceTabId: 5 })
    h.snapshot = { state: st('paused', 1), items, sourceTabId: 9 }
    await switchTo(8)
    await settle() // the effect of the render above asks for the snapshot
    expect(status()).toBe('paused')
    expect(main().getAttribute('aria-label')).toBe('Resume')
    expect(commands()).toEqual([])
  })

  it("another tab's error mid-read: no card, Retry still works", async () => {
    h.snapshot = { state: { ...failed, index: 1, total: 3 }, items, sourceTabId: 9 }
    await mount()
    expect(card()).toBeNull()
    expect(main().getAttribute('aria-label')).toBe('Retry')
    expect(button('Close player').disabled).toBe(false)
  })

  it('offers no "Speed up automatically" (only the PDF viewer does it)', async () => {
    await mount()
    act(() => button('Speed: 1').click())
    await settle()
    expect(root().querySelector('.rd-speed')).not.toBeNull()
    expect(root().querySelector('.rd-speed [role="switch"]')).toBeNull()
  })

  it.each([
    ['loading', 'Pause'],
    ['playing', 'Pause'],
    ['paused', 'Resume'],
  ] as const)('%s: the main %s button and navigation work, no start hint', async (s, label) => {
    h.snapshot = { state: st(s, 1), items, sourceTabId: 9 }
    await mount()
    expect(main().getAttribute('aria-label')).toBe(label)
    expect(root().querySelector('.reader-start')).toBeNull()
    act(() => main().click())
    act(() => button('Previous sentence').click())
    act(() => button('Next sentence').click())
    expect(commands()).toEqual([
      { type: label === 'Pause' ? 'cmd/pause' : 'cmd/resume' }, { type: 'cmd/prev' }, { type: 'cmd/next' },
    ])
  })

  it('mute, speed and voice are saved settings, never cmd/set-*', async () => {
    await mount()
    act(() => button('Mute').click())
    await settle()
    expect((await chrome.storage.sync.get('settings')).settings).toMatchObject({ muted: true })
    act(() => button('Speed: 1').click())
    await settle()
    act(() => [...root().querySelectorAll('button')].find((b) => b.textContent === '1.5×')!.click())
    await vi.waitFor(async () => {
      await settle()
      expect((await chrome.storage.sync.get('settings')).settings).toMatchObject({ speed: 1.5 })
    })
    expect(commands()).toEqual([])
  })

  it('applies the theme setting to the document', async () => {
    await chrome.storage.sync.set({ settings: { theme: 'light' } })
    await mount()
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    await act(async () => void (await chrome.storage.sync.set({ settings: { theme: 'dark' } })))
    await settle()
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
  })

  it('removes its listeners on unmount', async () => {
    await mount()
    expect(h.listeners).toHaveLength(1)
    unmount()
    expect(h.listeners).toHaveLength(0)
    const events = [chrome.tabs.onActivated, chrome.tabs.onUpdated, chrome.action.onClicked]
    for (const e of events) expect((e as unknown as { listeners: unknown[] }).listeners).toHaveLength(0)
  })
})
