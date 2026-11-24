import { describe, expect, it } from 'vitest'
import { describeLoadError, parseSrc, FILE_ACCESS_HINT, NO_TEXT_MESSAGE } from '../../src/pdf/pdf-errors'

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
