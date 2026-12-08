import { afterEach, describe, expect, it, vi } from 'vitest'
import { KEPT_BOOKS, toForget } from '../../../src/library/book-store'
import { bookName, readerFor, refusal } from '../../../src/formats/registry'
import { LIBRARY_PATH, openReader } from '../../../src/library/open-reader'

describe('readerFor', () => {
  it('names the reader page by the file name, whatever its case', () => {
    expect(readerFor('Book.PDF')).toBe('src/pages/pdf/viewer.html')
    expect(readerFor('notes.TXT')).toBe('src/pages/book/viewer.html')
    expect(readerFor('photo.png')).toBeNull()
    expect(readerFor('old.doc')).toBe('src/pages/book/viewer.html')
    expect(readerFor('old.ppt')).toBeNull()
    expect(refusal('old.ppt')).toContain('save it as .pptx')
    expect(refusal('new.docx')).toBeNull()
    expect(readerFor('pdf')).toBeNull()
  })

  it('takes the zip Chrome makes of a folder-style book for the book', () => {
    expect(readerFor('Permanent Record.epub.zip')).toBe('src/pages/book/viewer.html')
    expect(bookName('Permanent Record.epub.zip')).toBe('Permanent Record.epub')
    expect(readerFor('photos.zip')).toBeNull()
  })
})

describe('toForget', () => {
  it('forgets the least recently opened books beyond the ones kept', () => {
    const books = Array.from({ length: KEPT_BOOKS + 2 }, (_, i) => ({ id: `b${i}`, openedAt: i }))
    expect(toForget(books)).toEqual(['b1', 'b0'])
    expect(toForget(books.slice(0, KEPT_BOOKS))).toEqual([])
  })
})

describe('openReader', () => {
  const home = `chrome-extension://id/${LIBRARY_PATH}`
  function stub(tabs: { id: number; url?: string; active?: boolean; windowId?: number }[]) {
    const api = {
      query: vi.fn(async (q: { active?: boolean }) => (q.active ? tabs.filter((t) => t.active) : tabs)),
      update: vi.fn(async () => ({})),
      create: vi.fn(async () => ({})),
    }
    const focus = vi.fn(async () => ({}))
    vi.stubGlobal('chrome', { tabs: api, windows: { update: focus }, runtime: { getURL: (p: string) => `chrome-extension://id/${p}` } })
    return { api, focus }
  }
  afterEach(() => vi.unstubAllGlobals())

  it('switches to the reader if it is already open', async () => {
    const { api, focus } = stub([{ id: 1, url: 'https://a.example/', active: true }, { id: 2, url: home, windowId: 7 }])
    await openReader()
    expect(api.update).toHaveBeenCalledWith(2, { active: true })
    expect(focus).toHaveBeenCalledWith(7, { focused: true })
    expect(api.create).not.toHaveBeenCalled()
  })

  it('else opens it in a new tab', async () => {
    const { api } = stub([{ id: 1, url: 'https://a.example/', active: true }])
    await openReader()
    expect(api.create).toHaveBeenCalledWith({ url: home })
  })
})
