import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SkipDialog, type SkipDialogProps } from '../../../src/reader/SkipDialog'
import { DEFAULT_SKIP, type SkipSettings } from '../../../src/shared/settings'

const ROWS: [keyof SkipSettings, string, string][] = [
  ['headers', 'Headers', 'Running titles at the top of pages'],
  ['footers', 'Footers', 'Page numbers and running footers'],
  ['footnotes', 'Footnotes', 'Notes at the foot of a page and their markers'],
  ['tables', 'Tables', 'Rows of figures (experimental)'],
  ['formulas', 'Formulas', 'Equations such as a = b + c (experimental)'],
  ['citations', 'Citations', '(Author, 2001) and [12]'],
  ['urls', 'URLs', 'Web addresses such as example.org/page'],
  ['parentheses', 'Parentheses', 'Text in ( )'],
  ['brackets', 'Brackets', 'Text in [ ]'],
  ['braces', 'Braces', 'Text in { }'],
]

let root: HTMLElement
beforeEach(() => {
  document.body.innerHTML = '<button id="opener">Open</button><div id="root"></div>'
  root = document.getElementById('root')!
})
afterEach(() => act(() => render(null, root)))

const mount = (p: Partial<SkipDialogProps> = {}) =>
  act(() => { render(<SkipDialog open onClose={() => {}} skip={DEFAULT_SKIP} onChange={() => {}} {...p} />, root) })
const switches = () => [...root.querySelectorAll<HTMLButtonElement>('[role="switch"]')]
const label = (b: Element) => b.querySelector('.os-toggle__label')!.textContent
const desc = (b: Element) => b.querySelector('.os-toggle__desc')!.textContent

describe('SkipDialog', () => {
  it('renders nothing when closed', () => {
    mount({ open: false })
    expect(root.querySelector('[role="dialog"]')).toBeNull()
  })

  it('is a modal dialog titled "Auto-Skip Content" with the footer note', () => {
    mount()
    const d = root.querySelector('[role="dialog"]')!
    expect(d.getAttribute('aria-modal')).toBe('true')
    expect(document.getElementById(d.getAttribute('aria-labelledby')!)!.textContent).toBe('Auto-Skip Content')
    expect(root.querySelector('.os-dialog__foot')!.textContent).toBe('Classic mode: layout and text rules, worked out on this computer.')
  })

  it('has ten switches with these names and descriptions, in this order', () => {
    mount()
    expect(switches().map((b) => [label(b), desc(b)])).toEqual(ROWS.map(([, l, d]) => [l, d]))
    for (const b of switches()) expect(b.tagName).toBe('BUTTON')
  })

  it('Tables and Formulas are marked experimental, and only they', () => {
    mount()
    const exp = switches().filter((b) => desc(b).includes('experimental')).map(label)
    expect(exp).toEqual(['Tables', 'Formulas'])
  })

  it('aria-checked follows skip', () => {
    mount()
    expect(switches().map((b) => b.getAttribute('aria-checked'))).toEqual(ROWS.map(([k]) => String(DEFAULT_SKIP[k])))
    const flipped = Object.fromEntries(ROWS.map(([k]) => [k, !DEFAULT_SKIP[k]])) as unknown as SkipSettings
    mount({ skip: flipped })
    expect(switches().map((b) => b.getAttribute('aria-checked'))).toEqual(ROWS.map(([k]) => String(flipped[k])))
  })

  it('clicking a switch calls onChange with a full object built from skip', () => {
    const onChange = vi.fn()
    const skip = { ...DEFAULT_SKIP, citations: true }
    mount({ skip, onChange })
    act(() => switches().find((b) => label(b) === 'URLs')!.click())
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith({ ...skip, urls: false })
    ROWS.forEach(([k], i) => {
      onChange.mockClear()
      act(() => switches()[i]!.click())
      expect(onChange.mock.calls[0]![0]).toEqual({ ...skip, [k]: !skip[k] })
    })
  })

  it('Escape closes, and so does the X button', () => {
    const onClose = vi.fn()
    mount({ onClose })
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(onClose).toHaveBeenCalledTimes(1)
    act(() => (root.querySelector('button[aria-label="Close"]') as HTMLButtonElement).click())
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('focus returns to the opener when it closes', () => {
    const opener = document.getElementById('opener') as HTMLButtonElement
    opener.focus()
    mount()
    expect(root.contains(document.activeElement)).toBe(true)
    mount({ open: false })
    expect(document.activeElement).toBe(opener)
  })

  it('the switches sit in a scrolling body', () => {
    mount()
    expect(root.querySelector('.os-dialog__body .rd-skip')).not.toBeNull()
    expect(switches().every((b) => b.closest('.os-dialog__body'))).toBe(true)
  })
})
