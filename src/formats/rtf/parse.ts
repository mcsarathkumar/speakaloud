// Walks the tokens, keeping the settings each { } group inherits and changes. The font and style tables are read for
// what they say about the text; headers, notes, pictures, objects and hidden text are passed over.
import { Builder } from './builder'
import { codePage, fontEncoding } from './charsets'
import { tokens, type Token } from './tokens'

/** Groups whose content is not part of the text. `\*` marks the rest of them. */
const SKIP = new Set([
  'annotation', 'atnauthor', 'atnid', 'colortbl', 'datastore', 'fldinst', 'footer', 'footerf', 'footerl', 'footerr',
  'footnote', 'header', 'headerf', 'headerl', 'headerr', 'info', 'listoverridetable', 'listtable', 'object', 'pict',
  'revtbl', 'tc', 'themedata', 'xe',
])

const CHARACTERS: Record<string, string> = {
  bullet: '•', emdash: '—', endash: '–', ldblquote: '“', lquote: '‘', rdblquote: '”', rquote: '’', tab: ' ', emspace: ' ', enspace: ' ',
}
const SYMBOLS: Record<string, string> = { '{': '{', '}': '}', '\\': '\\', '~': ' ', _: '‑' }

interface StyleEntry { id: number; level?: number; name: string }

interface State {
  into: 'text' | 'fonts' | 'styles' | 'nowhere'
  bold: boolean
  italic: boolean
  hidden: boolean
  font: number
  /** How many characters after a \u stand in for it, for readers without Unicode. */
  fallback: number
  style: number
  outline?: number
  inTable: boolean
  /** The style table entry being read. */
  entry?: StyleEntry
}

const START: State = { into: 'text', bold: false, italic: false, hidden: false, font: 0, fallback: 1, style: 0, inTable: false }

const headingOf = (level: number | undefined): number | undefined =>
  level !== undefined && level >= 0 && level < 6 ? level + 1 : undefined

class Parser {
  private builder = new Builder()
  private state: State = { ...START }
  private stack: State[] = []
  private bytes: number[] = []
  private skip = 0
  private encoding = 'windows-1252'
  private fonts = new Map<number, string>()
  private headings = new Map<number, number>()

  read(source: string): HTMLElement {
    for (const token of tokens(source)) this.token(token)
    this.flush()
    return this.builder.finish()
  }

  private token(token: Token): void {
    // The stand-in characters after a \u.
    if (this.skip > 0 && token.type !== 'open' && token.type !== 'close') {
      this.skip--
      return
    }
    if (token.type === 'byte') {
      this.bytes.push(token.byte)
      return
    }
    this.flush()
    if (token.type === 'open') this.open()
    else if (token.type === 'close') this.close()
    else if (token.type === 'word') this.word(token.word, token.number)
    else if (token.symbol === '*') this.state.into = 'nowhere'
    else if (token.symbol === '\r' || token.symbol === '\n') this.endParagraph()
    else this.write(SYMBOLS[token.symbol] ?? '')
  }

  private open(): void {
    this.skip = 0
    this.stack.push(this.state)
    this.state = { ...this.state }
    if (this.state.into === 'styles') this.state.entry = { id: 0, name: '' }
  }

  private close(): void {
    this.skip = 0
    const { entry } = this.state
    const parent = this.stack.pop()
    if (!parent) return
    if (entry && entry !== parent.entry) {
      const named = /heading ([1-6])/i.exec(entry.name)?.[1]
      const level = named ? Number(named) : headingOf(entry.level)
      if (level) this.headings.set(entry.id, level)
    }
    this.state = parent
  }

  private flush(): void {
    if (!this.bytes.length) return
    const encoding = this.fonts.get(this.state.font) ?? this.encoding
    this.write(new TextDecoder(encoding).decode(new Uint8Array(this.bytes)))
    this.bytes = []
  }

  private write(text: string): void {
    const { into, hidden, entry } = this.state
    if (into === 'styles' && entry) entry.name += text
    else if (into === 'text' && !hidden && text) this.builder.text(text, this.state)
  }

  private endParagraph(): void {
    if (this.state.into !== 'text') return
    if (this.state.inTable) this.builder.lineBreak()
    else this.builder.paragraph(headingOf(this.state.outline) ?? this.headings.get(this.state.style))
  }

  private word(word: string, number: number | undefined): void {
    const state = this.state
    const on = number !== 0
    if (SKIP.has(word)) state.into = 'nowhere'
    else if (word === 'fonttbl') state.into = 'fonts'
    else if (word === 'stylesheet') state.into = 'styles'
    else if (word === 'ansicpg') this.encoding = codePage(number ?? 1252)
    else if (word === 'mac') this.encoding = 'macintosh'
    else if (word === 'f') state.font = number ?? 0
    else if (word === 'fcharset' && state.into === 'fonts') {
      const encoding = fontEncoding(number ?? 0)
      if (encoding) this.fonts.set(state.font, encoding)
    } else if (word === 's') {
      state.style = number ?? 0
      if (state.entry) state.entry.id = state.style
    } else if (word === 'outlinelevel') {
      state.outline = number
      if (state.entry) state.entry.level = number
    } else if (word === 'b') state.bold = on
    else if (word === 'i') state.italic = on
    else if (word === 'v' || word === 'deleted') state.hidden = on
    else if (word === 'plain') Object.assign(state, { bold: false, italic: false, hidden: false })
    else if (word === 'pard') Object.assign(state, { style: 0, outline: undefined, inTable: false })
    else if (word === 'intbl') state.inTable = true
    else if (word === 'uc') state.fallback = number ?? 1
    else if (word === 'u') {
      this.write(String.fromCharCode(((number ?? 0) + 0x10000) % 0x10000))
      this.skip = state.fallback
    } else if (word === 'par' || word === 'sect' || word === 'page') this.endParagraph()
    else if (state.into !== 'text') return
    else if (word === 'line') this.builder.lineBreak()
    else if (word === 'cell') this.builder.cell()
    else if (word === 'row') this.builder.row()
    else if (word === 'nestcell') this.write(' ')
    else if (word in CHARACTERS) this.write(CHARACTERS[word]!)
  }
}

export const parseRtf = (source: string): HTMLElement => new Parser().read(source)
