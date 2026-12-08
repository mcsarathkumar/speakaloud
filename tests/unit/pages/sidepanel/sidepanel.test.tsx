import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../../../support/chrome-fake'
import { jumpCommand, ReaderList } from '../../../../src/pages/sidepanel/ReaderList'
import type { PlaybackState, PlaybackStatus, SentenceItem } from '../../../../src/shared/types'

const fake = installChromeFake()

const items: SentenceItem[] = [
  { id: 0, text: 'The Headline', paragraph: 0 },
  { id: 1, text: 'First paragraph is short.', paragraph: 1 },
  { id: 2, text: 'Second one starts here.', paragraph: 2 },
  { id: 3, text: 'It continues on.', paragraph: 2 },
]

let root: HTMLElement
beforeEach(() => {
  fake.reset()
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
})
afterEach(() => {
  act(() => render(null, root))
})

const sentenceButtons = () => [...root.querySelectorAll<HTMLButtonElement>('button[data-index]')]
const currentButtons = () => [...root.querySelectorAll('[aria-current="true"]')]

describe('ReaderList', () => {
  it('lists every sentence as a button, grouped by paragraph in nested lists', () => {
    act(() => render(<ReaderList items={items} current={null} follow onSelect={() => {}} />, root))
    expect(sentenceButtons().map((b) => b.textContent)).toEqual(items.map((i) => i.text))
    for (const b of sentenceButtons()) expect(b.type).toBe('button')
    const paragraphs = root.querySelectorAll('ol.reader > li')
    expect([...paragraphs].map((p) => p.querySelectorAll('button').length)).toEqual([1, 1, 2])
    expect(root.querySelector('ol.reader')!.getAttribute('aria-label')).toBeTruthy()
    expect(currentButtons()).toEqual([])
  })

  it('marks the current sentence with aria-current and a class, and moves the mark', () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    act(() => render(<ReaderList items={items} current={2} follow onSelect={() => {}} />, root))
    expect(currentButtons().map((b) => b.textContent)).toEqual(['Second one starts here.'])
    expect(currentButtons()[0]!.classList.contains('current')).toBe(true)
    expect(scroll).toHaveBeenCalledTimes(1)
    expect(scroll.mock.contexts[0]).toBe(currentButtons()[0])

    act(() => render(<ReaderList items={items} current={3} follow onSelect={() => {}} />, root))
    expect(currentButtons().map((b) => b.textContent)).toEqual(['It continues on.'])
    expect(root.querySelectorAll('.current')).toHaveLength(1)
    expect(scroll).toHaveBeenCalledTimes(2)
  })

  it('does not scroll when followScroll is off', () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    act(() => render(<ReaderList items={items} current={1} follow={false} onSelect={() => {}} />, root))
    expect(currentButtons()).toHaveLength(1)
    expect(scroll).not.toHaveBeenCalled()
  })

  it('reports the clicked sentence index', () => {
    const onSelect = vi.fn()
    act(() => render(<ReaderList items={items} current={null} follow onSelect={onSelect} />, root))
    act(() => sentenceButtons()[2]!.click())
    expect(onSelect).toHaveBeenCalledWith(2)
  })

  it('renders 5,000 sentences quickly and moves the mark without re-rendering everything', () => {
    const many: SentenceItem[] = Array.from({ length: 5000 }, (_, i) => ({ id: i, text: `Sentence ${i}.`, paragraph: Math.floor(i / 5) }))
    Element.prototype.scrollIntoView = () => {}
    const t0 = performance.now()
    act(() => render(<ReaderList items={many} current={0} follow onSelect={() => {}} />, root))
    const first = performance.now() - t0
    expect(sentenceButtons()).toHaveLength(5000)
    expect(first).toBeLessThan(3000)
    const t1 = performance.now()
    for (let i = 1; i <= 20; i++) act(() => render(<ReaderList items={many} current={i} follow onSelect={() => {}} />, root))
    expect(performance.now() - t1).toBeLessThan(first) // 20 moves cost less than one full render
    expect(currentButtons().map((b) => b.textContent)).toEqual(['Sentence 20.'])
  })
})

describe('jumpCommand', () => {
  const st = (status: PlaybackStatus): PlaybackState => ({ status, index: 0, total: 4, voice: 'v', speed: 1 })
  it.each(['loading', 'playing', 'paused'] as const)('%s: jumps', (s) => {
    expect(jumpCommand(st(s), 2)).toEqual({ type: 'cmd/jump', index: 2 })
  })
  it('error mid-read (total > 0): jumps, as a retry from that sentence', () => {
    expect(jumpCommand(st('error'), 2)).toEqual({ type: 'cmd/jump', index: 2 })
  })
  it('idle: nothing (the worker would create a document)', () => {
    expect(jumpCommand(st('idle'), 2)).toBeNull()
  })
  it('error with nothing loaded (total 0): nothing', () => {
    expect(jumpCommand({ ...st('error'), total: 0 }, 2)).toBeNull()
  })
})
