import { describe, expect, it } from 'vitest'
import { load } from '../../../src/formats/txt'
import { extractElement } from '../../../src/text/extract'

const render = async (bytes: Uint8Array): Promise<HTMLElement> => {
  const book = await load(bytes)
  expect(book.sections).toHaveLength(1)
  expect(book.toc).toEqual([])
  const into = document.createElement('div')
  document.body.replaceChildren(into)
  await book.sections[0]!.render(into)
  return into
}
const utf8 = (s: string) => new TextEncoder().encode(s)
const paragraphs = (el: HTMLElement) => [...el.querySelectorAll('p')].map((p) => p.innerHTML)

describe('TXT', () => {
  it('makes paragraphs at blank lines and joins the lines of wrapped text', async () => {
    const text = 'This is a long line of a paragraph that an editor has wrapped at some\r\ncolumn, as plain text files often are.\r\n\r\n\r\nThe second paragraph.'
    expect(paragraphs(await render(utf8(text)))).toEqual([
      'This is a long line of a paragraph that an editor has wrapped at some column, as plain text files often are.',
      'The second paragraph.',
    ])
  })

  it('keeps the break after a short line (lists, addresses, headings)', async () => {
    const el = await render(utf8('Shopping\n- eggs\n- milk'))
    expect(paragraphs(el)).toEqual(['Shopping<br>- eggs<br>- milk'])
    expect(extractElement(el).items.map((i) => i.text)).toEqual(['Shopping', '- eggs', '- milk'])
  })

  it('shows markup as text', async () => {
    const el = await render(utf8('<img src=x onerror=alert(1)>'))
    expect(el.querySelector('img')).toBeNull()
    expect(el.textContent).toBe('<img src=x onerror=alert(1)>')
  })

  it('reads UTF-8 with a mark, UTF-16 and the old Windows encoding', async () => {
    expect((await render(utf8('﻿Café'))).textContent).toBe('Café')
    expect((await render(new Uint8Array([0xff, 0xfe, 0x48, 0x00, 0x69, 0x00]))).textContent).toBe('Hi')
    expect((await render(new Uint8Array([0x43, 0x61, 0x66, 0xe9]))).textContent).toBe('Café')
  })

  it('gives an empty file no paragraphs', async () => {
    expect(paragraphs(await render(utf8('  \n\n ')))).toEqual([])
  })
})
