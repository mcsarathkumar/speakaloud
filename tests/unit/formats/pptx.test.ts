import { beforeAll, describe, expect, it, vi } from 'vitest'
import { load } from '../../../src/formats/pptx'
import type { BookDocument } from '../../../src/formats/types'
import { extractElement } from '../../../src/text/extract'
import { docx } from '../../support/docx-fixture'
import { pptx } from '../../support/pptx-fixture'
import { renderBook } from '../../support/render-book'

let book: BookDocument
let sections: HTMLElement[]
beforeAll(async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:dot')
  book = await load(new Uint8Array(pptx()))
  sections = await renderBook(book)
})
const read = (s: HTMLElement) => extractElement(s).items.map((i) => i.text)

describe('PowerPoint', () => {
  it('makes a section of each slide, in the order shown, leaving hidden slides out', () => {
    expect(sections).toHaveLength(2)
    expect(book.toc.map((t) => [t.label, t.section])).toEqual([['Quarterly results', 0], ['Slide 2', 1]])
    expect(read(sections[1]!)).toEqual(['No title on this one.'])
  })

  it('reads the title first, then the slide, then the speaker notes; no slide numbers', () => {
    expect(read(sections[0]!)).toEqual(['Quarterly results', 'Body before the title in the file.', 'Sales rose.', 'Grouped point',
      'Numbered point', 'Cell A', 'Notes', 'Say this part slowly.'])
    expect(sections[0]!.querySelector('h2')!.textContent).toBe('Quarterly results')
    expect(sections[0]!.querySelector('strong')!.textContent).toBe('Sales')
  })

  it('keeps bullets, numbering, tables and the pictures inside the file', () => {
    const s = sections[0]!
    expect(s.querySelector('ul li')!.textContent).toBe('Grouped point')
    expect(s.querySelector('ol li')!.textContent).toBe('Numbered point')
    expect([...s.querySelectorAll('td')].map((td) => [td.textContent, td.colSpan])).toEqual([['Cell A', 2]])
    expect([...s.querySelectorAll('img')].map((i) => i.alt)).toEqual(['A dot'])
  })

  it('says what is wrong with a file that is not one', async () => {
    await expect(load(new Uint8Array(docx()))).rejects.toThrow('not a modern PowerPoint file')
  })
})
