// The one list of the files the reader opens: the extensions of each and the page that reads it. The file picker, the
// home page, the side panel and the service worker all follow from it. Pure data: no parser is imported here (the book
// viewer maps each book format to its loader, src/viewers/book/loaders.ts).

export const PDF_VIEWER = 'src/viewers/pdf/viewer.html'
/** Flowing text in our own typography: every format but PDF. */
export const BOOK_VIEWER = 'src/viewers/book/viewer.html'
export const READER_PAGES = [PDF_VIEWER, BOOK_VIEWER]

export type BookFormat = 'epub' | 'txt' | 'markdown' | 'docx' | 'odt' | 'pptx' | 'rtf'
export type Format = 'pdf' | BookFormat

/** `unit`: what the reader calls a part of such a file (default: "Section"; a PDF has its pages). */
export const FORMATS: Record<Format, { extensions: string[]; page: string; unit?: string }> = {
  pdf: { extensions: ['.pdf'], page: PDF_VIEWER },
  epub: { extensions: ['.epub'], page: BOOK_VIEWER, unit: 'Chapter' },
  txt: { extensions: ['.txt'], page: BOOK_VIEWER },
  markdown: { extensions: ['.md', '.markdown'], page: BOOK_VIEWER },
  docx: { extensions: ['.docx', '.docm', '.dotx'], page: BOOK_VIEWER },
  odt: { extensions: ['.odt', '.ott'], page: BOOK_VIEWER },
  rtf: { extensions: ['.rtf'], page: BOOK_VIEWER },
  pptx: { extensions: ['.pptx', '.pptm', '.ppsx'], page: BOOK_VIEWER, unit: 'Slide' },
}

/** What the file picker offers. */
export const ACCEPT = Object.values(FORMATS).flatMap((f) => f.extensions).join(',')

/**
 * A book kept as a folder (Apple Books does) is handed over by Chrome's file picker as a zip, "Name.epub.zip": that is
 * the book "Name.epub".
 */
export const bookName = (name: string): string => name.replace(/(\.epub)\.zip$/i, '$1')

export function formatOf(name: string): Format | null {
  const lower = bookName(name).toLowerCase()
  return (Object.keys(FORMATS) as Format[]).find((id) => FORMATS[id].extensions.some((e) => lower.endsWith(e))) ?? null
}

/** What to say about a file the reader does not open, when there is something more useful than the list. */
export function refusal(name: string): string | null {
  if (/\.(doc|dot)$/i.test(name)) return 'Old .doc files cannot be read: open it in Word (or Pages) and save it as .docx.'
  if (/\.(ppt|pps|pot)$/i.test(name)) return 'Old .ppt files cannot be read: open it in PowerPoint (or Keynote) and save it as .pptx.'
  return null
}

/** The reader page of a file, or null when the reader does not open it. */
export function readerFor(name: string): string | null {
  const format = formatOf(name)
  return format && FORMATS[format].page
}
