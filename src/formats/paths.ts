/**
 * Where `href`, written in the zip entry `from`, points inside the book: the entry and the anchor in it. Null for an
 * address outside the book (anything with a scheme).
 */
export function resolvePath(from: string, href: string): { path: string; anchor: string | null } | null {
  if (!href || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) return null
  try {
    const url = new URL(href, `http://book/${from.split('/').map(encodeURIComponent).join('/')}`)
    return { path: decodeURIComponent(url.pathname.slice(1)), anchor: url.hash ? decodeURIComponent(url.hash.slice(1)) : null }
  } catch {
    return null
  }
}
