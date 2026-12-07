export interface Segment { text: string; start: number; end: number } // text is whitespace-collapsed; start/end are offsets into the RAW input

// Titles and similar never end a sentence, whatever follows.
const NEVER_ENDS = new Set(['mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'mt', 'vs', 'no', 'fig', 'approx', 'inc', 'ltd', 'co', 'gen', 'col', 'sgt', 'rev', 'hon'])
// These can end a sentence, so they only merge when a lowercase word follows.
const MAYBE_ENDS = new Set(['e.g', 'i.e', 'etc', 'cf', 'al', 'u.s', 'u.k', 'a.m', 'p.m'])

// Initials after a title ("Mr. K.C." before "Palaniswamy") never end a sentence either.
const TITLED_INITIALS = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|St|Gen|Col|Sgt|Rev|Hon)\.\s*(?:\p{Lu}\.\s*)+$/u

const CLAUSE = new Set([',', ';', ':', '—', '”', '’', '»'])
const collapse = (s: string) => s.replace(/\s+/g, ' ').trim()

function endsInAbbreviation(text: string, nextStartsLower: boolean): boolean {
  if (TITLED_INITIALS.test(text)) return true
  const m = /(?:^|[^A-Za-z.])((?:[A-Za-z]+\.)*[A-Za-z]+)\.$/.exec(text.trimEnd())
  if (!m) return false
  const word = m[1].toLowerCase()
  if (NEVER_ENDS.has(word)) return true
  if (/^[a-z]$/.test(word)) return /^[A-HJ-Z]$/.test(m[1]) // initial like "J. Smith" (not the pronoun "I")
  if (MAYBE_ENDS.has(word) || /^(?:[a-z]\.)+[a-z]$/.test(word)) return nextStartsLower
  return false
}

function splitLong(raw: string, start: number, end: number, maxLen: number, out: Segment[]): void {
  let pos = start
  for (;;) {
    while (pos < end && /\s/.test(raw[pos])) pos++
    let stop = end
    while (stop > pos && /\s/.test(raw[stop - 1])) stop--
    if (pos >= stop) return
    if (stop - pos <= maxLen) {
      out.push({ text: collapse(raw.slice(pos, stop)), start: pos, end: stop })
      return
    }
    let cut = -1
    for (let i = pos + maxLen - 1; i >= pos + Math.max(0, maxLen - 100); i--) {
      if (CLAUSE.has(raw[i])) { cut = i + 1; break }
    }
    if (cut < 0) {
      for (let i = pos + maxLen; i > pos; i--) {
        if (/\s/.test(raw[i])) { cut = i; break }
      }
    }
    if (cut < 0) cut = pos + maxLen
    let e = cut
    while (e > pos && /\s/.test(raw[e - 1])) e--
    out.push({ text: collapse(raw.slice(pos, e)), start: pos, end: e })
    pos = Math.max(cut, pos + 1) // always advance
  }
}

export function segmentText(raw: string, opts: { locale?: string; maxLen?: number } = {}): Segment[] {
  const maxLen = Number.isFinite(opts.maxLen) && opts.maxLen! >= 1 ? Math.floor(opts.maxLen!) : 400
  if (!raw.trim()) return []
  let seg: Intl.Segmenter
  try {
    seg = new Intl.Segmenter(opts.locale || undefined, { granularity: 'sentence' })
  } catch {
    seg = new Intl.Segmenter(undefined, { granularity: 'sentence' }) // malformed locale tag
  }
  const spans: { start: number; end: number }[] = []
  // The segmenter ends a sentence at every line break, but a break inside a paragraph is only how the source is wrapped
  // (a <br> is a boundary of its own, extract.ts). A space instead keeps the offsets.
  for (const s of seg.segment(raw.replace(/[\r\n]/g, ' '))) {
    const start = s.index
    const end = s.index + s.segment.length
    const prev = spans[spans.length - 1]
    if (prev) {
      const next = s.segment.trimStart()
      const prevText = raw.slice(prev.start, prev.end)
      if (next && endsInAbbreviation(prevText, /^\p{Ll}/u.test(next))) {
        prev.end = end
        continue
      }
    }
    spans.push({ start, end })
  }
  const out: Segment[] = []
  for (const s of spans) splitLong(raw, s.start, s.end, maxLen, out)
  return out
}
