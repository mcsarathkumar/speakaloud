// Word's text with its marks -> paragraphs and table rows.

const FIELD_START = '\x13'
const FIELD_SHOWS = '\x14'
const FIELD_END = '\x15'

/** What fields (links, page numbers, cross references) show, without their instructions; the printed contents go. */
function withoutFieldCodes(text: string): string {
  const open: { instruction: string; hidden: boolean }[] = []
  let out = ''
  for (const char of text) {
    const field = open.at(-1)
    if (char === FIELD_START) open.push({ instruction: '', hidden: true })
    else if (char === FIELD_END) open.pop()
    else if (char === FIELD_SHOWS && field) field.hidden = /^\s*TOC\b/.test(field.instruction)
    else if (open.some((f) => f.hidden)) {
      if (field) field.instruction += char
    } else out += char
  }
  return out
}

export function body(text: string): HTMLElement {
  const root = document.createElement('div')
  let cells: HTMLTableCellElement[] = []
  let table: HTMLTableSectionElement | null = null
  const endRow = (): void => {
    if (!cells.length) return
    table ??= root.appendChild(document.createElement('table')).appendChild(document.createElement('tbody'))
    table.appendChild(document.createElement('tr')).append(...cells)
    cells = []
  }

  // Pictures, drawings and note marks are single control characters; 0x1E is a hyphen that must not break.
  // oxlint-disable-next-line no-control-regex -- Word's marks are control characters
  const clean = withoutFieldCodes(text).replace(/\x1e/g, '‑').replace(/\t/g, ' ').replace(/[\x00-\x06\x08\x0e-\x1f]/g, '')
  // Each piece with the mark that ends it: paragraph, cell, or page break.
  // oxlint-disable-next-line no-control-regex -- Word's marks are control characters
  for (const [, content = '', mark] of clean.matchAll(/([^\r\x07\x0c]*)([\r\x07\x0c]|$)/g)) {
    const lines = content.split('\x0b')
    const fill = <T extends HTMLElement>(into: T): T => {
      lines.forEach((line, i) => into.append(...(i ? [document.createElement('br'), line] : [line])))
      return into
    }
    if (mark === '\x07') {
      // A mark with nothing before it, after a cell, ends the row.
      if (!content && cells.length) endRow()
      else cells.push(fill(document.createElement('td')))
    } else if (content.trim()) {
      endRow()
      table = null
      root.append(fill(document.createElement('p')))
    }
  }
  endRow()
  return root
}
