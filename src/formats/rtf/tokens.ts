// Rich Text is ASCII: braces for groups, backslash for commands, everything else text. This only splits it up.

export type Token =
  | { type: 'open' }
  | { type: 'close' }
  /** A command, e.g. \b0 is word "b" with number 0. */
  | { type: 'word'; word: string; number?: number }
  /** A command of one character, e.g. \* or \~. */
  | { type: 'symbol'; symbol: string }
  /** A byte of text in the current font's code page (written as itself, or as \'hh). */
  | { type: 'byte'; byte: number }

const NEXT = /\{|\}|\\'([0-9a-fA-F]{2})|\\([a-zA-Z]+)(-?\d+)? ?|\\([^a-zA-Z])|\r|\n|([\s\S])/y

/** `source` holds one character per byte of the file. */
export function* tokens(source: string): Generator<Token> {
  const next = new RegExp(NEXT)
  for (let m = next.exec(source); m; m = next.exec(source)) {
    const [all, hex, word, number, symbol, char] = m
    if (all === '{') yield { type: 'open' }
    else if (all === '}') yield { type: 'close' }
    else if (hex) yield { type: 'byte', byte: parseInt(hex, 16) }
    else if (word) {
      yield { type: 'word', word, number: number === undefined ? undefined : Number(number) }
      if (word === 'bin') next.lastIndex += Math.max(Number(number ?? 0), 0) // raw bytes of a picture or object
    } else if (symbol) yield { type: 'symbol', symbol }
    else if (char) yield { type: 'byte', byte: char.charCodeAt(0) }
  }
}
