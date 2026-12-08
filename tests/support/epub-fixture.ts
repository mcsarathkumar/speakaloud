// A small EPUB built in code, for the unit and browser tests (no binary fixtures in the repository).
import { deflateRawSync } from 'node:zlib'

/** A zip of `files`; `store` names are kept uncompressed (as an EPUB's mimetype is). */
export function zip(files: Record<string, string | Uint8Array>, store: readonly string[] = ['mimetype']): Buffer {
  const locals: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content)
    const method = store.includes(name) ? 0 : 8
    const data = method ? deflateRawSync(raw) : raw
    const file = Buffer.from(name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(file.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(method, 10)
    entry.writeUInt32LE(data.length, 20)
    entry.writeUInt32LE(raw.length, 24)
    entry.writeUInt16LE(file.length, 28)
    entry.writeUInt32LE(offset, 42)
    locals.push(local, file, data)
    central.push(entry, file)
    offset += 30 + file.length + data.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(central.length / 2, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

export const xhtml = (body: string): string =>
  `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>t</title></head><body>${body}</body></html>`

const sentences = (chapter: number, from: number, to: number): string =>
  Array.from({ length: to - from }, (_, i) => `Chapter ${chapter} sentence ${from + i} walks along the quiet river past the old mills.`).join(' ')

/** One 1x1 red PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')

export interface BookOptions {
  /** Chapters of long paragraphs, so the book is taller than the window. */
  chapters?: number
  /** A contents file in the old NCX form instead of an EPUB 3 nav. */
  ncx?: boolean
  extra?: Record<string, string>
}

export function epub({ chapters = 3, ncx = false, extra = {} }: BookOptions = {}): Buffer {
  const n = Array.from({ length: chapters }, (_, i) => i + 1)
  const files: Record<string, string | Uint8Array> = {
    mimetype: 'application/epub+zip',
    'META-INF/container.xml':
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'OPS/book.opf': `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>The Test Book</dc:title></metadata><manifest>${n
      .map((i) => `<item id="c${i}" href="text/ch%20${i}.xhtml" media-type="application/xhtml+xml"/>`)
      .join('')}<item id="img" href="images/dot.png" media-type="image/png"/>${
      ncx
        ? '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'
        : '<item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>'
    }</manifest><spine${ncx ? ' toc="ncx"' : ''}>${n.map((i) => `<itemref idref="c${i}"/>`).join('')}</spine></package>`,
    'OPS/images/dot.png': PNG,
  }
  for (const i of n) {
    files[`OPS/text/ch ${i}.xhtml`] = xhtml(
      `<header><h1>Chapter ${i} title</h1></header><p>${sentences(i, 0, 5)}</p>${i === 1 ? '<p><img src="../images/dot.png" alt="A dot"/> A note<sup><a epub:type="noteref" href="#n1">1</a></sup> stands here.</p><aside epub:type="footnote" id="n1"><p>The footnote text.</p></aside>' : ''}<h2 id="part">Part two of chapter ${i}</h2><p>${sentences(i, 5, 20)}</p>`,
    )
  }
  if (ncx) {
    files['OPS/toc.ncx'] = `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${n
      .map((i) => `<navPoint id="p${i}"><navLabel><text>Chapter ${i}</text></navLabel><content src="text/ch%20${i}.xhtml"/><navPoint id="s${i}"><navLabel><text>Part two</text></navLabel><content src="text/ch%20${i}.xhtml#part"/></navPoint></navPoint>`)
      .join('')}</navMap></ncx>`
  } else {
    files['OPS/nav.xhtml'] = xhtml(
      `<nav epub:type="toc"><ol>${n
        .map((i) => `<li><a href="text/ch%20${i}.xhtml">Chapter ${i}</a><ol><li><a href="text/ch%20${i}.xhtml#part">Part two</a></li></ol></li>`)
        .join('')}</ol></nav>`,
    )
  }
  return zip({ ...files, ...extra })
}
