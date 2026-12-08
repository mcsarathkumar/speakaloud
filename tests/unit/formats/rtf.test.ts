import { beforeAll, describe, expect, it } from 'vitest'
import { load } from '../../../src/formats/rtf'
import type { BookDocument } from '../../../src/formats/types'
import { extractElement } from '../../../src/text/extract'
import { RTF } from '../../support/rtf-fixture'
import { renderBook } from '../../support/render-book'

const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'latin1'))
let book: BookDocument
let sections: HTMLElement[]
beforeAll(async () => {
  book = await load(bytes(RTF))
  sections = await renderBook(book)
})
const read = () => sections.flatMap((s) => extractElement(s).items.map((i) => i.text))

describe('Rich Text', () => {
  it('finds the headings, by their style, and lists them in the contents', () => {
    expect(book.toc.map((t) => [t.label, t.section])).toEqual([['First part', 0], ['Second part', 1]])
  })

  it('keeps formatting and every kind of character', () => {
    expect(read()).toContain('Plain, bold and slanted.')
    expect(read().join(' ')).toContain('Café € 5 — done.')
    expect(read()).toContain('Привет.')
    expect(sections[0]!.querySelector('strong')!.textContent).toBe('bold')
    expect(sections[0]!.querySelector('em')!.textContent).toBe('slanted')
  })

  it('leaves out headers, footers, footnotes, hidden text, file details, pictures and objects', () => {
    const all = sections.map((s) => s.textContent).join(' ')
    expect(all).not.toMatch(/running|footer|footnote|hidden|Secret|Nobody|Helvetica|Something|89504e|0105|evil|HYPERLINK/)
  })

  it('keeps list markers, table cells, link text, line breaks and escaped characters', () => {
    expect(sections[0]!.textContent).toContain('• Bullet one')
    expect([...sections[0]!.querySelectorAll('tr td')].map((td) => td.textContent)).toEqual(['Cell A', 'Cell B'])
    expect(sections[1]!.textContent).toContain('See the web.')
    expect(sections[1]!.querySelector('br')).not.toBeNull()
    expect(sections[1]!.textContent).toContain('Next line. {braces} \\ ok')
  })

  it('says what is wrong with a file that is not one', async () => {
    await expect(load(bytes('hello'))).rejects.toThrow('not a Rich Text file')
  })
})
