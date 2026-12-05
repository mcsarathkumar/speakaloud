// A layout for jsdom: the n-th h1/p/li of the body is one line at y = 100 + 100n, each character 5px wide from x = 100,
// and caretPositionFromPoint is its inverse.
export const LINE = { left: 100, top: 100, height: 20, gap: 100, char: 5 }

const blocks = () => [...document.body.querySelectorAll('h1, p, li')]
const textNodes = (el: Element): Text[] => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const out: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n as Text)
  return out
}
/** Characters of `block` before (node, offset). */
const offsetIn = (block: Element, node: Node, offset: number): number => {
  let n = 0
  for (const t of textNodes(block)) {
    if (t === node) return n + offset
    n += t.length
  }
  return n
}

export const lineTop = (block: number): number => LINE.top + LINE.gap * block
/** The middle of character `char` of block `block`. */
export const at = (block: number, char: number) =>
  ({ x: LINE.left + LINE.char * char + 2, y: lineTop(block) + LINE.height / 2 })

export function stubLayout(left = LINE.left): void {
  Range.prototype.getClientRects = function () {
    const block = blocks().find((b) => b.contains(this.startContainer))
    if (!block) return [] as unknown as DOMRectList
    const from = left + LINE.char * offsetIn(block, this.startContainer, this.startOffset)
    const top = lineTop(blocks().indexOf(block))
    return [{ left: from, top, right: from + LINE.char * this.toString().length, bottom: top + LINE.height }] as unknown as DOMRectList
  }
  Element.prototype.getBoundingClientRect = function () {
    const i = blocks().indexOf(this)
    const top = i < 0 ? 0 : lineTop(i)
    return { left, top, right: i < 0 ? 0 : 600, bottom: i < 0 ? 0 : top + LINE.height, width: 500, height: LINE.height, x: left, y: top } as DOMRect
  }
  ;(document as unknown as { caretPositionFromPoint: unknown }).caretPositionFromPoint = (x: number, y: number) => {
    const block = blocks()[Math.floor((y - LINE.top) / LINE.gap)]
    if (!block) return null
    let rest = Math.max(0, Math.floor((x - left) / LINE.char))
    const nodes = textNodes(block)
    for (const t of nodes) {
      if (rest < t.length) return { offsetNode: t, offset: rest }
      rest -= t.length
    }
    const last = nodes.at(-1)
    return last ? { offsetNode: last, offset: last.length } : null
  }
}
