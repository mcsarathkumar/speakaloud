// One slide's XML -> elements: the title first, then the shapes in the order the file lists them.
import { all, attr, child, children } from '../common/xml'

export interface SlideContext {
  /** Shows the picture that relationship `id` names in `img`, or removes `img` when it is not in the file. */
  picture(img: HTMLImageElement, id: string): void
}

/** Slide number, date, footer and header boxes: the same on every slide. */
const FURNITURE = new Set(['sldNum', 'dt', 'ftr', 'hdr'])
const TITLE = new Set(['title', 'ctrTitle'])

/** What the placeholder of a shape is for: 'title', 'body', 'sldNum'…; '' for a shape of its own. */
const placeholder = (shape: Element): string => {
  const ph = all(shape, 'ph')[0]
  return ph ? (attr(ph, 'type') ?? 'body') : ''
}

/** The runs of a paragraph into `into`. */
function runs(paragraph: Element, into: HTMLElement): void {
  for (const run of children(paragraph)) {
    if (run.localName === 'br') into.append(document.createElement('br'))
    if (run.localName !== 'r' && run.localName !== 'fld') continue
    const properties = child(run, 'rPr')
    let target = into
    for (const [flag, tag] of [['b', 'strong'], ['i', 'em']] as const) {
      if (attr(properties, flag) === '1') target = target.appendChild(document.createElement(tag))
    }
    target.append(child(run, 't')?.textContent ?? '')
  }
}

/** The paragraphs of a text body; the ones the slide marks as bulleted or numbered become lists. */
function text(body: Element | undefined, into: HTMLElement): void {
  let list = null as HTMLElement | null
  for (const paragraph of body ? children(body, 'p') : []) {
    const properties = child(paragraph, 'pPr')
    const tag = child(properties, 'buAutoNum') ? 'ol' : child(properties, 'buChar') ? 'ul' : null
    const made = document.createElement(tag ? 'li' : 'p')
    runs(paragraph, made)
    if (!made.textContent?.trim()) continue
    if (!tag) list = null
    else if (list?.localName !== tag) list = into.appendChild(document.createElement(tag))
    ;(list ?? into).append(made)
  }
}

function table(rows: Element[], into: HTMLElement): void {
  const body = into.appendChild(document.createElement('table')).appendChild(document.createElement('tbody'))
  for (const row of rows) {
    const tr = body.appendChild(document.createElement('tr'))
    for (const cell of children(row, 'tc')) {
      if (attr(cell, 'hMerge') || attr(cell, 'vMerge')) continue // covered by the cell it was merged into
      const td = tr.appendChild(document.createElement('td'))
      const span = Number(attr(cell, 'gridSpan') ?? 1)
      if (span > 1) td.colSpan = span
      text(child(cell, 'txBody'), td)
    }
  }
}

function picture(shape: Element, into: HTMLElement, ctx: SlideContext): void {
  const blip = all(shape, 'blip')[0]
  if (!blip) return
  const img = document.createElement('img')
  img.alt = attr(all(shape, 'cNvPr')[0], 'descr') ?? ''
  into.append(img)
  ctx.picture(img, attr(blip, 'embed') ?? '')
}

function shapes(tree: Element, into: HTMLElement, ctx: SlideContext): void {
  for (const shape of children(tree)) {
    const name = shape.localName
    if (name === 'grpSp') shapes(shape, into, ctx)
    else if (name === 'AlternateContent') shapes(children(shape)[0] ?? shape, into, ctx) // one alternative, not both
    else if (name === 'pic') picture(shape, into, ctx)
    else if (name === 'graphicFrame') table(all(shape, 'tr'), into)
    else if (name === 'sp') {
      const type = placeholder(shape)
      if (!TITLE.has(type) && !FURNITURE.has(type)) text(child(shape, 'txBody'), into)
    }
  }
}

const spTree = (xml: Document): Element | undefined => all(xml, 'spTree')[0]

/** The slide's title, or '' when it has none. */
export function titleOf(xml: Document): string {
  const shape = all(xml, 'sp').find((s) => TITLE.has(placeholder(s)))
  return shape ? all(shape, 't').map((t) => t.textContent).join('').replace(/\s+/g, ' ').trim() : ''
}

export function slide(xml: Document, into: HTMLElement, ctx: SlideContext): void {
  const tree = spTree(xml)
  const title = titleOf(xml)
  if (title) into.appendChild(document.createElement('h2')).textContent = title
  if (tree) shapes(tree, into, ctx)
}

/** The speaker's notes of a notes page, after a "Notes" heading; nothing when there are none. */
export function notes(xml: Document, into: HTMLElement): void {
  const made = document.createElement('div')
  for (const shape of all(xml, 'sp')) if (placeholder(shape) === 'body') text(child(shape, 'txBody'), made)
  if (!made.childNodes.length) return
  into.appendChild(document.createElement('h3')).textContent = 'Notes'
  into.append(...made.childNodes)
}
