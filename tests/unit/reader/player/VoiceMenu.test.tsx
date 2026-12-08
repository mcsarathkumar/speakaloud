import { render } from 'preact'
import { act } from 'preact/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { VoiceMenu } from '../../../../src/reader/player/VoiceMenu'

let root: HTMLElement
let anchor: HTMLButtonElement
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
  anchor = document.createElement('button')
  document.body.appendChild(anchor)
})
const mount = (ui: preact.ComponentChild) => act(() => { render(ui, root) })
const VOICES = ['Alloy', 'Nova', 'Echo-One', 'shimmer']

function setup(over: Partial<Parameters<typeof VoiceMenu>[0]> = {}) {
  const props = { open: true, onClose: vi.fn(), anchor, voices: VOICES, voice: 'Nova', baseUrl: 'http://ollama.test', reading: false, onPause: vi.fn(), onVoice: vi.fn<(v: string) => void>(), ...over }
  mount(<VoiceMenu {...props} />)
  return props
}
const items = () => [...root.querySelectorAll<HTMLButtonElement>('.rd-voices__item')]
const search = () => root.querySelector<HTMLInputElement>('input[type="search"]')!
const type = (v: string) => act(() => { search().value = v; search().dispatchEvent(new Event('input', { bubbles: true })) })

describe('VoiceMenu', () => {
  it('renders nothing when closed', () => {
    setup({ open: false })
    expect(root.querySelector('[role="dialog"]')).toBeNull()
  })

  it('lists voices, marks the current one and focuses the search box', () => {
    setup()
    expect(items().map((b) => b.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Alloy')]))
    expect(items()).toHaveLength(4)
    const cur = items().filter((b) => b.getAttribute('aria-current') === 'true')
    expect(cur).toHaveLength(1)
    expect(cur[0]!.textContent).toContain('Nova')
    expect(search().getAttribute('aria-label')).toBe('Search voices')
    expect(document.activeElement).toBe(search())
  })

  it('filters case-insensitively by substring and shows an empty message', () => {
    setup()
    type('ECHO')
    expect(items()).toHaveLength(1)
    expect(items()[0]!.textContent).toContain('Echo-One')
    type('zzz')
    expect(items()).toHaveLength(0)
    expect(root.textContent).toContain('No voices found')
  })

  it('shows "No voices found" for an empty list', () => {
    setup({ voices: [] })
    expect(root.textContent).toContain('No voices found')
  })

  it('choosing a voice calls onVoice once and closes', () => {
    const p = setup()
    act(() => items()[0]!.click())
    expect(p.onVoice).toHaveBeenCalledTimes(1)
    expect(p.onVoice).toHaveBeenCalledWith('Alloy')
    expect(p.onClose).toHaveBeenCalledTimes(1)
  })

  it('handles 300 voices', () => {
    setup({ voices: Array.from({ length: 300 }, (_, i) => `voice-${i}`) })
    expect(items()).toHaveLength(300)
    type('voice-29')
    expect(items()).toHaveLength(11)
  })
})
