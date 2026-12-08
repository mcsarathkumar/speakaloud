// Markdown: to HTML with marked, then through the same safe renderer as a book's chapters (a file is untrusted).
import { marked } from 'marked'
import { decodeText } from '../common/decode'
import { renderChapter } from '../common/safe-html'
import { sectionsByHeadings } from '../common/sections'
import type { LoadBook } from '../types'

/** The settings block some editors put first. */
const FRONT_MATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n/
const PATH = 'document.md'

export const load: LoadBook = async (bytes) => {
  const html = marked.parse(decodeText(bytes).replace(FRONT_MATTER, ''), { async: false })
  const root = document.createElement('div')
  renderChapter(`<html><body>${html}</body></html>`, root, {
    path: PATH,
    chapters: [PATH],
    // Pictures stored beside the file are not available (only the one file is opened): show their description.
    image: (img) => img.replaceWith(img.alt),
  })
  return sectionsByHeadings(root)
}
