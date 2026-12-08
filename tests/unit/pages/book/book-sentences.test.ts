import { describe, expect, it } from 'vitest'
import { BookSentences } from '../../../../src/pages/book/sentences'

describe('BookSentences', () => {
  it('reads every cell and adds no span between the cells of a table or the items of a list', () => {
    const section = document.createElement('section')
    section.innerHTML = '<table><thead>\n<tr>\n<th>Name</th>\n<th>Value</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>alpha</td>\n<td>one</td>\n</tr>\n</tbody></table>\n<ul>\n<li>first</li>\n<li>second</li>\n</ul>\n<p><b>Two</b> <i>words</i>.</p><dl><dt>Term</dt><dd>Meaning</dd></dl>'
    document.body.replaceChildren(section)
    const sentences = new BookSentences()
    sentences.add(section, 1)
    // Header cells and definition terms are read too.
    expect(sentences.items.map((i) => i.text)).toEqual(['Name', 'Value', 'alpha', 'one', 'first', 'second', 'Two words.', 'Term', 'Meaning'])
    expect(section.querySelectorAll('table > span, thead > span, tbody > span, tr > span, ul > span, ol > span')).toHaveLength(0)
    expect(section.querySelector('p')!.textContent).toBe('Two words.')
    expect(section.querySelectorAll('p .os-s')).toHaveLength(4) // the space between two formatted words stays marked
  })
})
