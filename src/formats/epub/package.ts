// What an EPUB says about itself: container.xml names the package file, which lists the chapters in reading order;
// the contents list is the EPUB 3 navigation document, else the older NCX.
import { resolvePath } from '../paths'
import type { Zip } from '../zip'

export interface TocEntry {
  label: string
  /** Index into `chapters`. */
  chapter: number
  /** An element's id in that chapter, or null for its start. */
  anchor: string | null
  depth: number
}

export interface EpubPackage {
  title: string
  /** Zip entries of the chapters, in reading order. */
  chapters: string[]
  toc: TocEntry[]
}

const xml = (text: string): Document => new DOMParser().parseFromString(text, 'application/xml')
const all = (root: Document | Element, name: string): Element[] => [...root.getElementsByTagNameNS('*', name)]
const children = (el: Element, name: string): Element[] => [...el.children].filter((c) => c.localName === name)
const squash = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim()

type Entry = (label: string, href: string, from: string, depth: number) => void

function navToc(doc: Document, from: string, add: Entry): void {
  const navs = all(doc, 'nav')
  const nav = navs.find((n) => (n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') ?? n.getAttribute('epub:type')) === 'toc') ?? navs[0]
  const list = (ol: Element, depth: number): void => {
    for (const li of children(ol, 'li')) {
      const a = children(li, 'a')[0]
      if (a) add(squash(a.textContent), a.getAttribute('href') ?? '', from, depth)
      for (const sub of children(li, 'ol')) list(sub, depth + 1)
    }
  }
  for (const ol of nav ? children(nav, 'ol') : []) list(ol, 0)
}

function ncxToc(doc: Document, from: string, add: Entry): void {
  const points = (parent: Element, depth: number): void => {
    for (const point of children(parent, 'navPoint')) {
      const label = children(point, 'navLabel')[0]?.textContent
      add(squash(label), children(point, 'content')[0]?.getAttribute('src') ?? '', from, depth)
      points(point, depth + 1)
    }
  }
  const map = all(doc, 'navMap')[0]
  if (map) points(map, 0)
}

export async function readPackage(zip: Zip): Promise<EpubPackage> {
  const opfPath = all(xml(await zip.text('META-INF/container.xml')), 'rootfile')[0]?.getAttribute('full-path')
  if (!opfPath) throw new Error('This is not an EPUB book.')
  const opf = xml(await zip.text(opfPath))
  const manifest = new Map<string, { path: string; type: string; properties: string }>()
  for (const item of all(opf, 'item')) {
    const to = resolvePath(opfPath, item.getAttribute('href') ?? '')
    if (to) manifest.set(item.getAttribute('id') ?? '', { path: to.path, type: item.getAttribute('media-type') ?? '', properties: item.getAttribute('properties') ?? '' })
  }
  const chapters = all(opf, 'itemref')
    .map((ref) => manifest.get(ref.getAttribute('idref') ?? ''))
    .filter((item) => !!item && /html/.test(item.type) && zip.has(item.path))
    .map((item) => item!.path)
  if (!chapters.length) throw new Error('This book has no chapters to read.')
  // Fonts are often "obfuscated", which is harmless; encrypted chapters mean DRM.
  if (zip.has('META-INF/encryption.xml')) {
    const locked = all(xml(await zip.text('META-INF/encryption.xml')), 'CipherReference')
      .map((r) => decodeURIComponent(r.getAttribute('URI') ?? ''))
    if (locked.some((path) => chapters.includes(path))) throw new Error('This book is copy-protected (DRM), so it cannot be read.')
  }
  const toc: TocEntry[] = []
  const add: Entry = (label, href, from, depth) => {
    const to = resolvePath(from, href)
    const chapter = to ? chapters.indexOf(to.path) : -1
    if (label && chapter >= 0) toc.push({ label, chapter, anchor: to!.anchor, depth })
  }
  const items = [...manifest.values()]
  const nav = items.find((i) => i.properties.split(/\s+/).includes('nav'))
  if (nav && zip.has(nav.path)) navToc(xml(await zip.text(nav.path)), nav.path, add)
  const ncx = items.find((i) => i.type === 'application/x-dtbncx+xml')
  if (!toc.length && ncx && zip.has(ncx.path)) ncxToc(xml(await zip.text(ncx.path)), ncx.path, add)
  return { title: squash(all(opf, 'title')[0]?.textContent), chapters, toc }
}
