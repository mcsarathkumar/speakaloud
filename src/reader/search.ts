// Search in the file: where a query occurs in the paragraphs' text (pure; no DOM). A paragraph's text already has its
// line breaks as single spaces, so a phrase that wraps onto the next line still matches.
/** A paragraph to search in, on page (or section) `page`. */
export interface SearchParagraph { page: number; text: string }
/** Matches found and which is current (from 1; 0 for none). */
export interface SearchState { count: number; current: number }

/** The characters [start, end) of paragraph `para` (an index into the paragraphs) on page `page`. */
export interface Match { page: number; para: number; start: number; end: number }

/** The most matches kept: enough to read through, and it bounds what a one-letter query costs. */
export const MAX_MATCHES = 2000

/** Lower case that never changes the text's length (so offsets stay valid): a letter that would change it stays as is. */
function fold(text: string): string {
  const lower = text.toLowerCase()
  return lower.length === text.length ? lower : [...text].map((c) => (c.toLowerCase().length === c.length ? c.toLowerCase() : c)).join('')
}

/** Every occurrence of `query` (case-insensitive, whitespace runs count as one space) in document order. Matches do not overlap ("aa" in "aaaa" is two). */
export function findMatches(paras: readonly SearchParagraph[], query: string): Match[] {
  const needle = fold(query.trim().replace(/\s+/g, ' '))
  if (!needle) return []
  const out: Match[] = []
  for (let p = 0; p < paras.length; p++) {
    const para = paras[p]!
    const text = fold(para.text)
    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
      out.push({ page: para.page, para: p, start: at, end: at + needle.length })
      if (out.length >= MAX_MATCHES) return out
    }
  }
  return out
}

/** The index of the first match on or after `page`; 0 when there is none after it (or no match at all). */
export function nearestMatch(matches: readonly Match[], page: number): number {
  const i = matches.findIndex((m) => m.page >= page)
  return i === -1 ? 0 : i
}
