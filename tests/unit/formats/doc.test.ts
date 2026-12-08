import { beforeAll, describe, expect, it, vi } from 'vitest'
import { load } from '../../../src/formats/doc'
import { formatOf, refusal } from '../../../src/formats/registry'
import { extractElement } from '../../../src/text/extract'
import { doc } from '../../support/doc-fixture'
import { docx } from '../../support/docx-fixture'
import { renderBook } from '../../support/render-book'

const open = async (buffer: Buffer) => renderBook(await load(new Uint8Array(buffer)))
const textOf = (sections: HTMLElement[]) => sections.map((s) => s.textContent).join(' ')

let sections: HTMLElement[]
beforeAll(async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:dot')
  sections = await open(doc())
})

describe('old Word (.doc)', () => {
  it('reads the paragraphs, in one byte and two byte characters', () => {
    const text = extractElement(sections[0]!).items.map((i) => i.text)
    expect(text.slice(0, 3)).toEqual(['First paragraph.', 'Un café — “quoted”.', 'Привет.'])
  })

  it('shows what fields show, not their instructions, printed contents, notes or object marks', () => {
    expect(textOf(sections)).toContain('See the web now.')
    expect(textOf(sections)).toContain('Last words‑ here.')
    // oxlint-disable-next-line no-control-regex -- none of Word's marks may be left
    expect(textOf(sections)).not.toMatch(/HYPERLINK|evil|Contents page|footnote|[\x00-\x08]/)
    expect(sections[0]!.querySelector('br')).not.toBeNull()
  })

  it('keeps table cells in rows', () => {
    const rows = [...sections[0]!.querySelectorAll('tr')].map((tr) => [...tr.children].map((td) => td.textContent))
    expect(rows).toEqual([['Cell A', 'Cell B'], ['Cell C']])
  })

  it('says what is wrong with a password, a very old file or something else', async () => {
    await expect(open(doc({ encrypted: true }))).rejects.toThrow('password')
    await expect(open(doc({ version: 101 }))).rejects.toThrow('save it as .docx')
    await expect(open(Buffer.from('hello'))).rejects.toThrow('save it as .docx')
    await expect(open(doc().subarray(0, 900))).rejects.toThrow('save it as .docx')
  })

  it('reads a .doc that is really Rich Text or .docx as what it is', async () => {
    expect(textOf(await open(Buffer.from('{\\rtf1\\ansi Hello there.\\par}')))).toBe('Hello there.')
    expect(textOf(await open(docx()))).toContain('First part')
  })

  it('is a format the extension opens', () => {
    expect([formatOf('a.doc'), formatOf('a.DOT'), refusal('a.doc')]).toEqual(['doc', 'doc', null])
  })
})
