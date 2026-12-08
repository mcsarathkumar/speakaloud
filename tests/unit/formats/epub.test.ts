import { describe, expect, it } from 'vitest'
import { readPackage } from '../../../src/formats/epub/package'
import { renderChapter } from '../../../src/formats/common/safe-html'
import { openZip } from '../../../src/formats/common/zip'
import { extractElement } from '../../../src/text/extract'
import { epub, xhtml, zip } from '../../support/epub-fixture'

const bytes = (b: Buffer): Uint8Array => new Uint8Array(b)

describe('openZip', () => {
  it('reads stored and deflated entries', async () => {
    const z = openZip(bytes(zip({ mimetype: 'application/epub+zip', 'a/b.txt': 'hello '.repeat(100) })))
    expect(await z.text('mimetype')).toBe('application/epub+zip')
    expect(await z.text('a/b.txt')).toBe('hello '.repeat(100))
    expect(z.has('missing')).toBe(false)
    await expect(z.read('missing')).rejects.toThrow()
  })

  it('finds a book zipped together with its folder', async () => {
    const z = openZip(bytes(zip({ 'My Book.epub/mimetype': 'application/epub+zip', 'My Book.epub/META-INF/container.xml': '<c/>' })))
    expect(await z.text('META-INF/container.xml')).toBe('<c/>')
    expect(z.has('mimetype')).toBe(true)
  })

  it('refuses what is not a zip', () => {
    expect(() => openZip(new Uint8Array(100))).toThrow()
  })
})

describe('readPackage', () => {
  it('gives the title, the chapters in reading order and the contents', async () => {
    for (const ncx of [false, true]) {
      const p = await readPackage(openZip(bytes(epub({ chapters: 2, ncx }))))
      expect(p.title).toBe('The Test Book')
      expect(p.chapters).toEqual(['OPS/text/ch 1.xhtml', 'OPS/text/ch 2.xhtml'])
      expect(p.toc).toEqual([
        { label: 'Chapter 1', section: 0, anchor: null, depth: 0 },
        { label: 'Part two', section: 0, anchor: 'part', depth: 1 },
        { label: 'Chapter 2', section: 1, anchor: null, depth: 0 },
        { label: 'Part two', section: 1, anchor: 'part', depth: 1 },
      ])
    }
  })

  it('says so when the book is encrypted, but not for obfuscated fonts alone', async () => {
    const enc = (uri: string) =>
      `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:e="http://www.w3.org/2001/04/xmlenc#"><e:EncryptedData><e:CipherData><e:CipherReference URI="${uri}"/></e:CipherData></e:EncryptedData></encryption>`
    await expect(readPackage(openZip(bytes(epub({ extra: { 'META-INF/encryption.xml': enc('OPS/text/ch%201.xhtml') } }))))).rejects.toThrow(/DRM/)
    await expect(readPackage(openZip(bytes(epub({ extra: { 'META-INF/encryption.xml': enc('OPS/fonts/a.otf') } }))))).resolves.toBeTruthy()
  })
})

const render = (body: string, path = 'OPS/text/ch1.xhtml'): HTMLElement => {
  const into = document.createElement('div')
  document.body.replaceChildren(into)
  renderChapter(xhtml(body), into, { path, chapters: ['OPS/text/ch1.xhtml', 'OPS/text/ch2.xhtml'], image: (img, file) => { img.dataset.file = file } })
  return into
}

describe('renderChapter: a book is untrusted', () => {
  const hostile = `
    <script>window.pwned = 1</script><style>body { background: url(https://evil.example/x) }</style>
    <link rel="stylesheet" href="https://evil.example/x.css"/>
    <p onclick="alert(1)" style="background:url(https://evil.example/y)" class="rd-header" id="rd-thumbs">Hello</p>
    <img src="https://evil.example/pixel.png" onerror="alert(1)" alt="x"/><img src="data:image/png;base64,AAAA" alt="y"/>
    <iframe src="https://evil.example/"></iframe><object data="https://evil.example/"></object>
    <form action="https://evil.example/"><input name="a"/><button>b</button></form>
    <a href="javascript:alert(1)">js</a><a href="https://evil.example/">web</a>
    <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><script>1</script><image xlink:href="https://evil.example/s.png"/></svg>
    <video src="https://evil.example/v"></video><marquee><b>kept text</b></marquee>`

  it('keeps the text and drops everything that could run or reach out', () => {
    const out = render(hostile)
    expect(out.textContent).toContain('Hello')
    expect(out.textContent).toContain('kept text')
    expect(out.querySelector('script, style, link, iframe, object, form, input, button, svg, video, marquee')).toBeNull()
    for (const el of out.querySelectorAll('*')) {
      for (const name of el.getAttributeNames()) expect(['onclick', 'onerror', 'style', 'class', 'id', 'src', 'href', 'srcset']).not.toContain(name)
    }
    expect(out.innerHTML).not.toContain('evil.example')
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined()
  })

  it('takes images from the zip only (also a cover inside svg)', () => {
    const out = render('<img src="../images/a.png" alt="A"/><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="../images/cover.jpg"/></svg>')
    expect([...out.querySelectorAll('img')].map((i) => i.dataset.file)).toEqual(['OPS/images/a.png', 'OPS/images/cover.jpg'])
  })

  it('keeps links inside the book as chapter and anchor, never as an address', () => {
    const out = render('<a href="ch2.xhtml#x">next</a><a href="#here">here</a><p id="here">t</p>')
    const links = [...out.querySelectorAll('a')].map((a) => [a.dataset.chapter, a.dataset.target, a.getAttribute('href')])
    expect(links).toEqual([['1', 'x', '#'], ['0', 'here', '#']])
    expect(out.querySelector('p')!.dataset.anchor).toBe('here')
  })

  it('keeps an anchor that is not a link as plain text, so its sentence can be clicked', () => {
    const out = render('<h1><a id="top">Title</a></h1><a href="https://evil.example/">web</a>')
    expect(out.querySelector('a')).toBeNull()
    expect(out.querySelector('span')!.dataset.anchor).toBe('top')
    expect(out.textContent).toContain('web')
  })

  it('survives XHTML that is not well formed', () => {
    const into = document.createElement('div')
    renderChapter('<html><body><p>one<br>two &nbsp; three</body></html>', into, { path: 'a.html', chapters: [], image: () => {} })
    expect(into.textContent).toContain('two')
  })
})

describe('extractElement', () => {
  it('reads chapter titles, and leaves out footnote markers and footnotes', () => {
    const out = render('<header><h1>The title</h1></header><p>A note<sup><a epub:type="noteref" href="#n">1</a></sup> stands here. And more.</p><aside epub:type="footnote" id="n"><p>Footnote text.</p></aside><aside><p>A sidebar.</p></aside>')
    expect(extractElement(out).items.map((i) => i.text)).toEqual(['The title', 'A note stands here.', 'And more.', 'A sidebar.'])
  })
})
