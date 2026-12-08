// Which named styles are bold or italic, and which list styles number their items. A document's own styles are in
// content.xml, the shared ones in styles.xml.
import { all, attr, child } from '../common/xml'

export interface OdtStyles {
  bold(style: string): boolean
  italic(style: string): boolean
  /** Whether list style `name` numbers its items at `level` (1 is the outermost). */
  numbered(name: string, level: number): boolean
}

export function readStyles(...files: (Document | null)[]): OdtStyles {
  const bold = new Set<string>()
  const italic = new Set<string>()
  const numbered = new Set<string>()
  for (const xml of files) {
    if (!xml) continue
    for (const style of all(xml, 'style')) {
      const text = child(style, 'text-properties')
      if (attr(text, 'font-weight') === 'bold') bold.add(attr(style, 'name') ?? '')
      if (attr(text, 'font-style') === 'italic') italic.add(attr(style, 'name') ?? '')
    }
    for (const list of all(xml, 'list-style')) {
      for (const level of all(list, 'list-level-style-number')) numbered.add(`${attr(list, 'name')}:${attr(level, 'level')}`)
    }
  }
  return {
    bold: (style) => bold.has(style),
    italic: (style) => italic.has(style),
    numbered: (name, level) => numbered.has(`${name}:${level}`),
  }
}
