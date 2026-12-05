import { describe, expect, it, vi } from 'vitest'
import { createWordClock, subRanges, type WordClockInput } from '../../../src/content/overlay/word'
import { extractPage, type ReaderDoc } from '../../../src/text/extract'

function read(body: string): ReaderDoc {
  document.body.innerHTML = body
  const doc = extractPage(document)
  if ('error' in doc) throw new Error(doc.error.message)
  return doc
}
const texts = (ranges: Range[]) => ranges.map(String)
/** The ranges of the word `word` of item 0. */
const wordOf = (doc: ReaderDoc, word: string) => {
  const text = doc.items[0]!.text
  const from = text.indexOf(word)
  return texts(subRanges(doc.ranges[0]!, text, from, from + word.length))
}

describe('subRanges', () => {
  it('returns the text of a word over a two-range item, in either range', () => {
    const doc = read('<p>A  fact<sup class="reference">[1]</sup>    stays here.</p>')
    expect(doc.ranges[0]).toHaveLength(2)
    expect(wordOf(doc, 'fact')).toEqual(['fact'])
    expect(wordOf(doc, 'stays')).toEqual(['stays'])
    expect(wordOf(doc, 'here.')).toEqual(['here.'])
  })

  it('a word split by a skipped element comes back as two ranges', () => {
    const doc = read('<p>Long<sup class="reference">[1]</sup>word here.</p>')
    expect(wordOf(doc, 'Longword')).toEqual(['Long', 'word'])
  })

  it('a word spanning inline elements is one range', () => {
    const doc = read('<p>Some <b>bo</b>ld text.</p>')
    expect(wordOf(doc, 'bold')).toEqual(['bold'])
  })

  it('returns nothing when the page text no longer matches the item', () => {
    const doc = read('<p>First words here.</p>')
    document.querySelector('p')!.firstChild!.textContent = 'Other stuff entirely, longer.'
    expect(wordOf(doc, 'words')).toEqual([])
  })

  it('returns nothing for removed paragraphs and empty spans', () => {
    const doc = read('<p>First words here.</p>')
    expect(subRanges(doc.ranges[0]!, doc.items[0]!.text, 3, 3)).toEqual([])
    document.querySelector('p')!.remove()
    expect(wordOf(doc, 'words')).toEqual([])
  })
})

describe('createWordClock', () => {
  const timing = { index: 0, duration: 4, position: 0, rate: 1, at: 1000, playing: true }
  const input: WordClockInput = { enabled: true, index: 0, status: 'playing', timing, text: 'One two.' }

  function clock() {
    let now = 1000
    const frames: (() => void)[] = []
    const draw = vi.fn()
    const c = createWordClock({
      now: () => now,
      raf: (cb) => frames.push(cb),
      cancelRaf: (id) => { frames[id - 1] = () => {} },
      draw,
    })
    return { c, draw, frames, advance: (ms: number) => { now += ms; frames.at(-1)!() } }
  }

  it('draws the current word and moves on with the audio, in a frame loop', () => {
    const { c, draw, advance } = clock()
    c.update(input)
    expect(draw.mock.calls).toEqual([[{ from: 0, to: 3 }]])
    advance(100) // same word: not redrawn
    expect(draw).toHaveBeenCalledTimes(1)
    advance(3500)
    expect(draw.mock.calls.at(-1)).toEqual([{ from: 4, to: 8 }])
  })

  it('paused: drawn once from a paused timing, no frame loop', () => {
    const { c, draw, frames } = clock()
    c.update({ ...input, status: 'paused', timing: { ...timing, playing: false } })
    expect(draw).toHaveBeenCalledTimes(1)
    expect(frames).toHaveLength(0)
  })

  it('paused with a stale playing timing leaves the box alone', () => {
    const { c, draw } = clock()
    c.update({ ...input, status: 'paused' })
    expect(draw).not.toHaveBeenCalled()
  })

  it.each<[string, Partial<WordClockInput>]>([
    ['disabled', { enabled: false }],
    ['loading', { status: 'loading' }],
    ['idle', { status: 'idle' }],
    ['no timing', { timing: null }],
    ['another sentence', { index: 1 }],
    ['no text', { text: undefined }],
  ])('%s: clears', (_n, patch) => {
    const { c, draw, frames } = clock()
    c.update({ ...input, ...patch })
    expect(draw.mock.calls).toEqual([[null]])
    expect(frames).toHaveLength(0)
  })
})
