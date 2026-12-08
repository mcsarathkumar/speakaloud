// What a paragraph is: styles.xml says which styles are headings or printed contents, numbering.xml which lists are
// numbered.
import { all, attr, child, val } from '../common/xml'

export interface ListPlace { id: string; level: number }
export interface Style {
  /** 1 to 6 for a heading. */
  heading?: number
  /** A line of the document's printed table of contents. */
  contents?: boolean
  list?: ListPlace
}

export function listPlace(properties: Element | undefined): ListPlace | undefined {
  const numbering = child(properties, 'numPr')
  const id = val(numbering, 'numId')
  return id && id !== '0' ? { id, level: Number(val(numbering, 'ilvl') ?? 0) } : undefined
}

export function headingLevel(outline: string | undefined): number | undefined {
  const n = Number(outline)
  return outline !== undefined && n >= 0 && n < 6 ? n + 1 : undefined
}

export function readStyles(xml: Document | null): Map<string, Style> {
  const styles = new Map<string, Style>()
  for (const style of xml ? all(xml, 'style') : []) {
    const name = (val(style, 'name') ?? '').toLowerCase()
    const properties = child(style, 'pPr')
    const named = /^heading ([1-6])$/.exec(name)?.[1]
    styles.set(attr(style, 'styleId') ?? '', {
      heading: named ? Number(named) : name === 'title' ? 1 : headingLevel(val(properties, 'outlineLvl')),
      contents: /^toc \d/.test(name),
      list: listPlace(properties),
    })
  }
  return styles
}

/** Whether list `id` numbers its items at `level` (else they are bulleted). */
export function readNumbering(xml: Document | null): (place: ListPlace) => boolean {
  const formats = new Map<string, string>()
  const abstractOf = new Map<string, string>()
  for (const abstract of xml ? all(xml, 'abstractNum') : []) {
    for (const level of all(abstract, 'lvl')) formats.set(`${attr(abstract, 'abstractNumId')}:${attr(level, 'ilvl')}`, val(level, 'numFmt') ?? '')
  }
  for (const num of xml ? all(xml, 'num') : []) abstractOf.set(attr(num, 'numId') ?? '', val(num, 'abstractNumId') ?? '')
  return ({ id, level }) => {
    const format = formats.get(`${abstractOf.get(id)}:${level}`)
    return !!format && format !== 'bullet' && format !== 'none'
  }
}
