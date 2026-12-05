// Which parts of the page Mozilla Readability takes for the article.
import { Readability } from '@mozilla/readability'
import { isOwnHost } from './skip-rules'

const INDEX = 'data-os-i'
/** Text that must stay a bare child: not page text, or a parser would not keep an element there. */
const UNWRAPPED = 'script, style, noscript, textarea, title, option'
const XHTML = 'http://www.w3.org/1999/xhtml'

function textNodes(root: Element): Text[] {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const out: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n as Text)
  return out
}

/**
 * A copy of the page for Readability to take apart, and the live text nodes its markers stand for. Each text node of
 * the copy is wrapped in <data data-os-i=N>: Readability replaces elements (a <div> of text becomes a new <p>) and
 * rebuilds the body from HTML when it retries, but it carries these along.
 */
function markedClone(doc: Document): { clone: Document; live: Text[] } {
  const clone = doc.cloneNode(true) as Document // inert: it runs and loads nothing
  const live = textNodes(doc.body)
  textNodes(clone.body).forEach((node, i) => { // same order as in the page
    const parent = node.parentElement
    if (!parent || parent.namespaceURI !== XHTML || parent.matches(UNWRAPPED) || !/\S/.test(node.data)) return
    const marker = clone.createElement('data')
    marker.setAttribute(INDEX, String(i))
    node.replaceWith(marker)
    marker.append(node)
  })
  for (const el of clone.querySelectorAll('*')) if (isOwnHost(el)) el.remove()
  return { clone, live }
}

/** The page's elements holding text that Readability keeps, or null when it finds no article. The page is not changed. */
export function articleElements(doc: Document): Set<Element> | null {
  if (!doc.body) return null
  try {
    const { clone, live } = markedClone(doc)
    // The serializer hands back the element itself instead of an HTML string.
    const content = new Readability<Node>(clone, { serializer: (node) => node }).parse()?.content
    if (!content) return null
    const kept = new Set<Element>()
    for (const marker of (content as Element).querySelectorAll(`[${INDEX}]`)) {
      const parent = live[Number(marker.getAttribute(INDEX))]?.parentElement
      if (parent) kept.add(parent)
    }
    return kept.size ? kept : null
  } catch {
    return null // a page Readability cannot handle (or that refuses its HTML parsing) is read with the heuristics alone
  }
}
