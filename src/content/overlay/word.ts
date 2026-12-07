// The estimated current word on a web page: where a word of a sentence's text is in the DOM (subRanges), and when to
// draw it (createWordClock, the rules of src/reader/use-word-highlight.ts without the component).
import { spokenWords, wordIndexAt, type Timing, type Word } from '../../reader/word-timing'
import type { PlaybackStatus } from '../../shared/types'

const SPACE = /\s/

/** The text nodes of `range`, each with the part [from, to) of it that the range covers. */
function slices(range: Range): { node: Text; from: number; to: number }[] {
  const root = range.commonAncestorContainer
  const out: { node: Text; from: number; to: number }[] = []
  const add = (node: Node): void => {
    if (node.nodeType !== 3 || !range.intersectsNode(node)) return
    const text = node as Text
    const from = text === range.startContainer ? range.startOffset : 0
    const to = text === range.endContainer ? range.endOffset : text.length
    if (to > from) out.push({ node: text, from, to })
  }
  if (root.nodeType === 3) add(root)
  else {
    const walker = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) add(n)
  }
  return out
}

/**
 * The DOM ranges of [from, to) of `text`, an item's collapsed text whose characters `ranges` cover. Only whitespace
 * differs between the two, so the non-space characters are counted across. One range per item range the word touches.
 * Empty when the page's text there is no longer the item's (changed or removed).
 */
export function subRanges(ranges: Range[], text: string, from: number, to: number): Range[] {
  const wanted = text.slice(from, to).replace(/\s+/g, '')
  if (!wanted) return []
  const first = text.slice(0, from).replace(/\s+/g, '').length
  const end = first + wanted.length
  const out: Range[] = []
  let seen = 0 // non-space characters passed
  let matched = ''
  for (const range of ranges) {
    if (!range.startContainer.isConnected || !range.endContainer.isConnected) return []
    let part: Range | null = null
    for (const { node, from: a, to: b } of slices(range)) {
      for (let i = a; i < b && seen < end; i++) {
        const ch = node.data[i]!
        if (SPACE.test(ch)) continue
        if (seen++ < first) continue
        matched += ch
        if (!part) {
          part = node.ownerDocument.createRange()
          part.setStart(node, i)
        }
        part.setEnd(node, i + 1)
      }
    }
    if (part) out.push(part)
    if (seen >= end) break
  }
  return matched === wanted ? out : []
}

export interface WordClockInput {
  /** The highlight is on and the layer is shown. */
  enabled: boolean
  /** The sentence being read, or null. */
  index: number | null
  status: PlaybackStatus
  timing: Timing | null
  /** The spoken text of sentence `index`. */
  text: string | undefined
}

export interface WordClockDeps {
  /** Offsets of the word in the sentence's text; null clears the box. */
  draw(word: { from: number; to: number } | null): void
  now(): number
  raf(cb: () => void): number
  cancelRaf(id: number): void
}

/** A frame loop only while this sentence's audio plays; paused, the word is drawn once where the audio stands. */
export function createWordClock(d: WordClockDeps) {
  let frame: number | null = null
  let cached: { text: string; words: Word[] } | null = null
  const stop = (): void => {
    if (frame !== null) d.cancelRaf(frame)
    frame = null
  }
  return {
    stop,
    update({ enabled, index, status, timing, text }: WordClockInput): void {
      stop()
      if (text !== undefined && cached?.text !== text) cached = { text, words: spokenWords(text) }
      const words = text === undefined ? [] : cached!.words
      const live = status === 'playing' || status === 'paused'
      if (!enabled || !live || !timing || timing.index !== index || !words.length) {
        d.draw(null)
        return
      }
      // Paused, but the timing still says playing: it is older than the pause, and projecting it to now would run
      // ahead of the audio. The box stays where it is until a paused timing comes.
      if (status === 'paused' && timing.playing) return
      let shown: number | null = null
      const tick = (): void => {
        const w = wordIndexAt(words, timing, d.now())
        if (w !== null && w !== shown) {
          shown = w
          d.draw({ from: words[w]!.start, to: words[w]!.end })
        }
        frame = status === 'playing' ? d.raf(tick) : null
      }
      tick()
    },
  }
}
