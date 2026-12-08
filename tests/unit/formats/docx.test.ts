import { beforeAll, describe, expect, it, vi } from 'vitest'
import { load } from '../../../src/formats/docx'
import type { BookDocument } from '../../../src/formats/types'
import { extractElement } from '../../../src/text/extract'
import { docx } from '../../support/docx-fixture'
import { renderBook } from '../../support/render-book'

let book: BookDocument
let sections: HTMLElement[]
beforeAll(async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:dot')
  book = await load(new Uint8Array(docx()))
  sections = []
  for (const s of book.sections) {
    const into = document.createElement('div')
    document.body.append(into)
    await s.render(into)
    sections.push(into)
  }
})
const read = () => sections.flatMap((s) => extractElement(s).items.map((i) => i.text))

describe('Word', () => {
  it('splits at the headings and lists them in the contents', () => {
    expect(book.toc.map((t) => [t.label, t.section])).toEqual([['The report', 0], ['First part', 1], ['Second part', 2]])
    expect(sections).toHaveLength(3)
  })

  it('keeps the text as it reads: formatting, inserted text, no deleted text, field codes or printed contents', () => {
    const text = read()
    expect(text).toContain('Plain, bold and added.')
    expect(text.join(' ')).not.toMatch(/removed|PAGE|Contents page/)
    expect(sections[1]!.querySelector('strong')!.textContent).toBe('bold')
    expect(sections[1]!.querySelector('em')).toBeNull()
  })

  it('builds nested bullet and numbered lists, carrying the numbers over a break', () => {
    const s = sections[1]!
    expect([...s.querySelectorAll(':scope > ul > li')].map((li) => li.firstChild!.textContent)).toEqual(['Bullet one', 'Bullet two'])
    expect(s.querySelector('ul ul li')!.textContent).toBe('Nested')
    const numbered = [...s.querySelectorAll<HTMLOListElement>('ol')]
    expect(numbered.map((o) => [o.start, o.textContent])).toEqual([[1, 'Step one'], [2, 'Step two']])
  })

  it('builds tables, and takes pictures from the file only', () => {
    const s = sections[1]!
    expect([...s.querySelectorAll('td')].map((td) => [td.textContent, td.colSpan])).toEqual([['Cell A', 1], ['Cell B', 2], ['Wrapped cell', 1]])
    expect(s.querySelectorAll('tr')).toHaveLength(2)
    expect([...s.querySelectorAll('img')].map((i) => i.alt)).toEqual(['A dot'])
  })

  it('links within the document scroll to their section; web links are plain text', () => {
    const links = [...sections[2]!.querySelectorAll<HTMLElement>('a')]
    expect(links.map((a) => [a.textContent, a.dataset.chapter, a.dataset.target, a.getAttribute('href')])).toEqual([['Back', '1', '_Toc1', '#']])
    expect(sections[2]!.textContent).toContain('web.')
    expect(document.body.innerHTML).not.toContain('evil.example')
  })

  it('says what to do with a file that is not a modern Word file', async () => {
    await expect(load(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3, 4]))).rejects.toThrow(/save it as \.docx/i)
  })
})

describe('Word text boxes', () => {
  it('reads them after the paragraph that holds them, once', async () => {
    const box = '<w:txbxContent><w:p><w:r><w:t>In the box.</w:t></w:r></w:p></w:txbxContent>'
    const holder = '<w:p><w:r><mc:AlternateContent xmlns:mc="urn:mc"><mc:Choice><w:drawing>' + box +
      '</w:drawing></mc:Choice><mc:Fallback><w:pict>' + box + '</w:pict></mc:Fallback></mc:AlternateContent></w:r>' +
      '<w:r><w:t>Beside it.</w:t></w:r></w:p>'
    const [section] = await renderBook(await load(new Uint8Array(docx(holder))))
    expect(extractElement(section!).items.map((i) => i.text)).toEqual(['Beside it.', 'In the box.'])
  })
})
