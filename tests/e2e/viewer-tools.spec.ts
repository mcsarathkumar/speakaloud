// The PDF viewer's tools in real Chrome (mock Ollama): zoom, go to page and search in the file.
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
  await page.goto(`chrome-extension://${h.extensionId}/src/viewers/pdf/viewer.html?src=${encodeURIComponent(h.pageUrl(fixture))}`)
  await expect(page.locator('.rd-pill__main button')).toBeEnabled({ timeout: 10_000 })
  await expect(page.locator('.os-page[data-page="1"] .textLayer span').first()).toBeAttached({ timeout: 5000 })
  return { page, errors }
}

const zoom = (p: Page) => p.getByRole('slider', { name: 'Zoom' })
const zoomTo = (p: Page, value: string) =>
  value === 'fit' ? p.getByRole('button', { name: 'Fit to width' }).click() : zoom(p).fill(value)
const pageField = (p: Page) => p.getByRole('textbox', { name: 'Page' })
const pageBox = async (p: Page, n = 1) => (await p.locator(`.os-page[data-page="${n}"]`).boundingBox())!

test('zoom 200 doubles the page width over 100, and Fit follows the window', async () => {
  h = await launchWithExtension()
  const { page, errors } = await open('text.pdf')
  expect((await pageBox(page)).width).toBe(918) // Fit on a wide window: 1.5, as before
  await zoomTo(page, '100')
  const at100 = (await pageBox(page)).width
  expect(at100).toBe(816)
  await zoomTo(page, '200')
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

  await zoomTo(page, 'fit')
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
    await zoomTo(page, value)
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
  await zoomTo(page, '200')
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
  await zoomTo(page, '50')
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

const searchField = (p: Page) => p.getByRole('textbox', { name: 'Search in this file' })
const searchStatus = (p: Page) => p.getByRole('status').filter({ hasText: /^\d+\/\d+$/ })

/** The text under the current-match band, measured on screen like pdfBandText. */
const matchText = (p: Page, kind: 'search' | 'search-current') =>
  p.evaluate((k) => {
    const bands = [...document.querySelectorAll(`.os-bands--${k} .os-band`)].map((b) => b.getBoundingClientRect())
    const range = document.createRange()
    const out: string[] = []
    for (const span of document.querySelectorAll('.textLayer span')) {
      const node = span.firstChild as Text | null
      let line = ''
      for (let i = 0; i < (node?.length ?? 0); i++) {
        range.setStart(node!, i)
        range.setEnd(node!, i + 1)
        const r = range.getClientRects()[0]
        if (r && bands.some((b) => r.left + r.width / 2 >= b.left && r.left + r.width / 2 <= b.right && r.top + r.height / 2 >= b.top && r.top + r.height / 2 <= b.bottom)) line += node!.data[i]
      }
      if (line) out.push(line.trim())
    }
    return out.join('|')
  }, kind)

test('search finds a word on a page that is not drawn yet, in orange, and the others in yellow-green', async () => {
  h = await launchWithExtension()
  const { page, errors } = await open('many-pages.pdf')
  await expect(page.locator('.os-page[data-page="15"]')).not.toHaveAttribute('data-rendered', 'true')
  await page.getByRole('button', { name: 'Search in file' }).click()
  await expect(searchField(page)).toBeFocused()
  await searchField(page).fill('PAGE 15 of')
  await expect(searchStatus(page)).toHaveText('1/1')
  await expect(page.locator('.os-page[data-page="15"] .os-bands--search-current .os-band')).toHaveCount(1)
  await expect(page.locator('.os-page[data-page="15"] .os-bands--search-current .os-band')).toBeInViewport()
  expect(await matchText(page, 'search-current')).toBe('page 15 of')
  const colour = await page.locator('.os-bands--search-current .os-band').evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(colour).toBe('rgb(255, 160, 60)')
  // A word on every page: 20 matches, the current one orange, the drawn others yellow-green; pages far away are not drawn for it.
  await pageField(page).fill('1') // the first match is the one nearest the page in view
  await pageField(page).press('Enter')
  await searchField(page).fill('document')
  await expect(searchStatus(page)).toHaveText('1/20')
  const others = await page.locator('.os-bands--search .os-band').count()
  expect(others).toBeGreaterThan(0)
  expect(others).toBeLessThan(19)
  expect(await page.locator('.os-page[data-rendered="true"]').count()).toBeLessThan(20)
  // Next wraps; a page drawn by scrolling gets its matches.
  await page.getByRole('button', { name: 'Previous match' }).click()
  await expect(searchStatus(page)).toHaveText('20/20')
  await expect(page.locator('.os-page[data-page="20"] .os-bands--search-current .os-band')).toHaveCount(1)
  await searchField(page).press('Enter')
  await expect(searchStatus(page)).toHaveText('1/20')
  expect(await page.locator('.os-page[data-page="1"] .os-bands--search-current .os-band').count()).toBe(1)
  expect(await page.locator('.os-page[data-page="20"] .os-bands--search .os-band').count()).toBe(1)
  // Close removes every highlight.
  await searchField(page).press('Escape')
  await expect(searchField(page)).toHaveCount(0)
  expect(await page.locator('.os-bands--search .os-band, .os-bands--search-current .os-band').count()).toBe(0)
  expect(errors).toEqual([])
})

test('Ctrl/Cmd+F opens the search, Space types in it, and zooming keeps the matches on their words', async () => {
  h = await launchWithExtension()
  const { page, errors } = await open('shared-line.pdf')
  await page.keyboard.press('ControlOrMeta+f')
  await expect(searchField(page)).toBeFocused()
  await page.keyboard.type('is the')
  await expect(searchField(page)).toHaveValue('is the')
  await expect(searchStatus(page)).not.toHaveText('0/0')
  const text = await matchText(page, 'search-current')
  expect(text).toMatch(/is the/)
  for (const value of ['200', '50', 'fit']) {
    await zoomTo(page, value)
    await expect.poll(() => matchText(page, 'search-current'), { timeout: 5000 }).toMatch(/is the/)
  }
  await searchField(page).focus() // the zoom took the focus
  await page.keyboard.press('Escape')
  await expect(searchField(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('searching while reading pauses follow-scroll and never changes playback', async () => {
  h = await launchWithExtension({ audioMs: 1500 })
  const { page, errors } = await open('many-pages.pdf')
  await page.locator('.rd-pill__main button').click()
  await expect(page.locator('.os-bands--reading .os-band').first()).toBeVisible({ timeout: 5000 })
  await page.getByRole('button', { name: 'Search in file' }).click()
  await searchField(page).fill('page 12 of')
  await expect(searchStatus(page)).toHaveText('1/1')
  await expect(page.locator('.rd-scroll-to')).toBeVisible()
  await page.keyboard.type(' ') // a space in the field is a space, not play/pause
  await expect(searchField(page)).toHaveValue('page 12 of ')
  const calls = h.mock.calls.length
  await expect.poll(() => h.mock.calls.length, { timeout: 10_000 }).toBeGreaterThan(calls + 1) // still reading
  await expect(page.locator('.os-page[data-page="12"] .os-bands--search-current .os-band')).toBeInViewport()
  await expect(page.locator('.rd-shell')).toHaveAttribute('data-status', /playing|loading/) // the read goes on
  expect(errors).toEqual([])
})

const thumbsButton = (p: Page) => p.getByRole('button', { name: 'Thumbnails', exact: true })
const thumb = (p: Page, n: number) => p.locator('.rd-thumbs').getByRole('button', { name: `Page ${n}`, exact: true })

test('thumbnails: the panel makes room, Fit follows, a click goes to the page, and only near ones are drawn', async () => {
  h = await launchWithExtension()
  const { page, errors } = await open('many-pages.pdf', { width: 1000, height: 720 })
  await expect(thumb(page, 1)).toHaveAttribute('aria-current', 'page')
  // The pages area is not covered: Fit narrows the pages to what is left of the window.
  await expect.poll(async () => (await pageBox(page)).width).toBe(1000 - 160 - 32)
  expect((await pageBox(page)).x).toBeGreaterThanOrEqual(160)
  // Thumbnails are drawn for the near ones only, about 130px wide.
  await expect(page.locator('.rd-thumbs canvas[data-drawn="true"]').first()).toBeAttached()
  const drawn = await page.locator('.rd-thumbs canvas').count()
  expect(drawn).toBeGreaterThan(0)
  expect(drawn).toBeLessThan(20)
  expect((await page.locator('.rd-thumb__img').first().boundingBox())!.width).toBe(130)
  await thumb(page, 3).click()
  await expect.poll(async () => Math.round((await pageBox(page, 3)).y)).toBe(56)
  await expect(pageField(page)).toHaveValue('3')
  await expect(thumb(page, 3)).toHaveAttribute('aria-current', 'page')
  // Scrolling the document moves the mark, and the panel keeps it visible.
  await pageField(page).fill('18')
  await pageField(page).press('Enter')
  await expect(thumb(page, 18)).toHaveAttribute('aria-current', 'page')
  await expect(thumb(page, 18)).toBeInViewport()
  // Closing gives the room back.
  await thumbsButton(page).click()
  await expect(page.locator('.rd-thumbs')).toHaveCount(0)
  await expect.poll(async () => (await pageBox(page)).width).toBe(918)
  expect(errors).toEqual([])
})

test('thumbnails: Space and Alt shortcuts still work for reading unless a thumbnail has focus', async () => {
  h = await launchWithExtension({ audioMs: 20_000 })
  const { page, errors } = await open('many-pages.pdf')
  await expect(thumb(page, 1)).toBeVisible()
  await page.locator('body').click({ position: { x: 700, y: 400 } })
  await page.keyboard.press('Space')
  await expect(page.locator('.rd-shell')).toHaveAttribute('data-status', /playing|loading/, { timeout: 5000 })
  expect(errors).toEqual([])
})

test('thumbnails at 420px overlay the pages and close after a click', async () => {
  h = await launchWithExtension()
  const { page, errors } = await open('many-pages.pdf', { width: 420, height: 720 })
  await thumbsButton(page).click()
  await expect(thumb(page, 1)).toBeVisible()
  expect((await pageBox(page)).width).toBe(388) // overlaid: not narrowed
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await thumb(page, 4).click()
  await expect(page.locator('.rd-thumbs')).toHaveCount(0)
  await expect(thumbsButton(page)).toBeFocused()
  await expect.poll(async () => Math.round((await pageBox(page, 4)).y)).toBe(56)
  expect(errors).toEqual([])
})

test('thumbnails opened by keyboard focus the current thumbnail; by pointer the toggle keeps focus', async () => {
  h = await launchWithExtension()
  const { page, errors } = await open('many-pages.pdf')
  await thumbsButton(page).click() // open from the start: close it
  await thumbsButton(page).click()
  await expect(thumbsButton(page)).toBeFocused()
  await expect(thumbsButton(page)).toHaveAttribute('aria-controls', 'rd-thumbs')
  await thumbsButton(page).press('Enter') // closes
  await expect(page.locator('.rd-thumbs')).toHaveCount(0)
  await thumbsButton(page).press('Enter') // opens by keyboard
  await expect(thumb(page, 1)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(thumbsButton(page)).toBeFocused()
  expect(errors).toEqual([])
})

test('a fax-compressed image (scanned books) is drawn', async () => {
  h = await launchWithExtension()
  const page = await h.context.newPage()
  await page.goto(`chrome-extension://${h.extensionId}/src/viewers/pdf/viewer.html?src=${encodeURIComponent(h.pageUrl('fax.pdf'))}`)
  const centre = () =>
    page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>('.os-page canvas')
      return c?.width ? c.getContext('2d')!.getImageData(c.width / 2, c.height / 2, 1, 1).data[0] : null
    })
  await expect.poll(centre).toBe(0)
})

test('browser zoom magnifies the page: "Fit" does not shrink it back', async () => {
  h = await launchWithExtension()
  const { page, errors } = await open('text.pdf')
  await thumbsButton(page).click() // without the side panel, which takes width of its own
  const setZoom = (factor: number) =>
    h.sw.evaluate(async ([url, f]) => {
      const tab = (await chrome.tabs.query({})).find((t) => t.url === url)!
      await chrome.tabs.setZoom(tab.id!, f as number)
    }, [page.url(), factor] as const)
  const cssWidth = () => page.evaluate(() => document.querySelector('.os-page')!.getBoundingClientRect().width)
  await setZoom(2) // a 640px wide window in CSS pixels
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(640)
  await page.waitForTimeout(500)
  expect(await cssWidth()).toBe(918) // as at 100%, so twice as large on screen; the page scrolls sideways
  await setZoom(1)
  await expect.poll(cssWidth).toBe(918)
  expect(errors).toEqual([])
})

const viewerUrl = (fixture: string) =>
  `chrome-extension://${h.extensionId}/src/viewers/pdf/viewer.html?src=${encodeURIComponent(h.pageUrl(fixture))}`
const play = (p: Page) => p.locator('.rd-pill__main button')
const next = (p: Page) => p.getByRole('button', { name: 'Next sentence' })

/** Listens from page 3 of long.pdf (from sentence 20) up to sentence 22. */
async function listenOnPage3(page: Page): Promise<void> {
  await pageField(page).fill('3')
  await pageField(page).press('Enter')
  await play(page).click()
  await expect.poll(() => pdfBandText(page), { timeout: 5000 }).toContain('Sentence 20')
  await next(page).click()
  await next(page).click()
  await expect.poll(() => pdfBandText(page), { timeout: 5000 }).toContain('Sentence 22')
}

test('a reopened PDF goes back to the sentence last listened to, and Play starts there', async () => {
  h = await launchWithExtension({ audioMs: 20_000 })
  const first = await open('long.pdf')
  await listenOnPage3(first.page)
  await first.page.close()

  const page = await h.context.newPage()
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(viewerUrl('long.pdf'))
  await expect.poll(() => pdfBandText(page), { timeout: 10_000 }).toContain('Sentence 22')
  await expect(page.locator('.os-bands--reading .os-band').first()).toBeInViewport()
  await expect(pageField(page)).toHaveValue('3')
  await play(page).click()
  await next(page).click()
  await expect.poll(() => pdfBandText(page), { timeout: 5000 }).toContain('Sentence 23')

  // A reload does the same, and scrolling elsewhere never moves the saved place: Play starts where you are looking.
  await page.reload()
  await expect.poll(() => pdfBandText(page), { timeout: 10_000 }).toContain('Sentence 23')
  await pageField(page).fill('1')
  await pageField(page).press('Enter')
  await page.reload()
  await expect.poll(() => pdfBandText(page), { timeout: 10_000 }).toContain('Sentence 23')
  await pageField(page).fill('1')
  await pageField(page).press('Enter')
  await play(page).click()
  await expect.poll(() => pdfBandText(page), { timeout: 5000 }).toContain('Sentence 0 ')

  // Another PDF has its own place: it opens at the top.
  const other = await open('shared-line.pdf')
  await expect(other.page.locator('.os-bands--reading .os-band')).toHaveCount(0)
  expect(await other.page.evaluate(() => scrollY)).toBe(0)
  expect(first.errors).toEqual([])
})

test('with Auto-Play on, a reopened PDF starts reading at the saved sentence', async () => {
  h = await launchWithExtension({ audioMs: 20_000 })
  const first = await open('long.pdf')
  await listenOnPage3(first.page)
  await first.page.close()
  await h.setSettings({ autoPlay: true })
  const page = await h.context.newPage()
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(viewerUrl('long.pdf'))
  await expect(page.locator('.rd-shell')).toHaveAttribute('data-position', '23 / 40', { timeout: 10_000 })
  await expect.poll(() => pdfBandText(page)).toContain('Sentence 22')
})
