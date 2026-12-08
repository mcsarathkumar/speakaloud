// A document that is one long run of blocks (Markdown, Word) -> sections starting at its headings, and the contents
// they make.
import type { BookSection, TocEntry } from '../types'

/** How deep the contents go. */
const TOC_LEVELS = 3

const levelOf = (node: Node): number => (node instanceof Element && /^h[1-6]$/.test(node.localName) ? Number(node.localName[1]) : 0)

/** An anchor for a heading, the way links in Markdown files are usually written. */
const slug = (text: string): string => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-')

export function sectionsByHeadings(root: Element): { sections: BookSection[]; toc: TocEntry[] } {
  const nodes = [...root.childNodes]
  const levels = nodes.map(levelOf).filter(Boolean)
  const top = Math.min(...levels, 6)
  // The highest heading used more than once divides the document (a lone top heading is its title).
  const split = [1, 2, 3, 4, 5, 6].find((l) => levels.filter((x) => x === l).length > 1) ?? top

  const parts: Node[][] = [[]]
  const toc: TocEntry[] = []
  const anchors = new Map<string, number>()
  for (const node of nodes) {
    const level = levelOf(node)
    if (level && level <= split && parts.at(-1)!.some((n) => n.textContent?.trim())) parts.push([])
    parts.at(-1)!.push(node)
    if (!level) continue
    const heading = node as HTMLElement
    const label = heading.textContent!.replace(/\s+/g, ' ').trim()
    if (!label) continue
    let anchor = heading.dataset.anchor ?? slug(label)
    for (let n = 1; anchors.has(anchor); n++) anchor = `${slug(label)}-${n}`
    heading.dataset.anchor = anchor
    anchors.set(anchor, parts.length - 1)
    if (level < top + TOC_LEVELS) toc.push({ label, section: parts.length - 1, anchor, depth: level - top })
  }
  // Links within the document (safe-html.ts marks them) now point into the section holding their heading.
  for (const link of root.querySelectorAll<HTMLElement>('a[data-target]')) {
    const section = anchors.get(link.dataset.target!)
    if (section !== undefined) link.dataset.chapter = String(section)
  }
  return { toc, sections: parts.map((part) => ({ render: (into) => into.append(...part) })) }
}
