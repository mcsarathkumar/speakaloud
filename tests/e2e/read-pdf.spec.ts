import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { MAX_LIVE_CANVASES } from '../../src/pdf/page-cache'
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

const viewerUrl = (src: string) => `chrome-extension://${h.extensionId}/src/pdf/viewer.html?src=${encodeURIComponent(src)}`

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

    // Close stops the read and collapses the pill into a "Listen" button that brings it back.
    await page.getByRole('button', { name: 'Close player' }).click()
    await expect.poll(() => status(page)).toBe('idle')
    await expect(reading(page)).toHaveCount(0)
    await expect(page.locator('.rd-pill')).toHaveCount(0)
    await page.getByRole('button', { name: 'Listen (show player)' }).click()
    await expect(mainButton(page)).toHaveAttribute('aria-label', 'Play')
    expect(errors).toEqual([])
  })

  test('the popup on the viewer tab hides "Read page" and its pause controls the viewer reading', async () => {
    h = await launchWithExtension({ audioMs: 4000 })
    const { page, tabId } = await openViewer(h.pageUrl('text.pdf'))
    await expect(mainButton(page)).toBeEnabled()
    await mainButton(page).click()
    await expect.poll(() => status(page), { timeout: 5000 }).toBe('playing')

    const popup = await h.context.newPage()
    await popup.goto(`chrome-extension://${h.extensionId}/src/popup/index.html?tabId=${tabId}`)
    await expect(popup.getByText('Use the controls in the PDF tab.')).toBeVisible()
    await expect(popup.locator('button[aria-label="Read selection"]')).toHaveCount(0)
    await expect(popup.locator('button[data-main]')).toHaveText('Pause')
    await popup.locator('button[data-main]').click()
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

  test('a file:// PDF without the file:///* permission asks for it (not the file-URL toggle)', async () => {
    h = await launchWithExtension()
    const allowed = await h.sw.evaluate(() => chrome.extension.isAllowedFileSchemeAccess())
    test.skip(!allowed, 'This Chrome does not report "Allow access to file URLs" on for a --load-extension extension')
    expect(await h.sw.evaluate(() => chrome.permissions.contains({ origins: ['file:///*'] }))).toBe(false)
    const { page, errors } = await openViewer(FILE_PDF)
    const notice = page.locator('.pdf-notice[data-notice-kind="file-permission"]')
    await expect(notice).toContainText('openspeech_phonon needs permission to read local files.')
    await expect(notice.getByRole('button', { name: 'Allow access to local files' })).toBeVisible()
    await expect(notice).not.toContainText('Allow access to file URLs')
    await expect(notice.locator('small')).toContainText('XHR failed')
    await expect(mainButton(page)).toBeDisabled()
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

  test('a file that is not a PDF and a password-protected PDF show clear errors', async () => {
    h = await launchWithExtension()
    const bad = await openViewer(h.pageUrl('not-a-pdf.pdf'))
    await expect(bad.page.locator('.pdf-notice[data-notice-kind="invalid"]')).toContainText('not a valid PDF')
    const locked = await openViewer(h.pageUrl('locked.pdf'))
    await expect(locked.page.locator('.pdf-notice[data-notice-kind="password"]')).toContainText('password-protected')
    expect([...bad.errors, ...locked.errors]).toEqual([])
    expect(h.mock.calls).toEqual([])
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

test.describe('popup "Read this PDF"', () => {
  test('opens a localhost .pdf tab in the viewer without asking for a permission it already has', async () => {
    h = await launchWithExtension()
    const pdfUrl = h.pageUrl('text.pdf')
    // Opened by the worker: Chrome shows (or downloads) the PDF itself, which a Playwright goto would not wait on.
    const tabId = await h.sw.evaluate(async (url) => (await chrome.tabs.create({ url, active: true })).id!, pdfUrl)
    await expect
      .poll(() => h.sw.evaluate(async (id) => (await chrome.tabs.get(id)).url, tabId), { timeout: 5000 })
      .toBe(pdfUrl)

    const popup = await h.context.newPage()
    await popup.goto(`chrome-extension://${h.extensionId}/src/popup/index.html?tabId=${tabId}`)
    const button = popup.getByRole('button', { name: 'Read this PDF' })
    await expect(button).toBeVisible()
    await popup.evaluate(() => {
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
    const perm = await popup.evaluate(() => (window as unknown as { __perm: unknown }).__perm)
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
      for (const name of ['Mute', 'Previous sentence', 'Play', 'Next sentence', 'Close player']) {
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
    await dialog.getByRole('button', { name: 'marius' }).click()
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

test.describe('Auto-Skip', () => {
  /** The header's settings menu, then its "Auto-Skip Content" row. */
  const openAutoSkip = async (p: Page) => {
    await p.getByRole('button', { name: 'Settings', exact: true }).click()
    await p.getByRole('dialog', { name: 'Settings', exact: true }).locator('.rd-menu__item').filter({ hasText: 'Auto-Skip Content' }).click()
  }
  // list.pdf: a running header "Chapter 3 Options and Futures" + "Study notes" and a page number on each of 3 pages.
  const HEADER = 'Chapter 3 Options and Futures'
  type Snap = { items: { text: string }[]; index: number }
  const snap = () => h.sw.evaluate(async () => (await chrome.storage.session.get('snapshot')).snapshot as Snap | undefined)
  const storedSkip = (p: Page) => p.evaluate(async () => ((await chrome.storage.sync.get('settings')).settings as { skip?: Record<string, boolean> } | undefined)?.skip)
  const setSkip = (p: Page, patch: Record<string, boolean>) =>
    p.evaluate(async (patch) => {
      const s = ((await chrome.storage.sync.get('settings')).settings ?? {}) as { skip?: object }
      await chrome.storage.sync.set({ settings: { ...s, skip: { ...(s.skip ?? {}), ...patch } } })
    }, patch)

  test('Auto-Skip: list.pdf reads no page numbers or headers by default', async () => {
    h = await launchWithExtension({ audioMs: 150 })
    const { page, errors } = await openViewer(h.pageUrl('list.pdf'))
    await mainButton(page).click()
    await expect.poll(() => h.mock.calls.length, { timeout: 5000 }).toBeGreaterThan(0)
    await expect.poll(() => status(page), { timeout: 30_000 }).toBe('idle')
    const inputs = h.mock.calls.map((c) => c.input)
    expect(inputs.length).toBeGreaterThan(8)
    expect(inputs).toContain('Spot markets settle now')
    for (const t of inputs) {
      expect(['1', '2', '3']).not.toContain(t)
      expect(t).not.toContain(HEADER)
      expect(t).not.toContain('Study notes')
    }
    expect(errors).toEqual([])
  })

  test('toggling headers mid-read keeps the position: paused stays paused at the same sentence', async () => {
    h = await launchWithExtension({ audioMs: 1500 })
    const { page, errors } = await openViewer(h.pageUrl('list.pdf'))
    await mainButton(page).click()
    await expect.poll(async () => (await snap())?.index ?? 0, { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
    await expect.poll(() => status(page)).toBe('playing')
    await mainButton(page).click() // pause
    await expect.poll(() => status(page)).toBe('paused')
    const before = (await snap())!
    const text = before.items[before.index]!.text
    expect(before.items.some((i) => i.text.includes(HEADER))).toBe(false)

    await setSkip(page, { headers: false })
    // Rebuilt with the three headers back; the read is reloaded paused at the same sentence (its new index).
    await expect.poll(async () => (await snap())?.items.length, { timeout: 5000 }).toBe(before.items.length + 3)
    const after = (await snap())!
    expect(after.items[after.index]!.text).toBe(text)
    expect(after.index).toBe(before.index + 1) // page 1's header now comes first
    expect(after.items[0]!.text).toContain(HEADER)
    expect(await status(page)).toBe('paused')
    await expect(page.locator('.rd-shell')).toHaveAttribute('data-position', `${after.index + 1} / ${after.items.length}`)
    await page.waitForTimeout(500)
    expect(await status(page)).toBe('paused') // still not playing
    // The band shows the paused sentence again.
    await expect.poll(async () => (await readingText(page)).join(' ').length, { timeout: 5000 }).toBeGreaterThan(0)

    const calls = h.mock.calls.length
    await mainButton(page).click() // resume
    await expect.poll(() => h.mock.calls[calls]?.input, { timeout: 5000 }).toBe(text)
    await expect.poll(() => status(page)).toBe('playing')
    expect(errors).toEqual([])
  })

  test('toggling footers while playing continues at the same sentence and reads the page numbers after it', async () => {
    h = await launchWithExtension({ audioMs: 600 })
    const { page, errors } = await openViewer(h.pageUrl('list.pdf'))
    await mainButton(page).click()
    await expect.poll(async () => (await snap())?.index ?? 0, { timeout: 15_000 }).toBeGreaterThanOrEqual(1)
    await setSkip(page, { footers: false })
    await expect.poll(async () => (await snap())?.items.some((i) => i.text === '1'), { timeout: 5000 }).toBe(true)
    expect(['loading', 'playing']).toContain(await status(page))
    await expect.poll(() => status(page), { timeout: 30_000 }).toBe('idle')
    await page.waitForTimeout(300)
    const inputs = h.mock.calls.map((c) => c.input)
    expect(inputs.filter((t) => t === '1' || t === '2' || t === '3').length).toBeGreaterThanOrEqual(1)
    // The read went on from where it was: the first sentence is synthesized only at the start.
    expect(inputs.filter((t) => t === inputs[0]).length).toBe(1)
    expect(errors).toEqual([])
  })

  test('hovering or clicking a skipped header does nothing and never throws', async () => {
    h = await launchWithExtension({ audioMs: 1500 })
    const { page, errors } = await openViewer(h.pageUrl('list.pdf'))
    const head = page.locator('.os-page[data-page="1"] .textLayer span', { hasText: 'Chapter 3' }).first()
    await expect(head).toBeAttached({ timeout: 5000 })
    const box = (await head.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(200)
    expect(await page.locator('.textLayer span.os-hover').count()).toBe(0)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(800) // past the click delay
    expect(await status(page)).toBe('idle')
    expect(h.mock.calls).toHaveLength(0)
    expect(errors).toEqual([])
  })

  test('in a short window the Auto-Skip dialog fits and its body scrolls under a fixed title', async () => {
    h = await launchWithExtension({ audioMs: 1500 })
    const { page, errors } = await openViewer(h.pageUrl('list.pdf'))
    await page.setViewportSize({ width: 900, height: 420 })
    await openAutoSkip(page)
    const dialog = page.getByRole('dialog', { name: 'Auto-Skip Content' })
    const box = (await dialog.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.y + box.height).toBeLessThanOrEqual(420)
    const body = dialog.locator('.os-dialog__body')
    expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
    await body.evaluate((el) => { el.scrollTop = el.scrollHeight })
    await expect(dialog.getByRole('heading', { name: 'Auto-Skip Content' })).toBeInViewport()
    await expect(dialog.getByRole('switch').filter({ hasText: 'Braces' })).toBeInViewport()
    await page.screenshot({ path: test.info().outputPath('skip-dialog-short.png') })
    expect(errors).toEqual([])
  })

  for (const colorScheme of ['dark', 'light'] as const) {
    test(`the Auto-Skip dialog: defaults, switches saved and kept across a reload, focus returns (${colorScheme})`, async () => {
      h = await launchWithExtension({ audioMs: 1500 })
      const { page, errors } = await openViewer(h.pageUrl('list.pdf'))
      await page.emulateMedia({ colorScheme })
      const opener = page.getByRole('button', { name: 'Settings', exact: true }) // focus returns here
      await openAutoSkip(page)
      const dialog = page.getByRole('dialog', { name: 'Auto-Skip Content' })
      await expect(dialog).toBeVisible()
      await expect(dialog).toHaveAttribute('aria-modal', 'true')
      const sw = dialog.getByRole('switch')
      await expect(sw).toHaveCount(10)
      const checked = () => sw.evaluateAll((els) => els.map((e) => [e.querySelector('.os-toggle__label')!.textContent, e.getAttribute('aria-checked')]))
      expect(await checked()).toEqual([
        ['Headers', 'true'], ['Footers', 'true'], ['Footnotes', 'true'], ['Tables', 'false'], ['Formulas', 'false'],
        ['Citations', 'false'], ['URLs', 'true'], ['Parentheses', 'false'], ['Brackets', 'false'], ['Braces', 'false'],
      ])
      await expect(dialog).toContainText('Classic mode: layout and text rules, worked out on this computer.')
      // Above the pill and the sticky header (rendered outside it), centred in the viewport.
      const pill = (await page.locator('.rd-pill').boundingBox())!
      const header = (await page.locator('.rd-header').boundingBox())!
      const topAt = ([x, y]: number[]) => page.evaluate(([x, y]) => !!document.elementFromPoint(x!, y!)?.closest('.os-dialog-backdrop'), [x, y])
      expect(await topAt([pill.x + pill.width / 2, pill.y + pill.height / 2])).toBe(true)
      expect(await topAt([header.x + 4, header.y + header.height / 2])).toBe(true)
      expect(await page.evaluate(() => !!document.querySelector('.rd-header .os-dialog-backdrop'))).toBe(false)
      const box = (await dialog.boundingBox())!
      const vp = page.viewportSize()!
      expect(Math.abs(box.x + box.width / 2 - vp.width / 2)).toBeLessThanOrEqual(2)
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.y + box.height).toBeLessThanOrEqual(vp.height)
      await page.screenshot({ path: test.info().outputPath(`skip-dialog-${colorScheme}.png`) })

      // Space on a focused switch flips it and does not start reading.
      await sw.filter({ hasText: 'Headers' }).focus()
      await page.keyboard.press('Space')
      await expect(sw.filter({ hasText: 'Headers' })).toHaveAttribute('aria-checked', 'false')
      await sw.filter({ hasText: 'Citations' }).click()
      await expect.poll(() => storedSkip(page)).toMatchObject({ headers: false, citations: true, urls: true })
      expect(await status(page)).toBe('idle')
      expect(h.mock.calls).toHaveLength(0)
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(opener).toBeFocused()

      await page.reload()
      await page.locator('.rd-pill').waitFor()
      await openAutoSkip(page)
      await expect(sw.filter({ hasText: 'Headers' })).toHaveAttribute('aria-checked', 'false')
      await expect(sw.filter({ hasText: 'Citations' })).toHaveAttribute('aria-checked', 'true')
      await dialog.getByRole('button', { name: 'Close' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(opener).toBeFocused()
      expect(errors).toEqual([])
    })
  }
})

test.describe('Auto-Skip rebuilds: unchanged position, and nothing left to read', () => {
  type Snap = { items: { text: string }[]; index: number }
  const snap = () => h.sw.evaluate(async () => (await chrome.storage.session.get('snapshot')).snapshot as Snap | undefined)
  const setSkip = (p: Page, patch: Record<string, boolean>) =>
    p.evaluate(async (patch) => {
      const s = ((await chrome.storage.sync.get('settings')).settings ?? {}) as { skip?: object }
      await chrome.storage.sync.set({ settings: { ...s, skip: { ...(s.skip ?? {}), ...patch } } })
    }, patch)
  const position = (p: Page) => p.locator('.rd-shell').getAttribute('data-position')
  const sentences = (p: Page) => p.evaluate(() => (window as unknown as { __sentences: number[] }).__sentences.slice())

  test('a text rule that changes nothing, switched twice while paused, keeps sentence N; Play resumes at N', async () => {
    h = await launchWithExtension({ audioMs: 1500 })
    const { page, errors } = await openViewer(h.pageUrl('list.pdf'))
    await mainButton(page).click()
    await expect.poll(async () => (await snap())?.index ?? 0, { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
    await mainButton(page).click() // pause
    await expect.poll(() => status(page)).toBe('paused')
    const n = (await snap())!.index
    const total = (await snap())!.items.length
    const text = (await snap())!.items[n]!.text
    for (const citations of [true, false]) {
      await setSkip(page, { citations }) // list.pdf has no citations: same items, same count, same index
      await page.waitForTimeout(700)
      expect(await status(page)).toBe('paused')
      expect((await snap())!.index).toBe(n)
      expect(await position(page)).toBe(`${n + 1} / ${total}`)
      await expect.poll(async () => (await readingText(page)).length, { timeout: 5000 }).toBeGreaterThan(0)
    }
    const calls = h.mock.calls.length
    await mainButton(page).click() // resume
    await expect.poll(() => h.mock.calls[calls]?.input, { timeout: 5000 }).toBe(text)
    await expect.poll(async () => (await sentences(page)).at(-1), { timeout: 5000 }).toBe(n)
    expect(errors).toEqual([])
  })

  test('a text rule that changes nothing, switched while loading, keeps the sentence being loaded', async () => {
    h = await launchWithExtension({ audioMs: 1500, synthDelayMs: 2500 })
    const { page, errors } = await openViewer(h.pageUrl('list.pdf'))
    const target = page.locator('.textLayer span').filter({ hasText: /^Spot markets settle now$/ })
    await expect(target).toBeAttached({ timeout: 5000 })
    await target.click() // idle: starts reading there, the synth answers after 2.5 s
    await expect.poll(() => status(page), { timeout: 5000 }).toBe('loading')
    const n = (await snap())!.index
    expect((await snap())!.items[n]!.text).toBe('Spot markets settle now')
    await setSkip(page, { citations: true })
    await page.waitForTimeout(500)
    expect((await snap())!.index).toBe(n)
    expect(['loading', 'playing']).toContain(await status(page))
    await expect.poll(() => sentences(page), { timeout: 10_000 }).toContain(n)
    expect((await sentences(page))[0]).toBe(n)
    expect(errors).toEqual([])
  })

  test('a PDF with no text keeps its no-text notice when a skip setting changes', async () => {
    h = await launchWithExtension({ audioMs: 1500 })
    const { page, errors } = await openViewer(h.pageUrl('scanned.pdf'))
    await expect(page.locator('.pdf-notice[data-notice-kind="no-text"]')).toBeVisible()
    await setSkip(page, { headers: false, tables: true })
    await page.waitForTimeout(500)
    await expect(page.locator('.pdf-notice[data-notice-kind="no-text"]')).toBeVisible()
    await expect(page.locator('.pdf-notice[data-notice-kind="all-skipped"]')).toHaveCount(0)
    await expect(page.locator('.rd-error')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('everything skipped: a distinct notice opens the dialog; a switch brings the text back, and back again stops', async () => {
    h = await launchWithExtension({ audioMs: 1500 })
    const { page, errors } = await openViewer(h.pageUrl('furniture.pdf'))
    const card = page.locator('.pdf-notice[data-notice-kind="all-skipped"]')
    await expect(card).toContainText('Everything here is skipped by Auto-Skip Content.')
    await expect(page.locator('.pdf-notice[data-notice-kind="no-text"]')).toHaveCount(0)
    expect(await status(page)).toBe('idle') // not the no-text error
    const opener = card.getByRole('button', { name: 'Auto-Skip settings' })
    await opener.click()
    const dialog = page.getByRole('dialog', { name: 'Auto-Skip Content' })
    await dialog.getByRole('switch').filter({ hasText: 'Headers' }).click()
    await page.keyboard.press('Escape')
    await expect(card).toHaveCount(0) // rebuilt without a reload: the headers are read now
    await expect(mainButton(page)).toBeEnabled()
    await mainButton(page).click()
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toContain('Chapter 3 Options and Futures')
    await expect.poll(() => status(page)).toBe('playing')
    // Mid-read, switching it back leaves nothing: the read stops and the notice returns.
    await setSkip(page, { headers: true })
    await expect(card).toBeVisible()
    await expect.poll(() => status(page), { timeout: 5000 }).toBe('idle')
    expect(await snap()).toBeUndefined()
    expect(errors).toEqual([])
  })
})
