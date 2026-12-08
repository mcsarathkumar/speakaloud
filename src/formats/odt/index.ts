// OpenDocument text (.odt, .ott: LibreOffice, Google Docs and others export it): a zip of XML. The text with its
// headings, lists, tables and pictures, not the page layout. Headers and footers live in another file.
import { HAS_PASSWORD } from '../common/password'
import { resolvePath } from '../common/paths'
import { pictures } from '../common/pictures'
import { sectionsByHeadings } from '../common/sections'
import type { LoadBook } from '../types'
import { all, parse } from '../common/xml'
import { openZip, type Zip } from '../common/zip'
import { blocks } from './body'
import { readStyles } from './styles'

const NOT_ODT = 'This is not an OpenDocument text file.'
const CONTENT = 'content.xml'
const MANIFEST = 'META-INF/manifest.xml'

/** The zip's list of files says which of them are encrypted. */
async function isLocked(bytes: Uint8Array): Promise<boolean> {
  try {
    const zip = openZip(bytes)
    return zip.has(MANIFEST) && all(parse(await zip.text(MANIFEST)), 'encryption-data').length > 0
  } catch {
    return false // not a zip, or damaged: not something to blame on a password
  }
}

async function content(bytes: Uint8Array): Promise<{ zip: Zip; xml: Document; text: Element }> {
  try {
    const zip = openZip(bytes)
    const xml = parse(await zip.text(CONTENT))
    const text = all(xml, 'body')[0]?.firstElementChild
    if (text?.localName === 'text') return { zip, xml, text }
  } catch {
    /* not a zip, or no content in it */
  }
  throw new Error(NOT_ODT)
}

export const load: LoadBook = async (bytes) => {
  if (await isLocked(bytes)) throw new Error(HAS_PASSWORD)
  const { zip, xml, text } = await content(bytes)
  const image = pictures((path) => zip.read(path))
  const root = document.createElement('div')
  blocks(text, root, {
    ...readStyles(xml, zip.has('styles.xml') ? parse(await zip.text('styles.xml')) : null),
    picture(img, href) {
      const to = resolvePath(CONTENT, href)
      if (to && zip.has(to.path)) image(img, to.path)
      else img.remove()
    },
  })
  return sectionsByHeadings(root)
}
