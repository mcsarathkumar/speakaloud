import { describe, expect, it, vi } from 'vitest'
import {
  describeLoadError,
  parseSrc,
  pdfTitleFrom,
  settle,
  FILE_ACCESS_HINT,
  FILE_PERMISSION_MESSAGE,
  FILE_UNREADABLE_MESSAGE,
  NO_TEXT_MESSAGE,
} from '../../src/formats/pdf/pdf-errors'

const named = (name: string, message = 'x') => Object.assign(new Error(message), { name })

describe('parseSrc', () => {
  it('accepts http, https and file URLs', () => {
    expect(parseSrc('https://e.com/a.pdf')?.href).toBe('https://e.com/a.pdf')
    expect(parseSrc('http://localhost:1/a.pdf')?.protocol).toBe('http:')
    expect(parseSrc('file:///a.pdf')?.protocol).toBe('file:')
  })
  it('rejects anything else', () => {
    for (const s of [null, '', 'nope', 'javascript:alert(1)', 'data:application/pdf;base64,AA', 'chrome://settings', 'blob:x']) {
      expect(parseSrc(s)).toBeNull()
    }
  })
})

describe('describeLoadError', () => {
  const src = (u: string) => new URL(u)
  it('explains file access for a file: URL that could not be loaded', () => {
    const e = describeLoadError(named('LoadError'), src('file:///a.pdf'), 'abc')
    expect(e.kind).toBe('file-access')
    expect(e.message).toContain('Allow access to file URLs')
    expect(e.detail).toContain('chrome://extensions/?id=abc')
    expect(FILE_ACCESS_HINT).toContain('Allow access to file URLs')
  })
  it('file URL, "Allow access to file URLs" off: tells the user to turn the toggle on', () => {
    const e = describeLoadError(named('LoadError'), src('file:///a.pdf'), 'abc', { allowed: false, granted: true })
    expect(e.kind).toBe('file-access')
    expect(e.message).toBe(FILE_ACCESS_HINT)
    expect(e.message).toContain('reload this tab')
    expect(e.detail).toContain('chrome://extensions/?id=abc')
  })
  it('file URL, toggle on but file:///* not granted: asks for permission, not the toggle', () => {
    const e = describeLoadError(named('LoadError'), src('file:///a.pdf'), 'abc', { allowed: true, granted: false })
    expect(e.kind).toBe('file-permission')
    expect(e.message).toBe('openspeech_phonon needs permission to read local files.')
    expect(e.message).toBe(FILE_PERMISSION_MESSAGE)
    expect(e.message).not.toContain('Allow access to file URLs')
  })
  it('file URL, toggle on and permission granted: the file itself could not be read', () => {
    const e = describeLoadError(named('LoadError'), src('file:///a.pdf'), 'abc', { allowed: true, granted: true })
    expect(e.kind).toBe('file-unreadable')
    expect(e.message).toBe('Could not read the file. It may have been moved, deleted or is not readable.')
    expect(e.message).toBe(FILE_UNREADABLE_MESSAGE)
  })
  it('file URL that read as zero bytes is unreadable whatever the access state', () => {
    const empty = Object.assign(named('LoadError'), { reason: 'empty' })
    expect(describeLoadError(empty, src('file:///a.pdf'), 'abc')).toMatchObject({ kind: 'file-unreadable' })
    expect(describeLoadError(empty, src('file:///a.pdf'), 'abc', { allowed: false, granted: false })).toMatchObject({
      kind: 'file-unreadable',
    })
  })
  it('keeps the technical reason of a failed read as debug', () => {
    const err = Object.assign(named('LoadError'), { reason: 'error', debug: 'XHR failed (status 0)' })
    expect(describeLoadError(err, src('file:///a.pdf'), 'abc', { allowed: true, granted: false }).debug).toBe(
      'XHR failed (status 0)',
    )
    expect(describeLoadError(err, src('file:///a.pdf'), 'abc', { allowed: true, granted: true }).debug).toBe(
      'XHR failed (status 0)',
    )
  })
  it('reports password-protected and invalid PDFs clearly', () => {
    expect(describeLoadError(named('PasswordException'), src('https://e.com/a.pdf'), 'abc')).toMatchObject({
      kind: 'password',
      message: expect.stringContaining('password'),
    })
    expect(describeLoadError(named('InvalidPDFException'), src('https://e.com/a.pdf'), 'abc')).toMatchObject({
      kind: 'invalid',
      message: expect.stringContaining('not a valid PDF'),
    })
  })
  it('reports a failed download of a web PDF as a permission/network problem', () => {
    expect(describeLoadError(named('LoadError'), src('https://e.com/a.pdf'), 'abc')).toMatchObject({ kind: 'network' })
  })
  it('falls back to a generic message for anything else', () => {
    expect(describeLoadError(new Error('boom'), src('https://e.com/a.pdf'), 'abc')).toMatchObject({ kind: 'other' })
    expect(describeLoadError('weird', src('https://e.com/a.pdf'), 'abc')).toMatchObject({ kind: 'other' })
  })
  it('has the no-text message from the spec', () => {
    expect(NO_TEXT_MESSAGE).toBe('This PDF has no text layer. OCR is not supported yet.')
  })
})

describe('pdfTitleFrom', () => {
  it('decodes the file name when it can', () => {
    expect(pdfTitleFrom(new URL('https://e.com/docs/a%20b.pdf'))).toBe('a b.pdf')
    expect(pdfTitleFrom('https://e.com/x/report.pdf?download=1#page=2')).toBe('report.pdf')
  })
  it('falls back to the raw segment for a stray % or a non-UTF-8 escape (never throws)', () => {
    expect(pdfTitleFrom(new URL('http://localhost:1/100%.pdf'))).toBe('100%.pdf')
    expect(pdfTitleFrom('http://localhost:1/caf%E9.pdf')).toBe('caf%E9.pdf')
  })
  it('falls back to the host, then to a default title', () => {
    expect(pdfTitleFrom(new URL('https://e.com/docs/'))).toBe('e.com')
    expect(pdfTitleFrom(new URL('https://e.com'))).toBe('e.com')
    expect(pdfTitleFrom('file:///')).toBe('PDF document')
    expect(pdfTitleFrom('')).toBe('PDF document')
  })
})

describe('settle', () => {
  it('turns anything the viewer start-up throws into a visible message instead of a silent rejection', async () => {
    const fail = vi.fn()
    await expect(settle(async () => { throw new URIError('URI malformed') }, fail)).resolves.toBeUndefined()
    expect(fail).toHaveBeenCalledWith(expect.stringContaining('URI malformed'))
    await settle(() => { throw 'odd' }, fail)
    expect(fail).toHaveBeenLastCalledWith(expect.stringContaining('Could not open this PDF'))
  })
  it('does not call fail when start-up succeeds', async () => {
    const fail = vi.fn()
    await settle(async () => {}, fail)
    expect(fail).not.toHaveBeenCalled()
  })
})
