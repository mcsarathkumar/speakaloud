import { render } from 'preact'
import { act } from 'preact/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ScrollToListening } from '../../../src/highlight/ScrollToListening'

let root: HTMLElement
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
})
const mount = (visible: boolean, onClick = vi.fn()) => {
  act(() => { render(<ScrollToListening visible={visible} onClick={onClick} />, root) })
  return onClick
}

describe('ScrollToListening', () => {
  it('renders nothing while not visible', () => {
    mount(false)
    expect(root.querySelector('button')).toBeNull()
  })

  it('is a compact real button named "Scroll to listening" (label and tooltip) with a decorative chevron', () => {
    mount(true)
    const b = root.querySelector('button')!
    expect(b.getAttribute('type')).toBe('button')
    expect(b.getAttribute('aria-label')).toBe('Scroll to listening')
    expect(b.title).toBe('Scroll to listening')
    expect(b.textContent?.trim()).toBe('') // icon only, like a tab on top of the pill
    expect(b.querySelectorAll('svg')).toHaveLength(1)
    expect(b.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('calls onClick on click and on keyboard activation (a native button)', () => {
    const onClick = mount(true)
    act(() => root.querySelector('button')!.click())
    expect(onClick).toHaveBeenCalledTimes(1)
    // A native <button> turns Enter/Space into click; jsdom does not synthesise that, so check it is focusable instead.
    const b = root.querySelector('button')!
    b.focus()
    expect(document.activeElement).toBe(b)
    expect(b.tabIndex).toBe(0)
  })

  it('points the arrow towards the sentence: down by default, up when it is above', () => {
    mount(true)
    expect(root.querySelector('button')!.dataset.direction).toBe('down')
    act(() => { render(<ScrollToListening visible direction="up" onClick={() => {}} />, root) })
    expect(root.querySelector('button')!.dataset.direction).toBe('up')
  })

  it('shows only the chevron when there is no word', () => {
    mount(true)
    expect(root.querySelector('button')!.textContent?.trim()).toBe('')
  })

  it('shows the word after the chevron, and the accessible name includes the word (WCAG 2.5.3); the tooltip stays', () => {
    act(() => { render(<ScrollToListening visible word="Ajay" onClick={() => {}} />, root) })
    const b = root.querySelector('button')!
    expect(b.textContent?.trim()).toBe('Ajay')
    expect(b.querySelector('svg')).not.toBeNull()
    expect(b.getAttribute('aria-label')).toBe('Ajay, scroll to listening')
    expect(b.title).toBe('Scroll to listening')
  })

  it('disappears when visible turns false', () => {
    mount(true)
    mount(false)
    expect(root.querySelector('button')).toBeNull()
  })
})
