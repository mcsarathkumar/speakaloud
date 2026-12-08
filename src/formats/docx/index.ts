// Word (.docx, .docm, .dotx): a zip of XML. The text with its headings, lists, tables and pictures, not Word's layout.
// Macros are never looked at.
import { resolvePath } from '../paths'
import { pictures } from '../pictures'
import { sectionsByHeadings } from '../sections'
import type { LoadBook } from '../types'
import { openZip, type Zip } from '../zip'
import { blocks } from './body'
import { readNumbering, readStyles } from './styles'
import { all, attr, parse } from '../xml'

const NOT_WORD = 'This is not a modern Word file. If it is an old .doc or has a password, save it as .docx without one.'
const DOCUMENT = 'word/document.xml'

const part = async (zip: Zip, name: string): Promise<Document | null> => (zip.has(name) ? parse(await zip.text(name)) : null)

function open(bytes: Uint8Array): Zip {
  try {
    const zip = openZip(bytes)
    if (zip.has(DOCUMENT)) return zip
  } catch {
    /* not a zip at all */
  }
  throw new Error(NOT_WORD)
}

export const load: LoadBook = async (bytes) => {
  const zip = open(bytes)
  const body = all(parse(await zip.text(DOCUMENT)), 'body')[0]
  if (!body) throw new Error(NOT_WORD)
  const targets = new Map<string, string>()
  for (const rel of all((await part(zip, 'word/_rels/document.xml.rels')) ?? parse('<r/>'), 'Relationship')) {
    const to = attr(rel, 'TargetMode') === 'External' ? null : resolvePath(DOCUMENT, attr(rel, 'Target') ?? '')
    if (to) targets.set(attr(rel, 'Id') ?? '', to.path)
  }
  const root = document.createElement('div')
  blocks(body, root, {
    styles: readStyles(await part(zip, 'word/styles.xml')),
    numbered: readNumbering(await part(zip, 'word/numbering.xml')),
    target: (id) => targets.get(id),
    image: pictures((path) => zip.read(path)),
  })
  return sectionsByHeadings(root)
}
