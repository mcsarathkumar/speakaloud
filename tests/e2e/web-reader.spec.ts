// Reading from the page itself: the listening bar, click-to-jump and paragraph play on an encyclopedia-like fixture.
import { expect, test, type Page } from '@playwright/test'
import { highlightSize, highlightText } from './bands'
import { launchWithExtension } from './fixtures'

// What a page read of tests/fixtures/wiki-like.html consists of: no hatnote, infobox, citation markers, caption,
// edit links or references. The title is outside the <article>.
const ITEMS = [
  'Lantern moth',
  'The lantern moth is an imaginary insect of quiet river valleys.',
  'It rests on pale bark during the day.',
  'Observers describe its slow and even flight.',
  'Adults appear in early summer near damp meadows and old orchards.',
  'Their wings carry two round marks that resemble small windows.',
  'Habitat',
  'The species prefers shaded ground with plenty of moss.',
  'Caterpillars feed on willow leaves at night.',
  'A single tree can shelter several dozen of them through the season.',
  'Cold winters reduce their number sharply.',
  'Warm and wet springs allow the population to recover within two years.',
]

let h: Awaited<ReturnType<typeof launchWithExtension>>
test.afterEach(async () => {
  await h?.close()
})

/** The fixture with the on-page layer shown, as the toolbar button does it. */
async function open(): Promise<{ page: Page; errors: Error[] }> {
  h = await launchWithExtension({ audioMs: 8000 })
  const page = await h.context.newPage()
  const errors: Error[] = []
  page.on('pageerror', (e) => errors.push(e))
  const url = h.pageUrl('wiki-like.html')
  await page.goto(url)
  await h.sw.evaluate(async (u) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === u)!
    const hook = (globalThis as unknown as { __openspeech: { onActionClicked(t: object): void } }).__openspeech
    hook.onActionClicked({ id: tab.id!, url: u })
  }, url)
  return { page, errors }
}

/** The viewport point in the middle of the first line of `words`. */
const pointOf = (page: Page, words: string) =>
  page.evaluate((words) => {
    const walker = document.createTreeWalker(document.querySelector('article')!, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = (n as Text).data.indexOf(words)
      if (i < 0) continue
      const range = document.createRange()
      range.setStart(n, i)
      range.setEnd(n, i + words.length)
      const r = range.getClientRects()[0]!
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }
    throw new Error(`not on the page: ${words}`)
  }, words)

const readItems = () =>
  h.sw.evaluate(async () => {
    const snap = (await chrome.storage.session.get('snapshot')).snapshot as { items: { text: string }[] } | undefined
    return snap?.items.map((i) => i.text)
  })
const inputs = () => h.mock.calls.map((c) => c.input)
const rail = (page: Page) => page.getByRole('toolbar', { name: 'openspeech reader' })
const bar = (page: Page) => page.locator('openspeech-listen').getByRole('button')
const paragraphButton = (page: Page) => page.getByRole('button', { name: 'Play from this paragraph' })

test('listening bar, click to jump, links left alone, paragraph play and close', async () => {
  const { page, errors } = await open()
  await expect(rail(page)).toBeVisible()
  await expect(bar(page)).toHaveText(/^Listen · \d+ min$/)
  expect(inputs()).toEqual([]) // showing the layer reads nothing

  // The bar sits between the title and the article, covering neither.
  const title = (await page.locator('h1').boundingBox())!
  const box = (await bar(page).boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(title.y + title.height)
  expect((await page.locator('article').boundingBox())!.y).toBeGreaterThanOrEqual(box.y + box.height)

  // The page itself cannot start a read by clicking our buttons.
  await page.evaluate(() => {
    const press = (host: string, selector: string) =>
      document.querySelector(host)!.shadowRoot!.querySelector<HTMLElement>(selector)!.click()
    press('openspeech-listen', 'button')
    press('openspeech-overlay', 'button[aria-label="Play"]')
  })
  await page.waitForTimeout(1000)
  expect(inputs()).toEqual([])
  expect(await readItems()).toBeUndefined()

  await bar(page).click()
  await expect.poll(() => inputs()[0], { timeout: 5000 }).toBe(ITEMS[0])
  await expect.poll(() => highlightText(page)).toBe(ITEMS[0])
  await expect(bar(page)).toHaveText('Pause')
  expect(await readItems()).toEqual(ITEMS)

  // A click on a sentence further down (beyond what is prefetched) synthesizes and marks it.
  expect(inputs()).not.toContain(ITEMS[8])
  const target = await pointOf(page, 'willow leaves')
  await page.mouse.move(target.x, target.y)
  const tint = page.locator('openspeech-overlay [data-os-band="hover"]')
  await expect.poll(() => tint.count()).toBeGreaterThan(0)
  await page.mouse.click(target.x, target.y)
  await expect.poll(inputs, { timeout: 5000 }).toContain(ITEMS[8])
  await expect.poll(() => highlightText(page)).toBe(ITEMS[8])

  // A link is the page's: it navigates, and the reading stays where it was.
  const link = await pointOf(page, 'damp meadows')
  await page.mouse.click(link.x, link.y)
  await expect.poll(() => page.url()).toContain('#habitat')
  await page.waitForTimeout(700)
  expect(await highlightText(page)).toBe(ITEMS[8])
  expect(inputs()).not.toContain(ITEMS[4])

  // Paragraph play: left of the first line, jumping to that paragraph.
  await page.evaluate(() => scrollTo(0, 0))
  const inside = await pointOf(page, 'old orchards')
  await page.mouse.move(inside.x, inside.y)
  await expect(paragraphButton(page)).toBeVisible()
  const button = (await paragraphButton(page).boundingBox())!
  expect([button.width, button.height]).toEqual([28, 28])
  const text = await pointOf(page, 'Adults')
  expect(button.x + button.width).toBeLessThan(text.x - 20)
  await page.mouse.move(button.x + 14, button.y + 14, { steps: 8 }) // the button stays on the way to it
  await paragraphButton(page).click()
  await expect.poll(() => highlightText(page)).toBe(ITEMS[4])
  await expect.poll(inputs).toContain(ITEMS[4])

  await rail(page).getByRole('button', { name: 'Close' }).click()
  await expect.poll(() => highlightSize(page)).toBe(0)
  await expect(page.locator('openspeech-overlay')).toHaveCount(0)
  await expect(page.locator('openspeech-listen')).toHaveCount(0)
  await expect.poll(readItems).toBeUndefined()

  for (const input of inputs()) expect(input).not.toMatch(/\[\d\]|Wingspan|Invented|For the lamp|drawing of|\[edit/)
  expect(errors).toEqual([])
})

test('paragraph play with nothing loaded reads the page from that paragraph', async () => {
  const { page, errors } = await open()
  await expect(bar(page)).toBeVisible()
  const inside = await pointOf(page, 'Warm and wet')
  await page.mouse.move(inside.x, inside.y)
  await paragraphButton(page).click()
  await expect.poll(() => inputs()[0], { timeout: 5000 }).toBe(ITEMS[10])
  await expect.poll(() => highlightText(page)).toBe(ITEMS[10])
  expect(await readItems()).toEqual(ITEMS)

  // The bar pauses the read; closing it clears the bands.
  await bar(page).click()
  await expect(bar(page)).toHaveText('Resume')
  await rail(page).getByRole('button', { name: 'Close' }).click()
  await expect.poll(() => highlightSize(page)).toBe(0)
  expect(errors).toEqual([])
})

test('a narrow window folds the rail into one button; a flex title row keeps its shape', async () => {
  h = await launchWithExtension()
  const page = await h.context.newPage()
  await page.setViewportSize({ width: 420, height: 720 })
  const url = h.pageUrl('wiki-like.html')
  await page.goto(url)
  await page.addStyleTag({ content: '.page { padding: 8px !important } header { display: flex } .infobox { display: none }' })
  await h.sw.evaluate(async (u) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === u)!
    const hook = (globalThis as unknown as { __openspeech: { onActionClicked(t: object): void } }).__openspeech
    hook.onActionClicked({ id: tab.id!, url: u })
  }, url)

  const show = page.getByRole('button', { name: 'Show player controls' })
  await expect(show).toBeVisible()
  await expect(rail(page)).toHaveCount(0)
  const header = (await page.locator('header').boundingBox())!
  expect((await bar(page).boundingBox())!.y).toBeGreaterThanOrEqual(header.y + header.height)

  await show.click()
  await expect(rail(page)).toBeVisible()
  const whole = (await rail(page).boundingBox())!
  const toggle = page.getByRole('button', { name: 'Hide player controls' })
  expect(whole.y + whole.height).toBeLessThanOrEqual((await toggle.boundingBox())!.y)
  await toggle.click()
  await expect(rail(page)).toHaveCount(0)

  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(rail(page)).toBeVisible()
  await expect(page.locator('.os-rail-toggle')).toHaveCount(0)
})

test('in a full-bleed grid the bar stays under the title, in its column', async () => {
  h = await launchWithExtension()
  const page = await h.context.newPage()
  const url = h.pageUrl('article.html')
  await page.goto(url)
  await page.addStyleTag({
    content: 'body { margin: 0 } article { display: grid; grid-template-columns: 1fr min(40ch, 100%) 1fr } article > * { grid-column: 2 }',
  })
  await h.sw.evaluate(async (u) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === u)!
    const hook = (globalThis as unknown as { __openspeech: { onActionClicked(t: object): void } }).__openspeech
    hook.onActionClicked({ id: tab.id!, url: u })
  }, url)
  await expect(bar(page)).toBeVisible()
  const title = (await page.locator('h1').boundingBox())!
  const box = (await bar(page).boundingBox())!
  const text = (await page.locator('article p').first().boundingBox())!
  expect(box.x).toBe(title.x)
  expect(box.y).toBeGreaterThanOrEqual(title.y + title.height)
  expect(box.y + box.height).toBeLessThanOrEqual(text.y)
})
