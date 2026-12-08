import { describe, expect, it } from 'vitest'
import { load } from '../../../src/formats/markdown'
import { extractElement } from '../../../src/text/extract'

const open = async (md: string) => {
  const book = await load(new TextEncoder().encode(md))
  const sections: HTMLElement[] = []
  document.body.replaceChildren()
  for (const s of book.sections) {
    const into = document.createElement('div')
    document.body.append(into)
    await s.render(into)
    sections.push(into)
  }
  return { book, sections }
}

const DOC = `---
tags: [private]
---
# The guide

Intro with **bold** and *wrapped
over two lines*.

## Install

\`\`\`sh
rm -rf /
\`\`\`

- one
- two

## Use

Back to [install](#install).

### Detail

More.
`

describe('Markdown', () => {
  it('splits at the repeated top heading and builds the contents from the headings', async () => {
    const { book, sections } = await open(DOC)
    expect(sections.map((s) => s.querySelector('h1, h2')!.textContent)).toEqual(['The guide', 'Install', 'Use'])
    expect(book.toc.map((t) => [t.label, t.section, t.depth])).toEqual([['The guide', 0, 0], ['Install', 1, 1], ['Use', 2, 1], ['Detail', 2, 2]])
    expect(sections[1]!.querySelector(`[data-anchor="${book.toc[1]!.anchor}"]`)!.textContent).toBe('Install')
  })

  it('leaves out the front matter and does not read code blocks', async () => {
    const { sections } = await open(DOC)
    const read = sections.flatMap((s) => extractElement(s).items.map((i) => i.text))
    expect(read).toContain('Intro with bold and wrapped over two lines.')
    expect(read.join(' ')).not.toMatch(/private|rm -rf/)
    expect(sections[1]!.querySelector('pre')!.textContent).toContain('rm -rf')
  })

  it('points a link to a heading at the section it is in', async () => {
    const { sections } = await open(DOC)
    const link = sections[2]!.querySelector<HTMLElement>('a')!
    expect([link.dataset.chapter, link.dataset.target]).toEqual(['1', 'install'])
  })

  it('stays inert: no scripts, handlers or addresses outside the file', async () => {
    const { sections } = await open('<script>window.pwned = 1</script>\n\n<img src="https://evil.example/p.png" onerror="x()">\n\n![remote](https://evil.example/r.png) ![beside](cat.png) [web](https://evil.example/) <iframe src="https://evil.example"></iframe>')
    const all = sections.map((s) => s.innerHTML).join('')
    expect(all).not.toMatch(/evil\.example|onerror|<script|<iframe/)
    expect(all).toContain('beside') // a picture kept beside the file is not available: its description is
  })

  it('shows a one-paragraph file, and a file with no headings has no contents', async () => {
    const { book, sections } = await open('Just one line.')
    expect(sections[0]!.textContent!.trim()).toBe('Just one line.')
    expect(book.toc).toEqual([])
  })
})
