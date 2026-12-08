// Collects the text of a Rich Text file into paragraphs, headings and tables of elements.

export interface Format { bold: boolean; italic: boolean }

export class Builder {
  readonly root = document.createElement('div')
  /** The paragraph (or table cell) being read. */
  private line = document.createDocumentFragment()
  private cells: HTMLTableCellElement[] = []
  private table: HTMLTableSectionElement | null = null

  text(text: string, { bold, italic }: Format): void {
    let target: Node = this.line
    for (const [on, tag] of [[bold, 'STRONG'], [italic, 'EM']] as const) {
      if (!on) continue
      const last: ChildNode | null = target.lastChild
      target = last?.nodeName === tag ? last : target.appendChild(document.createElement(tag))
    }
    target.appendChild(document.createTextNode(text))
  }

  lineBreak(): void {
    this.line.append(document.createElement('br'))
  }

  /** Ends the paragraph; `heading` is 1 to 6 for a heading. */
  paragraph(heading?: number): void {
    if (!this.line.textContent?.trim()) {
      this.line.replaceChildren()
      return
    }
    this.endTable()
    const made = this.root.appendChild(document.createElement(heading ? `h${heading}` : 'p'))
    made.append(this.line)
  }

  cell(): void {
    const td = document.createElement('td')
    td.append(this.line)
    this.cells.push(td)
  }

  row(): void {
    if (!this.cells.length) return
    this.table ??= this.root.appendChild(document.createElement('table')).appendChild(document.createElement('tbody'))
    this.table.appendChild(document.createElement('tr')).append(...this.cells)
    this.cells = []
  }

  private endTable(): void {
    this.row()
    this.table = null
  }

  /** Whatever the file ended in the middle of. */
  finish(): HTMLElement {
    this.paragraph()
    this.row()
    return this.root
  }
}
