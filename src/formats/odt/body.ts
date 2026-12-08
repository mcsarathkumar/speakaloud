// office:text -> elements. Everything is built with createElement from what we know; anything else is passed through to
// its content or left out.
import { attr, child, children } from '../common/xml'
import type { OdtStyles } from './styles'

export interface OdtContext extends OdtStyles {
  /** Shows the file `href` of the document in `img`, or removes `img` when there is none. */
  picture(img: HTMLImageElement, href: string): void
}

/** Footnotes, comments, deleted text and the printed table of contents: not part of the text. */
const SKIP = new Set(['note', 'annotation', 'annotation-end', 'tracked-changes', 'table-of-content', 'sequence-decls', 'forms'])

function frame(el: Element, into: HTMLElement, ctx: OdtContext): void {
  const image = child(el, 'image')
  if (!image) return inline(el, into, ctx) // a text box
  const img = document.createElement('img')
  img.alt = (child(el, 'desc') ?? child(el, 'title'))?.textContent ?? ''
  into.append(img)
  ctx.picture(img, attr(image, 'href') ?? '')
}

/** The text of a paragraph (and whatever wraps it) into `into`. */
function inline(el: Element, into: HTMLElement, ctx: OdtContext): void {
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) into.append(node.textContent ?? '')
    if (!(node instanceof Element) || SKIP.has(node.localName)) continue
    const name = node.localName
    if (name === 's') into.append(' '.repeat(Math.min(Number(attr(node, 'c') ?? 1), 100)))
    else if (name === 'tab') into.append(' ')
    else if (name === 'line-break') into.append(document.createElement('br'))
    else if (name === 'frame') frame(node, into, ctx)
    else if (name === 'p' || name === 'h') {
      // A paragraph inside a paragraph is a line of a text box.
      into.append(document.createElement('br'))
      inline(node, into, ctx)
    }
    else if (name === 'bookmark' || name === 'bookmark-start') into.dataset.anchor = attr(node, 'name')!
    else if (name === 'span') {
      const style = attr(node, 'style-name') ?? ''
      let target = into
      if (ctx.bold(style)) target = target.appendChild(document.createElement('strong'))
      if (ctx.italic(style)) target = target.appendChild(document.createElement('em'))
      inline(node, target, ctx)
    } else if (name === 'a' && attr(node, 'href')?.startsWith('#')) {
      const link = into.appendChild(document.createElement('a'))
      link.href = '#'
      link.dataset.chapter = '0' // sections.ts points it at the right one
      link.dataset.target = attr(node, 'href')!.slice(1)
      inline(node, link, ctx)
    } else inline(node, into, ctx)
  }
}

function paragraph(el: Element, tag: string, ctx: OdtContext): HTMLElement | null {
  const made = document.createElement(tag)
  inline(el, made, ctx)
  return made.textContent?.trim() || made.querySelector('img') ? made : null
}

/** A list inside a list has no style of its own: it takes the outer one, a level down. */
function list(el: Element, into: HTMLElement, ctx: OdtContext, outer: string, level: number): void {
  const style = attr(el, 'style-name') ?? outer
  const made = into.appendChild(document.createElement(ctx.numbered(style, level) ? 'ol' : 'ul'))
  for (const item of children(el)) blocks(item, made.appendChild(document.createElement('li')), ctx, { style, level })
}

function table(el: Element, into: HTMLElement, ctx: OdtContext): void {
  const body = into.appendChild(document.createElement('table')).appendChild(document.createElement('tbody'))
  const rows = (parent: Element): Element[] =>
    children(parent).flatMap((c) => (c.localName === 'table-row' ? [c] : c.localName.startsWith('table-') ? rows(c) : []))
  for (const row of rows(el)) {
    const tr = body.appendChild(document.createElement('tr'))
    for (const cell of children(row, 'table-cell')) {
      const td = tr.appendChild(document.createElement('td'))
      const span = Number(attr(cell, 'number-columns-spanned') ?? 1)
      if (span > 1) td.colSpan = span
      blocks(cell, td, ctx)
    }
  }
}

/** The paragraphs, lists and tables of `el` (the body, a list item or a table cell) into `into`. */
export function blocks(el: Element, into: HTMLElement, ctx: OdtContext, inList = { style: '', level: 0 }): void {
  for (const c of children(el)) {
    const name = c.localName
    if (SKIP.has(name)) continue
    if (name === 'h' || name === 'p') {
      const level = Math.min(Math.max(Number(attr(c, 'outline-level') ?? 1), 1), 6)
      const made = paragraph(c, name === 'h' ? `h${level}` : 'p', ctx)
      if (made) into.append(made)
    } else if (name === 'list') list(c, into, ctx, inList.style, inList.level + 1)
    else if (name === 'table') table(c, into, ctx)
    else blocks(c, into, ctx, inList)
  }
}
