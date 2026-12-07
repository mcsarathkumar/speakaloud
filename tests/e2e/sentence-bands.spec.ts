// Sentence-exact bands in real Chrome (mock Ollama): the reading band and the hover tint start at the sentence's first
// word and end after its last character, mid-line, when sentences share a line (tests/fixtures/shared-line.pdf,
// scripts/make-pdf-fixtures.mjs), and a list item's band covers its marker and stops before the next item
// (tests/fixtures/list.pdf). Geometry comes from real layout: DOM Range rects of the words in the text layer.
import { expect, test, type Page } from '@playwright/test'
import { launchWithExtension } from './fixtures'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>
interface Rect { left: number; right: number; top: number; bottom: number }

const S = [
  'Alpha is the first sentence.',
  'Bravo is the second one.',
  'Charlie starts on this line and it ends on the next.',
  'Delta follows here.',
]

let h: Harness
test.afterEach(async () => {
  await h?.close()
})

async function open(fixture = 'shared-line.pdf'): Promise<{ page: Page; problems: string[] }> {
  const page = await h.context.newPage()
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`) })
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.goto(`chrome-extension://${h.extensionId}/src/viewers/pdf/viewer.html?src=${encodeURIComponent(h.pageUrl(fixture))}`)
  await expect(page.locator('.rd-pill__main button')).toBeEnabled({ timeout: 10_000 })
  await expect(page.locator('.os-page[data-page="1"] .textLayer span').first()).toBeAttached({ timeout: 5000 })
  return { page, problems }
}

/** The client rect of the first occurrence of `word` in the text layer (a DOM Range over the span's text node). */
const wordRect = (p: Page, word: string): Promise<Rect> =>
  p.evaluate((w) => {
    for (const span of document.querySelectorAll('.textLayer span')) {
      const node = span.firstChild
      const at = node?.textContent?.indexOf(w) ?? -1
      if (!node || at < 0) continue
      const r = document.createRange()
      r.setStart(node, at)
      r.setEnd(node, at + w.length)
      const b = r.getBoundingClientRect()
      return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }
    }
    throw new Error(`no "${w}" in the text layer`)
  }, word)

/** The client rect of the text-layer span holding `word` (its whole line run). */
const spanRect = (p: Page, word: string): Promise<Rect> =>
  p.evaluate((w) => {
    const span = [...document.querySelectorAll('.textLayer span')].find((s) => s.textContent?.includes(w))
    if (!span) throw new Error(`no span with "${w}"`)
    const b = span.getBoundingClientRect()
    return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }
  }, word)

/** The client rect of the text-layer span whose whole text is `text` (a list marker such as "3."). */
const exactSpanRect = (p: Page, text: string): Promise<Rect> =>
  p.evaluate((t) => {
    const span = [...document.querySelectorAll('.textLayer span')].find((s) => s.textContent === t)
    if (!span) throw new Error(`no span "${t}"`)
    const b = span.getBoundingClientRect()
    return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }
  }, text)

/** The drawn bands of `kind`, top to bottom. */
const bands = (p: Page, kind: 'hover' | 'reading' | 'word'): Promise<Rect[]> =>
  p.locator(`.os-bands--${kind} .os-band`).evaluateAll((els) =>
    els.map((e) => { const b = e.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom } }).sort((a, b) => a.top - b.top))

/** The band on the line of `r` (vertical centre inside the band). */
const onLine = (list: Rect[], r: Rect): Rect | undefined => list.find((b) => (r.top + r.bottom) / 2 > b.top && (r.top + r.bottom) / 2 < b.bottom)

const centre = (r: Rect) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 })

test.describe('sentence-exact bands', () => {
  test('the reading band starts mid-line at the sentence and ends before the next sentence', async () => {
    h = await launchWithExtension({ audioMs: 4000 })
    const { page, problems } = await open()
    const bravo = await wordRect(page, 'Bravo')
    await page.mouse.click(centre(bravo).x, centre(bravo).y) // idle: starts reading at the clicked sentence
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe(S[1])
    await expect.poll(async () => (await bands(page, 'reading')).length).toBe(1)
    const line1 = await spanRect(page, 'Alpha')
    const band = (await bands(page, 'reading'))[0]!
    const one = await wordRect(page, 'one.')
    // Mid-line: the band starts at "Bravo" (minus its 4 px padding), far right of the line's left edge.
    expect(band.left).toBeGreaterThan(line1.left + 100)
    expect(Math.abs(band.left - (bravo.left - 4))).toBeLessThanOrEqual(2)
    expect(Math.abs(band.right - (one.right + 4))).toBeLessThanOrEqual(2)
    expect(band.left).toBeGreaterThan((await wordRect(page, 'sentence.')).right) // nothing of sentence 1 inside

    // Sentence 3 ends mid-line 3: its band there stops before "Delta".
    await page.getByRole('button', { name: 'Next sentence' }).click()
    await expect.poll(() => h.mock.calls.some((c) => c.input === S[2]), { timeout: 5000 }).toBe(true)
    await expect.poll(async () => (await bands(page, 'reading')).length).toBe(2)
    const delta = await wordRect(page, 'Delta')
    const next = await wordRect(page, 'next.')
    const last = onLine(await bands(page, 'reading'), delta)!
    expect(last.right).toBeLessThanOrEqual(delta.left + 1)
    expect(Math.abs(last.right - (next.right + 4))).toBeLessThanOrEqual(2)
    expect(Math.abs(last.left - ((await spanRect(page, 'on the next')).left - 4))).toBeLessThanOrEqual(2)
    expect(problems).toEqual([])
  })

  test('hover tints the sentence under the pointer on a shared line, and a click jumps to that sentence', async () => {
    h = await launchWithExtension({ audioMs: 4000 })
    const { page, problems } = await open()
    const alpha = await wordRect(page, 'Alpha')
    const bravo = await wordRect(page, 'Bravo')
    const sentence = await wordRect(page, 'sentence.')
    const line1 = await spanRect(page, 'Alpha')

    await page.mouse.move(centre(bravo).x, centre(bravo).y) // the second half of the line
    await expect.poll(async () => (await bands(page, 'hover')).length).toBe(1)
    let hover = (await bands(page, 'hover'))[0]!
    expect(Math.abs(hover.left - (bravo.left - 4))).toBeLessThanOrEqual(2)
    expect(Math.abs(hover.right - (line1.right + 4))).toBeLessThanOrEqual(2)

    await page.mouse.move(centre(alpha).x, centre(alpha).y) // the first half
    await expect.poll(async () => (await bands(page, 'hover'))[0]?.left).toBeLessThan(alpha.left)
    hover = (await bands(page, 'hover'))[0]!
    expect(Math.abs(hover.left - (line1.left - 4))).toBeLessThanOrEqual(2)
    expect(Math.abs(hover.right - (sentence.right + 4))).toBeLessThanOrEqual(2)
    expect(hover.right).toBeLessThan(bravo.left)

    // Click each half: the next synth input is that half's sentence.
    await page.mouse.click(centre(bravo).x, centre(bravo).y)
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe(S[1])
    await expect.poll(() => page.locator('.rd-shell').getAttribute('data-status'), { timeout: 5000 }).toBe('playing')
    const n = h.mock.calls.length
    await page.mouse.click(centre(alpha).x, centre(alpha).y)
    await expect.poll(() => h.mock.calls.slice(n).some((c) => c.input === S[0]), { timeout: 5000 }).toBe(true)
    // The hovered sentence is now the one being read: only the reading band shows.
    await expect.poll(async () => (await bands(page, 'hover')).length).toBe(0)
    const reading = (await bands(page, 'reading'))[0]!
    expect(Math.abs(reading.right - (sentence.right + 4))).toBeLessThanOrEqual(2)
    expect(problems).toEqual([])
  })

  test('a superscript ("26th") stays inside its line band', async () => {
    h = await launchWithExtension({ audioMs: 4000 })
    const { page, problems } = await open()
    const echo = await wordRect(page, 'Echo')
    await page.mouse.move(centre(echo).x, centre(echo).y)
    await expect.poll(async () => (await bands(page, 'hover')).length).toBe(1)
    const band = (await bands(page, 'hover'))[0]!
    const th = await page.locator('.textLayer span', { hasText: /^th$/ }).evaluate((e) => {
      const b = e.getBoundingClientRect()
      return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }
    })
    const may = await wordRect(page, 'May.')
    expect(band.top).toBeLessThanOrEqual(th.top)
    expect(band.bottom).toBeGreaterThanOrEqual(may.bottom)
    expect(band.right).toBeGreaterThanOrEqual(may.right)
    expect(problems).toEqual([])
  })

  test('list items: the band of item 2 covers its marker and ends before marker "3."', async () => {
    h = await launchWithExtension({ audioMs: 4000 })
    const { page, problems } = await open('list.pdf')
    const against = await wordRect(page, 'Against')
    await page.mouse.click(centre(against).x, centre(against).y) // idle: starts reading at item 2
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe('2. Against this fees, Venu agrees to sell the land after 6 months to Ajay')
    await expect.poll(async () => (await bands(page, 'reading')).length).toBe(1)
    const band = (await bands(page, 'reading'))[0]!
    const two = await exactSpanRect(page, '2.')
    const three = await exactSpanRect(page, '3.')
    expect(band.left).toBeLessThanOrEqual(two.left)
    // One band, on item 2's line only: it ends at that line's text plus the band padding (3 px), never on the "3." line.
    // At this 14 pt pitch the text boxes of adjacent lines touch, so the padding alone reaches 1 to 3 px past the top
    // of the "3." span; the old bug drew a whole band box over "3.".
    expect(band.bottom).toBeLessThanOrEqual(Math.max(two.bottom, against.bottom) + 3.5)
    expect(band.bottom).toBeLessThan((three.top + three.bottom) / 2)
    // The bullet item is read without its "o".
    await expect.poll(() => h.mock.calls.some((c) => c.input === 'Spot markets settle now'), { timeout: 10_000 }).toBe(true)
    expect(h.mock.calls.some((c) => /^o\b/.test(c.input))).toBe(false)
    expect(problems).toEqual([])
  })

  test('the estimated word box moves through the sentence and stays inside the reading band', async () => {
    h = await launchWithExtension({ audioMs: 3000 })
    const { page, problems } = await open('long.pdf')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.locator('.rd-pill__main button').click()
    await expect.poll(async () => (await bands(page, 'word')).length, { timeout: 10_000 }).toBe(1)
    const lefts = new Set<number>()
    for (let k = 0; k < 8; k++) { // 2.4 s of a 3 s sentence
      const words = await bands(page, 'word')
      const lines = await bands(page, 'reading')
      expect(words, `sample ${k}`).toHaveLength(1)
      const w = words[0]!
      lefts.add(Math.round(w.left))
      const line = onLine(lines, w)
      expect(line, `sample ${k}: on a line of the reading band`).toBeDefined()
      expect(w.left).toBeGreaterThanOrEqual(line!.left - 1)
      expect(w.right).toBeLessThanOrEqual(line!.right + 1)
      expect(w.top).toBeGreaterThanOrEqual(line!.top - 1)
      expect(w.bottom).toBeLessThanOrEqual(line!.bottom + 1)
      await page.waitForTimeout(300)
    }
    expect(lefts.size).toBeGreaterThanOrEqual(3) // it moved at least twice
    // Reduced motion: still there, and never animated.
    await expect(page.locator('.os-bands--word .os-band')).toHaveCSS('transition-duration', '0s')
    // Highlight Sentence off: both the band and the word box go.
    await page.locator('.rd-header').getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('switch', { name: /^Highlight Sentence/ }).click()
    await expect(page.locator('.os-bands--reading .os-band')).toHaveCount(0)
    await expect(page.locator('.os-bands--word .os-band')).toHaveCount(0)
    await page.waitForTimeout(500) // the frame loop is stopped: nothing comes back
    await expect(page.locator('.os-bands--word .os-band')).toHaveCount(0)
    expect(problems).toEqual([])
  })
})
