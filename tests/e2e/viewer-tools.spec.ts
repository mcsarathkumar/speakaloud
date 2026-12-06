// The PDF viewer's tools in real Chrome (mock Ollama): zoom and go to page.
import { expect, test, type Page } from '@playwright/test'
import { extensionLaunchOptions } from '../../playwright.config'
import { pdfBandText } from './bands'
import { launchWithExtension } from './fixtures'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>

let h: Harness
test.afterEach(async () => {
  await h?.close()
})

async function open(fixture: string, size = { width: 1280, height: 720 }): Promise<{ page: Page; errors: Error[] }> {
  const page = await h.context.newPage()
  const errors: Error[] = []
  page.on('pageerror', (e) => errors.push(e))
  await page.setViewportSize(size)
  await page.goto(`chrome-extension://${h.extensionId}/src/pdf/viewer.html?src=${encodeURIComponent(h.pageUrl(fixture))}`)
  await expect(page.locator('.rd-pill__main button')).toBeEnabled({ timeout: 10_000 })
  await expect(page.locator('.os-page[data-page="1"] .textLayer span').first()).toBeAttached({ timeout: 5000 })
  return { page, errors }
}

const zoom = (p: Page) => p.getByRole('combobox', { name: 'Zoom' })
const pageField = (p: Page) => p.getByRole('textbox', { name: 'Page' })
const pageBox = async (p: Page, n = 1) => (await p.locator(`.os-page[data-page="${n}"]`).boundingBox())!

test('zoom 200 doubles the page width over 100, and Fit follows the window', async () => {
  h = await launchWithExtension()
  const { page, errors } = await open('text.pdf')
  expect((await pageBox(page)).width).toBe(918) // Fit on a wide window: 1.5, as before
  await zoom(page).selectOption('100')
  const at100 = (await pageBox(page)).width
  expect(at100).toBe(816)
  await zoom(page).selectOption('200')
  expect((await pageBox(page)).width).toBe(at100 * 2)
  await expect(page.locator('.os-page[data-page="1"] canvas')).toHaveJSProperty('style.width', `${at100 * 2}px`)
  // The text layer grew with the page.
  const span = (await page.locator('.textLayer span').first().boundingBox())!
  expect(span.x - (await pageBox(page)).x).toBeCloseTo(72 * (816 / 612) * 2, 0)
  // A page wider than the window scrolls sideways; the header and its controls stay put.
  await page.evaluate(() => window.scrollTo(document.documentElement.scrollWidth, 0))
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeInViewport()
  await expect(zoom(page)).toBeInViewport()
  // Scrolled all the way, the page keeps a gutter on its right as on its left.
  const wide = await pageBox(page)
  expect(await page.evaluate(() => document.documentElement.clientWidth) - (wide.x + wide.width)).toBeCloseTo(16, 0)

  await zoom(page).selectOption('fit')
  await page.setViewportSize({ width: 420, height: 720 })
  await expect.poll(async () => (await pageBox(page)).width).toBe(388)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect.poll(async () => (await pageBox(page)).width).toBe(918)
  expect(errors).toEqual([])
})

test('zooming mid-read keeps the reading band on its sentence, on screen', async () => {
  h = await launchWithExtension({ audioMs: 20_000 })
  const { page, errors } = await open('shared-line.pdf')
  await page.locator('.rd-pill__main button').click()
  await page.getByRole('button', { name: 'Next sentence' }).click()
  const sentence = 'Bravo is the second one.'
  await expect.poll(() => pdfBandText(page), { timeout: 5000 }).toBe(sentence)
  for (const value of ['200', '50', 'fit']) {
    await zoom(page).selectOption(value)
    // At 50% the band's 4px padding reaches the previous sentence's period.
    await expect.poll(() => pdfBandText(page), { timeout: 5000 }).toMatch(/^(\. )?Bravo is the second one\.$/)
    await expect(page.locator('.os-bands--reading .os-band').first()).toBeInViewport()
    expect(await page.locator('.os-bands--hover .os-band').count()).toBe(0)
  }
  expect(errors).toEqual([])
})

test('zooming in while reading far down a page brings the sentence back on screen', async () => {
  h = await launchWithExtension({ audioMs: 20_000 })
  const { page, errors } = await open('long.pdf', { width: 1280, height: 500 })
  await page.locator('.rd-pill__main button').click()
  for (let i = 0; i < 6; i++) await page.getByRole('button', { name: 'Next sentence' }).click()
  await expect.poll(() => pdfBandText(page), { timeout: 5000 }).toContain('Sentence 6')
  const band = page.locator('.os-bands--reading .os-band').first()
  await expect(band).toBeInViewport()
  // The zoom's own scrolling is never taken for the user's: "Scroll to listening" does not even flash.
  await page.evaluate(() => {
    const w = window as unknown as { __offered: boolean }
    w.__offered = false
    new MutationObserver(() => {
      if (document.querySelector('.rd-scroll-to')) w.__offered = true
    }).observe(document.body, { childList: true, subtree: true })
  })
  await zoom(page).selectOption('200')
  await expect(band).toBeInViewport()
  await expect.poll(() => pdfBandText(page)).toContain('Sentence 6')
  await page.waitForTimeout(1500)
  expect(await page.evaluate(() => (window as unknown as { __offered: boolean }).__offered)).toBe(false)
  await expect(page.locator('.rd-scroll-to')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('Fit settles on a short document with a scrollbar that takes width', async () => {
  // Playwright hides scrollbars by default; this needs one that takes width, as classic scrollbars do.
  h = await launchWithExtension({}, { ...extensionLaunchOptions, ignoreDefaultArgs: ['--hide-scrollbars'] })
  // 600x925: the page fitted to the whole width just overflows the window, fitted beside a 15px scrollbar it does not.
  const { page, errors } = await open('shared-line.pdf', { width: 600, height: 925 })
  await page.addStyleTag({ content: '::-webkit-scrollbar { width: 15px; height: 15px }' })
  await page.waitForTimeout(600)
  const resizes = await page.evaluate(async () => {
    let n = 0
    const observer = new MutationObserver((records) => (n += records.length))
    observer.observe(document.querySelector('.os-page')!, { attributes: true, attributeFilter: ['style'] })
    await new Promise((r) => setTimeout(r, 1500))
    observer.disconnect()
    return n
  })
  expect(resizes).toBe(0)
  expect(errors).toEqual([])
})

test('the page field goes to a page and shows the page in view', async () => {
  h = await launchWithExtension()
  const { page, errors } = await open('many-pages.pdf')
  await expect(pageField(page)).toHaveValue('1')
  await pageField(page).fill('3')
  await pageField(page).press('Enter')
  await expect.poll(async () => Math.round((await pageBox(page, 3)).y)).toBe(56) // just under the 48px header
  await expect(pageField(page)).toHaveValue('3')
  await expect(page.locator('.os-page[data-page="3"] canvas')).toHaveCount(1)
  // The field's text is selected after Enter: typing again replaces it.
  await page.keyboard.type('5')
  await page.keyboard.press('Enter')
  await expect.poll(async () => Math.round((await pageBox(page, 5)).y)).toBe(56)
  await pageField(page).fill('3')
  await pageField(page).press('Enter')
  // Zooming keeps that page at the top.
  await zoom(page).selectOption('50')
  await expect.poll(async () => Math.round((await pageBox(page, 3)).y)).toBe(56)
  await expect(pageField(page)).toHaveValue('3')
  // The last page cannot reach the top; the field still names it. Scrolling then updates the field.
  await pageField(page).fill('999')
  await pageField(page).press('Enter')
  await expect(pageField(page)).toHaveValue('20')
  await expect(page.locator('.os-page[data-page="20"]')).toBeInViewport()
  await page.mouse.move(600, 400)
  await page.mouse.wheel(0, -100_000)
  await expect(pageField(page)).toHaveValue('1')
  expect(errors).toEqual([])
})

test('go to page while reading is the user scrolling: follow pauses and "Scroll to listening" shows', async () => {
  h = await launchWithExtension({ audioMs: 1500 })
  const { page, errors } = await open('many-pages.pdf')
  await page.locator('.rd-pill__main button').click()
  await expect(page.locator('.os-bands--reading .os-band').first()).toBeVisible({ timeout: 5000 })
  await pageField(page).fill('12')
  await pageField(page).press('Enter')
  await expect(page.locator('.rd-scroll-to')).toBeVisible()
  const calls = h.mock.calls.length
  await expect.poll(() => h.mock.calls.length, { timeout: 10_000 }).toBeGreaterThan(calls + 1)
  await expect(pageField(page)).toHaveValue('12') // not yanked back by the next sentences
  expect(errors).toEqual([])
})
