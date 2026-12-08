// Word 97-2003 (.doc, .dot): the text, as paragraphs and table rows. Headings, bold, pictures, headers and footnotes
// would need much more of the binary format; tracked deletions are not told apart. Some files with this name are really
// Rich Text or .docx inside, and are read as that.
import { load as loadDocx } from '../docx'
import { load as loadRtf, isRtf } from '../rtf'
import { HAS_PASSWORD, isEncryptedOffice } from '../common/password'
import { sectionsByHeadings } from '../common/sections'
import type { LoadBook } from '../types'
import { body } from './body'
import { openCompoundFile } from '../common/compound-file'
import { UnreadableDoc, wordText } from './word-text'

const NOT_READABLE = 'This .doc file cannot be read. Open it in Word (or Pages) and save it as .docx.'

function textOf(bytes: Uint8Array): string {
  try {
    const file = openCompoundFile(bytes)
    const document = file?.stream('WordDocument')
    if (document) return wordText(document, (name) => file!.stream(name))
  } catch (err) {
    if (err instanceof UnreadableDoc && err.message === HAS_PASSWORD) throw err
    // Anything else wrong inside: one message that says what to do.
  }
  throw new Error(NOT_READABLE)
}

export const load: LoadBook = async (bytes) => {
  if (isRtf(bytes)) return loadRtf(bytes)
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return loadDocx(bytes) // "PK": a zip
  if (isEncryptedOffice(bytes)) throw new Error(HAS_PASSWORD)
  return sectionsByHeadings(body(textOf(bytes)))
}
