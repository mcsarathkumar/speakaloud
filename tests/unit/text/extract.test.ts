import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { extractPage, extractSelection } from '../../../src/text/extract'
import type { ReaderDoc } from '../../../src/text/extract'
import type { ErrorInfo } from '../../../src/shared/types'

const html = readFileSync(resolve(process.cwd(), 'tests/fixtures/article.html'), 'utf8')
const collapse = (s: string) => s.replace(/\s+/g, ' ').trim()
const joined = (ranges: Range[]) => collapse(ranges.map(String).join(''))
const loadFixture = () => { document.documentElement.innerHTML = html.replace(/^<html[^>]*>|<\/html>\s*$/g, '') }
function ok(r: ReaderDoc | { error: ErrorInfo }): ReaderDoc {
  if ('error' in r) throw new Error('unexpected error: ' + r.error.message)
  return r
}
function select(start: Node, so: number, end: Node, eo: number) {
  const r = document.createRange()
  r.setStart(start, so); r.setEnd(end, eo)
  const sel = document.getSelection()!
  sel.removeAllRanges(); sel.addRange(r)
}

describe('extractPage', () => {
  beforeEach(loadFixture)

  it('returns only the article sentences in order', () => {
    const d = ok(extractPage(document))
    expect(d.title).toBe('Test Article')
    expect(d.items.map((i) => i.text)).toEqual([
      'The Headline',
      'First paragraph is short.',
      'Second one starts here.',
      'It has a bold phrase inside the sentence that continues on.',
      'List item with a button.',
      'Quoted paragraph once.',
      'Third paragraph ends it.',
    ])
    const all = d.items.map((i) => i.text).join(' ')
    for (const bad of ['Home link', 'Sidebar', 'Footer', 'Hidden paragraph', 'code block', 'script', 'Click me']) {
      expect(all).not.toContain(bad)
    }
  })

  it('has plain items, non-decreasing gap-free paragraphs and one range per item', () => {
    const d = ok(extractPage(document))
    expect(d.items.length).toBe(d.ranges.length)
    d.items.forEach((it, i) => {
      expect(it.id).toBe(i)
      expect(Object.keys(it).sort()).toEqual(['id', 'paragraph', 'text'])
    })
    const paras = d.items.map((i) => i.paragraph)
    expect(paras).toEqual([0, 1, 2, 2, 3, 4, 5])
    expect(() => JSON.stringify(d.items)).not.toThrow()
  })

  it('maps each range back to the sentence text, including across <b>', () => {
    const d = ok(extractPage(document))
    d.ranges.forEach((r, i) => expect(joined(r)).toBe(d.items[i].text))
    expect(joined(d.ranges[3])).toContain('bold phrase')
  })

  it('does not read nested blocks twice', () => {
    const d = ok(extractPage(document))
    expect(d.items.filter((i) => i.text.includes('Quoted paragraph')).length).toBe(1)
  })

  it('returns no-text for a nav-only page', () => {
    document.documentElement.innerHTML = '<head></head><body><nav><p>Menu</p></nav></body>'
    const r = extractPage(document)
    expect(r).toMatchObject({ error: { kind: 'no-text' } })
  })

  it('falls back to body when there is no article or main', () => {
    document.documentElement.innerHTML = '<head></head><body><p>Just a body paragraph.</p></body>'
    expect(ok(extractPage(document)).items[0].text).toBe('Just a body paragraph.')
  })
})

describe('extractPage br and div handling', () => {
  const load = (body: string) => { document.documentElement.innerHTML = '<head></head><body>' + body + '</body>' }
  const texts = (d: ReaderDoc) => d.items.map((i) => i.text)
  const rangesMatch = (d: ReaderDoc) => d.ranges.forEach((r, i) => expect(joined(r)).toBe(d.items[i].text))

  it('treats <br> as a break, never joining words across it', () => {
    load('<p>Hello<br>world. Second<br>line here.</p>')
    const d = ok(extractPage(document))
    expect(texts(d)).toEqual(['Hello', 'world.', 'Second', 'line here.'])
    expect(texts(d).join('|')).not.toMatch(/Helloworld|Secondline/)
    rangesMatch(d)
  })

  it('splits <br> separated lines into separate sentences', () => {
    load('<p>Line one.<br>Line two.</p>')
    const d = ok(extractPage(document))
    expect(texts(d)).toEqual(['Line one.', 'Line two.'])
    rangesMatch(d)
  })

  it('makes no empty items for consecutive or edge <br>', () => {
    load('<p><br>A one.<br><br>B two.<br></p><p><br><br></p>')
    const d = ok(extractPage(document))
    expect(texts(d)).toEqual(['A one.', 'B two.'])
    expect(d.items.every((i) => i.text.length > 0)).toBe(true)
    rangesMatch(d)
  })

  it('reads bare div text', () => {
    load('<div>Bare div text.</div><p>P.</p>')
    expect(texts(ok(extractPage(document)))).toEqual(['Bare div text.', 'P.'])
    load('<div>Only a div.</div>')
    expect(texts(ok(extractPage(document)))).toEqual(['Only a div.'])
  })

  it('reads <div><p> once', () => {
    load('<div><p>Inner.</p></div>')
    expect(texts(ok(extractPage(document)))).toEqual(['Inner.'])
  })

  it('reads a div own text around a nested p, in order with ascending paragraph', () => {
    load('<div>Lead text. <p>Para.</p> Tail text.</div>')
    const d = ok(extractPage(document))
    expect(texts(d)).toEqual(['Lead text.', 'Para.', 'Tail text.'])
    expect(d.items.map((i) => i.paragraph)).toEqual([0, 1, 2])
    rangesMatch(d)
  })

  it('reads nested divs once', () => {
    load('<div><div>Deep.</div></div>')
    expect(texts(ok(extractPage(document)))).toEqual(['Deep.'])
  })

  it('still skips nav and is no-text for a nav-only div page', () => {
    load('<div><nav>Menu</nav></div>')
    expect(extractPage(document)).toMatchObject({ error: { kind: 'no-text' } })
  })
})

describe('extractSelection', () => {
  beforeEach(loadFixture)

  it('yields exactly the selected half sentence', () => {
    const p = document.querySelectorAll('article p')[1] // Second one starts here. ...
    const t = p.firstChild as Text
    select(t, 0, t, 'Second one'.length)
    const d = ok(extractSelection(document))
    expect(d.items.map((i) => i.text)).toEqual(['Second one'])
    expect(joined(d.ranges[0])).toBe('Second one')
  })

  it('clips a selection that starts inside <b> and ends in the next text node', () => {
    const p = document.querySelectorAll('article p')[1]
    const b = p.querySelector('b')!.firstChild as Text
    const after = b.parentNode!.nextSibling as Text
    select(b, 5, after, ' inside'.length)
    const d = ok(extractSelection(document))
    expect(d.items.map((i) => i.text)).toEqual(['phrase inside'])
  })

  it('returns items for each paragraph with increasing paragraph', () => {
    const ps = document.querySelectorAll('article p')
    select(ps[0].firstChild!, 6, ps[1].firstChild!, 'Second one starts here.'.length)
    const d = ok(extractSelection(document))
    expect(d.items.map((i) => i.text)).toEqual(['paragraph is short.', 'Second one starts here.'])
    expect(d.items.map((i) => i.paragraph)).toEqual([0, 1])
    d.ranges.forEach((r, i) => expect(joined(r)).toBe(d.items[i].text))
  })

  it('returns no-text for collapsed or missing selection', () => {
    const t = document.querySelector('article p')!.firstChild!
    select(t, 3, t, 3)
    expect(extractSelection(document)).toMatchObject({ error: { kind: 'no-text' } })
    document.getSelection()!.removeAllRanges()
    expect(extractSelection(document)).toMatchObject({ error: { kind: 'no-text' } })
  })
})
