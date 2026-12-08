// A chapter's XHTML -> elements of our page. A book is untrusted HTML shown inside an extension page, so nothing of it
// is inserted as it is: new elements are made for an allow-list of tags, with an allow-list of attributes. No
// scripts, handlers, frames, forms, book CSS or addresses outside the book. Anything unknown gives up its element but
// keeps its text.
import { resolvePath } from './paths'

export interface ChapterContext {
  /** This chapter's zip entry. */
  path: string
  /** All chapters' entries, for links between them. */
  chapters: readonly string[]
  /** Shows the book's file `path` in `img` (the reader makes it a blob: address). */
  image(img: HTMLImageElement, path: string): void
}

const KEEP = new Set(('p div h1 h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote pre code em strong i b u s sub sup small big ' +
  'br hr table thead tbody tfoot tr td th caption figure figcaption span a cite q abbr ruby rt rp mark del ins ' +
  'kbd samp var time dfn aside nav').split(' '))
/** Kept as plain blocks: book titles often sit in a header, which would otherwise not be read as page furniture. */
const AS_DIV = new Set(['section', 'article', 'header', 'footer', 'main', 'center'])
/** Dropped with everything in them. */
const DROP = new Set(('script style template noscript iframe frame object embed applet form input button select textarea ' +
  'link meta base video audio canvas math head title').split(' '))
const ATTRIBUTES = ['lang', 'dir', 'colspan', 'rowspan', 'title', 'alt']
const OPS = 'http://www.idpf.org/2007/ops'

const epubType = (el: Element): string => el.getAttributeNS(OPS, 'type') ?? el.getAttribute('epub:type') ?? ''

function copyAttributes(from: Element, to: HTMLElement): void {
  for (const name of ATTRIBUTES) {
    const value = from.getAttribute(name)
    if (value !== null) to.setAttribute(name, value)
  }
  const id = from.getAttribute('id')
  if (id) to.dataset.anchor = id // not an id: the book must not collide with the reader's own
}

function picture(source: Element, href: string | null, parent: Node, ctx: ChapterContext): void {
  const to = resolvePath(ctx.path, href ?? '')
  if (!to) return
  const img = document.createElement('img')
  copyAttributes(source, img)
  parent.appendChild(img)
  ctx.image(img, to.path)
}

function copy(node: Node, parent: Node, ctx: ChapterContext): void {
  if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
    parent.appendChild(document.createTextNode(node.textContent ?? ''))
    return
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return
  const el = node as Element
  const tag = el.localName.toLowerCase()
  if (DROP.has(tag)) return
  if (tag === 'img') return picture(el, el.getAttribute('src'), parent, ctx)
  if (tag === 'svg') {
    // Cover pages wrap their picture in an svg; nothing else of an svg is shown.
    for (const image of el.getElementsByTagNameNS('*', 'image')) {
      picture(image, image.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? image.getAttribute('href'), parent, ctx)
    }
    return
  }
  let target = parent
  if (KEEP.has(tag) || AS_DIV.has(tag)) {
    // An aside stays an aside (so it is shown but not read) only when it is a footnote.
    const note = /footnote|endnote|rearnote/.test(epubType(el))
    // An <a> only stays one for a link within the book: others (anchors, web addresses) must not stop click-to-listen.
    const to = tag === 'a' ? resolvePath(ctx.path, el.getAttribute('href') ?? '') : null
    const chapter = to ? ctx.chapters.indexOf(to.path) : -1
    const as = AS_DIV.has(tag) || (tag === 'aside' && !note) ? 'div' : tag === 'a' && chapter < 0 ? 'span' : tag
    const made = document.createElement(as)
    copyAttributes(el, made)
    if (tag === 'a') {
      if (/noteref/.test(epubType(el))) made.setAttribute('role', 'doc-noteref')
      if (chapter >= 0) {
        made.dataset.chapter = String(chapter)
        if (to!.anchor) made.dataset.target = to!.anchor
        made.setAttribute('href', '#')
      }
    }
    parent.appendChild(made)
    target = made
  }
  for (const child of el.childNodes) copy(child, target, ctx)
}

/** Appends the chapter's body to `into`. */
export function renderChapter(source: string, into: HTMLElement, ctx: ChapterContext): void {
  const parser = new DOMParser() // parsing never runs scripts or loads anything
  let doc = parser.parseFromString(source, 'application/xhtml+xml')
  if (doc.getElementsByTagName('parsererror').length) doc = parser.parseFromString(source, 'text/html')
  const body = doc.getElementsByTagName('body')[0] ?? doc.getElementsByTagNameNS('*', 'body')[0]
  for (const child of body?.childNodes ?? []) copy(child, into, ctx)
}
