// Reading PDFs saved on this computer (file: URLs) in the viewer, and turning any load failure into the notice the
// viewer shows. Chrome lets an extension page read a file: URL only when "Allow access to file URLs" is on AND the
// extension holds a host permission matching file:///* (asked for at the side panel click, or with the notice's button).
// The Chrome APIs are injected so this stays testable.
import { FILE_PATTERN, originPattern } from '../../sidepanel/pdf-action'
import { describeLoadError, type FileAccess } from './pdf-errors'
import type { Notice } from '../../reader/notice'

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
    // Without these an aborted or timed-out request would leave the promise (and the viewer) pending forever.
    xhr.onabort = () => reject(loadError(`Could not read ${url}`, 'error', 'XHR aborted'))
    xhr.ontimeout = () => reject(loadError(`Could not read ${url}`, 'error', 'XHR timed out'))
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

/** True only when `call()` resolves to true; a synchronous throw, a rejection or a non-promise result count as false. */
function yes(call: () => Promise<boolean>): Promise<boolean> {
  return Promise.resolve()
    .then(call)
    .then((v) => v === true, () => false)
}

/** Whether "Allow access to file URLs" is on and file:///* is granted; an API that fails in any way counts as "no". */
export async function checkFileAccess(api: FileAccessApi): Promise<FileAccess> {
  const [allowed, granted] = await Promise.all([
    yes(() => api.isAllowedFileSchemeAccess()),
    yes(() => api.contains({ origins: [FILE_PATTERN] })),
  ])
  return { allowed, granted }
}

export interface NoticeDeps {
  extensionId: string
  isAllowedFileSchemeAccess(): Promise<boolean>
  permissions: { contains(p: { origins: string[] }): Promise<boolean>; request(p: { origins: string[] }): Promise<boolean> }
  /** Reloads the viewer tab (after access was granted). */
  reload(): void
}

/** The parts of `chrome` the viewer's notice needs; `extension` may be missing in some contexts. */
export interface ChromeLike {
  runtime: { id: string }
  extension?: { isAllowedFileSchemeAccess?(): Promise<boolean> }
  permissions: NoticeDeps['permissions']
}

/** NoticeDeps from the real Chrome APIs (the viewer passes `chrome`). Every lookup happens at call time. */
export function chromeNoticeDeps(c: ChromeLike, reload: () => void): NoticeDeps {
  return {
    extensionId: c.runtime.id,
    isAllowedFileSchemeAccess: () => c.extension!.isAllowedFileSchemeAccess!(),
    permissions: {
      contains: (p) => c.permissions.contains(p),
      request: (p) => c.permissions.request(p),
    },
    reload,
  }
}

/**
 * loadErrorNotice, but never fails: if building the full notice throws or rejects, the plain describeLoadError message
 * is shown instead, so the viewer is never left blank. `build` is injectable for tests.
 */
export async function loadErrorNoticeOrFallback(
  err: unknown,
  src: URL,
  deps: NoticeDeps,
  build: (err: unknown, src: URL, deps: NoticeDeps) => Promise<Notice> = loadErrorNotice,
): Promise<Notice> {
  try {
    return await build(err, src, deps)
  } catch {
    const e = describeLoadError(err, src, deps.extensionId)
    return { kind: e.kind, message: e.message, detail: e.detail, debug: e.debug }
  }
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
