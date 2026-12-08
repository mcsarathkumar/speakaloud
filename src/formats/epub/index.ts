// EPUB: a zip of XHTML chapters, one section each.
import { pictures } from '../common/pictures'
import { renderChapter } from '../common/safe-html'
import type { LoadBook } from '../types'
import { openZip } from '../common/zip'
import { readPackage } from './package'

export const load: LoadBook = async (bytes) => {
  const zip = openZip(bytes)
  const book = await readPackage(zip)
  const image = pictures((path) => zip.read(path))
  return {
    title: book.title,
    toc: book.toc,
    sections: book.chapters.map((path) => ({
      render: async (into) => renderChapter(await zip.text(path), into, { path, chapters: book.chapters, image }),
    })),
  }
}
