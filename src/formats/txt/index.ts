// Plain text: blank lines make paragraphs; one section, no contents.
import { decodeText } from '../common/decode'
import type { LoadBook } from '../types'

/** A line at least this long was probably wrapped by an editor, so the next one continues it. */
const WRAPPED = 50

function paragraph(lines: string[]): HTMLElement {
  const p = document.createElement('p')
  lines.forEach((line, i) => {
    if (i > 0) p.append(lines[i - 1]!.length < WRAPPED ? document.createElement('br') : ' ')
    p.append(line)
  })
  return p
}

export const load: LoadBook = async (bytes) => {
  const blocks = decodeText(bytes)
    .replace(/\r\n?/g, '\n') // first: a lone Windows ending must not count as a blank line
    .split(/\n\s*\n/)
    .map((block) => block.split('\n').map((line) => line.trim()).filter(Boolean))
    .filter((lines) => lines.length > 0)
  return { toc: [], sections: [{ render: (into) => into.append(...blocks.map(paragraph)) }] }
}
