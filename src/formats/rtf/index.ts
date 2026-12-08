// Rich Text Format (.rtf): the text with its headings, bold and italic, tables and list markers; not pictures, headers,
// footnotes or embedded objects.
import { sectionsByHeadings } from '../common/sections'
import type { LoadBook } from '../types'
import { parseRtf } from './parse'

export const isRtf = (bytes: Uint8Array): boolean => String.fromCharCode(...bytes.subarray(0, 5)) === '{\\rtf'

/** One character per byte (TextDecoder's "latin1" is windows-1252, which moves some of them). */
function asCharacters(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return out
}

export const load: LoadBook = async (bytes) => {
  if (!isRtf(bytes)) throw new Error('This is not a Rich Text file.')
  return sectionsByHeadings(parseRtf(asCharacters(bytes)))
}
