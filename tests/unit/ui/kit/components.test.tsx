import { readFileSync } from 'node:fs'
import { contrast, parseHex } from '../../../support/contrast'
import { themeVars } from '../../../support/theme-vars'
import { CURSOR_COLORS } from '../../../../src/shared/settings'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Avatar, Chip, Dialog, IconButton, Popover, Segmented, Slider, Toggle, VerticalSlider, avatarHue, placePopover, snapToStep,
} from '../../../../src/ui/kit/components'

let root: HTMLElement
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
})
const mount = (ui: preact.ComponentChild) => act(() => { render(ui, root) })
const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })) })

describe('IconButton', () => {
  it('has an aria-label, blocks onClick when disabled, reflects pressed', () => {
    const onClick = vi.fn()
    mount(<IconButton icon="play" label="Play" onClick={onClick} pressed />)
    const b = root.querySelector('button')!
    expect(b.getAttribute('aria-label')).toBe('Play')
    expect(b.getAttribute('aria-pressed')).toBe('true')
    act(() => b.click())
    expect(onClick).toHaveBeenCalledTimes(1)
    mount(<IconButton icon="play" label="Play" onClick={onClick} disabled />)
    act(() => root.querySelector('button')!.click())
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(root.querySelector('button')!.hasAttribute('aria-pressed')).toBe(false)
  })
})

describe('Toggle', () => {
  it('is a switch; click, Space and Enter toggle', () => {
    const onChange = vi.fn()
    mount(<Toggle checked={false} onChange={onChange} label="Auto" description="Faster" />)
    const s = root.querySelector('[role="switch"]')!
    expect(s.getAttribute('aria-checked')).toBe('false')
    expect(s.textContent).toContain('Auto')
    act(() => (s as HTMLElement).click())
    key(s, ' ')
    key(s, 'Enter')
    expect(onChange.mock.calls).toEqual([[true], [true], [true]])
  })
})

describe('Chip', () => {
  it('aria-pressed follows selected', () => {
    mount(<Chip label="1x" selected onClick={() => {}} />)
    expect(root.querySelector('button')!.getAttribute('aria-pressed')).toBe('true')
    mount(<Chip label="1x" onClick={() => {}} />)
    expect(root.querySelector('button')!.getAttribute('aria-pressed')).toBe('false')
  })
})

describe('Segmented', () => {
  const opts = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }, { value: 'c', label: 'C' }]
  it('arrow keys move and wrap, with a roving tabindex', () => {
    const onChange = vi.fn()
    mount(<Segmented value="c" options={opts} onChange={onChange} label="Theme" />)
    expect(root.querySelector('[role="radiogroup"]')!.getAttribute('aria-label')).toBe('Theme')
    const radios = [...root.querySelectorAll('[role="radio"]')]
    expect(radios.map((r) => r.getAttribute('tabindex'))).toEqual(['-1', '-1', '0'])
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true'])
    key(radios[2]!, 'ArrowRight')
    key(radios[2]!, 'ArrowDown')
    expect(onChange.mock.calls[0]).toEqual(['a'])
    expect(onChange.mock.calls[1]).toEqual(['a'])
    mount(<Segmented value="a" options={opts} onChange={onChange} label="Theme" />)
    key(root.querySelector('[role="radio"]')!, 'ArrowLeft')
    expect(onChange).toHaveBeenLastCalledWith('c')
    key(root.querySelector('[role="radio"]')!, 'ArrowUp')
    expect(onChange).toHaveBeenLastCalledWith('c')
    act(() => (root.querySelectorAll('[role="radio"]')[1] as HTMLElement).click())
    expect(onChange).toHaveBeenLastCalledWith('b')
  })
})

describe('snapToStep', () => {
  it('clamps and rounds to the step without float drift', () => {
    expect(snapToStep(1.2500000001, 0.5, 3, 0.05)).toBe(1.25)
    expect(snapToStep(0.1 + 0.2, 0, 1, 0.1)).toBe(0.3)
    expect(snapToStep(9, 0.5, 3, 0.05)).toBe(3)
    expect(snapToStep(-4, 0.5, 3, 0.05)).toBe(0.5)
    expect(snapToStep(1.07, 0.5, 3, 0.05)).toBe(1.05)
  })
})

describe.each([['Slider', Slider], ['VerticalSlider', VerticalSlider]] as const)('%s', (_n, Cmp) => {
  it('is a native range input with min/max/step and emits a snapped number', () => {
    const onChange = vi.fn()
    mount(<Cmp value={1} min={0.5} max={3} step={0.05} onChange={onChange} label="Speed" />)
    const r = root.querySelector<HTMLInputElement>('input[type="range"]')!
    expect([r.min, r.max, r.step]).toEqual(['0.5', '3', '0.05'])
    expect(r.getAttribute('aria-label')).toBe('Speed')
    r.value = '1.25'
    act(() => { r.dispatchEvent(new Event('input', { bubbles: true })) })
    expect(onChange).toHaveBeenCalledWith(1.25)
    Object.defineProperty(r, 'value', { value: '99', configurable: true })
    act(() => { r.dispatchEvent(new Event('input', { bubbles: true })) })
    expect(onChange).toHaveBeenLastCalledWith(3)
  })
})

it('VerticalSlider is marked vertical', () => {
  mount(<VerticalSlider value={1} min={0.5} max={3} step={0.05} onChange={() => {}} label="Speed" ticks={3} />)
  expect(root.querySelector('input')!.getAttribute('aria-orientation')).toBe('vertical')
})

it('VerticalSlider exposes how full it is as --os-range-fill (for a filled-bar style), clamped', () => {
  const fill = () => root.querySelector('input')!.style.getPropertyValue('--os-range-fill')
  mount(<VerticalSlider value={1.75} min={0.5} max={3} step={0.05} onChange={() => {}} label="Speed" />)
  expect(fill()).toBe('50%')
  mount(<VerticalSlider value={9} min={0.5} max={3} step={0.05} onChange={() => {}} label="Speed" />)
  expect(fill()).toBe('100%')
  mount(<VerticalSlider value={0.5} min={0.5} max={3} step={0.05} onChange={() => {}} label="Speed" />)
  expect(fill()).toBe('0%')
})

it('VerticalSlider exposes format as aria-valuetext, and none without it', () => {
  mount(<VerticalSlider value={1.25} min={0.5} max={3} step={0.05} onChange={() => {}} label="Speed" format={(v) => `${v} times`} />)
  expect(root.querySelector('input')!.getAttribute('aria-valuetext')).toBe('1.25 times')
  mount(<VerticalSlider value={1.25} min={0.5} max={3} step={0.05} onChange={() => {}} label="Speed" />)
  expect(root.querySelector('input')!.hasAttribute('aria-valuetext')).toBe(false)
})

describe('Popover', () => {
  function setup(open = true) {
    const onClose = vi.fn()
    const anchor = document.createElement('button')
    document.body.appendChild(anchor)
    const ui = (o: boolean) => (
      <Popover open={o} onClose={onClose} anchor={anchor} label="Speed">
        <button id="inner">inner</button>
      </Popover>
    )
    mount(ui(open))
    return { onClose, anchor, ui }
  }
  it('renders nothing when closed and a labelled dialog when open, focus moves in', () => {
    const { ui } = setup(false)
    expect(root.querySelector('[role="dialog"]')).toBeNull()
    mount(ui(true))
    const d = root.querySelector('[role="dialog"]')!
    expect(d.getAttribute('aria-label')).toBe('Speed')
    expect(document.activeElement).toBe(root.querySelector('#inner'))
  })
  it('closes on Escape, even from inside, and on outside pointerdown only', () => {
    const { onClose } = setup()
    const inner = root.querySelector('#inner')!
    act(() => { inner.dispatchEvent(new Event('pointerdown', { bubbles: true })) })
    expect(onClose).not.toHaveBeenCalled()
    act(() => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })) })
    expect(onClose).toHaveBeenCalledTimes(1)
    key(inner, 'Escape')
    expect(onClose).toHaveBeenCalledTimes(2)
  })
  it('returns focus to the anchor when closed', () => {
    const { anchor, ui } = setup()
    expect(document.activeElement).not.toBe(anchor)
    mount(ui(false))
    expect(document.activeElement).toBe(anchor)
  })
  it('clears the `avoid` element vertically (the whole pill), still centred on the anchor', () => {
    const anchor = document.createElement('button')
    const pill = document.createElement('div')
    document.body.append(pill, anchor)
    const r = (top: number, left: number, w: number, h: number) =>
      ({ top, left, width: w, height: h, bottom: top + h, right: left + w, x: left, y: top, toJSON: () => ({}) }) as DOMRect
    anchor.getBoundingClientRect = () => r(700, 500, 40, 32) // the speed chip inside the pill
    pill.getBoundingClientRect = () => r(686, 300, 400, 60)
    vi.stubGlobal('innerWidth', 1000)
    vi.stubGlobal('innerHeight', 760)
    mount(<Popover open onClose={() => {}} anchor={anchor} avoid={pill} label="Speed" placement="top"><p>x</p></Popover>)
    const d = root.querySelector<HTMLElement>('[role="dialog"]')!
    // jsdom measures the popover as 0 x 0: its top is the pill's top minus the gap, not the chip's.
    expect(d.style.top).toBe('678px')
    expect(d.style.left).toBe('520px')
    vi.unstubAllGlobals()
  })
})

describe('placePopover', () => {
  const vp = { width: 800, height: 600 }
  const pop = { width: 200, height: 300 }
  const rect = (top: number, left = 400, w = 40, h = 40) => ({ top, left, width: w, height: h, bottom: top + h, right: left + w })
  it('honours the preferred side when it fits', () => {
    expect(placePopover(rect(100), pop, vp, 'bottom').placement).toBe('bottom')
    expect(placePopover(rect(450), pop, vp, 'top').placement).toBe('top')
  })
  it('flips when there is no room and the other side has more', () => {
    expect(placePopover(rect(400), pop, vp, 'bottom').placement).toBe('top')
    expect(placePopover(rect(100), pop, vp, 'top').placement).toBe('bottom')
  })
  it('centres on the anchor and clamps inside the viewport', () => {
    expect(placePopover(rect(100, 380), pop, vp, 'bottom').left).toBe(300)
    expect(placePopover(rect(100, 0), pop, vp, 'bottom').left).toBe(8)
    expect(placePopover(rect(100, 790), pop, vp, 'bottom').left).toBe(592)
  })
})

describe('avatar', () => {
  it('hue is deterministic and spread out', () => {
    expect(avatarHue('Freya')).toBe(avatarHue('Freya'))
    const names = ['alba', 'azure', 'cosette', 'eponine', 'fantine', 'javert', 'jean', 'marius', 'Freya', 'Orion', 'Maya',
      'Liam', 'Noah', 'Emma', 'Olivia', 'Ava', 'Sophia', 'Isla', 'Mia', 'Zoe', 'Leo', 'Ezra', 'Kai', 'Nora', 'Ivy', 'Jude',
      'Finn', 'Ruby', 'Hugo', 'Aria', 'Theo', 'Luna', 'Milo', 'Cleo', 'Atlas', 'Sage', 'Wren', 'Remy']
    expect(names).toHaveLength(38)
    const hues = names.map(avatarHue)
    for (const h of hues) { expect(h).toBeGreaterThanOrEqual(0); expect(h).toBeLessThan(360) }
    expect(new Set(hues).size).toBeGreaterThanOrEqual(30)
  })
  it('initials: first two letters for one word, first letters of two words otherwise', () => {
    mount(<Avatar name="freya" />)
    expect(root.textContent).toBe('FR')
    mount(<Avatar name="Jean Valjean Smith" />)
    expect(root.textContent).toBe('JV')
    mount(<Avatar name="  x " />)
    expect(root.textContent).toBe('X')
  })
})

describe('components.css', () => {
  it('uses only tokens for colours', () => {
    const css = readFileSync('src/ui/kit/components.css', 'utf8')
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(css).not.toMatch(/\brgba?\(/)
    expect(css).not.toMatch(/url\(|https?:/)
  })
})

describe('components: focus, placement, keyboard and contrast edge cases', () => {
  const anchorEl = () => { const a = document.createElement('button'); document.body.appendChild(a); return a }

  it('Popover: focus lands inside and the dialog is not visibility:hidden; null anchor renders nothing', () => {
    const a = anchorEl()
    mount(<Popover open onClose={() => {}} anchor={a} label="P"><button id="in">x</button></Popover>)
    const d = root.querySelector<HTMLElement>('[role="dialog"]')!
    expect(getComputedStyle(d).visibility).not.toBe('hidden')
    expect(d.style.visibility).not.toBe('hidden')
    expect(document.activeElement).toBe(root.querySelector('#in'))
    mount(<Popover open onClose={() => {}} anchor={null} label="P"><button>x</button></Popover>)
    expect(root.querySelector('[role="dialog"]')).toBeNull()
  })

  it('Popover: pointerdown on the anchor does not close; listeners are gone after close', () => {
    const a = anchorEl()
    const onClose = vi.fn()
    const ui = (o: boolean) => <Popover open={o} onClose={onClose} anchor={a} label="P"><button>x</button></Popover>
    mount(ui(true))
    act(() => { a.dispatchEvent(new Event('pointerdown', { bubbles: true })) })
    expect(onClose).not.toHaveBeenCalled()
    mount(ui(false))
    act(() => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      window.dispatchEvent(new Event('resize'))
      document.dispatchEvent(new Event('scroll'))
    })
    key(document.body, 'Escape')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('Popover: scroll and resize reposition while open, listeners removed on close', () => {
    const a = anchorEl()
    const spy = vi.spyOn(a, 'getBoundingClientRect')
    const ui = (o: boolean) => <Popover open={o} onClose={() => {}} anchor={a} label="P"><button>x</button></Popover>
    mount(ui(true))
    const n = spy.mock.calls.length
    act(() => { document.dispatchEvent(new Event('scroll')) })
    expect(spy.mock.calls.length).toBe(n + 1)
    act(() => { window.dispatchEvent(new Event('resize')) })
    expect(spy.mock.calls.length).toBe(n + 2)
    mount(ui(false))
    const m = spy.mock.calls.length
    act(() => { document.dispatchEvent(new Event('scroll')); window.dispatchEvent(new Event('resize')) })
    expect(spy.mock.calls.length).toBe(m)
  })

  it('Popover: focus returns to the anchor on Escape, but is not stolen after clicking another control', () => {
    const a = anchorEl()
    const other = anchorEl()
    const ui = (o: boolean) => <Popover open={o} onClose={() => {}} anchor={a} label="P"><button>x</button></Popover>
    mount(ui(true))
    mount(ui(false))
    expect(document.activeElement).toBe(a)
    mount(ui(true))
    other.focus()
    mount(ui(false))
    expect(document.activeElement).toBe(other)
  })

  it('placePopover: clamps top when neither side fits, and keeps the preferred side on a tie', () => {
    const r = (top: number, h = 40) => ({ top, left: 400, width: 40, height: h, bottom: top + h, right: 440 })
    const vp = { width: 800, height: 600 }
    expect(placePopover(r(280), { width: 200, height: 700 }, vp, 'bottom').top).toBe(8)
    const tie = placePopover(r(280), { width: 200, height: 300 }, vp, 'bottom')
    expect(tie.placement).toBe('bottom')
    expect(tie.top).toBe(292)
  })

  it('Slider: aria-valuetext from format', () => {
    mount(<Slider value={1.25} min={0.5} max={3} step={0.05} onChange={() => {}} label="Speed" format={(v) => `${v}x`} />)
    expect(root.querySelector('input')!.getAttribute('aria-valuetext')).toBe('1.25x')
  })

  it('Toggle: ignores auto-repeat keydown', () => {
    const onChange = vi.fn()
    mount(<Toggle checked={false} onChange={onChange} label="A" />)
    const s = root.querySelector('[role="switch"]')!
    act(() => { s.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true })) })
    expect(onChange).not.toHaveBeenCalled()
  })

  it.each([
    ['', '?'], ['   ', '?'], ['Mary-Jane', 'MJ'], ['jean_luc.picard', 'JL'], ['😀😀x', '😀😀'.slice(0, 0) + Array.from('😀😀x').slice(0, 2).join('')],
    ['李雷', '李雷'], ['élan vital', 'ÉV'],
  ])('Avatar initials for %j', (name, expected) => {
    mount(<Avatar name={name} />)
    expect(root.textContent).toBe(expected)
  })

  describe('contrast of component pairs', () => {
    const theme = (mode: 'dark' | 'light', colour: string): Record<string, string> =>
      Object.fromEntries(Object.entries(themeVars(mode, colour)).filter(([, v]) => v.startsWith('#')).map(([k, v]) => [k.replace('--os-', ''), v]))
    for (const name of ['dark', 'light'] as const) {
      it.each(CURSOR_COLORS)(`${name}, %s: 3:1 for UI boundaries and 4.5:1 for labels`, (colour) => {
        const t = theme(name, colour)
        const c = (a: string, b: string) => contrast(parseHex(t[a]!), parseHex(t[b]!))
        const surfaces = ['bg', 'surface', 'overlay']
        for (const s of surfaces) {
          expect(c('text-muted', s), `control border on ${s}`).toBeGreaterThanOrEqual(3) // toggle track, chip, solid button, segmented
          expect(c('accent', s), `accent fill/slider on ${s}`).toBeGreaterThanOrEqual(3)
        }
        expect(c('text-muted', 'surface-raised'), 'toggle knob (off) on track').toBeGreaterThanOrEqual(3)
        expect(c('accent-contrast', 'accent'), 'toggle knob (on), accent label').toBeGreaterThanOrEqual(4.5)
        expect(c('text', 'surface-raised'), 'solid button/segmented label').toBeGreaterThanOrEqual(4.5)
        expect(c('text-muted', 'surface-raised'), 'toggle description').toBeGreaterThanOrEqual(4.5)
        expect(c('focus', 'overlay')).toBeGreaterThanOrEqual(3)
      })
    }
    it('controls use the stronger border token, not --os-border', () => {
      const comps = readFileSync('src/ui/kit/components.css', 'utf8')
      for (const sel of ['.os-toggle__track', '.os-chip', '.os-iconbtn--solid', '.os-segmented']) {
        const rule = comps.split('\n').find((l) => l.startsWith(sel + ' {'))!
        expect(rule, sel).toContain('var(--os-text-muted)')
        expect(rule, sel).not.toContain('var(--os-border)')
      }
    })
  })
})

describe('Dialog', () => {
  afterEach(() => { act(() => render(null, root)) }) // the dialog's document listeners go with it
  const pointerdown = (el: Element) => act(() => { el.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true })) })
  const ui = (open: boolean, onClose = vi.fn()) => (
    <div>
      <button id="opener">Open</button>
      <Dialog open={open} onClose={onClose} title="Things" footer={<span id="foot">foot</span>}>
        <button id="first">One</button>
        <button id="last">Two</button>
      </Dialog>
    </div>
  )
  it('renders nothing when closed', () => {
    mount(ui(false))
    expect(root.querySelector('[role="dialog"]')).toBeNull()
  })
  it('is a modal dialog named by its title, with a footer and a Close button', () => {
    mount(ui(true))
    const d = root.querySelector('[role="dialog"]')!
    expect(d.getAttribute('aria-modal')).toBe('true')
    const label = document.getElementById(d.getAttribute('aria-labelledby')!)!
    expect(label.textContent).toBe('Things')
    expect(root.querySelector('#foot')).toBeTruthy()
    expect(root.querySelector('button[aria-label="Close"]')).toBeTruthy()
    expect(d.parentElement!.classList.contains('os-dialog-backdrop')).toBe(true)
  })
  it('moves focus into the dialog on open', () => {
    mount(ui(false))
    ;(document.getElementById('opener') as HTMLElement).focus()
    mount(ui(true))
    expect(root.querySelector('[role="dialog"]')!.contains(document.activeElement)).toBe(true)
  })
  it('focuses the first control of the body, or Close when the body has none', () => {
    mount(ui(true))
    expect(document.activeElement).toBe(root.querySelector('#first'))
    mount(ui(false))
    mount(<Dialog open onClose={() => {}} title="Text"><p>Only text.</p></Dialog>)
    expect(document.activeElement).toBe(root.querySelector('button[aria-label="Close"]'))
  })
  it('Escape and a pointerdown on the backdrop close; a pointerdown inside does not', () => {
    const onClose = vi.fn()
    mount(ui(true, onClose))
    pointerdown(root.querySelector('#first')!)
    pointerdown(root.querySelector('[role="dialog"]')!)
    expect(onClose).not.toHaveBeenCalled()
    pointerdown(root.querySelector('.os-dialog-backdrop')!)
    expect(onClose).toHaveBeenCalledTimes(1)
    key(document.activeElement!, 'Escape')
    expect(onClose).toHaveBeenCalledTimes(2)
  })
  it('Tab from the last focusable wraps to the first; Shift+Tab from the first wraps to the last', () => {
    mount(ui(true))
    const buttons = [...root.querySelectorAll<HTMLElement>('[role="dialog"] button')]
    const [first, last] = [buttons[0]!, buttons[buttons.length - 1]!]
    last.focus()
    const tab = (shiftKey: boolean) => { const e = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }); act(() => { document.activeElement!.dispatchEvent(e) }); return e.defaultPrevented }
    expect(tab(false)).toBe(true)
    expect(document.activeElement).toBe(first)
    expect(tab(true)).toBe(true)
    expect(document.activeElement).toBe(last)
  })
  it('does not trap Tab between inner focusables', () => {
    mount(ui(true))
    const first = root.querySelector<HTMLElement>('[role="dialog"] button')!
    first.focus()
    const e = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    act(() => { first.dispatchEvent(e) })
    expect(e.defaultPrevented).toBe(false)
  })
  it('returns focus to the opener on close', () => {
    mount(ui(false))
    const opener = document.getElementById('opener') as HTMLElement
    opener.focus()
    mount(ui(true))
    expect(document.activeElement).not.toBe(opener)
    mount(ui(false))
    expect(document.activeElement).toBe(opener)
  })
})
