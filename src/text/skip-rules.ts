// What extraction does not read, and which elements may be skipped without ending a sentence.

const BASE_SKIP = 'nav, aside, footer, form, script, style, noscript, pre, button, select, textarea, [aria-hidden="true"], ' +
  '[role="navigation"], [role="banner"], [role="complementary"], [role="contentinfo"], [role="search"]'

const CLUTTER = '.mw-editsection, .infobox, .sidebar, .wikitable, .navbox, .hatnote, .ambox, #siteSub, #catlinks, ' +
  '.noprint, .reflist, ol.references, [role="doc-bibliography"], figcaption, .thumbcaption, caption'

/** Elements that break the text flow, by tag name (a hidden element has no useful computed display). */
const BLOCK_TAGS = new Set(('address article aside blockquote body caption center dd details dialog dir div dl dt fieldset ' +
  'figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li main menu nav ol p pre search section summary ' +
  'table tbody td tfoot th thead tr ul').split(' '))

const CITATION_TEXT = /^\[?[\w ,–-]{1,12}\]?$/
const REFERENCE_HEADING = /^(references|notes|footnotes|citations|bibliography|further reading|external links|see also)$/i
const HEADINGS = 'h1, h2, h3, h4, h5, h6'

function isHidden(el: Element): boolean {
  if (typeof el.checkVisibility === 'function') return !el.checkVisibility({ visibilityProperty: true })
  if (el.hasAttribute('hidden')) return true
  const cs = el.ownerDocument.defaultView?.getComputedStyle(el)
  return cs?.display === 'none' || cs?.visibility === 'hidden'
}

/** Our own on-page hosts (<openspeech-…>): never read, whatever the settings. */
const isOwnHost = (el: Element) => el.localName.startsWith('openspeech-')

/** Never read: page furniture, hidden elements and our own hosts. */
export const isBaseSkipped = (el: Element): boolean => isOwnHost(el) || el.matches(BASE_SKIP) || isHidden(el)

export const isBlockElement = (el: Element): boolean => BLOCK_TAGS.has(el.localName)

/** A footnote or citation marker. */
export function isCitation(el: Element): boolean {
  if (el.matches('sup.reference, sup.noprint, [role="doc-noteref"]')) return true
  return el.localName === 'sup' && CITATION_TEXT.test((el.textContent ?? '').trim()) && el.querySelector('a[href^="#"]') !== null
}

/** Infoboxes, maintenance notices, captions, data tables (a table without th is layout) and the like. */
export function isClutter(el: Element): boolean {
  return el.matches(CLUTTER) || (el.localName === 'table' && el.querySelector('th') !== null)
}

/** The heading's text as it would be read: without edit links, markers and hidden parts. */
function headingText(heading: Element): string {
  const walker = heading.ownerDocument.createTreeWalker(heading, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      if (n.nodeType !== 1) return NodeFilter.FILTER_ACCEPT
      const el = n as Element
      return isBaseSkipped(el) || isCitation(el) || isClutter(el) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP
    },
  })
  let text = ''
  for (let n = walker.nextNode(); n; n = walker.nextNode()) text += (n as Text).data
  return text.replace(/\s+/g, ' ').trim()
}

const level = (heading: Element) => Number(heading.localName[1])

/** True when `el` is, or holds, a heading that ends a section opened at `depth`. */
const endsSection = (el: Element, depth: number) =>
  [...(el.matches(HEADINGS) ? [el] : []), ...el.querySelectorAll(HEADINGS)].some((h) => level(h) <= depth)

/**
 * The elements of the reference-type sections under `root`: each such heading (or its div.mw-heading wrapper) and its
 * following siblings, up to the next heading of the same or a higher level. A section never leaves the heading's parent.
 */
export function referenceSectionElements(root: Element): Set<Element> {
  const out = new Set<Element>()
  for (const heading of root.querySelectorAll(HEADINGS)) {
    if (!REFERENCE_HEADING.test(headingText(heading))) continue
    const start = heading.parentElement?.matches('div.mw-heading') ? heading.parentElement : heading
    out.add(start)
    for (let el = start.nextElementSibling; el && !endsSection(el, level(heading)); el = el.nextElementSibling) out.add(el)
  }
  return out
}
