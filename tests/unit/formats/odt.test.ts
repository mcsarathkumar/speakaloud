import { beforeAll, describe, expect, it, vi } from 'vitest'
import { load } from '../../../src/formats/odt'
import type { BookDocument } from '../../../src/formats/types'
import { extractElement } from '../../../src/text/extract'
import { docx } from '../../support/docx-fixture'
import { odt } from '../../support/odt-fixture'
import { renderBook } from '../../support/render-book'

let book: BookDocument
let sections: HTMLElement[]
beforeAll(async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:dot')
  book = await load(new Uint8Array(odt()))
  sections = await renderBook(book)
})
const read = () => sections.flatMap((s) => extractElement(s).items.map((i) => i.text))

describe('OpenDocument text', () => {
  it('splits at the headings and lists them in the contents', () => {
    expect(book.toc.map((t) => [t.label, t.section])).toEqual([['First part', 0], ['Second part', 1]])
  })

  it('keeps the text as it reads: formatting, and no deletions, footnotes, comments or printed contents', () => {
    expect(read()).toContain('Plain, bold and slanted.')
    expect(read().join(' ')).not.toMatch(/removed|footnote|comment|Contents page/)
    expect(sections[0]!.querySelector('strong')!.textContent).toBe('bold')
    expect(sections[0]!.querySelector('em')!.textContent).toBe('slanted')
  })

  it('builds bulleted and numbered lists and tables', () => {
    const s = sections[0]!
    expect([...s.querySelectorAll(':scope > ul > li')].map((li) => li.firstElementChild!.textContent)).toEqual(['Bullet one', 'Bullet two'])
    expect(s.querySelector('ul ul li')!.textContent).toBe('Nested')
    expect(s.querySelector('ol li')!.textContent).toBe('Step one')
    expect([...s.querySelectorAll('td')].map((td) => [td.textContent, td.colSpan])).toEqual([['Cell A', 1], ['Cell B', 2]])
  })

  it('takes pictures from the file only, and keeps links within the document only', () => {
    expect([...sections[0]!.querySelectorAll('img')].map((i) => i.alt)).toEqual(['A dot'])
    expect([...sections[1]!.querySelectorAll<HTMLElement>('a')].map((a) => [a.textContent, a.dataset.chapter])).toEqual([['Back', '0']])
    expect(sections[1]!.textContent).toContain('to the web.')
  })

  it('says what is wrong with a file that is not one', async () => {
    await expect(load(new Uint8Array(docx()))).rejects.toThrow('not an OpenDocument text file')
    await expect(load(new Uint8Array([1, 2, 3]))).rejects.toThrow('not an OpenDocument text file')
  })
})

describe('OpenDocument text boxes', () => {
  it('keeps their lines apart', async () => {
    const body = '<text:p>Before.<draw:frame><draw:text-box><text:p>One line</text:p><text:p>Another line</text:p></draw:text-box></draw:frame></text:p>'
    const [section] = await renderBook(await load(new Uint8Array(odt(body))))
    expect(section!.querySelectorAll('br')).toHaveLength(2)
  })
})
