// The text of a Word 97-2003 document. The text sits in the WordDocument stream in pieces, in no particular order; the
// "piece table" in the table stream says which piece comes where, and whether it takes one byte a character or two.
import { HAS_PASSWORD } from '../common/password'

export class UnreadableDoc extends Error {}

const WORD = 0xa5ec
/** Word 97. Older ones lay the file out differently. */
const OLDEST = 193

/** The body of the document, with Word's marks for paragraphs, cells and fields still in it. */
export function wordText(document: Uint8Array, tableStream: (name: string) => Uint8Array | null): string {
  const fib = new DataView(document.buffer, document.byteOffset, document.byteLength)
  if (fib.getUint16(0, true) !== WORD || fib.getUint16(2, true) < OLDEST) throw new UnreadableDoc('too old')
  const flags = fib.getUint16(0x0a, true)
  if (flags & 0x0100) throw new UnreadableDoc(HAS_PASSWORD)
  const table = tableStream(flags & 0x0200 ? '1Table' : '0Table')
  if (!table) throw new UnreadableDoc('no table')

  // ccpText: how many characters are the body (footnotes, headers and comments follow it).
  let left = fib.getUint32(0x4c, true)
  const clx = table.subarray(fib.getUint32(0x1a2, true), fib.getUint32(0x1a2, true) + fib.getUint32(0x1a6, true))
  const data = new DataView(clx.buffer, clx.byteOffset, clx.byteLength)
  let at = 0
  while (clx[at] === 0x01) at += 3 + data.getUint16(at + 1, true) // formatting, not needed
  if (clx[at] !== 0x02) throw new UnreadableDoc('no pieces')
  const count = (data.getUint32(at + 1, true) - 4) / 12
  const starts = at + 5
  const pieces = starts + (count + 1) * 4

  let text = ''
  for (let i = 0; i < count && left > 0; i++) {
    const length = Math.min(data.getUint32(starts + (i + 1) * 4, true) - data.getUint32(starts + i * 4, true), left)
    const place = data.getUint32(pieces + i * 8 + 2, true)
    const oneByte = (place & 0x40000000) !== 0
    const offset = oneByte ? (place & 0x3fffffff) / 2 : place
    const stored = document.subarray(offset, offset + length * (oneByte ? 1 : 2))
    if (stored.length !== length * (oneByte ? 1 : 2)) throw new UnreadableDoc('cut short')
    text += new TextDecoder(oneByte ? 'windows-1252' : 'utf-16le').decode(stored)
    left -= length
  }
  return text
}
