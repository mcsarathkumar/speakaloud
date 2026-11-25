// Reading PDFs saved on this computer (file: URLs) in the viewer, and turning any load failure into the notice the
// viewer shows. Chrome lets an extension page read a file: URL only when "Allow access to file URLs" is on AND the
// extension holds a host permission matching file:///* (asked for at the popup click, or with the notice's button).
// The Chrome APIs are injected so this stays testable.
import { FILE_PATTERN, originPattern } from '../popup/pdf-action'
import { describeLoadError, type FileAccess } from './pdf-errors'
import type { Notice } from './viewer-ui'

export const LOCAL_FILES_DECLINED = 'Access to local files was not allowed, so this PDF cannot be read.'

/** A LoadError: `reason` tells an empty read from a failed one, `debug` is a short technical note (no file contents). */
export function loadError(message: string, reason?: 'error' | 'empty', debug?: string): Error {
  const err = Object.assign(new Error(message), { name: 'LoadError' })
  if (reason) Object.assign(err, { reason })
  if (debug) Object.assign(err, { debug })
  return err
}

/** fetch() cannot read file: URLs; an extension page can with XHR once it has file access. */
export function readFileUrl(url: string, Xhr: typeof XMLHttpRequest = XMLHttpRequest): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const xhr = new Xhr()
    const status = () => `status ${xhr.status}${xhr.statusText ? ` ${xhr.statusText}` : ''}`
    const fail = () => reject(loadError(`Could not read ${url}`, 'error', `XHR failed (${status()})`))
    xhr.open('GET', url)
    xhr.responseType = 'arraybuffer'
    xhr.onload = () => {
      const buf = xhr.response as ArrayBuffer | null
      if (xhr.status !== 0 && xhr.status !== 200) fail()
      else if (buf && buf.byteLength > 0) resolve(new Uint8Array(buf))
      else reject(loadError(`Could not read ${url}`, 'empty', `XHR returned no data (${status()})`))
    }
    xhr.onerror = fail
    try {
      xhr.send()
    } catch {
      reject(loadError(`Could not read ${url}`, 'error', 'XHR could not be sent'))
    }
  })
}

export interface FileAccessApi {
  isAllowedFileSchemeAccess(): Promise<boolean>
  contains(p: { origins: string[] }): Promise<boolean>
}

/** Whether "Allow access to file URLs" is on and file:///* is granted; an API that fails counts as "no". */
export async function checkFileAccess(api: FileAccessApi): Promise<FileAccess> {
  const [allowed, granted] = await Promise.all([
    api.isAllowedFileSchemeAccess().catch(() => false),
    api.contains({ origins: [FILE_PATTERN] }).catch(() => false),
  ])
  return { allowed: allowed === true, granted: granted === true }
}

export interface NoticeDeps {
  extensionId: string
  isAllowedFileSchemeAccess(): Promise<boolean>
  permissions: { contains(p: { origins: string[] }): Promise<boolean>; request(p: { origins: string[] }): Promise<boolean> }
  /** Reloads the viewer tab (after access was granted). */
  reload(): void
}

/** The viewer's notice for a PDF that could not be loaded, with a button to grant missing access where one helps. */
export async function loadErrorNotice(err: unknown, src: URL, deps: NoticeDeps): Promise<Notice> {
  const isFileLoad = src.protocol === 'file:' && err instanceof Error && err.name === 'LoadError'
  const access = isFileLoad
    ? await checkFileAccess({ isAllowedFileSchemeAccess: deps.isAllowedFileSchemeAccess, contains: (p) => deps.permissions.contains(p) })
    : undefined
  const e = describeLoadError(err, src, deps.extensionId, access)
  const notice: Notice = { kind: e.kind, message: e.message, detail: e.detail, debug: e.debug }
  const pattern = originPattern(src.href)
  if (e.kind === 'network' && pattern) {
    notice.action = {
      label: `Allow access to ${src.host}`,
      run: () => {
        deps.permissions.request({ origins: [pattern] }).then((ok) => ok && deps.reload()).catch(() => {})
      },
    }
  } else if (e.kind === 'file-permission') {
    notice.action = {
      label: 'Allow access to local files',
      // request() runs synchronously in the click handler: Chrome needs the user gesture.
      run: () =>
        deps.permissions.request({ origins: [FILE_PATTERN] }).then(
          (ok) => {
            if (!ok) return LOCAL_FILES_DECLINED
            deps.reload()
            return undefined
          },
          () => LOCAL_FILES_DECLINED,
        ),
    }
  }
  return notice
}
