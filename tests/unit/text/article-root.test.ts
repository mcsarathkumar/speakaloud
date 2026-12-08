import { Readability } from '@mozilla/readability'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { articleElements } from '../../../src/text/article-root'
import { extractPage, extractSelection, type ReaderDoc } from '../../../src/text/extract'
import type { ErrorInfo } from '../../../src/shared/types'

const load = (body: string) => { document.documentElement.innerHTML = '<head><title>The Long Walk</title></head><body>' + body + '</body>' }
function ok(r: ReaderDoc | { error: ErrorInfo }): ReaderDoc {
  if ('error' in r) throw new Error('unexpected error: ' + r.error.message)
  return r
}
const joined = (d: ReaderDoc) => d.items.map((i) => i.text).join(' ')

const sentence = (n: number) =>
  `Paragraph ${n} says that the walkers went on, over the hill, past the river, and into the quiet town before dark.`
const paragraphs = (tag: string) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<${tag}>${sentence(n)}</${tag}>`).join('')
const RAIL = '<div class="col-b"><div>Related stories</div>' +
  '<div><a href="/a">Ten gardens to see</a></div><div><a href="/b">A cheap train ticket</a></div>' +
  '<div>Get our newsletter</div><div><a href="/c">Sign up today</a></div></div>'
const page = (column: string, head = '<div><h1>The Long Walk</h1></div>') =>
  `<div>${head}<div class="cols"><div class="col-a">${column}</div>${RAIL}</div></div>`

afterEach(() => { vi.restoreAllMocks(); document.getSelection()?.removeAllRanges() })

describe('extractPage with the Readability article', () => {
  it.each(['p', 'div'])('reads the article column of <%s> paragraphs and the h1, not the related column', (tag) => {
    load(page(paragraphs(tag)))
    const d = ok(extractPage(document))
    expect(d.items[0]!.text).toBe('The Long Walk')
    expect(joined(d)).toContain('Paragraph 1 says')
    expect(joined(d)).toContain('Paragraph 8 says')
    expect(joined(d)).not.toMatch(/Related stories|gardens|train ticket|newsletter|Sign up/)
  })

  it('reads inline markup and <br>-separated lines of the article', () => {
    load(page(paragraphs('p') + `<div>A <b>bold</b> line of the story, with commas, and more.<br><br>${sentence(9)}</div>`))
    const t = joined(ok(extractPage(document)))
    expect(t).toContain('A bold line of the story')
    expect(t).toContain('Paragraph 9 says')
    expect(t).not.toContain('newsletter')
  })

  it('leaves the live page untouched and points ranges into it', () => {
    load(page(paragraphs('div')))
    const before = document.documentElement.outerHTML
    const nodes = document.body.querySelectorAll('*')
    const d = ok(extractPage(document))
    expect(document.documentElement.outerHTML).toBe(before)
    expect([...document.body.querySelectorAll('*')]).toEqual([...nodes])
    d.ranges.forEach((ranges, i) => {
      ranges.forEach((r) => expect(document.body.contains(r.startContainer)).toBe(true))
      expect(ranges.map(String).join('').replace(/\s+/g, ' ').trim()).toBe(d.items[i]!.text)
    })
  })

  it('does not change a short two-paragraph page', () => {
    load('<p>First short one.</p><p>Second short one.</p>')
    expect(ok(extractPage(document)).items.map((i) => i.text)).toEqual(['First short one.', 'Second short one.'])
  })

  it('ignores Readability when it would keep less than half of the text', () => {
    load(page(paragraphs('p')))
    const first = document.querySelector('.col-a p')!
    vi.spyOn(Readability.prototype, 'parse').mockImplementation(function () {
      const content = document.createElement('div')
      const marker = document.createElement('data')
      marker.setAttribute('data-os-i', '2') // "The Long Walk" is 0; the first paragraph is 1, the second 2
      content.append(marker)
      return { content } as unknown as ReturnType<Readability['parse']>
    })
    expect([...articleElements(document)!]).toEqual([first.nextElementSibling])
    const t = joined(ok(extractPage(document)))
    expect(t).toContain('Paragraph 1 says')
    expect(t).toContain('newsletter')
  })

  it('falls back to the heuristics when Readability finds nothing or throws', () => {
    load(page(paragraphs('p')))
    const parse = vi.spyOn(Readability.prototype, 'parse').mockReturnValue(null)
    expect(articleElements(document)).toBeNull()
    expect(joined(ok(extractPage(document)))).toContain('newsletter')
    parse.mockImplementation(() => { throw new TypeError('This document requires TrustedHTML') })
    expect(articleElements(document)).toBeNull()
    expect(joined(ok(extractPage(document)))).toContain('newsletter')
  })

  it('is not used for a selection or with skipClutter: false', () => {
    load(page(paragraphs('p')))
    const parse = vi.spyOn(Readability.prototype, 'parse')
    expect(joined(ok(extractPage(document, { skipClutter: false })))).toContain('newsletter')
    const range = document.createRange()
    range.selectNodeContents(document.body)
    document.getSelection()!.addRange(range)
    expect(joined(ok(extractSelection(document)))).toContain('newsletter')
    expect(parse).not.toHaveBeenCalled()
  })
})

describe('articleElements', () => {
  it('gives live elements, also after Readability retries on a short article', () => {
    load('<div><div>One short line, with a comma, here.</div><div>Another short line, also with commas, there.</div></div>')
    const set = articleElements(document)!
    expect(set.size).toBeGreaterThan(0)
    for (const el of set) expect(el.ownerDocument === document && el.isConnected).toBe(true)
    expect(set.has(document.querySelector('div div')!)).toBe(true)
  })

  it('is null for a page without text', () => {
    load('<div></div>')
    expect(articleElements(document)).toBeNull()
  })

  it('is not influenced by our own speakaloud-* elements', () => {
    load(page(paragraphs('p')) + `<speakaloud-bar><div>${paragraphs('p')}${paragraphs('p')}${paragraphs('p')}</div></speakaloud-bar>`)
    const set = articleElements(document)!
    expect(set.has(document.querySelector('.col-a p')!)).toBe(true)
    expect([...set].some((el) => el.closest('speakaloud-bar'))).toBe(false)
  })
})

describe('a title outside the article root', () => {
  const read = (body: string, opts = {}) => {
    load(body)
    return ok(extractPage(document, opts)).items.map((i) => i.text)
  }

  it.each(['article', 'main'])('is read first when it precedes the <%s>', (tag) => {
    const body = `<header><h1>The Long Walk</h1></header><${tag}><p>Body sentence.</p></${tag}>`
    expect(read(body)).toEqual(['The Long Walk', 'Body sentence.'])
    expect(read(body, { skipClutter: false })).toEqual(['The Long Walk', 'Body sentence.'])
    const d = ok(extractPage(document))
    expect(d.blocks[0]).toBe(document.querySelector('h1'))
    expect(d.items.map((i) => i.paragraph)).toEqual([0, 1])
  })

  it('only the first h1 of the page', () => {
    expect(read('<h1>One</h1><h1>Two</h1><article><p>Body.</p></article>')).toEqual(['One', 'Body.'])
  })

  it.each(['<nav><h1>Site</h1></nav>', '<div role="banner"><h1>Site</h1></div>', '<div hidden><h1>Site</h1></div>', '<h1 aria-hidden="true">Site</h1>'])(
    'not from skipped page furniture: %s', (head) => {
      expect(read(`${head}<article><p>Body.</p></article>`)).toEqual(['Body.'])
    })
})

describe('which element is read', () => {
  const read = (body: string) => { load(body); return joined(ok(extractPage(document))) }
  const post = (n: number) => `<article><h2>Post ${n}</h2><p>${sentence(n)}</p></article>`
  const listing = [1, 2, 3, 4].map(post).join('')

  it.each([
    ['in <main>', `<main>${listing}</main>`],
    ['in <div role="main">', `<div role="main">${listing}</div>`],
    ['in the body', `<div>${listing}</div>`],
  ])('a listing page with several articles %s reads them all', (_name, body) => {
    const t = read(body)
    for (const n of [1, 2, 3, 4]) expect(t).toContain(`Paragraph ${n} says`)
  })

  const teaser = '<article><h3>Also today</h3><p>A short teaser.</p></article>'

  it.each([
    ['a <main> of paragraphs', `${teaser}<main>${paragraphs('p')}</main>`],
    ['another article', `${teaser}<article>${paragraphs('p')}</article>`],
  ])('a related teaser article before %s does not hide it', (_name, body) => {
    const t = read(body)
    expect(t).toContain('Paragraph 1 says')
    expect(t).toContain('Paragraph 8 says')
  })

  it('a single article with nested comment articles is the root, nested ones and all', () => {
    const comments = '<article><p>First comment.</p></article><article><p>Second comment.</p></article>'
    const t = read(`<main><div>Outside the article.</div><article><p>Story text.</p>${comments}</article></main>`)
    expect(t).toBe('Story text. First comment. Second comment.')
  })

  it('a single article is the root also around a <main>, and beside an empty one', () => {
    expect(read('<div>Outside.</div><article><p>Lead.</p><main><p>Body.</p></main></article>')).toBe('Lead. Body.')
    expect(read('<main></main><article><p>Story text.</p></article>')).toBe('Story text.')
  })
})
