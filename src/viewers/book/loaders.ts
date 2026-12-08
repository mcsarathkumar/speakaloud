// Each book format's loader, imported when a file of it is opened.
import type { BookFormat } from '../../formats/registry'
import type { LoadBook } from '../../formats/types'

export const LOADERS: Record<BookFormat, () => Promise<LoadBook>> = {
  epub: async () => (await import('../../formats/epub')).load,
  txt: async () => (await import('../../formats/txt')).load,
  markdown: async () => (await import('../../formats/markdown')).load,
  docx: async () => (await import('../../formats/docx')).load,
  doc: async () => (await import('../../formats/doc')).load,
  odt: async () => (await import('../../formats/odt')).load,
  rtf: async () => (await import('../../formats/rtf')).load,
  pptx: async () => (await import('../../formats/pptx')).load,
}
