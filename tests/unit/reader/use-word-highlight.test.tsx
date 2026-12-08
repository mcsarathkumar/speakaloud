// The word highlight loop: one frame loop while this sentence's audio plays, a redraw only when the word changes.
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWordHighlight } from '../../../src/reader/use-word-highlight'
import type { Timing } from '../../../src/highlight/word-timing'
import type { PlaybackStatus } from '../../../src/shared/types'

const TEXT = 'One two three four.'
const WORDS: [number, number][] = [[0, 3], [4, 7], [8, 13], [14, 19]]

interface Props { enabled?: boolean; index?: number; status?: PlaybackStatus; timing?: Timing | null; follow?: boolean }
const timing = (t: Partial<Timing> = {}): Timing => ({ index: 0, duration: 2, position: 0, rate: 1, at: 0, playing: true, ...t })

let root: HTMLElement
let clock = 0
let frames = new Map<number, () => void>()
let nextId = 1
const draw = vi.fn<(index: number, from: number, to: number) => void>()
const clear = vi.fn<() => void>()
const onWord = vi.fn<(span: { from: number; to: number } | null) => void>()

function Harness(p: Props) {
  useWordHighlight({
    enabled: p.enabled ?? true,
    index: p.index ?? 0,
    status: p.status ?? 'playing',
    timing: p.timing ?? null,
    text: TEXT,
    draw,
    clear,
    onWord: p.follow ? onWord : undefined,
    now: () => clock,
    raf: (cb) => {
      const id = nextId++
      frames.set(id, cb)
      return id
    },
    cancelRaf: (id) => void frames.delete(id),
  })
  return null
}
const show = (p: Props) => act(() => { render(<Harness {...p} />, root) })
/** Moves the clock to `ms` and runs the frames that were waiting. */
const frame = (ms: number) => {
  clock = ms
  const due = [...frames.values()]
  frames = new Map()
  act(() => { for (const cb of due) cb() })
}

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
  clock = 0
  frames = new Map()
  draw.mockClear()
  clear.mockClear()
  onWord.mockClear()
})
afterEach(() => act(() => { render(null, root) }))

describe('useWordHighlight', () => {
  it('reports each word as it is spoken, and none once the read is over', () => {
    show({ follow: true, timing: timing() })
    for (let ms = 0; ms <= 2000; ms += 16) frame(ms)
    expect(onWord.mock.calls).toEqual(WORDS.map(([from, to]) => [{ from, to }]))
    show({ follow: true, status: 'idle', timing: timing() })
    expect(onWord).toHaveBeenLastCalledWith(null)
  })

  it('keeps reporting words with the highlight off, without drawing the box', () => {
    show({ follow: true, enabled: false, timing: timing() })
    for (let ms = 0; ms <= 2000; ms += 16) frame(ms)
    expect(onWord).toHaveBeenLastCalledWith({ from: 14, to: 19 })
    expect(draw).not.toHaveBeenCalled()
    expect(clear).toHaveBeenCalled()
  })

  it('draws word 0, then later words as the audio clock advances, once per word', () => {
    show({ timing: timing() })
    expect(draw.mock.calls).toEqual([[0, ...WORDS[0]!]])
    for (let ms = 0; ms <= 2000; ms += 16) frame(ms)
    expect(draw.mock.calls).toEqual(WORDS.map((w) => [0, ...w]))
  })

  it('never draws a timing of another sentence, and uses an early timing once its sentence comes', () => {
    show({ index: 2, timing: timing({ index: 3 }) })
    frame(100)
    expect(draw).not.toHaveBeenCalled()
    expect(clear).toHaveBeenCalled()
    show({ index: 3, timing: timing({ index: 3 }) })
    expect(draw.mock.calls).toEqual([[3, ...WORDS[0]!]])
  })

  it('draws once while paused and runs no frame loop', () => {
    show({ status: 'paused', timing: timing({ playing: false, position: 1.9 }) })
    expect(draw.mock.calls).toEqual([[0, ...WORDS[3]!]])
    expect(frames.size).toBe(0)
  })

  it('stops the loop when playback pauses', () => {
    show({ timing: timing() })
    expect(frames.size).toBe(1)
    show({ status: 'paused', timing: timing() })
    expect(frames.size).toBe(0)
  })

  // A closed audio document: the read is reported paused while the last timing still says the audio was playing.
  it('does not project a stale playing timing forward once paused: the box stays on its word', () => {
    const t = timing()
    show({ timing: t })
    frame(300)
    expect(draw).toHaveBeenLastCalledWith(0, ...WORDS[1]!)
    draw.mockClear()
    clear.mockClear()
    clock = 30_000
    show({ status: 'paused', timing: t })
    expect(draw).not.toHaveBeenCalled()
    expect(clear).not.toHaveBeenCalled()
    expect(frames.size).toBe(0)
  })

  it('ordinary Pause: the pause timing that follows the paused state draws the word the audio stands on', () => {
    const t = timing()
    show({ timing: t })
    frame(600)
    const word = draw.mock.lastCall
    expect(word).toEqual([0, ...WORDS[2]!])
    draw.mockClear()
    show({ status: 'paused', timing: t })
    expect(draw).not.toHaveBeenCalled()
    show({ status: 'paused', timing: timing({ playing: false, position: 0.6, at: 600 }) })
    expect(draw.mock.calls).toEqual([word])
  })

  it('only clears when switched off', () => {
    show({ enabled: false, timing: timing() })
    expect(draw).not.toHaveBeenCalled()
    expect(clear).toHaveBeenCalled()
    expect(frames.size).toBe(0)
  })

  it('draws nothing until a timing has a finite duration', () => {
    show({ timing: timing({ duration: null }) })
    frame(500)
    expect(draw).not.toHaveBeenCalled()
    show({ timing: timing({ duration: 2, position: 0.5, at: 500 }) })
    expect(draw).toHaveBeenCalledTimes(1)
  })

  it('clears the word when the sentence stops playing (loading, idle)', () => {
    show({ timing: timing() })
    clear.mockClear()
    show({ status: 'loading', timing: timing() })
    expect(clear).toHaveBeenCalled()
    expect(frames.size).toBe(0)
  })
})
