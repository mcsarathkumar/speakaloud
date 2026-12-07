import { describe, expect, it, vi } from 'vitest'
import { openInPdfReader, originPattern, pdfActionFor, viewerUrl } from '../../src/sidepanel/pdf-action'

const OWN = 'chrome-extension://abcdefghijklmnop'

describe('pdfActionFor', () => {
  it('offers "Read this PDF" for http(s) and file URLs whose path ends with .pdf', () => {
    expect(pdfActionFor('https://example.com/docs/paper.pdf', OWN)).toBe('read-pdf')
    expect(pdfActionFor('http://localhost:8080/a/B.PDF?download=1#page=2', OWN)).toBe('read-pdf')
    expect(pdfActionFor('file:///Users/me/report.pdf', OWN)).toBe('read-pdf')
  })

  it('offers to open any other http(s) page in the PDF reader', () => {
    expect(pdfActionFor('https://example.com/view?id=3', OWN)).toBe('offer-open')
    expect(pdfActionFor('https://example.com/pdf', OWN)).toBe('offer-open')
  })

  it('recognises its own viewer page', () => {
    expect(pdfActionFor(`${OWN}/src/viewers/pdf/viewer.html?src=x`, OWN)).toBe('viewer')
    expect(pdfActionFor(`${OWN}/src/viewers/book/viewer.html?book=x`, OWN)).toBe('viewer')
    expect(pdfActionFor('chrome-extension://other/src/viewers/pdf/viewer.html?src=x', OWN)).toBe('none')
  })

  it('offers nothing for unknown, unparseable or non-web URLs', () => {
    expect(pdfActionFor(undefined, OWN)).toBe('none')
    expect(pdfActionFor('', OWN)).toBe('none')
    expect(pdfActionFor('not a url', OWN)).toBe('none')
    expect(pdfActionFor('chrome://newtab/', OWN)).toBe('none')
    expect(pdfActionFor('file:///Users/me/notes.txt', OWN)).toBe('none')
    expect(pdfActionFor(`${OWN}/src/sidepanel/index.html`, OWN)).toBe('none')
  })
})

describe('originPattern', () => {
  it('is the origin match pattern for http(s), file:///* for file URLs, and null for anything else', () => {
    expect(originPattern('https://example.com:8443/a/b.pdf?q')).toBe('https://example.com:8443/*')
    expect(originPattern('http://localhost:3000/x.pdf')).toBe('http://localhost:3000/*')
    expect(originPattern('http://x/a.pdf')).toBe('http://x/*')
    expect(originPattern('file:///a/b.pdf')).toBe('file:///*')
    expect(originPattern('file:///a.pdf')).toBe('file:///*')
    for (const u of ['chrome://settings', 'data:application/pdf;base64,AA', 'blob:x', 'ftp://e.com/a.pdf', 'nope', '']) {
      expect(originPattern(u)).toBeNull()
    }
  })
})

describe('viewerUrl', () => {
  it('encodes the source URL into ?src=', () => {
    expect(viewerUrl(OWN + '/', 'https://e.com/a b.pdf?x=1&y=2')).toBe(
      `${OWN}/src/viewers/pdf/viewer.html?src=${encodeURIComponent('https://e.com/a b.pdf?x=1&y=2')}`,
    )
  })
})

describe('openInPdfReader', () => {
  const perms = (has: boolean, grant: boolean) => ({
    contains: vi.fn(async () => has),
    request: vi.fn(async () => grant),
  })

  it('does not request a permission the extension already has', async () => {
    const p = perms(true, false)
    const send = vi.fn()
    expect(await openInPdfReader(5, 'http://localhost:4000/text.pdf', p, send)).toBe('opened')
    expect(p.contains).toHaveBeenCalledWith({ origins: ['http://localhost:4000/*'] })
    expect(p.request).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledWith({ type: 'tab/open-pdf', tabId: 5 })
  })

  it('requests only the tab origin when missing, then opens', async () => {
    const p = perms(false, true)
    const send = vi.fn()
    expect(await openInPdfReader(5, 'https://example.com/a.pdf', p, send)).toBe('opened')
    expect(p.request).toHaveBeenCalledWith({ origins: ['https://example.com/*'] })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('stops when the user declines', async () => {
    const p = perms(false, false)
    const send = vi.fn()
    expect(await openInPdfReader(5, 'https://example.com/a.pdf', p, send)).toBe('denied')
    expect(send).not.toHaveBeenCalled()
  })

  it('treats a failing permission API as declined', async () => {
    const p = { contains: vi.fn(async () => false), request: vi.fn(async () => { throw new Error('no gesture') }) }
    const send = vi.fn()
    expect(await openInPdfReader(5, 'https://example.com/a.pdf', p, send)).toBe('denied')
    expect(send).not.toHaveBeenCalled()
  })

  it('asks for file:///* when a file URL is not yet allowed, and opens only when granted', async () => {
    const p = perms(false, true)
    const send = vi.fn()
    expect(await openInPdfReader(9, 'file:///Users/me/a.pdf', p, send)).toBe('opened')
    expect(p.contains).toHaveBeenCalledWith({ origins: ['file:///*'] })
    expect(p.request).toHaveBeenCalledWith({ origins: ['file:///*'] })
    expect(send).toHaveBeenCalledWith({ type: 'tab/open-pdf', tabId: 9 })
  })

  it('opens a file URL without asking when file:///* is already granted', async () => {
    const p = perms(true, false)
    const send = vi.fn()
    expect(await openInPdfReader(9, 'file:///Users/me/a.pdf', p, send)).toBe('opened')
    expect(p.request).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledWith({ type: 'tab/open-pdf', tabId: 9 })
  })

  it('does not open a file URL when the user declines local-file access', async () => {
    const p = perms(false, false)
    const send = vi.fn()
    expect(await openInPdfReader(9, 'file:///Users/me/a.pdf', p, send)).toBe('denied')
    expect(p.request).toHaveBeenCalledWith({ origins: ['file:///*'] })
    expect(send).not.toHaveBeenCalled()
  })
})
