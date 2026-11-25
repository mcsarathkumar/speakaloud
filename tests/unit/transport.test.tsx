import { render } from 'preact'
import { act } from 'preact/test-utils'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { Transport, type TransportProps } from '../../src/ui/Transport'
import type { PlaybackState, PlaybackStatus } from '../../src/shared/types'

let root: HTMLElement
let onCommand: Mock<TransportProps['onCommand']>

const state = (status: PlaybackStatus, extra: Partial<PlaybackState> = {}): PlaybackState => ({
  status, index: 2, total: 8, voice: 'alba', speed: 1, ...extra,
})

function mount(p: Partial<TransportProps> & { state: PlaybackState }) {
  act(() => {
    render(<Transport tabId={3} onCommand={onCommand} {...p} />, root)
  })
}

const button = (label: string) => {
  const b = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
  if (!b) throw new Error(`no button ${label}`)
  return b
}
const main = () => root.querySelector<HTMLButtonElement>('button[data-main]')!
const NAV = ['Previous paragraph', 'Previous sentence', 'Next sentence', 'Next paragraph']

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
  onCommand = vi.fn()
})

describe('Transport', () => {
  it('idle: "Read page" sends tab/read for the tab; navigation and stop are disabled', () => {
    mount({ state: state('idle', { index: 0, total: 0 }) })
    expect(main().textContent).toBe('Read page')
    expect(root.querySelector('[data-status]')!.getAttribute('data-status')).toBe('idle')
    for (const l of [...NAV, 'Stop']) expect(button(l).disabled).toBe(true)
    act(() => main().click())
    expect(onCommand).toHaveBeenCalledWith({ type: 'tab/read', tabId: 3, mode: 'page' })
    act(() => button('Read selection').click())
    expect(onCommand).toHaveBeenLastCalledWith({ type: 'tab/read', tabId: 3, mode: 'selection' })
    for (const l of [...NAV, 'Stop']) button(l).click()
    expect(onCommand).toHaveBeenCalledTimes(2)
  })

  it('error mid-read (total > 0): "Retry" sends cmd/resume and navigation is enabled', () => {
    mount({ state: state('error', { index: 2, total: 5, error: { kind: 'synthesis-failed', message: 'Speech synthesis failed (HTTP 500).' } }) })
    expect(main().textContent).toBe('Retry')
    act(() => main().click())
    expect(onCommand).toHaveBeenLastCalledWith({ type: 'cmd/resume' })
    for (const l of NAV) expect(button(l).disabled).toBe(false)
    act(() => button('Next sentence').click())
    expect(onCommand).toHaveBeenLastCalledWith({ type: 'cmd/next' })
    expect(root.querySelector('[data-position]')!.textContent).toBe('3 / 5')
  })

  it('error mid-read shows "Retry" even when the idle read button is hidden (side panel)', () => {
    mount({ showRead: false, state: state('error', { total: 5, error: { kind: 'synthesis-failed', message: 'x' } }) })
    expect(main().textContent).toBe('Retry')
  })

  it('error from reading the tab (total 0): shows the message and the fix, offers "Read page", navigation disabled, stop allowed', () => {
    mount({ state: state('error', { index: 0, total: 0, error: { kind: 'unreachable', message: 'Ollama is not running.', fix: 'ollama serve' } }) })
    expect(main().textContent).toBe('Read page')
    expect(root.querySelector('[data-error-kind]')!.getAttribute('data-error-kind')).toBe('unreachable')
    expect(root.textContent).toContain('Ollama is not running.')
    expect(root.textContent).toContain('ollama serve')
    for (const l of NAV) expect(button(l).disabled).toBe(true)
    expect(button('Stop').disabled).toBe(false)
  })

  it('shows a no-text error without a fix', () => {
    mount({ state: state('error', { index: 0, total: 0, error: { kind: 'no-text', message: 'Nothing to read on this page.' } }) })
    expect(root.querySelector('[role="alert"]')!.textContent).toBe('Nothing to read on this page.')
  })

  it.each(['loading', 'playing'] as const)('%s: the main button pauses', (s) => {
    mount({ state: state(s) })
    expect(main().textContent).toBe('Pause')
    act(() => main().click())
    expect(onCommand).toHaveBeenCalledWith({ type: 'cmd/pause' })
  })

  it('paused: the main button resumes', () => {
    mount({ state: state('paused') })
    expect(main().textContent).toBe('Resume')
    act(() => main().click())
    expect(onCommand).toHaveBeenCalledWith({ type: 'cmd/resume' })
  })

  it('playing: every control sends its exact command', () => {
    mount({ state: state('playing') })
    const expected: Record<string, object> = {
      'Previous paragraph': { type: 'cmd/prev-paragraph' },
      'Previous sentence': { type: 'cmd/prev' },
      'Next sentence': { type: 'cmd/next' },
      'Next paragraph': { type: 'cmd/next-paragraph' },
      Stop: { type: 'cmd/stop' },
    }
    for (const [label, cmd] of Object.entries(expected)) {
      onCommand.mockClear()
      act(() => button(label).click())
      expect(onCommand).toHaveBeenCalledExactlyOnceWith(cmd)
    }
  })

  it('shows the status and the 1-based position', () => {
    mount({ state: state('playing', { index: 2, total: 8 }) })
    expect(root.querySelector('[data-position]')!.textContent).toBe('3 / 8')
    expect(root.querySelector('[data-status]')!.textContent).toContain('Playing')
  })

  it('without a target tab the read buttons are disabled', () => {
    mount({ state: state('idle', { index: 0, total: 0 }), tabId: null })
    expect(main().disabled).toBe(true)
    expect(button('Read selection').disabled).toBe(true)
  })
  it('readLabel renames the read button; the read action is still tab/read for the tab', () => {
    mount({ state: state('idle', { index: 0, total: 0 }), readLabel: 'Read PDF' })
    expect(main().textContent).toBe('Read PDF')
    act(() => main().click())
    expect(onCommand).toHaveBeenCalledWith({ type: 'tab/read', tabId: 3, mode: 'page' })
  })

  it('showRead=false hides the read button while idle but keeps pause/resume and stop', () => {
    mount({ state: state('idle', { index: 0, total: 0 }), showRead: false, showSelection: false })
    expect(root.querySelector('button[data-main]')).toBeNull()
    expect(root.querySelector('button[aria-label="Read selection"]')).toBeNull()
    mount({ state: state('playing'), showRead: false, showSelection: false })
    expect(main().textContent).toBe('Pause')
    act(() => button('Stop').click())
    expect(onCommand).toHaveBeenCalledWith({ type: 'cmd/stop' })
  })
})
