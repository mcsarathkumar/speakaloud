// Auto-Skip text cuts: the parts of a paragraph's text that are not spoken (URLs, citations, (), [] and {} groups,
// footnote reference markers). A cut is only left out of the spoken text (spoken-text.ts); its characters keep their
// offsets, so the sentence band still covers them. Pure: no DOM, no PDF.js.
//
// Cost asymmetry: wrongly cutting real words costs more than reading a URL or a citation aloud, so every rule below
// prefers to miss. Rules and their limits:
// - URLs: `http(s)://` or `ftp://` + non-spaces (scheme in any case); `www.` + label + `.` + non-spaces; an e-mail
//   address (whole: "john@x.com", not "john@"); a bare domain `label(.label)*.TLD` with TLD (lowercase only, so "ASP.NET"
//   is kept) in com org net edu gov io in uk de fr info dev app, an optional 2-letter country suffix ("abc.com.au") and
//   an optional `/path`. The bare domain must start a token (not after a letter, ".", "/", "@"). The TLDs that are also
//   words (in de fr app dev info) count only with a path or at least three labels ("sebi.gov.in", "x.in/docs"), so a
//   missing space ("approved.in addition", "company.de facto") is read. Trailing . , ; : ! ? ' " ’ ” … > are not part
//   of a URL, nor a ) ] } the URL did not open ("(see https://x.org/a)"; "…/Foo_(bar)" keeps its ")").
//   Limits: a bare "example.in" (two labels, word TLD, no path) is read; a lowercase product name on a listed TLD
//   ("VB.net") is cut; a URL broken across lines by PDF text extraction loses only its first line; a URL glued to the
//   next word by a missing space ("https://a.org/x,then") is cut with that word.
// - Citations: a () group with no () inside whose ";"-separated entries are each `[see|see also|e.g.,|cf.|i.e.,]
//   AUTHORS(, | )YEARS[(,|:) [p.|pp.] N[-N]]`. AUTHORS: capitalised names ("Smith", "O’Neil", "RBI", particles "van
//   der"), joined by spaces, commas, "&" or "and", optionally "et al."; YEARS: 1500-2099 with an optional letter, "n.d.",
//   "in press" or "forthcoming", comma-separated. A name that is a month, a law or a dating word (May, Act, Census, FY,
//   Since, ...) rejects the entry, and so does a single-name entry without a comma or locator ("(Vision 2030)", hence
//   "(Smith 1995)" too). Numeric brackets "[3]", "[3, 5–7]", "[12a]" (1-3 digits; "[2019]" is not one), unless right
//   after a one-letter word ("x[3]": an index); a Wikipedia page locator right after it ("[6]: 274") goes with it.
//   Limits: a narrative "Smith (2019)" and "(Smith 1995)" are read; a place or event "(Mumbai, 2019)", "(Profit and
//   Loss, 2019)" is cut; "[3]: 4" in prose loses ": 4"; superscript citations are footnote references (below).
// - Groups: () [] {} each on its own switch. One left-to-right scan with a stack per kind pairs each close with the
//   last open of its kind; a close with no open is ignored and an open never closed pairs with nothing ("(a b" stays;
//   "(a (b) c" loses "(b)"). A pair longer than MAX_GROUP characters (delimiters included) is not cut; the cut is every
//   remaining pair not inside another one, so the outermost group goes and nesting is allowed ("(a (b) c) d" -> "d";
//   inside a too-long group, the short groups are cut). Other kinds inside are ignored. A () group glued to a letter,
//   digit, ")" or "]" with no space inside ("f(x)", "word(s)", "3(a)(ii)") is kept; "sale( which ...)" (space inside)
//   and "g(x, y)" are cut.
// - Footnote references: a raised range (`sup`, pdf-text.ts) whose trimmed text is a mark of a footnote on the same page
//   (skip-blocks.ts), or a list of them ("3,4", "1–3") all marks. An exponent ("mc²") with no footnote 2 is read.
import type { PdfParagraph } from './pdf-text'
import type { Cut } from './spoken-text'

export interface TextSkip { urls: boolean; citations: boolean; parentheses: boolean; brackets: boolean; braces: boolean }

export const MAX_GROUP = 400

/** Cuts sorted by start, overlapping or touching cuts merged, empty ones dropped. */
export function mergeCuts(cuts: readonly Cut[]): Cut[] {
  const sorted = cuts.filter((c) => c.end > c.start).map((c) => ({ start: c.start, end: c.end })).sort((a, b) => a.start - b.start)
  const out: Cut[] = []
  for (const c of sorted) {
    const last = out[out.length - 1]
    if (last && c.start <= last.end) last.end = Math.max(last.end, c.end)
    else out.push(c)
  }
  return out
}

// ---- URLs ----
const SCHEME_URL = /\b(?:https?|ftp):\/\/\S+/gi
const WWW_URL = /\bwww\.[\w-]+\.\S+/gi
const EMAIL = /(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}(?![\w-])/g
const BARE = /(?<![\p{L}\p{N}_./@-])((?:[\w-]+\.)+)(com|org|net|edu|gov|io|in|uk|de|fr|info|dev|app)(\.[a-z]{2})?(?![\w-])(\/\S*)?/gu
const WORD_TLD = new Set(['in', 'de', 'fr', 'app', 'dev', 'info'])
const TRAILING = new Set(['.', ',', ';', ':', '!', '?', "'", '"', '’', '”', '…', '>'])
const PAIR: Record<string, string> = { ')': '(', ']': '[', '}': '{' }

const count = (s: string, ch: string) => s.split(ch).length - 1

/** [start, end) of a URL match without its trailing punctuation and unopened closers. */
function trimUrl(text: string, start: number, end: number): Cut {
  while (end > start) {
    const ch = text[end - 1]!
    const open = PAIR[ch]
    const body = text.slice(start, end)
    if (TRAILING.has(ch) || (open !== undefined && count(body, ch) > count(body, open))) end--
    else break
  }
  return { start, end }
}

function urlCuts(text: string): Cut[] {
  const cuts: Cut[] = []
  for (const re of [SCHEME_URL, WWW_URL, EMAIL]) {
    for (const m of text.matchAll(re)) cuts.push(trimUrl(text, m.index, m.index + m[0].length))
  }
  for (const m of text.matchAll(BARE)) {
    const labels = m[1]!.split('.').length // "sebi.gov." -> 3
    if (WORD_TLD.has(m[2]!) && !m[4] && !m[3] && labels < 3) continue
    cuts.push(trimUrl(text, m.index, m.index + m[0].length))
  }
  return cuts
}

// ---- Citations ----
const YEAR = String.raw`(?:(?:1[5-9]\d\d|20\d\d)[a-z]?|n\.d\.|in press|forthcoming)`
const NAME = String.raw`(?:(?:van|von|de|der|den|da|del|della|di|du|le|la|al|el|bin|ibn|ten|ter)\s+)*\p{Lu}[\p{L}'’-]*\p{L}`
const AUTHORS = String.raw`${NAME}(?:(?:\s*,\s*|\s*,?\s+(?:&|and)\s+|\s+)${NAME})*(?:\s+et\s+al\.?)?`
const PREFIX = String.raw`(?:(?:[Ss]ee also|[Ss]ee|e\.g\.,?|[Cc]f\.|i\.e\.,?)\s+)?`
const LOCATOR = String.raw`(?:\s*[,:]\s*(?:pp?\.\s*)?\d+(?:\s*[-–—]\s*\d+)?)?`
const ENTRY = new RegExp(String.raw`^${PREFIX}(${AUTHORS})(\s*,\s*|\s+)${YEAR}(?:\s*,\s*${YEAR})*(${LOCATOR})$`, 'u')
const STOP = new Set([
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'spring', 'summer', 'autumn', 'fall', 'winter', 'year', 'fiscal', 'fy', 'cy', 'ay', 'quarter',
  'act', 'acts', 'rules', 'regulations', 'code', 'bill', 'amendment', 'ordinance', 'policy', 'budget', 'census', 'report',
  'survey', 'edition', 'ed', 'vol', 'volume', 'issue', 'chapter', 'section', 'article', 'table', 'figure', 'fig',
  'since', 'from', 'in', 'until', 'till', 'before', 'after', 'circa', 'about', 'around', 'approx', 'est', 'estimated',
  'founded', 'established', 'born', 'died', 'rs', 're',
])
const PAREN_GROUP = /\(([^()]{1,300})\)/g
const NUMERIC = /\[\s*\d{1,3}[a-z]?(?:\s*[,;\-–—]\s*\d{1,3}[a-z]?)*\s*\](?::\s?\d{1,4}(?:[-–]\d{1,4})?(?![\p{L}\p{N}]))?/gu
const ONE_LETTER_BEFORE = /(?:^|[^\p{L}\p{N}])\p{L}$/u

function isCitationEntry(entry: string, several: boolean): boolean {
  const m = ENTRY.exec(entry)
  if (!m) return false
  const authors = m[1]!
  const words = authors.split(/[\s,&]+/).filter((w) => w && w !== 'and' && w !== 'et' && w !== 'al.' && w !== 'al')
  if (words.some((w) => STOP.has(w.toLowerCase()))) return false
  const multi = /,|&|\band\b|\bet\s+al\b/.test(authors)
  return m[2]!.includes(',') || m[3] !== '' || multi || several
}

function citationCuts(text: string): Cut[] {
  const cuts: Cut[] = []
  for (const m of text.matchAll(PAREN_GROUP)) {
    const entries = m[1]!.split(';').map((e) => e.trim())
    if (entries.every((e) => isCitationEntry(e, entries.length > 1))) cuts.push({ start: m.index, end: m.index + m[0].length })
  }
  for (const m of text.matchAll(NUMERIC)) {
    if (ONE_LETTER_BEFORE.test(text.slice(Math.max(0, m.index - 2), m.index))) continue
    cuts.push({ start: m.index, end: m.index + m[0].length })
  }
  return cuts
}

// ---- (), [] and {} groups ----
const GLUE = /[\p{L}\p{N})\]]/u // a () group right after one of these is a call or a sub-clause: f(x), 3(a)(ii)
const SPACE = /\s/

function groupCuts(text: string, opens: string): Cut[] {
  const stacks = new Map<string, number[]>([...opens].map((o) => [o, []]))
  const pairs: Cut[] = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    const own = stacks.get(ch)
    if (own) {
      own.push(i)
      continue
    }
    const open = PAIR[ch]
    const stack = open === undefined ? undefined : stacks.get(open)
    const start = stack?.pop()
    if (start === undefined || i + 1 - start > MAX_GROUP) continue
    const glued = open === '(' && start > 0 && GLUE.test(text[start - 1]!) && !SPACE.test(text.slice(start + 1, i))
    if (!glued) pairs.push({ start, end: i + 1 })
  }
  return mergeCuts(pairs) // a pair inside another one is absorbed: the outermost group is cut
}

/** The cuts for the enabled categories in a paragraph's text: sorted and merged ([] with every category off). */
export function textCuts(text: string, skip: TextSkip): Cut[] {
  const opens = (skip.parentheses ? '(' : '') + (skip.brackets ? '[' : '') + (skip.braces ? '{' : '')
  return mergeCuts([
    ...(skip.urls ? urlCuts(text) : []),
    ...(skip.citations ? citationCuts(text) : []),
    ...(opens ? groupCuts(text, opens) : []),
  ])
}

/** The raised (`sup`) ranges of a paragraph whose text is a footnote mark of its page (trimmed; sorted, merged). */
export function footnoteRefCuts(p: PdfParagraph, marks: ReadonlySet<string>): Cut[] {
  if (marks.size === 0 || !p.ranges) return []
  const cuts: Cut[] = []
  for (const r of p.ranges) {
    if (!r.sup) continue
    let s = r.start
    let e = r.end
    while (s < e && SPACE.test(p.text[s]!)) s++
    while (e > s && SPACE.test(p.text[e - 1]!)) e--
    if (s === e) continue
    const parts = p.text.slice(s, e).split(/\s*[,–-]\s*/)
    if (parts.every((x) => x !== '' && marks.has(x))) cuts.push({ start: s, end: e })
  }
  return mergeCuts(cuts)
}
