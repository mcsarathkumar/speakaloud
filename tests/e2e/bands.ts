// What a reading band covers (the on-page layer's, and the PDF viewer's), measured on screen: the page's characters whose box centre lies inside
// a drawn band. So an assertion on it checks which sentence is marked AND where the boxes are.
import type { Page } from '@playwright/test'

/** Runs in the page (self-contained: it is also installed there as source). Null with no reading band. */
export function bandText(kind: 'reading' | 'word' = 'reading'): string | null {
  const root = document.querySelector('openspeech-overlay')?.shadowRoot
  const bands = [...(root?.querySelectorAll(`[data-os-band="${kind}"]`) ?? [])].map((b) => b.getBoundingClientRect())
  if (!bands.length) return null
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let out = ''
  let gap = false
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const data = (n as Text).data
    for (let i = 0; i < data.length; i++) {
      if (/\s/.test(data[i]!)) {
        gap = true
        continue
      }
      range.setStart(n, i)
      range.setEnd(n, i + 1)
      const r = range.getClientRects()[0]
      if (!r || !r.width) continue
      const x = r.left + r.width / 2
      const y = r.top + r.height / 2
      if (!bands.some((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom)) continue
      out += (gap && out ? ' ' : '') + data[i]
      gap = false
    }
  }
  return out
}

export const highlightText = (page: Page) => page.evaluate(bandText, 'reading' as const)
export const wordText = (page: Page) => page.evaluate(bandText, 'word' as const)
/** The number of reading band boxes (0: nothing is highlighted). */
export const highlightSize = (page: Page) =>
  page.evaluate(() => document.querySelector('openspeech-overlay')?.shadowRoot?.querySelectorAll('[data-os-band="reading"]').length ?? 0)

/** The same measure in the PDF viewer: the text layer's characters whose box centre lies inside a drawn band. */
export function pdfBandText(page: Page, kind: 'reading' | 'word' = 'reading'): Promise<string> {
  return page.evaluate((k) => {
    const bands = [...document.querySelectorAll(`.os-bands--${k} .os-band`)].map((b) => b.getBoundingClientRect())
    const range = document.createRange()
    const lines: string[] = []
    for (const span of document.querySelectorAll('.textLayer span')) {
      const node = span.firstChild as Text | null
      let line = ''
      for (let i = 0; i < (node?.length ?? 0); i++) {
        range.setStart(node!, i)
        range.setEnd(node!, i + 1)
        const r = range.getClientRects()[0]
        if (!r) continue
        const x = r.left + r.width / 2
        const y = r.top + r.height / 2
        if (bands.some((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom)) line += node!.data[i]
      }
      if (line.trim()) lines.push(line.trim())
    }
    return lines.join(' ')
  }, kind)
}
