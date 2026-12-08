import { expect, test, type Page } from '@playwright/test'
import { launchWithExtension } from './fixtures'
import { highlightSize, highlightText, wordText } from './bands'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>

// What extractPage() yields for tests/fixtures/article.html (see tests/unit/text/extract.test.ts).
const ARTICLE = [
  'The Headline',
  'First paragraph is short.',
  'Second one starts here.',
  'It has a bold phrase inside the sentence that continues on.',
  'List item with a button.',
  'Quoted paragraph once.',
  'Third paragraph ends it.',
]

let h: Harness
test.afterEach(async () => {
  await h?.close()
})

/** Opens a fixture in a new tab; returns the page, its tab id (found by URL from the worker) and its page errors. */
async function openFixture(name: string): Promise<{ page: Page; tabId: number; errors: Error[] }> {
  const page = await h.context.newPage()
  const errors: Error[] = []
  page.on('pageerror', (e) => errors.push(e))
  const url = h.pageUrl(name)
  await page.goto(url)
  const tabId = await h.sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url)
  if (typeof tabId !== 'number') throw new Error(`no tab for ${url}`)
  return { page, tabId, errors }
}

/** The built side panel page, opened as a tab that targets `tabId`; it also records evt/sentence indexes for the test. */
async function openPanel(tabId: number): Promise<Page> {
  const panel = await h.context.newPage()
  await panel.goto(`chrome-extension://${h.extensionId}/src/pages/sidepanel/index.html?tabId=${tabId}`)
  await panel.locator('.panel').waitFor()
  await panel.evaluate(() => {
    const w = window as unknown as { __sentences: number[] }
    w.__sentences = []
    chrome.runtime.onMessage.addListener((m: { type?: string; index?: number }) => {
      if (m?.type === 'evt/sentence') w.__sentences.push(m.index!)
      return undefined
    })
  })
  return panel
}

const status = (panel: Page) => panel.locator('.panel').getAttribute('data-status')
const sentences = (panel: Page) => panel.evaluate(() => (window as unknown as { __sentences: number[] }).__sentences)
const mainButton = (panel: Page) => panel.locator('.rd-pill__main button')
const hasOffscreen = () =>
  h.sw.evaluate(async () =>
    (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType] })).length > 0)

test.describe('reading a page end to end', () => {
  test('read, highlight, pause, resume, next and stop from the side panel', async () => {
    h = await launchWithExtension({ audioMs: 2500 })
    const { page, tabId, errors } = await openFixture('article.html')
    const panel = await openPanel(tabId)
    await expect(mainButton(panel)).toHaveAttribute('aria-label', 'Play')
    await expect(panel.getByRole('button', { name: 'Next sentence' })).toBeDisabled()

    await mainButton(panel).click()
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe(ARTICLE[0])
    await expect.poll(() => highlightSize(page), { timeout: 5000 }).toBeGreaterThan(0)
    await expect.poll(() => highlightText(page)).toBe(ARTICLE[0])
    await expect.poll(() => status(panel)).toBe('playing')
    await expect(panel.locator('.panel')).toHaveAttribute('data-position', `1 / ${ARTICLE.length}`)

    // Pause: no synthesis after it settles.
    await expect(mainButton(panel)).toHaveAttribute('aria-label', 'Pause')
    await mainButton(panel).click()
    await expect.poll(() => status(panel)).toBe('paused')
    await expect(mainButton(panel)).toHaveAttribute('aria-label', 'Resume')
    await panel.waitForTimeout(500) // in-flight prefetches settle
    const callsAtPause = h.mock.calls.length
    await panel.waitForTimeout(1500)
    expect(h.mock.calls.length).toBe(callsAtPause)

    // Resume continues.
    await mainButton(panel).click()
    await expect.poll(() => status(panel)).toBe('playing')

    // Next advances the highlight by exactly one sentence.
    const before = (await sentences(panel)).at(-1)!
    await panel.getByRole('button', { name: 'Next sentence' }).click()
    await expect.poll(async () => (await sentences(panel)).at(-1)).toBe(before + 1)
    await expect.poll(() => highlightText(page)).toBe(ARTICLE[before + 1])

    const seen = await sentences(panel)
    expect(seen.length).toBeGreaterThanOrEqual(2)
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThan(seen[i - 1]!)

    // Stop clears the highlight.
    await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'cmd/stop' }))
    await expect.poll(() => status(panel)).toBe('idle')
    await expect.poll(() => highlightSize(page)).toBe(0)
    await expect(mainButton(panel)).toHaveAttribute('aria-label', 'Play')

    // Reading the same tab again re-injects the content script (it must tolerate that) and starts over.
    const callsBefore = h.mock.calls.length
    await mainButton(panel).click()
    await expect.poll(() => h.mock.calls[callsBefore]?.input, { timeout: 5000 }).toBe(ARTICLE[0])
    await expect.poll(() => highlightText(page)).toBe(ARTICLE[0])
    expect(errors).toEqual([])
  })

  test('the page losing the highlighted paragraph does not break playback', async () => {
    h = await launchWithExtension({ audioMs: 1200 })
    const { page, tabId, errors } = await openFixture('article.html')
    const consoleErrors: string[] = []
    // Script errors only: the fixture server 404s /favicon.ico, which Chrome logs as a resource error at random times.
    page.on('console', (m) => {
      if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) consoleErrors.push(m.text())
    })
    const panel = await openPanel(tabId)
    await mainButton(panel).click()
    await expect.poll(() => highlightText(page), { timeout: 5000 }).toBe(ARTICLE[0])
    await panel.getByRole('button', { name: 'Next sentence' }).click()
    await expect.poll(() => highlightText(page)).toBe(ARTICLE[1])

    // An SPA-style re-render removes the paragraph being read.
    await page.evaluate((text) => {
      const p = [...document.querySelectorAll('article p')].find((e) => e.textContent!.includes(text))!
      p.remove()
    }, ARTICLE[1]!)
    const index = (await sentences(panel)).at(-1)!
    await expect.poll(async () => (await sentences(panel)).at(-1), { timeout: 5000 }).toBeGreaterThan(index)
    await expect.poll(() => highlightText(page)).toBe(ARTICLE[2])
    expect(await status(panel)).toBe('playing')
    expect(errors).toEqual([])
    expect(consoleErrors).toEqual([])
  })

  test('a second tab taking over clears the first tab; closing the source tab stops reading', async () => {
    h = await launchWithExtension({ audioMs: 2500 })
    const first = await openFixture('article.html')
    const second = await openFixture('article.html?second')
    const panel = await openPanel(first.tabId)
    await mainButton(panel).click()
    await expect.poll(() => highlightSize(first.page), { timeout: 5000 }).toBeGreaterThan(0)

    // While something plays the pill's main button pauses, so start the second read with the request the panel
    // sends for Play (the worker handles it the same way whoever sends it).
    await panel.evaluate((tabId) => chrome.runtime.sendMessage({ type: 'tab/read', tabId, mode: 'page' }), second.tabId)
    await expect.poll(() => highlightSize(second.page), { timeout: 5000 }).toBeGreaterThan(0)
    await expect.poll(() => highlightSize(first.page)).toBe(0)
    await expect
      .poll(() => h.sw.evaluate(async () => ((await chrome.storage.session.get('snapshot')).snapshot as { sourceTabId?: number } | undefined)?.sourceTabId))
      .toBe(second.tabId)
    expect(await status(panel)).toBe('playing')

    await second.page.close()
    await expect.poll(() => status(panel), { timeout: 5000 }).toBe('idle')
    await expect.poll(hasOffscreen).toBe(true) // stopped, not torn down
    expect(first.errors).toEqual([])
    expect(second.errors).toEqual([])
  })
})

test.describe('the on-page layer', () => {
  type ClickHook = { onActionClicked(tab: { id: number; url: string }): void }

  test('the rail reads, steps and closes on a page with hostile CSS; the word box and the chip follow along', async () => {
    h = await launchWithExtension({ audioMs: 4000 })
    const { page, tabId, errors } = await openFixture('article.html')
    await page.addStyleTag({
      content: 'html { font-size: 40px } * { box-sizing: content-box !important } ' +
        'openspeech-overlay { display: none !important; opacity: 0 !important; transform: scale(0) !important } ' +
        // The margin keeps the large text out of the rail's strip (the rail folds away rather than cover text).
        'button { display: none !important } body > article { padding-bottom: 300vh; margin-right: 120px }',
    })
    await h.sw.evaluate(
      ([id, url]) => (globalThis as unknown as { __openspeech: ClickHook }).__openspeech.onActionClicked({ id, url }),
      [tabId, page.url()] as const,
    )
    const rail = page.getByRole('toolbar', { name: 'openspeech reader' })
    await expect(rail).toBeVisible()
    const box = (await rail.boundingBox())!
    expect(box.width).toBe(48)
    expect(box.x + box.width).toBeGreaterThan((await page.evaluate(() => innerWidth)) - 40)
    await expect(rail.getByRole('button', { name: 'Next sentence' })).toBeDisabled()
    expect(h.mock.calls).toEqual([])

    // Idle Play sends page/read; the word box sits on a word of the sentence the band covers.
    await rail.getByRole('button', { name: 'Play' }).click()
    await expect.poll(() => highlightText(page), { timeout: 5000 }).toBe(ARTICLE[0])
    await expect.poll(async () => ['The', 'Headline'].includes((await wordText(page)) ?? ''), { timeout: 5000 }).toBe(true)

    await rail.getByRole('button', { name: 'Next sentence' }).click()
    await expect.poll(() => highlightText(page)).toBe(ARTICLE[1])
    await rail.getByRole('button', { name: 'Pause' }).click()
    await expect(rail.getByRole('button', { name: 'Play' })).toBeVisible()

    // A user scroll away from the sentence offers the way back, and the bands stay with the text.
    await page.mouse.move(300, 300)
    await page.mouse.wheel(0, 2000)
    const chip = page.getByRole('button', { name: 'First, scroll to listening' })
    await expect(chip).toBeVisible()
    await chip.click()
    await expect(chip).toHaveCount(0)
    await expect.poll(() => highlightText(page)).toBe(ARTICLE[1])
    await expect.poll(() => page.getByText('First paragraph is short.').evaluate((e) => e.getBoundingClientRect().top > 0)).toBe(true)

    await rail.getByRole('button', { name: 'Close' }).click()
    await expect(page.locator('openspeech-overlay')).toHaveCount(0)
    await expect.poll(() => h.sw.evaluate(async () => (await chrome.storage.session.get('snapshot')).snapshot ?? null)).toBeNull()

    // A new read brings the layer back, once.
    await h.sw.evaluate((id) => chrome.scripting.executeScript({ target: { tabId: id }, files: ['src/content/content.js'] }), tabId)
    const panel = await openPanel(tabId)
    await mainButton(panel).click()
    await expect.poll(() => highlightText(page), { timeout: 5000 }).toBe(ARTICLE[0])
    await expect(page.locator('openspeech-overlay')).toHaveCount(1)
    expect(errors).toEqual([])
  })
})

test.describe('nothing to read', () => {
  test('a rail Play with nothing to read says so beside the rail, and it can be dismissed', async () => {
    h = await launchWithExtension()
    const { page, tabId } = await openFixture('empty.html')
    await h.sw.evaluate(
      ([id, url]) => (globalThis as unknown as { __openspeech: { onActionClicked(t: object): void } }).__openspeech.onActionClicked({ id, url }),
      [tabId, page.url()] as const,
    )
    await page.getByRole('toolbar', { name: 'openspeech reader' }).getByRole('button', { name: 'Play' }).dblclick()
    await expect(page.getByRole('alert')).toHaveText('Nothing to read on this page.')
    await page.getByRole('button', { name: 'Dismiss' }).click()
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(h.mock.calls).toEqual([])
  })

  test('a nav-only page shows the no-text error and reads nothing', async () => {
    h = await launchWithExtension()
    const { tabId } = await openFixture('empty.html')
    const panel = await openPanel(tabId)
    await mainButton(panel).click()
    await expect.poll(() => status(panel)).toBe('error')
    await expect(panel.locator('.panel')).toHaveAttribute('data-error-kind', 'no-text')
    await expect(panel.getByRole('alert')).toHaveText('Nothing to read on this page.')
    await expect(mainButton(panel)).toHaveAttribute('aria-label', 'Play')
    await expect(panel.getByRole('button', { name: 'Next sentence' })).toBeDisabled()
    await panel.waitForTimeout(300)
    expect(h.mock.calls).toEqual([])
    expect(await hasOffscreen()).toBe(false)
  })

  test('an empty selection shows the no-text error', async () => {
    h = await launchWithExtension()
    const { tabId } = await openFixture('article.html')
    const panel = await openPanel(tabId)
    await panel.getByRole('button', { name: 'Read selection' }).click()
    await expect.poll(() => status(panel)).toBe('error')
    await expect(panel.locator('.panel')).toHaveAttribute('data-error-kind', 'no-text')
    await expect(panel.getByRole('alert')).toHaveText('Select some text first.')
    expect(h.mock.calls).toEqual([])
  })

  test('a page the extension cannot script reports it instead of failing silently', async () => {
    h = await launchWithExtension()
    const page = await h.context.newPage()
    await page.goto('chrome://version')
    const tabId = await h.sw.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url === 'chrome://version/')?.id)
    const panel = await openPanel(tabId!)
    await mainButton(panel).click()
    await expect(panel.getByRole('alert').filter({ hasText: 'cannot be read' })).toHaveText(
      'This page cannot be read. If it is a web page or a PDF, click the openspeech_phonon toolbar button on it first.',
    )
    await expect(panel.locator('.panel')).toHaveAttribute('data-error-kind', 'no-text')
  })
})
