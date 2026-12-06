import { render } from 'preact'
import { act } from 'preact/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PlayerPill } from '../../../src/reader/PlayerPill'
import type { PlaybackState } from '../../../src/shared/types'

let root: HTMLElement
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
})
const mount = (ui: preact.ComponentChild) => act(() => { render(ui, root) })
const st = (over: Partial<PlaybackState> = {}): PlaybackState => ({ status: 'idle', index: 0, total: 0, voice: 'Nova', speed: 1.25, ...over })

function setup(state: Partial<PlaybackState> = {}, over: Record<string, unknown> = {}) {
  const props = {
    state: st(state), muted: false, autoSpeed: false, wordsLeft: 500, voices: ['Alloy', 'Nova', 'Echo'], voice: 'Nova', baseUrl: 'http://ollama.test', hasDocument: true,
    onCommand: vi.fn(), onPlayFromStart: vi.fn(), onMuted: vi.fn(), onSpeed: vi.fn(), onAutoSpeed: vi.fn(), onVoice: vi.fn(), onClose: vi.fn(),
    ...over,
  }
  mount(<PlayerPill {...(props as Parameters<typeof PlayerPill>[0])} />)
  return props
}
const btn = (name: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
const click = (name: string) => act(() => btn(name).click())

describe('PlayerPill host options', () => {
  it('closeDisabled disables Close; by default it is enabled', () => {
    setup()
    expect(btn('Close player').disabled).toBe(false)
    const p = setup({}, { closeDisabled: true })
    expect(btn('Close player').disabled).toBe(true)
    click('Close player')
    expect(p.onClose).not.toHaveBeenCalled()
  })

  it('hideAutoSpeed drops the toggle from the speed popover; by default it is there', () => {
    setup()
    click('Speed: 1.25')
    expect(root.querySelector('[role="switch"]')).not.toBeNull()
    mount(null)
    setup({}, { hideAutoSpeed: true })
    click('Speed: 1.25')
    expect(root.querySelector('.rd-speed')).not.toBeNull()
    expect(root.querySelector('[role="switch"]')).toBeNull()
  })
})

describe('PlayerPill command mapping', () => {
  it('idle: play starts a read; nothing else is ever sent', () => {
    const p = setup()
    click('Play')
    expect(p.onPlayFromStart).toHaveBeenCalledTimes(1)
    expect(btn('Previous sentence').disabled).toBe(true)
    expect(btn('Next sentence').disabled).toBe(true)
    click('Previous sentence'); click('Next sentence'); click('Close player')
    expect(p.onCommand).not.toHaveBeenCalled()
    expect(p.onClose).toHaveBeenCalledTimes(1)
  })

  it('idle without a document disables play', () => {
    const p = setup({}, { hasDocument: false })
    expect(btn('Play').disabled).toBe(true)
    click('Play')
    expect(p.onPlayFromStart).not.toHaveBeenCalled()
  })

  it('error with nothing loaded: play from start, no commands', () => {
    const p = setup({ status: 'error', total: 0, error: { kind: 'other', message: 'No text' } as never })
    expect(btn('Retry')).toBeNull()
    click('Play')
    expect(p.onPlayFromStart).toHaveBeenCalledTimes(1)
    click('Next sentence'); click('Close player')
    expect(p.onCommand).not.toHaveBeenCalled()
  })

  it('loading shows a busy ring and the main button pauses', () => {
    const p = setup({ status: 'loading', total: 3 })
    expect(root.querySelector('[aria-busy="true"]')).not.toBeNull()
    click('Pause')
    expect(p.onCommand).toHaveBeenCalledWith({ type: 'cmd/pause' })
  })

  it('playing pauses; prev/next send cmd/prev and cmd/next', () => {
    const p = setup({ status: 'playing', total: 3 })
    click('Pause'); click('Previous sentence'); click('Next sentence')
    expect(p.onCommand.mock.calls.map((c) => (c[0] as { type: string }).type)).toEqual(['cmd/pause', 'cmd/prev', 'cmd/next'])
  })

  it('paused resumes', () => {
    const p = setup({ status: 'paused', total: 3 })
    click('Resume')
    expect(p.onCommand).toHaveBeenCalledWith({ type: 'cmd/resume' })
  })

  it('error mid-read is labelled Retry, resumes, keeps navigation, announces the message', () => {
    const p = setup({ status: 'error', total: 3, error: { kind: 'other', message: 'Voice server down' } as never })
    expect(btn('Next sentence').disabled).toBe(false)
    click('Retry')
    expect(p.onCommand).toHaveBeenCalledWith({ type: 'cmd/resume' })
    click('Next sentence')
    expect(p.onCommand).toHaveBeenLastCalledWith({ type: 'cmd/next' })
    const live = root.querySelector('[role="status"]')!
    expect(live.getAttribute('aria-live')).toBe('polite')
    expect(live.textContent).toBe('Voice server down')
  })

  it('announces status text', () => {
    const text = () => root.querySelector('[role="status"]')!.textContent
    setup(); expect(text()).toBe('Ready')
    setup({ status: 'loading', total: 1 }); expect(text()).toBe('Loading voice…')
    setup({ status: 'playing', total: 1 }); expect(text()).toBe('Playing')
    setup({ status: 'paused', total: 1 }); expect(text()).toBe('Paused')
  })

  it('close sends cmd/stop only when active, then onClose', () => {
    const p = setup({ status: 'playing', total: 3 })
    click('Close player')
    expect(p.onCommand).toHaveBeenCalledWith({ type: 'cmd/stop' })
    expect(p.onClose).toHaveBeenCalledTimes(1)
    const q = setup({ status: 'error', total: 2, error: { kind: 'other', message: 'x' } as never })
    click('Close player')
    expect(q.onCommand).toHaveBeenCalledWith({ type: 'cmd/stop' })
  })
})

describe('PlayerPill reading progress', () => {
  const bar = () => root.querySelector<HTMLElement>('[role="progressbar"]')
  it('shows how far the read is while one is loaded (sentence n of total)', () => {
    setup({ status: 'paused', index: 2, total: 8 })
    const b = bar()!
    expect(b.getAttribute('aria-label')).toBe('Reading progress')
    expect(b.getAttribute('aria-valuemin')).toBe('1')
    expect(b.getAttribute('aria-valuemax')).toBe('8')
    expect(b.getAttribute('aria-valuenow')).toBe('3')
    expect(b.getAttribute('aria-valuetext')).toBe('Sentence 3 of 8')
    expect(b.querySelector<HTMLElement>('.rd-pill__progress-fill')!.style.width).toBe('37.5%')
  })
  it('is full on the last sentence and clamps a stray index', () => {
    setup({ status: 'playing', index: 7, total: 8 })
    expect(bar()!.querySelector<HTMLElement>('.rd-pill__progress-fill')!.style.width).toBe('100%')
    setup({ status: 'playing', index: 99, total: 8 })
    expect(bar()!.getAttribute('aria-valuenow')).toBe('8')
  })
  it('is absent while nothing is loaded', () => {
    setup()
    expect(bar()).toBeNull()
    setup({ status: 'error', total: 0, error: { kind: 'other', message: 'x' } as never })
    expect(bar()).toBeNull()
  })
})

describe('PlayerPill controls', () => {
  it('mute toggles via aria-pressed and onMuted', () => {
    const p = setup()
    expect(btn('Mute').getAttribute('aria-pressed')).toBe('false')
    click('Mute')
    expect(p.onMuted).toHaveBeenCalledWith(true)
    const q = setup({}, { muted: true })
    expect(btn('Unmute').getAttribute('aria-pressed')).toBe('true')
    click('Unmute')
    expect(q.onMuted).toHaveBeenCalledWith(false)
  })

  it('avatar opens the voice menu; choosing calls onVoice once and closes it', () => {
    const p = setup()
    expect(btn('Voice: Nova')).not.toBeNull()
    click('Voice: Nova')
    expect(root.querySelector('[role="dialog"][aria-label="Voices"]')).not.toBeNull()
    const item = [...root.querySelectorAll<HTMLButtonElement>('.rd-voices__item')].find((b) => b.textContent?.includes('Echo'))!
    act(() => item.click())
    expect(p.onVoice).toHaveBeenCalledTimes(1)
    expect(p.onVoice).toHaveBeenCalledWith('Echo')
    expect(root.querySelector('[role="dialog"]')).toBeNull()
  })

  it('speed chip shows the speed and opens the popover wired to onSpeed/onAutoSpeed', () => {
    const p = setup()
    expect(btn('Speed: 1.25').textContent).toContain('1.25')
    click('Speed: 1.25')
    expect(root.querySelector('[role="dialog"][aria-label="Playback speed"]')).not.toBeNull()
    click('Faster')
    expect(p.onSpeed).toHaveBeenCalledTimes(1)
    act(() => root.querySelector<HTMLButtonElement>('.os-toggle')!.click())
    expect(p.onAutoSpeed).toHaveBeenCalledWith(true)
  })

  it('only one popover is open at a time', () => {
    setup()
    click('Speed: 1.25')
    click('Voice: Nova')
    expect(root.querySelectorAll('[role="dialog"]')).toHaveLength(1)
    expect(root.querySelector('[role="dialog"]')!.getAttribute('aria-label')).toBe('Voices')
    click('Speed: 1.25')
    expect(root.querySelectorAll('[role="dialog"]')).toHaveLength(1)
    expect(root.querySelector('[role="dialog"]')!.getAttribute('aria-label')).toBe('Playback speed')
  })

  it('Tab order matches the visual order', () => {
    setup({ status: 'playing', total: 3 })
    const order = [...root.querySelectorAll<HTMLElement>('button')].map((b) => b.getAttribute('aria-label'))
    expect(order).toEqual(['Mute', 'Voice: Nova', 'Previous sentence', 'Pause', 'Next sentence', 'Speed: 1.25', 'Close player'])
    expect(root.querySelectorAll('[tabindex]:not([tabindex="0"])')).toHaveLength(0)
  })

  it('native buttons: Enter/Space activate (click semantics) and every button has an accessible name', () => {
    for (const s of [{}, { status: 'playing' as const, total: 3 }, { status: 'error' as const, total: 3 }]) {
      setup(s)
      for (const b of root.querySelectorAll('button')) {
        expect((b.getAttribute('aria-label') ?? b.textContent ?? '').trim()).not.toBe('')
        expect(b.tagName).toBe('BUTTON')
        expect(b.getAttribute('type')).toBe('button')
      }
    }
  })

})

describe('PlayerPill voice preview', () => {
  it('previewing while playing sends cmd/pause only: no resume, no set-voice', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
    const p = setup({ status: 'playing', total: 3 })
    click('Voice: Nova')
    click('Preview Echo')
    expect((p.onCommand as ReturnType<typeof vi.fn>).mock.calls.map((c) => (c[0] as { type: string }).type)).toEqual(['cmd/pause'])
    click('Preview Echo')
    expect(p.onCommand).toHaveBeenCalledTimes(1)
    expect(p.onVoice).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
