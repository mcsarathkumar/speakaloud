// Side panel PDF actions: what the panel offers for its tab, and the "open in the PDF reader" flow. The permission
// request must run in the panel (it needs the user's click), never in the worker. Pure apart from injected APIs.
import type { TabRequest } from '../shared/messages'

export const VIEWER_PATH = 'src/viewers/pdf/viewer.html'
/** The extension's reader pages (PDF and EPUB): they read themselves, and nothing is put on them. */
export const READER_PATHS = [VIEWER_PATH, 'src/viewers/book/viewer.html']

export type PdfAction = 'read-pdf' | 'offer-open' | 'viewer' | 'none'

function parse(url: string | undefined): URL | null {
  if (!url) return null
  try {
    return new URL(url)
  } catch {
    return null
  }
}

/**
 * 'read-pdf': an http(s)/file URL whose path ends with .pdf; 'offer-open': any other http(s) page (it may still serve a
 * PDF); 'viewer': this extension's own PDF viewer; 'none': anything else. `ownOrigin` is `chrome-extension://<id>`.
 */
export function pdfActionFor(tabUrl: string | undefined, ownOrigin: string): PdfAction {
  const u = parse(tabUrl)
  if (!u) return 'none'
  if (READER_PATHS.some((path) => tabUrl!.startsWith(`${ownOrigin}/${path}`))) return 'viewer'
  const web = u.protocol === 'http:' || u.protocol === 'https:'
  if ((web || u.protocol === 'file:') && /\.pdf$/i.test(u.pathname)) return 'read-pdf'
  return web ? 'offer-open' : 'none'
}

/** The match pattern that grants access to every local file. */
export const FILE_PATTERN = 'file:///*'

/**
 * Host permission pattern needed to read this URL: just its origin for http(s), `file:///*` for file URLs (Chrome needs
 * this permission granted as well as "Allow access to file URLs" turned on), null for anything else.
 */
export function originPattern(url: string): string | null {
  const u = parse(url)
  if (!u) return null
  if (u.protocol === 'file:') return FILE_PATTERN
  return u.protocol === 'http:' || u.protocol === 'https:' ? `${u.origin}/*` : null
}

/** The viewer page for `src`; `base` is chrome.runtime.getURL('') (with its trailing slash). */
export function viewerUrl(base: string, src: string): string {
  return `${base}${VIEWER_PATH}?src=${encodeURIComponent(src)}`
}

export interface PermissionsApi {
  contains(p: { origins: string[] }): Promise<boolean>
  request(p: { origins: string[] }): Promise<boolean>
}

/**
 * Makes sure the extension may download the PDF (asking for just the tab's origin, or `file:///*` for a local file:
 * both subsets of the optional `<all_urls>`), then asks the worker to open the tab in the viewer. Must run inside the click handler.
 */
export async function openInPdfReader(
  tabId: number,
  url: string,
  permissions: PermissionsApi,
  send: (r: TabRequest) => void,
): Promise<'opened' | 'denied'> {
  const pattern = originPattern(url)
  if (pattern) {
    try {
      const has = await permissions.contains({ origins: [pattern] })
      if (!has && !(await permissions.request({ origins: [pattern] }))) return 'denied'
    } catch {
      return 'denied'
    }
  }
  send({ type: 'tab/open-pdf', tabId })
  return 'opened'
}
