import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { MAX_LIVE_CANVASES } from '../../src/pages/pdf/page-cache'
import { evalInOffscreen, launchWithExtension } from './fixtures'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>

// What the viewer reads from tests/fixtures/text.pdf (scripts/make-pdf-fixtures.mjs).
const TEXT_PDF = [
  'Reading a PDF aloud is an example of what this extension does.',
  'The second paragraph has two sentences.',
  'It ends on this line.',
  'Page two has one paragraph only.',
]
const NO_TEXT = 'This PDF has no text layer. OCR is not supported yet.'
const FILE_PDF = pathToFileURL(path.resolve(import.meta.dirname, '../fixtures/text.pdf')).href

let h: Harness
test.afterEach(async () => {
  await h?.close()
})

const viewerUrl = (src: string) => `chrome-extension://${h.extensionId}/src/pages/pdf/viewer.html?src=${encodeURIComponent(src)}`

async function tabIdOf(url: string): Promise<number> {
  const id = await h.sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url)
  if (typeof id !== 'number') throw new Error(`no tab for ${url}`)
  return id
}

/** Opens the viewer for `src`; records page errors and evt/sentence indexes addressed to it. */
async function openViewer(src: string): Promise<{ page: Page; tabId: number; errors: Error[] }> {
  const page = await h.context.newPage()
  const errors: Error[] = []
  page.on('pageerror', (e) => errors.push(e))
  const url = viewerUrl(src)
  await page.goto(url)
  await page.locator('.rd-pill').waitFor()
  await page.evaluate(() => {
    const w = window as unknown as { __sentences: number[] }
    w.__sentences = []
    chrome.runtime.onMessage.addListener((m: { type?: string; index?: number }) => {
      if (m?.type === 'evt/sentence') w.__sentences.push(m.index!)
      return undefined
    })
  })
  return { page, tabId: await tabIdOf(url), errors }
}

const status = (p: Page) => p.locator('.rd-shell').getAttribute('data-status')
/** The pill's big button: Play / Pause / Resume / Retry (its aria-label). */
const mainButton = (p: Page) => p.locator('.rd-pill__main button')
const reading = (p: Page) => p.locator('.textLayer span.os-reading')
const readingText = (p: Page) => reading(p).evaluateAll((els) => els.map((e) => e.textContent))
const hasOffscreen = () =>
  h.sw.evaluate(async () =>
    (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType] })).length > 0)

test.describe('reading a PDF in the viewer', () => {
  test('leaves out running headers and page numbers until the switch is turned off', async () => {
    h = await launchWithExtension({ audioMs: 2500 })
    const { page, errors } = await openViewer(h.pageUrl('list.pdf'))
    await expect(mainButton(page)).toBeEnabled()
    await mainButton(page).click()
    await expect.poll(() => h.mock.calls[0]?.input).toBe('Consider the following agreement between two parties:')

    await page.getByRole('button', { name: 'Settings' }).click()
    const sw = page.getByRole('switch', { name: /Skip page numbers/ })
    await expect(sw).toHaveAttribute('aria-checked', 'true')
    const reloaded = page.waitForEvent('load')
    await sw.click()
    await reloaded
    await expect(mainButton(page)).toBeEnabled()
    h.mock.calls.length = 0
    await mainButton(page).click()
    await expect.poll(() => h.mock.calls.some((c) => c.input.includes('Chapter 3 Options and Futures'))).toBe(true)
    expect(errors).toEqual([])
  })

  test('reads text.pdf, highlights the text-layer spans and follows the sentence', async () => {
    h = await launchWithExtension({ audioMs: 2500 })
    const { page, tabId, errors } = await openViewer(h.pageUrl('text.pdf'))
    await expect(page.locator('.os-page')).toHaveCount(2)
    await expect(mainButton(page)).toHaveAttribute('aria-label', 'Play')
    await expect(mainButton(page)).toBeEnabled()
    await expect(page.locator('button[aria-label="Read selection"]')).toHaveCount(0)

    await mainButton(page).click()
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe(TEXT_PDF[0])
    // The first sentence covers both lines of the first paragraph: two text-layer spans.
    await expect.poll(() => readingText(page), { timeout: 5000 }).toEqual([
      'Reading a PDF aloud is an exam-',
      'ple of what this extension does.',
    ])
    await expect.poll(() => status(page)).toBe('playing')
    await expect(page.locator('.rd-shell')).toHaveAttribute('data-position', `1 / ${TEXT_PDF.length}`)
    expect(
      await h.sw.evaluate(async () => ((await chrome.storage.session.get('snapshot')).snapshot as { sourceTabId?: number }).sourceTabId),
    ).toBe(tabId)

    await page.getByRole('button', { name: 'Next sentence' }).click()
    await expect.poll(() => readingText(page)).toEqual(['The second paragraph has two sentences. It'])
    await page.getByRole('button', { name: 'Next sentence' }).click()
    await expect.poll(() => readingText(page)).toEqual(['The second paragraph has two sentences. It', 'ends on this line.'])
    await page.getByRole('button', { name: 'Next sentence' }).click()
    // The next sentence is on page 2: its page is rendered on demand and highlighted there.
    await expect.poll(() => readingText(page)).toEqual(['Page two has one paragraph only.'])
    await expect(page.locator('.os-page[data-page="2"] .os-reading')).toHaveCount(1)
    await expect.poll(() => h.mock.calls.some((c) => c.input === TEXT_PDF[3])).toBe(true)
    const seen = await page.evaluate(() => (window as unknown as { __sentences: number[] }).__sentences)
    expect(seen).toContain(1)
    expect(seen.at(-1)).toBe(3)

    expect(errors).toEqual([])
  })

  test('the side panel on the viewer tab hides "Read selection" and its pause controls the viewer reading', async () => {
    h = await launchWithExtension({ audioMs: 4000 })
    const { page, tabId } = await openViewer(h.pageUrl('text.pdf'))
    await expect(mainButton(page)).toBeEnabled()
    await mainButton(page).click()
    await expect.poll(() => status(page), { timeout: 5000 }).toBe('playing')

    const panel = await h.context.newPage()
    await panel.goto(`chrome-extension://${h.extensionId}/src/pages/sidepanel/index.html?tabId=${tabId}`)
    await expect(panel.getByText('Use the controls in the reader tab.')).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Read selection' })).toHaveCount(0)
    await expect(panel.locator('.rd-pill__main button')).toHaveAttribute('aria-label', 'Pause')
    await panel.locator('.rd-pill__main button').click()
    await expect.poll(() => status(page)).toBe('paused')
    await expect(mainButton(page)).toHaveAttribute('aria-label', 'Resume')
  })
})

test.describe('PDFs the viewer cannot read', () => {
  test('a scanned PDF shows the no-text message and the no-text error, and reads nothing', async () => {
    h = await launchWithExtension()
    const { page, errors } = await openViewer(h.pageUrl('scanned.pdf'))
    await expect(page.locator('.pdf-notice[data-notice-kind="no-text"]')).toContainText(NO_TEXT)
    await expect.poll(() => status(page)).toBe('error')
    await expect(page.locator('.rd-shell')).toHaveAttribute('data-error-kind', 'no-text')
    await expect(mainButton(page)).toBeDisabled()
    await expect(page.locator('.os-page')).toHaveCount(1) // the page itself is still shown
    await page.waitForTimeout(500)
    expect(h.mock.calls).toEqual([])
    expect(await hasOffscreen()).toBe(false)
    expect(errors).toEqual([])
  })

  test('a file:// PDF opens and is read once file:///* is granted (patched copy of dist/)', async () => {
    h = await launchWithExtension({ audioMs: 2500 }, undefined, { extraHostPermissions: ['file:///*'] })
    const allowed = await h.sw.evaluate(() => chrome.extension.isAllowedFileSchemeAccess())
    test.skip(!allowed, 'This Chrome does not report "Allow access to file URLs" on for a --load-extension extension')
    expect(await h.sw.evaluate(() => chrome.permissions.contains({ origins: ['file:///*'] }))).toBe(true)
    const { page, errors } = await openViewer(FILE_PDF)
    await expect(page.locator('.os-page')).toHaveCount(2)
    await expect(page.locator('.pdf-notice')).toHaveCount(0)
    await expect(mainButton(page)).toHaveAttribute('aria-label', 'Play')
    await expect(mainButton(page)).toBeEnabled()
    await mainButton(page).click()
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe(TEXT_PDF[0])
    await expect(reading(page).first()).toBeVisible({ timeout: 5000 })
    expect(errors).toEqual([])
  })

  test('a file that is not a PDF shows a clear error', async () => {
    h = await launchWithExtension()
    const bad = await openViewer(h.pageUrl('not-a-pdf.pdf'))
    await expect(bad.page.locator('.pdf-notice[data-notice-kind="invalid"]')).toContainText('not a valid PDF')
    expect(bad.errors).toEqual([])
    expect(h.mock.calls).toEqual([])
  })

  test('a password-protected PDF asks for the password, then opens and is read', async () => {
    h = await launchWithExtension()
    const { page, errors } = await openViewer(h.pageUrl('locked.pdf'))
    const card = page.locator('.pdf-notice[data-notice-kind="password"]')
    await expect(card).toContainText('This file is locked')
    const field = card.getByLabel('Password', { exact: true })
    await expect(field).toBeFocused()
    await field.fill('wrong')
    await field.press('Enter')
    await expect(card).toContainText('Wrong password')
    await expect(field).toHaveValue('')
    await field.fill('secret')
    await card.getByRole('button', { name: 'Open' }).click()
    await expect(card).toHaveCount(0)
    await mainButton(page).click()
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe('Secret text.')
    expect(errors).toEqual([])
  })
})

test.describe('viewer robustness', () => {
  test('a file name with a raw "%" opens and is read (no hang on the title)', async () => {
    h = await launchWithExtension()
    const { page, errors } = await openViewer(h.pageUrl('100%.pdf'))
    await expect(mainButton(page)).toBeEnabled({ timeout: 5000 })
    await expect(page).toHaveTitle('100%.pdf – openspeech_phonon')
    await mainButton(page).click()
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe(TEXT_PDF[0])
    expect(errors).toEqual([])
  })

  test('a non-UTF-8 escape in the name shows a visible error instead of hanging', async () => {
    h = await launchWithExtension()
    const { page, errors } = await openViewer(h.pageUrl('caf%E9.pdf')) // not served: 404
    await expect(page.locator('.pdf-notice[data-notice-kind="network"]')).toBeVisible({ timeout: 5000 })
    await expect(page).toHaveTitle('caf%E9.pdf – openspeech_phonon')
    await expect(page.getByText('Opening the PDF…')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test(`scrolling a 20-page PDF never keeps more than ${MAX_LIVE_CANVASES} canvases, and pages redraw when revisited`, async () => {
    h = await launchWithExtension()
    const { page, errors } = await openViewer(h.pageUrl('many-pages.pdf'))
    await expect(page.locator('.os-page')).toHaveCount(20)
    await expect(mainButton(page)).toBeEnabled()
    const live = () => page.locator('#pages canvas').count()
    let max = 0
    for (let n = 1; n <= 20; n++) {
      await page.locator(`.os-page[data-page="${n}"]`).scrollIntoViewIfNeeded()
      await expect(page.locator(`.os-page[data-page="${n}"][data-canvas="live"]`)).toHaveCount(1)
      max = Math.max(max, await live())
      expect(await live()).toBeLessThanOrEqual(MAX_LIVE_CANVASES)
    }
    expect(max).toBeGreaterThan(1)
    // Page 1 lost its canvas but kept its text layer (highlighting still works there) and its size.
    await expect(page.locator('.os-page[data-page="1"]')).not.toHaveAttribute('data-canvas', 'live')
    await expect(page.locator('.os-page[data-page="1"] .textLayer span')).toHaveCount(1)
    const box = await page.locator('.os-page[data-page="1"]').boundingBox()
    expect(Math.round(box!.height)).toBe(1188)
    // Coming back redraws it.
    await page.locator('.os-page[data-page="1"]').scrollIntoViewIfNeeded()
    await expect(page.locator('.os-page[data-page="1"][data-canvas="live"] canvas')).toHaveCount(1)
    expect(await live()).toBeLessThanOrEqual(MAX_LIVE_CANVASES)
    expect(errors).toEqual([])
  })
})

test.describe('side panel "Read this PDF"', () => {
  test('opens a localhost .pdf tab in the viewer without asking for a permission it already has', async () => {
    h = await launchWithExtension()
    const pdfUrl = h.pageUrl('text.pdf')
    // Opened by the worker: Chrome shows (or downloads) the PDF itself, which a Playwright goto would not wait on.
    const tabId = await h.sw.evaluate(async (url) => (await chrome.tabs.create({ url, active: true })).id!, pdfUrl)
    await expect
      .poll(() => h.sw.evaluate(async (id) => (await chrome.tabs.get(id)).url, tabId), { timeout: 5000 })
      .toBe(pdfUrl)

    const panel = await h.context.newPage()
    await panel.goto(`chrome-extension://${h.extensionId}/src/pages/sidepanel/index.html?tabId=${tabId}`)
    const button = panel.getByRole('button', { name: 'Read this PDF' })
    await expect(button).toBeVisible()
    await panel.evaluate(() => {
      const w = window as unknown as { __perm: { contains: unknown[]; request: unknown[] } }
      w.__perm = { contains: [], request: [] }
      const p = chrome.permissions
      const contains = p.contains.bind(p)
      const request = p.request.bind(p)
      ;(p as { contains: unknown }).contains = (q: chrome.permissions.Permissions) => (w.__perm.contains.push(q), contains(q))
      ;(p as { request: unknown }).request = (q: chrome.permissions.Permissions) => (w.__perm.request.push(q), request(q))
    })
    await button.click()
    await expect
      .poll(() => h.sw.evaluate(async (id) => (await chrome.tabs.get(id)).url, tabId), { timeout: 5000 })
      .toBe(viewerUrl(pdfUrl))
    const perm = await panel.evaluate(() => (window as unknown as { __perm: unknown }).__perm)
    expect(perm).toEqual({ contains: [{ origins: [`${new URL(pdfUrl).origin}/*`] }], request: [] })
  })
})

test.describe('reader shell: themes, hover and click-to-jump', () => {
  /** A text-layer span of text.pdf by its exact text (its page is rendered first). */
  const span = (p: Page, text: string) => p.locator('.textLayer span').filter({ hasText: new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
  /** The tint over a span: '' (none), 'hover' or 'reading' (page bands, sentence-bands.ts). */
  const bg = (p: Page, text: string) => span(p, text).evaluate((e) => {
    // The page bands (sentence-bands.ts) covering the span's centre: '' (none), 'hover', 'reading'.
    const r = e.getBoundingClientRect()
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    const bands = [...(e.closest('.os-page')?.querySelectorAll('.os-band') ?? [])].filter((b) => {
      const q = b.getBoundingClientRect()
      return x >= q.left && x <= q.right && y >= q.top && y <= q.bottom && getComputedStyle(b).backgroundColor !== 'rgba(0, 0, 0, 0)'
    })
    return bands.map((b) => b.parentElement!.className.replace('os-bands os-bands--', '')).sort().join('+')
  })
  const theme = (p: Page) => p.evaluate(() => document.documentElement.getAttribute('data-theme'))
  async function ready(p: Page): Promise<void> {
    await expect(mainButton(p)).toBeEnabled({ timeout: 5000 })
    await expect(span(p, 'Page two has one paragraph only.')).toHaveCount(1, { timeout: 5000 })
  }

  test('renders dark and light from the system preference, with white pages', async () => {
    h = await launchWithExtension()
    const backgrounds: string[] = []
    for (const colorScheme of ['dark', 'light'] as const) {
      const page = await h.context.newPage()
      await page.emulateMedia({ colorScheme })
      await page.goto(viewerUrl(h.pageUrl('text.pdf')))
      await ready(page)
      await expect.poll(() => theme(page)).toBe(colorScheme)
      await expect(page.locator('.rd-header')).toContainText('text.pdf')
      expect(await page.locator('.os-page').first().evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(255, 255, 255)')
      await expect(page.locator('.os-page[data-page="1"] canvas')).toHaveCount(1)
      backgrounds.push(await page.evaluate(() => getComputedStyle(document.body).backgroundColor))
      await page.close()
    }
    expect(backgrounds[0]).not.toBe(backgrounds[1])
  })

  test('the theme control switches the theme and it persists across a reload', async () => {
    h = await launchWithExtension()
    const { page, errors } = await openViewer(h.pageUrl('text.pdf'))
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(() => theme(page)).toBe('dark')
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('radio', { name: 'Light' }).click()
    await expect.poll(() => theme(page)).toBe('light')
    await page.reload()
    await ready(page)
    await expect.poll(() => theme(page)).toBe('light')
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(page.getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true')
    expect(errors).toEqual([])
  })

  test('hovering a sentence tints its spans only, and the tint clears on leave', async () => {
    h = await launchWithExtension()
    const { page, errors } = await openViewer(h.pageUrl('text.pdf'))
    await ready(page)
    const first = 'Reading a PDF aloud is an exam-'
    const second = 'ple of what this extension does.'
    const other = 'ends on this line.'
    const before = await bg(page, first)
    await span(page, first).hover()
    await expect.poll(() => bg(page, first)).not.toBe(before)
    await expect.poll(() => bg(page, second)).not.toBe(before) // the same sentence's other line
    expect(await bg(page, other)).toBe(before)
    await expect(span(page, first)).toHaveClass(/os-hover/)
    await expect(span(page, first)).toHaveCSS('cursor', 'pointer')
    await page.mouse.move(2, 400) // the canvas beside the page: no sentence
    await expect.poll(() => bg(page, first)).toBe(before)
    await expect(page.locator('.os-hover')).toHaveCount(0)
    await span(page, other).hover()
    await expect(page.locator('.os-hover')).toHaveCount(2) // sentence 2 starts in the shared line "...sentences. It"
    await page.locator('.rd-header').hover() // leaves the pages container
    await expect(page.locator('.os-hover')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('clicking a sentence while playing jumps there, backwards too (the band wins over the hover tint)', async () => {
    h = await launchWithExtension({ audioMs: 4000 })
    const { page, errors } = await openViewer(h.pageUrl('text.pdf'))
    await ready(page)
    // Start on page 2 (the last sentence): no prefetch can ever ask for sentence 0.
    await span(page, 'Page two has one paragraph only.').click()
    await expect.poll(() => status(page), { timeout: 5000 }).toBe('playing')
    await expect.poll(() => readingText(page)).toEqual(['Page two has one paragraph only.'])
    expect(h.mock.calls.map((c) => c.input)).toEqual([TEXT_PDF[3]])
    const last = 'Page two has one paragraph only.'
    const band = await bg(page, last)
    await span(page, last).hover()
    await expect(span(page, last)).toHaveClass(/os-hover/)
    expect(await bg(page, last)).toBe(band)

    const n = h.mock.calls.length
    await span(page, 'Reading a PDF aloud is an exam-').click() // a backward jump
    await expect.poll(() => h.mock.calls[n]?.input, { timeout: 5000 }).toBe(TEXT_PDF[0])
    await expect.poll(() => readingText(page)).toEqual(['Reading a PDF aloud is an exam-', 'ple of what this extension does.'])
    expect(errors).toEqual([])
  })

  test('clicking a sentence while idle starts reading there', async () => {
    h = await launchWithExtension({ audioMs: 2500 })
    const { page, errors } = await openViewer(h.pageUrl('text.pdf'))
    await ready(page)
    await span(page, 'ends on this line.').click()
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe(TEXT_PDF[2])
    await expect.poll(() => status(page)).toBe('playing')
    expect(errors).toEqual([])
  })

  test('selecting text by dragging or double-clicking does not jump or start reading', async () => {
    h = await launchWithExtension()
    const { page, errors } = await openViewer(h.pageUrl('text.pdf'))
    await ready(page)
    const box = (await span(page, 'Page two has one paragraph only.').boundingBox())!
    const y = box.y + box.height / 2
    await page.mouse.move(box.x + 4, y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, y, { steps: 6 })
    await page.mouse.up()
    expect((await page.evaluate(() => getSelection()?.toString() ?? '')).length).toBeGreaterThan(0)
    await span(page, 'ends on this line.').dblclick()
    await page.waitForTimeout(800)
    expect(h.mock.calls).toEqual([])
    expect(await status(page)).toBe('idle')
    expect(errors).toEqual([])
  })

  test('Play from idle starts at the first sentence of the page in view', async () => {
    h = await launchWithExtension({ audioMs: 2500 })
    const { page, errors } = await openViewer(h.pageUrl('text.pdf'))
    await ready(page)
    await page.locator('.os-page[data-page="2"]').evaluate((e) => e.scrollIntoView({ block: 'start' }))
    await mainButton(page).click()
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe(TEXT_PDF[3])
    expect(errors).toEqual([])
  })

  for (const width of [1280, 320]) {
    test(`at ${width}px the pill fits the window and never covers the last lines`, async () => {
      h = await launchWithExtension()
      const { page, errors } = await openViewer(h.pageUrl('text.pdf'))
      await page.setViewportSize({ width, height: 640 })
      await ready(page)
      const pill = (await page.locator('.rd-pill').boundingBox())!
      expect(pill.x).toBeGreaterThanOrEqual(0)
      expect(pill.x + pill.width).toBeLessThanOrEqual(width)
      for (const name of ['Mute', 'Previous sentence', 'Play', 'Next sentence']) {
        await expect(page.locator('.rd-pill').getByRole('button', { name, exact: true })).toBeVisible()
      }
      if (width >= 1000) expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      else {
        // The page is wider than the window: the window itself scrolls sideways to the page's right edge.
        await page.evaluate(() => window.scrollTo(document.documentElement.scrollWidth, 0))
        const p1 = (await page.locator('.os-page[data-page="1"]').boundingBox())!
        expect(p1.x + p1.width).toBeLessThanOrEqual(width)
        expect(p1.x + p1.width).toBeGreaterThan(width - 40)
        const pillNow = (await page.locator('.rd-pill').boundingBox())!
        expect(pillNow.x).toBeGreaterThanOrEqual(0) // the fixed pill stays in the window
        expect(pillNow.x + pillNow.width).toBeLessThanOrEqual(width)
      }
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      const last = (await page.locator('.os-page[data-page="2"]').boundingBox())!
      const pillAfter = (await page.locator('.rd-pill').boundingBox())!
      expect(last.y + last.height).toBeLessThanOrEqual(pillAfter.y)
      expect(errors).toEqual([])
    })
  }
})

test.describe('reader shell: the pill\'s popovers', () => {
  const settings = () =>
    h.sw.evaluate(async () => ((await chrome.storage.sync.get('settings')).settings ?? {}) as { speed?: number; voice?: string; autoSpeed?: boolean })
  async function inViewport(p: Page, name: string, anchor: ReturnType<Page['locator']>): Promise<void> {
    const dialog = p.getByRole('dialog', { name })
    await expect(dialog).toBeVisible()
    await expect(dialog).not.toHaveCSS('opacity', '0') // placed (measuring is done at opacity 0)
    const box = (await dialog.boundingBox())!
    const vp = p.viewportSize()!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(vp.width)
    expect(box.y + box.height).toBeLessThanOrEqual(vp.height)
    // The dialog opens above the chip that opened it (the pill stays at its normal place, at the bottom).
    const a = (await anchor.boundingBox())!
    expect(box.y + box.height).toBeLessThanOrEqual(a.y)
    expect(a.y + a.height).toBeGreaterThan(vp.height - 80)
  }
  const speedChip = (p: Page) => p.locator('.rd-pill button[aria-label^="Speed:"]')
  const voiceChip = (p: Page) => p.locator('.rd-pill button[aria-label^="Voice:"]')

  test('Speed: inside the window; a preset and auto speed are saved and the preset reaches the audio', async () => {
    h = await launchWithExtension({ audioMs: 4000 })
    const { page, errors } = await openViewer(h.pageUrl('text.pdf'))
    await expect(mainButton(page)).toBeEnabled({ timeout: 5000 })
    await speedChip(page).click()
    await inViewport(page, 'Playback speed', speedChip(page))
    await page.getByRole('dialog', { name: 'Playback speed' }).getByRole('button', { name: '1.5×', exact: true }).click()
    await expect.poll(async () => (await settings()).speed).toBe(1.5)
    await page.getByRole('switch', { name: /Speed up automatically/ }).click()
    await expect.poll(async () => (await settings()).autoSpeed).toBe(true)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(speedChip(page)).toHaveAttribute('aria-label', 'Speed: 1.5')

    await mainButton(page).click()
    await expect.poll(() => status(page), { timeout: 5000 }).toBe('playing')
    await expect
      .poll(() => evalInOffscreen(h.context, () =>
        (window as unknown as { __openspeech: { audioState(): { playbackRate: number } } }).__openspeech.audioState().playbackRate))
      .toBe(1.5)
    expect(errors).toEqual([])
  })

  test('Voice: inside the window, search filters, the chosen voice is saved and used by the next synth call', async () => {
    h = await launchWithExtension({ audioMs: 2500 })
    const { page, errors } = await openViewer(h.pageUrl('text.pdf'))
    await expect(mainButton(page)).toBeEnabled({ timeout: 5000 })
    await voiceChip(page).click()
    await inViewport(page, 'Voices', voiceChip(page))
    const dialog = page.getByRole('dialog', { name: 'Voices' })
    await expect(dialog.locator('.rd-voices__item')).toHaveCount(3) // the mock's voices
    await dialog.getByRole('searchbox', { name: 'Search voices' }).fill('mar')
    await expect(dialog.locator('.rd-voices__item .rd-voices__name')).toHaveText(['marius'])
    await dialog.getByRole('button', { name: 'marius', exact: true }).click()
    await expect.poll(async () => (await settings()).voice).toBe('marius')
    await expect(voiceChip(page)).toHaveAttribute('aria-label', 'Voice: marius')
    await mainButton(page).click()
    await expect.poll(() => h.mock.calls[0]?.voice, { timeout: 5000 }).toBe('marius')
    expect(errors).toEqual([])
  })

  test('at 320px both popovers stay inside the window', async () => {
    h = await launchWithExtension()
    const { page, errors } = await openViewer(h.pageUrl('text.pdf'))
    await page.setViewportSize({ width: 320, height: 640 })
    await expect(mainButton(page)).toBeEnabled({ timeout: 5000 })
    await speedChip(page).click()
    await inViewport(page, 'Playback speed', speedChip(page))
    await page.keyboard.press('Escape')
    await voiceChip(page).click()
    await inViewport(page, 'Voices', voiceChip(page))
    expect(errors).toEqual([])
  })
})
