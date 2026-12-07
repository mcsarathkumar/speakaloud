// List markers at the start of a PDF line ("1.", "a)", "iv.", a bullet glyph): which strings are markers and when a
// line starts with one (pdf-text.ts, header: "List items"). Pure.

/** A list marker at the start of a paragraph: `end` is the offset just after it in the paragraph's text. */
export interface ListMarker { end: number; kind: 'ordinal' | 'bullet' }

const MARKER_GAP = 0.4 // median heights between a list marker and its text

const ORDINAL = /^\(?(?:\d{1,3}|[a-zA-Z]|[ivxlcdm]{1,6}|[IVXLCDM]{1,6})[.)]$/
/** Bullet glyphs, a lone "o"/"O", and the Symbol/Wingdings private-use bullets (U+F0B7, U+F0A7, U+F0D8, U+F076). */
const BULLETS = new Set(['•', '◦', '▪', '▫', '●', '○', '·', '∙', '‣', '⁃', '■', '□', '–', '—', '*', '-', 'o', 'O', '\uf0b7', '\uf0a7', '\uf0d8', '\uf076'])

/** The kind of list marker `str` (a whole, trimmed text piece) is, or null. A letter is an ordinal only with "." or ")". */
export function markerKind(str: string): ListMarker['kind'] | null {
  if (BULLETS.has(str)) return 'bullet'
  return ORDINAL.test(str) ? 'ordinal' : null
}

/**
 * The list marker a line (its pieces, left to right) starts with: a separate marker piece followed by a gap of at
 * least 0.4 median heights before the next piece. Only the line start is tested.
 */
export function lineMarker(pieces: readonly { str: string; x0: number; x1: number }[], medH: number): ListMarker | null {
  const [first, next] = pieces
  if (!first || !next || next.x0 - first.x1 < MARKER_GAP * medH) return null
  const kind = markerKind(first.str)
  return kind ? { end: first.str.length, kind } : null
}
