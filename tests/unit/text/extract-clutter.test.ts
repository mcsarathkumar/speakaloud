import { describe, expect, it } from 'vitest'
import { extractPage, extractSelection, type ExtractOptions, type ReaderDoc } from '../../../src/text/extract'
import { referenceSectionElements } from '../../../src/text/skip-rules'
import type { ErrorInfo } from '../../../src/shared/types'

const load = (body: string) => { document.documentElement.innerHTML = '<head></head><body>' + body + '</body>' }
function ok(r: ReaderDoc | { error: ErrorInfo }): ReaderDoc {
  if ('error' in r) throw new Error('unexpected error: ' + r.error.message)
  return r
}
const page = (body: string, opts?: ExtractOptions) => { load(body); return ok(extractPage(document, opts)) }
const texts = (d: ReaderDoc) => d.items.map((i) => i.text)
const read = (body: string, opts?: ExtractOptions) => texts(page(body, opts))
function selectAll(opts?: ExtractOptions) {
  const range = document.createRange()
  range.selectNodeContents(document.body)
  const sel = document.getSelection()!
  sel.removeAllRanges(); sel.addRange(range)
  return texts(ok(extractSelection(document, opts)))
}

const CITED = '<p>Daily since 1889.<sup class="reference"><a href="#cite_note-1">[1]</a></sup><sup><a href="#cite-2">[2]</a></sup> It is a record.</p>'
const INFOBOX = '<table class="infobox"><tbody><tr><td>Founded 1878.</td></tr></tbody></table>'
const REFS = '<h2>References</h2><ol><li>Ref A.</li></ol><h2>Legacy</h2><p>Kept.</p>'

describe('citations', () => {
  it('are not read and do not break sentences', () => {
    expect(read(CITED)).toEqual(['Daily since 1889.', 'It is a record.'])
  })

  it.each([
    '<sup><a href="#fn1">a, b–c</a></sup>',
    '<sup class="reference">[note 1]</sup>',
    '<sup class="noprint">[citation needed]</sup>',
    '<a role="doc-noteref" href="#n1">1</a>',
  ])('skips %s', (marker) => {
    expect(read(`<p>A fact${marker} here.</p>`)).toEqual(['A fact here.'])
  })

  it('reads a sup without an in-page link, and a long linked one', () => {
    expect(read('<p>exp(5 x<sup>2</sup>) grows.</p>')).toEqual(['exp(5 x2) grows.'])
    expect(read('<p>See<sup><a href="#a">a rather long superscript</a></sup>.</p>')).toEqual(['Seea rather long superscript.'])
    expect(read('<p>Power x<sup><a href="https://example.com/">2</a></sup>.</p>')).toEqual(['Power x2.'])
  })
})

describe('skipped and hidden inline elements', () => {
  it('give one sentence with several ranges', () => {
    const d = page('<p>As of March 2018<sup style="display:none">x</sup>, it is published.</p>')
    expect(texts(d)).toEqual(['As of March 2018, it is published.'])
    expect(d.items[0]!.paragraph).toBe(0)
    expect(d.ranges[0]).toHaveLength(2)
    expect(d.ranges[0]!.map(String).join('')).toBe(d.items[0]!.text)
  })

  it('give each sentence only the ranges it spans, across inline markup', () => {
    const d = page('<p>One <b>bold<span hidden>no</span> word</b> here. Two follows.</p>')
    expect(texts(d)).toEqual(['One bold word here.', 'Two follows.'])
    expect(d.ranges.map((r) => r.length)).toEqual([2, 1])
    d.ranges.forEach((r, i) => expect(r.map(String).join('')).toBe(d.items[i]!.text))
  })

  it('a skipped block element or <br> still ends the sentence', () => {
    expect(read('<div>Lead text <div hidden>no</div> tail text</div>')).toEqual(['Lead text', 'tail text'])
    expect(read('<div>Lead text <table class="infobox"><tbody><tr><td>no</td></tr></tbody></table> tail text</div>')).toEqual(['Lead text', 'tail text'])
    expect(read('<p>Lead text<br>tail text</p>')).toEqual(['Lead text', 'tail text'])
  })

  it('an inline stylesheet inside a paragraph does not split it', () => {
    expect(read('<p>Styled <style>.a{}</style>sentence.</p>')).toEqual(['Styled sentence.'])
  })
})

describe('our own on-page hosts (openspeech-*)', () => {
  it.each([undefined, { skipClutter: false }])('are never read and never split a sentence (%j)', (opts) => {
    const body = '<openspeech-bar><p>Listen to this.</p></openspeech-bar><p>Before <openspeech-x>no</openspeech-x>after.</p>'
    expect(read(body, opts)).toEqual(['Before after.'])
    expect(selectAll(opts)).toEqual(['Before after.'])
  })
})

describe('clutter', () => {
  it('drops the edit link of a heading', () => {
    expect(read('<h2>History<span class="mw-editsection">[edit]</span></h2>')).toEqual(['History'])
  })

  it.each([
    INFOBOX,
    '<figure><figcaption>A caption.</figcaption></figure>',
    '<div class="hatnote">For other uses, see elsewhere.</div>',
    '<div class="sidebar">Series.</div>',
    '<table class="wikitable"><tbody><tr><td>Cell.</td></tr></tbody></table>',
    '<div class="navbox">Nav.</div>',
    '<div class="ambox">Needs work.</div>',
    '<div id="siteSub">From the encyclopedia.</div>',
    '<div id="catlinks">Categories.</div>',
    '<div class="noprint">Screen only.</div>',
    '<div class="reflist">Smith 2001.</div>',
    '<ol class="references"><li>Jones 2002.</li></ol>',
    '<section role="doc-bibliography"><p>Book.</p></section>',
    '<div class="thumbcaption">Thumb.</div>',
    '<table><caption>Table title.</caption></table>',
    '<table><tbody><tr><th>Year</th><td>1878.</td></tr></tbody></table>',
  ])('drops %s', (clutter) => {
    expect(read(`<p>Body text.</p>${clutter}`)).toEqual(['Body text.'])
  })

  it('reads a layout table that has only td', () => {
    expect(read('<table><tbody><tr><td>Layout cell.</td></tr></tbody></table>')).toEqual(['Layout cell.'])
  })

  it('reads a layout table that wraps a data table, but not the data table', () => {
    const data = '<table><thead><tr><th>Year</th></tr></thead><tbody><tr><td>1878.</td></tr></tbody></table>'
    expect(read(`<table><tbody><tr><td><p>Body text.</p>${data}</td></tr></tbody></table>`)).toEqual(['Body text.'])
  })
})

describe('reference sections', () => {
  it('are skipped up to the next heading of the same level', () => {
    expect(read(REFS)).toEqual(['Legacy', 'Kept.'])
  })

  it.each(['Notes', 'FOOTNOTES', 'Citations', 'Bibliography', 'Further  reading', 'External links', 'See also'])('knows %s', (name) => {
    expect(read(`<p>Body.</p><h2>${name}</h2><p>Gone.</p>`)).toEqual(['Body.'])
  })

  it('include lower-level subsections and handle div.mw-heading wrappers with edit links', () => {
    const body = '<div class="mw-heading"><h2>References<span class="mw-editsection">[edit]</span></h2></div>' +
      '<div class="mw-heading"><h3>Books</h3></div><ul><li>Ref A.</li></ul>' +
      '<div class="mw-heading"><h2>Legacy</h2></div><p>Kept.</p>'
    expect(read(body)).toEqual(['Legacy', 'Kept.'])
  })

  it('end at a higher-level heading, also one inside a following section', () => {
    expect(read('<h3>Notes</h3><p>Gone.</p><h2>Next</h2><p>Kept.</p>')).toEqual(['Next', 'Kept.'])
    expect(read('<h2>Notes</h2><p>Gone.</p><section><h2>Next</h2><p>Kept.</p></section>')).toEqual(['Next', 'Kept.'])
  })

  it('stay inside the container of the heading', () => {
    expect(read('<div><h3>See also</h3><p>Gone.</p></div><p>Kept.</p>')).toEqual(['Kept.'])
  })

  it('need the whole heading to match', () => {
    expect(read('<h2>Notes on a scandal</h2><p>Kept.</p>')).toEqual(['Notes on a scandal', 'Kept.'])
  })

  it('include bare text and <br>-separated references', () => {
    const body = '<div><h2>References</h2>[1] Smith, A.<br><i>Title</i>, 2001.<h2>Next</h2><p>Kept.</p></div>'
    expect(read(body)).toEqual(['Next', 'Kept.'])
    expect(read('<div>Lead.<h2>Notes</h2>Gone.</div><p>Kept.</p>')).toEqual(['Lead.', 'Kept.'])
  })

  it('are never started by an h1', () => {
    expect(read('<article><h1>Notes</h1><p>Body.</p></article>')).toEqual(['Notes', 'Body.'])
  })

  it.each([
    '<h2 hidden>Notes</h2>',
    '<h2 style="display:none">Notes</h2>',
    '<div class="mw-heading" hidden><h2>Notes</h2></div>',
  ])('are never started by a hidden heading: %s', (heading) => {
    expect(read(`${heading}<p>Kept.</p>`)).toEqual(['Kept.'])
  })

  it('referenceSectionElements lists the heading and what follows it', () => {
    load(REFS)
    expect([...referenceSectionElements(document.body)].map((e) => e.localName)).toEqual(['h2', 'ol'])
  })
})

describe('options and selection mode', () => {
  const ALL = CITED + INFOBOX + REFS

  it('skipClutter: false reads the citation, infobox and references', () => {
    const t = read(ALL, { skipClutter: false }).join('').replace(/\s/g, '') // the segmenter splits inside ".[1]"
    for (const s of ['[1]', '[2]', 'Founded1878.', 'References', 'RefA.']) expect(t).toContain(s)
  })

  it('skipClutter: false keeps the base rules', () => {
    expect(read('<nav><p>Menu.</p></nav><p hidden>No.</p><p>Yes.</p>', { skipClutter: false })).toEqual(['Yes.'])
  })

  it('selection mode reads an infobox cell and references, but no citation marker or edit link', () => {
    load(CITED + INFOBOX + REFS + '<h2>History<span class="mw-editsection">[edit]</span></h2>')
    expect(selectAll()).toEqual(['Daily since 1889.', 'It is a record.', 'Founded 1878.', 'References', 'Ref A.', 'Legacy', 'Kept.', 'History'])
    expect(selectAll({ skipClutter: false }).join(' ')).toContain('[edit]')
  })
})

describe('blocks', () => {
  it('gives the innermost block of each item', () => {
    const d = page('<h2>Head.</h2><div><p>One. Two.</p></div>')
    expect(d.blocks.map((b) => b.localName)).toEqual(['h2', 'p', 'p'])
    expect(d.blocks[1]).toBe(document.querySelector('p'))
  })
})

describe('a standfirst outside the article body', () => {
  const para = (n: number) => `<p>Paragraph ${n} says something long enough to count as real article text, with commas, clauses and a full stop.</p>`
  const PAGE = '<main><article><div class="sp-hd"><div class="sp-cn js-ad-section"><h1>Headline of the story</h1>' +
    '<h2 class="sp-descp">The dispute is before the Supreme Court. Hearings resume in January.</h2>' +
    '<div id="TxSS_selct"><div class="body">' + [1, 2, 3, 4, 5, 6].map(para).join('') + '</div></div></div></div></article></main>'

  it('is read between the title and the body', () => {
    const t = read(PAGE)
    expect(t[0]).toBe('Headline of the story')
    expect(t.slice(1, 3)).toEqual(['The dispute is before the Supreme Court.', 'Hearings resume in January.'])
    expect(t[3]).toMatch(/^Paragraph 1/)
  })

  it('does not bring in a heading from below the body', () => {
    const t = read(PAGE.replace('</article>', '</article><h2>Trending News</h2>'))
    expect(t).not.toContain('Trending News')
  })
})
