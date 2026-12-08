// word/document.xml -> elements. Everything is built with createElement from what we know; anything else is passed
// through to its content or left out (headers, footers, comments and footnotes are in other files).
import type { ListPlace, Style } from './styles'
import { headingLevel, listPlace } from './styles'
import { all, attr, child, children, val } from '../common/xml'

export interface DocxContext {
  styles: Map<string, Style>
  numbered(place: ListPlace): boolean
  /** The file inside the zip that relationship `id` names; undefined for one outside it. */
  target(id: string): string | undefined
  image(img: HTMLImageElement, path: string): void
}

/** Tracked deletions and moves away, and field codes: not part of the text. */
const SKIP = new Set(['del', 'moveFrom', 'instrText', 'delText', 'pPr', 'rPr'])

const isOn = (properties: Element | undefined, name: string): boolean => {
  const el = child(properties, name)
  return !!el && !['0', 'false', 'none'].includes(attr(el, 'val') ?? '')
}

function picture(source: Element, into: HTMLElement, ctx: DocxContext): void {
  const description = attr(all(source, 'docPr')[0], 'descr') ?? ''
  for (const blip of [...all(source, 'blip'), ...all(source, 'imagedata')]) {
    const path = ctx.target(attr(blip, 'embed') ?? attr(blip, 'id') ?? '')
    if (!path) continue
    const img = document.createElement('img')
    img.alt = description
    into.append(img)
    ctx.image(img, path)
  }
}

/** The runs of a paragraph (and whatever wraps them) into `into`. */
function inline(el: Element, into: HTMLElement, ctx: DocxContext): void {
  for (const c of children(el)) {
    const name = c.localName
    if (SKIP.has(name)) continue
    if (name === 't') into.append(c.textContent ?? '')
    else if (name === 'tab') into.append(' ')
    else if (name === 'br' || name === 'cr') into.append(document.createElement('br'))
    else if (name === 'noBreakHyphen') into.append('-')
    else if (name === 'drawing' || name === 'pict' || name === 'object') picture(c, into, ctx)
    else if (name === 'AlternateContent') inline(children(c)[0] ?? c, into, ctx) // one of the alternatives, not both
    else if (name === 'r') {
      const properties = child(c, 'rPr')
      let target = into
      for (const [flag, tag] of [['b', 'strong'], ['i', 'em']] as const) {
        if (isOn(properties, flag)) target = target.appendChild(document.createElement(tag))
      }
      inline(c, target, ctx)
    } else if (name === 'hyperlink' && attr(c, 'anchor')) {
      const link = into.appendChild(document.createElement('a'))
      link.href = '#'
      link.dataset.chapter = '0' // sections.ts points it at the right one
      link.dataset.target = attr(c, 'anchor')!
      inline(c, link, ctx)
    } else inline(c, into, ctx)
  }
}

function paragraph(el: Element, style: Style, ctx: DocxContext): HTMLElement | null {
  const level = style.heading ?? headingLevel(val(child(el, 'pPr'), 'outlineLvl'))
  const made = document.createElement(level ? `h${level}` : 'p')
  inline(el, made, ctx)
  const bookmark = child(el, 'bookmarkStart')
  if (bookmark) made.dataset.anchor = attr(bookmark, 'name')!
  return made.textContent?.trim() || made.querySelector('img') ? made : null
}

/** Consecutive list paragraphs become nested lists; a numbered list carries its count over interruptions. */
function listBuilder(into: HTMLElement, ctx: DocxContext) {
  const counts = new Map<string, number>()
  let open: { list: HTMLElement; level: number; id: string }[] = []
  return {
    add(item: HTMLElement, place: ListPlace): void {
      while (open.length && open.at(-1)!.level > place.level) open.pop()
      if (open.length && open.at(-1)!.level === place.level && open.at(-1)!.id !== place.id) open.pop()
      const key = `${place.id}:${place.level}`
      let top = open.at(-1)
      if (!top || top.level < place.level) {
        const list = document.createElement(ctx.numbered(place) ? 'ol' : 'ul')
        if (list instanceof HTMLOListElement && counts.has(key)) list.start = counts.get(key)! + 1
        const parent = top ? (top.list.lastElementChild ?? top.list) : into
        parent.append(list)
        top = { list, level: place.level, id: place.id }
        open.push(top)
      }
      const li = top.list.appendChild(document.createElement('li'))
      li.append(...item.childNodes)
      if (item.dataset.anchor) li.dataset.anchor = item.dataset.anchor
      counts.set(key, (counts.get(key) ?? 0) + 1)
    },
    end(): void {
      open = []
    },
  }
}

/** Wrappers (content controls, tracked insertions) that can stand around blocks, table rows and table cells. */
const WRAPPERS = new Set(['sdt', 'sdtContent', 'ins', 'moveTo', 'customXml', 'smartTag'])

/** The `name` elements of `el`, looking through wrappers. */
const within = (el: Element, name: string): Element[] =>
  children(el).flatMap((c) => (c.localName === name ? [c] : WRAPPERS.has(c.localName) ? within(c, name) : []))

/** The text boxes anchored in paragraph `p`. Word keeps a second, older copy of each under "Fallback". */
function textBoxes(p: Element): Element[] {
  return all(p, 'txbxContent').filter((box) => {
    for (let el = box.parentElement; el && el !== p; el = el.parentElement) {
      if (el.localName === 'Fallback' || el.localName === 'txbxContent') return false
    }
    return true
  })
}

/** The paragraphs and tables of `el` (the body, or a table cell) into `into`. */
export function blocks(el: Element, into: HTMLElement, ctx: DocxContext, lists = listBuilder(into, ctx)): void {
  for (const c of children(el)) {
    if (c.localName === 'p') {
      const properties = child(c, 'pPr')
      const style = ctx.styles.get(val(properties, 'pStyle') ?? '') ?? {}
      if (style.contents) continue // the reader has its own contents, and these carry page numbers
      const made = paragraph(c, style, ctx)
      const place = made?.localName === 'p' ? (listPlace(properties) ?? style.list) : undefined
      if (made && place) lists.add(made, place)
      else if (made) {
        lists.end()
        into.append(made)
      }
      for (const box of textBoxes(c)) {
        lists.end()
        blocks(box, into, ctx)
      }
    } else if (c.localName === 'tbl') {
      lists.end()
      const body = into.appendChild(document.createElement('table')).appendChild(document.createElement('tbody'))
      for (const row of within(c, 'tr')) {
        const tr = body.appendChild(document.createElement('tr'))
        for (const cell of within(row, 'tc')) {
          const td = tr.appendChild(document.createElement('td'))
          const span = Number(val(child(cell, 'tcPr'), 'gridSpan') ?? 1)
          if (span > 1) td.colSpan = span
          blocks(cell, td, ctx)
        }
      }
    } else if (WRAPPERS.has(c.localName)) blocks(c, into, ctx, lists)
  }
}
