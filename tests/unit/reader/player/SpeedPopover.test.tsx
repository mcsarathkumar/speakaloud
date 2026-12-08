import { render } from 'preact'
import { act } from 'preact/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SpeedPopover } from '../../../../src/reader/player/SpeedPopover'
import { SPEED_PRESETS, stepSpeed } from '../../../../src/shared/reading-math'

let root: HTMLElement
let anchor: HTMLButtonElement
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
  anchor = document.createElement('button')
  document.body.appendChild(anchor)
})
const mount = (ui: preact.ComponentChild) => act(() => { render(ui, root) })

function setup(over: Partial<Parameters<typeof SpeedPopover>[0]> = {}) {
  const props = {
    open: true, onClose: vi.fn(), anchor, speed: 1.25, onSpeed: vi.fn<(v: number) => void>(), wordsLeft: 1800,
    autoSpeed: false, onAutoSpeed: vi.fn<(v: boolean) => void>(), ...over,
  }
  mount(<SpeedPopover {...props} />)
  return props
}
const btn = (name: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
const chips = () => [...root.querySelectorAll<HTMLButtonElement>('.os-chip')]
const value = () => root.querySelector('.rd-speed__value')!.textContent

describe('SpeedPopover', () => {
  it('renders nothing when closed or without an anchor', () => {
    setup({ open: false })
    expect(root.querySelector('[role="dialog"]')).toBeNull()
    setup({ anchor: null })
    expect(root.querySelector('[role="dialog"]')).toBeNull()
  })

  it('steppers call onSpeed with stepSpeed(speed, +-1)', () => {
    const p = setup()
    act(() => btn('Faster').click())
    expect(p.onSpeed).toHaveBeenLastCalledWith(stepSpeed(1.25, 1))
    act(() => btn('Slower').click())
    expect(p.onSpeed).toHaveBeenLastCalledWith(stepSpeed(1.25, -1))
  })

  it('disables the stepper at the limits', () => {
    setup({ speed: 0.5 })
    expect(btn('Slower').disabled).toBe(true)
    expect(btn('Faster').disabled).toBe(false)
    setup({ speed: 3 })
    expect(btn('Faster').disabled).toBe(true)
    expect(btn('Slower').disabled).toBe(false)
  })

  it('preset chips report the preset and mark the matching one pressed', () => {
    const p = setup({ speed: 1.5 })
    expect(chips().map((c) => c.textContent)).toEqual(['0.8×', '1×', '1.2×', '1.5×', '2×', '2.5×'])
    expect(chips().map((c) => c.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false', 'true', 'false', 'false'])
    act(() => chips()[2]!.click())
    expect(p.onSpeed).toHaveBeenLastCalledWith(SPEED_PRESETS[2])
    setup({ speed: 1.2000000001 })
    expect(chips()[2]!.getAttribute('aria-pressed')).toBe('true')
    setup({ speed: 1.25 })
    expect(chips().some((c) => c.getAttribute('aria-pressed') === 'true')).toBe(false)
  })

  it('slider reports an in-range number', () => {
    const p = setup()
    const input = root.querySelector<HTMLInputElement>('input[type="range"]')!
    expect(input.getAttribute('aria-label')).toBe('Speed')
    expect(input.min).toBe('0.5')
    expect(input.max).toBe('3')
    input.value = '2.37'
    act(() => { input.dispatchEvent(new Event('input', { bubbles: true })) })
    const v = vi.mocked(p.onSpeed).mock.calls.at(-1)![0] as number
    expect(typeof v).toBe('number')
    expect(v).toBeGreaterThanOrEqual(0.5)
    expect(v).toBeLessThanOrEqual(3)
  })

  it('formats the displayed value with trimmed decimals and follows the prop', () => {
    setup({ speed: 1.25 })
    expect(value()).toBe('1.25×')
    setup({ speed: 2 })
    expect(value()).toBe('2×')
    setup({ speed: 0.5 })
    expect(value()).toBe('0.5×')
    setup({ speed: 1.3 })
    expect(value()).toBe('1.3×')
    setup({ speed: 1.05 })
    expect(value()).toBe('1.05×')
    setup({ speed: 3 })
    expect(value()).toBe('3×')
    setup({ speed: 1.25 })
    expect(root.querySelector('input[type="range"]')!.getAttribute('aria-valuetext')).toBe('1.25× speed')
  })

  it('shows the time left, updates with speed, and hides for no words', () => {
    setup({ speed: 1, wordsLeft: 1800 })
    expect(root.textContent).toContain('About 12 min left')
    setup({ speed: 2, wordsLeft: 1800 })
    expect(root.textContent).toContain('About 6 min left')
    setup({ wordsLeft: 0 })
    expect(root.textContent).not.toContain('left')
  })

  it('heading follows the speed label boundaries', () => {
    const heading = () => root.querySelector('.rd-speed__title')!.textContent
    const cases: [number, string][] = [[0.9, 'Slow'], [0.95, 'Normal'], [1.25, 'Normal'], [1.3, 'Fast'], [1.95, 'Fast'], [2, 'Very fast']]
    for (const [s, label] of cases) { setup({ speed: s }); expect(heading()).toBe(label) }
  })

  it('auto speed toggle reports the new state with the 650 words copy', () => {
    const p = setup({ autoSpeed: false })
    const sw = root.querySelector<HTMLElement>('[role="switch"]')!
    expect(sw.textContent).toContain('Speed up automatically')
    expect(sw.textContent).toContain('Gets a little faster every 650 words')
    act(() => sw.click())
    expect(p.onAutoSpeed).toHaveBeenLastCalledWith(true)
    const q = setup({ autoSpeed: true })
    act(() => root.querySelector<HTMLElement>('[role="switch"]')!.click())
    expect(q.onAutoSpeed).toHaveBeenLastCalledWith(false)
  })

  it('has a close button that calls onClose', () => {
    const p = setup()
    act(() => btn('Close speed').click())
    expect(p.onClose).toHaveBeenCalledTimes(1)
    expect(p.onSpeed).not.toHaveBeenCalled()
  })

  it('focuses into the dialog, closes on Escape and returns focus to the anchor', () => {
    const p = setup()
    expect(root.querySelector('[role="dialog"]')!.contains(document.activeElement)).toBe(true)
    act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    expect(p.onClose).toHaveBeenCalledTimes(1)
    mount(<SpeedPopover {...p} open={false} />)
    expect(document.activeElement).toBe(anchor)
  })

  it('gives every button and input an accessible name', () => {
    setup()
    const els = root.querySelectorAll('button, input')
    expect(els.length).toBeGreaterThan(8)
    for (const el of els) {
      const name = el.getAttribute('aria-label') || el.textContent?.trim()
      expect(name, el.outerHTML).toBeTruthy()
    }
  })
})
