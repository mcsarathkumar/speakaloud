import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { MAX_LIVE_CANVASES } from '../../src/pdf/page-cache'
import { launchWithExtension } from './fixtures'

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
  await page.locator('.transport').waitFor()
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

const status = (p: Page) => p.locator('.transport').getAttribute('data-status')
const mainButton = (p: Page) => p.locator('button[data-main]')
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
    await expect(mainButton(page)).toHaveText('Read PDF')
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
    await expect(page.locator('[data-position]')).toHaveText(`1 / ${TEXT_PDF.length}`)
    expect(
      await h.sw.evaluate(async () => ((await chrome.storage.session.get('snapshot')).snapshot as { sourceTabId?: number }).sourceTabId),
    ).toBe(tabId)

    await page.getByRole('button', { name: 'Next sentence' }).click()
    await expect.poll(() => readingText(page)).toEqual(['The second paragraph has two sentences. It'])
    await page.getByRole('button', { name: 'Next paragraph' }).click()
    // The next paragraph is on page 2: its page is rendered on demand and highlighted there.
    await expect.poll(() => readingText(page)).toEqual(['Page two has one paragraph only.'])
    await expect(page.locator('.os-page[data-page="2"] .os-reading')).toHaveCount(1)
    await expect.poll(() => h.mock.calls.some((c) => c.input === TEXT_PDF[3])).toBe(true)
    const seen = await page.evaluate(() => (window as unknown as { __sentences: number[] }).__sentences)
    expect(seen).toContain(1)
    expect(seen.at(-1)).toBe(3)

    await page.getByRole('button', { name: 'Stop' }).click()
    await expect.poll(() => status(page)).toBe('idle')
    await expect(reading(page)).toHaveCount(0)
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
    await expect(mainButton(popup)).toHaveText('Pause')
    await mainButton(popup).click()
    await expect.poll(() => status(page)).toBe('paused')
    await expect(mainButton(page)).toHaveText('Resume')
  })
})

test.describe('PDFs the viewer cannot read', () => {
  test('a scanned PDF shows the no-text message and the no-text error, and reads nothing', async () => {
    h = await launchWithExtension()
    const { page, errors } = await openViewer(h.pageUrl('scanned.pdf'))
    await expect(page.locator('.pdf-notice[data-notice-kind="no-text"]')).toContainText(NO_TEXT)
    await expect.poll(() => status(page)).toBe('error')
    await expect(page.locator('.transport')).toHaveAttribute('data-error-kind', 'no-text')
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
    await expect(mainButton(page)).toHaveText('Read PDF')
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
