// PDF viewer messages: which `?src=` addresses the viewer accepts and how a failed load is explained. Pure.

export const NO_TEXT_MESSAGE = 'This PDF has no text layer. OCR is not supported yet.'
export const FILE_ACCESS_HINT =
  'To read PDFs saved on this computer, turn on "Allow access to file URLs" for openspeech_phonon in Chrome\'s extension settings, then reload this tab.'

export const FILE_PERMISSION_MESSAGE = 'openspeech_phonon needs permission to read local files.'
export const FILE_UNREADABLE_MESSAGE = 'Could not read the file. It may have been moved, deleted or is not readable.'

export type LoadErrorKind =
  | 'file-access' // "Allow access to file URLs" is off
  | 'file-permission' // the toggle is on but the file:///* host permission is not granted
  | 'file-unreadable' // both are fine, the file itself could not be read
  | 'password'
  | 'invalid'
  | 'network'
  | 'other'
/** `detail`: what the user can do; `debug`: the technical failure (e.g. "XHR failed (status 0)"), never file contents. */
export interface LoadError { kind: LoadErrorKind; message: string; detail?: string; debug?: string }

/** Chrome reads a file: URL for an extension only with the toggle on (`allowed`) AND file:///* granted (`granted`). */
export interface FileAccess { allowed: boolean; granted: boolean }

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

/**
 * Explains why `src` could not be opened. `err` is what fetching or PDF.js threw; a LoadError may carry `reason`
 * ('empty': read zero bytes, 'error': the read failed) and `debug`. `fileAccess` is the extension's file access when
 * `src` is a file URL; without it a failed file read is blamed on the toggle.
 */
export function describeLoadError(err: unknown, src: URL, extensionId: string, fileAccess?: FileAccess): LoadError {
  const name = err instanceof Error ? err.name : ''
  if (name === 'PasswordException') {
    return { kind: 'password', message: 'This PDF is password-protected. Password-protected PDFs are not supported yet.' }
  }
  if (name === 'InvalidPDFException') {
    return { kind: 'invalid', message: 'This file is not a valid PDF, or it is damaged.' }
  }
  if (name === 'LoadError') {
    if (src.protocol === 'file:') {
      const { reason, debug } = err as { reason?: unknown; debug?: unknown }
      const extra = typeof debug === 'string' && debug ? { debug } : {}
      if (reason === 'empty' || (fileAccess?.allowed && fileAccess.granted)) {
        return { kind: 'file-unreadable', message: FILE_UNREADABLE_MESSAGE, ...extra }
      }
      if (fileAccess?.allowed) return { kind: 'file-permission', message: FILE_PERMISSION_MESSAGE, ...extra }
      return {
        kind: 'file-access',
        message: FILE_ACCESS_HINT,
        detail: `Open chrome://extensions/?id=${extensionId} and turn on "Allow access to file URLs".`,
        ...extra,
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

const DEFAULT_TITLE = 'PDF document'

/** A tab title for the PDF at `src`: its decoded file name, else the raw one, else the host, else a default. Never throws. */
export function pdfTitleFrom(src: URL | string): string {
  let url: URL | null = null
  try {
    url = typeof src === 'string' ? new URL(src) : src
  } catch {
    url = null
  }
  const path = url ? url.pathname : String(src).split(/[?#]/)[0]!
  const name = path.split('/').pop() // empty for "/docs/": no file name
  if (name) {
    try {
      return decodeURIComponent(name)
    } catch {
      return name // a stray "%" or a non-UTF-8 escape such as %E9
    }
  }
  return url?.host || DEFAULT_TITLE
}

/** Runs the viewer start-up; anything it throws becomes a message for `fail` instead of a silent rejected promise. */
export async function settle(run: () => Promise<void> | void, fail: (message: string) => void): Promise<void> {
  try {
    await run()
  } catch (err) {
    const why = err instanceof Error && err.message ? `: ${err.message}` : '.'
    fail(`Could not open this PDF${why}`)
  }
}
