// The text spoken for one sentence: a slice of its paragraph's text minus "cuts" (a list bullet; later tasks add URLs,
// citations, brackets and footnote references), with whitespace tidied, plus the map from each spoken character back
// to the paragraph text (for the word highlight). Pure.

/** A part of a paragraph's text that is not spoken: [start, end). */
export interface Cut { start: number; end: number }

const SPACE = /\s/
/** A space left before one of these (after a cut, usually) is dropped: "See <url>." -> "See." */
const CLOSING = new Set(['.', ',', ';', ':', '!', '?', ')'])
/** ...unless it follows one of these: a group emptied by a cut keeps its space, "( [y] )" -> "( )". */
const OPENING = new Set(['(', '[', '{'])

/**
 * The characters of `text[start, end)` outside every cut, with each whitespace run (including runs joined by a cut)
 * turned into one space, trimmed, and without a space before `. , ; : ! ? )` (except right after `( [ {`). `offsets[k]` is the index in `text` of
 * output character k (for a space: the last whitespace character of its run). Cuts outside [start, end) do nothing.
 */
export function spokenText(text: string, start: number, end: number, cuts: readonly Cut[]): { text: string; offsets: number[] } {
  const lo = Math.max(0, start)
  const hi = Math.min(text.length, end)
  const sorted = cuts.filter((c) => c.end > lo && c.start < hi && c.end > c.start).sort((a, b) => a.start - b.start)
  let out = ''
  const offsets: number[] = []
  let space = -1 // index of the pending whitespace, or -1
  let c = 0
  for (let i = lo; i < hi; i++) {
    while (c < sorted.length && sorted[c]!.end <= i) c++
    const cut = sorted[c]
    if (cut && cut.start <= i) {
      i = Math.min(cut.end, hi) - 1 // skip the cut
      continue
    }
    const ch = text[i]!
    if (SPACE.test(ch)) {
      space = i
      continue
    }
    if (space >= 0 && out !== '' && (!CLOSING.has(ch) || OPENING.has(out[out.length - 1]!))) {
      out += ' '
      offsets.push(space)
    }
    space = -1
    out += ch
    offsets.push(i)
  }
  return { text: out, offsets }
}
