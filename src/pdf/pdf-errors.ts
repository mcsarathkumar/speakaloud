// PDF viewer messages: which `?src=` addresses the viewer accepts and how a failed load is explained. Pure.

export const NO_TEXT_MESSAGE = 'This PDF has no text layer. OCR is not supported yet.'
export const FILE_ACCESS_HINT =
  'To read PDFs saved on this computer, turn on "Allow access to file URLs" for openspeech_phonon in Chrome\'s extension settings, then reload this tab.'

export type LoadErrorKind = 'file-access' | 'password' | 'invalid' | 'network' | 'other'
export interface LoadError { kind: LoadErrorKind; message: string; detail?: string }

/** The PDF address from `?src=`: only http(s) and file URLs are read. */
export function parseSrc(src: string | null): URL | null {
  if (!src) return null
  try {
    const u = new URL(src)
    return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'file:' ? u : null
  } catch {
    return null
  }
}

/** Explains why `src` could not be opened. `err` is what fetching or PDF.js threw. */
export function describeLoadError(err: unknown, src: URL, extensionId: string): LoadError {
  const name = err instanceof Error ? err.name : ''
  if (name === 'PasswordException') {
    return { kind: 'password', message: 'This PDF is password-protected. Password-protected PDFs are not supported yet.' }
  }
  if (name === 'InvalidPDFException') {
    return { kind: 'invalid', message: 'This file is not a valid PDF, or it is damaged.' }
  }
  if (name === 'LoadError') {
    if (src.protocol === 'file:') {
      return {
        kind: 'file-access',
        message: FILE_ACCESS_HINT,
        detail: `Open chrome://extensions/?id=${extensionId} and turn on "Allow access to file URLs".`,
      }
    }
    return {
      kind: 'network',
      message: `Could not download the PDF from ${src.host}. Check the address, your connection, or allow access to this site.`,
    }
  }
  const why = err instanceof Error && err.message ? `: ${err.message}` : ''
  return { kind: 'other', message: `Could not open this PDF${why}` }
}
