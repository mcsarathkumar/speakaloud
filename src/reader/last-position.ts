// Where listening stopped in a PDF, so it resumes there when the file is opened again. One chrome.storage.local key
// per document, named by PDF.js's fingerprint (from the content: a moved or renamed file still resumes). Only the page
// and the sentence's number on it are kept: no file name, address or text. The sentence rather than the paragraph:
// books that mark paragraphs only by indenting them come out as one paragraph a page.

export interface LastPosition {
  page: number
  /** The sentence's number on its page, from 0. */
  sentence: number
}

type Spans = readonly { page: number }[]

const key = (id: string): string => `pdfpos:${id}`

export function positionOf(spans: Spans, index: number): LastPosition | null {
  const page = spans[index]?.page
  return page === undefined ? null : { page, sentence: index - spans.findIndex((s) => s.page === page) }
}

/** The sentence to resume at; the page's first when that one is gone, null when the page has no sentences. */
export function sentenceFor(spans: Spans, pos: LastPosition): number | null {
  const first = spans.findIndex((s) => s.page === pos.page)
  if (first < 0) return null
  return spans[first + pos.sentence]?.page === pos.page ? first + pos.sentence : first
}

export async function loadPosition(id: string): Promise<LastPosition | null> {
  try {
    const v = (await chrome.storage.local.get(key(id)))[key(id)] as Partial<LastPosition> | undefined
    return Number.isInteger(v?.page) && Number.isInteger(v?.sentence) ? (v as LastPosition) : null
  } catch {
    return null
  }
}

export async function savePosition(id: string, pos: LastPosition): Promise<void> {
  try {
    await chrome.storage.local.set({ [key(id)]: pos })
  } catch {
    /* not saved: reading goes on */
  }
}
