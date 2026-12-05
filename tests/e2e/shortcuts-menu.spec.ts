// Keyboard commands, context menus and the side panel. Playwright cannot press extension shortcuts or click
// context-menu items, so the worker's own handlers are called through its read-only test hook (globalThis.__openspeech).
import { expect, test, type Page } from '@playwright/test'
import { launchWithExtension } from './fixtures'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>

// What extractPage() yields for tests/fixtures/article.html (see read-page.spec.ts).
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

type Hook = {
  onCommand(c: string): Promise<void>
  onContextMenuClicked(info: { menuItemId: string }, tab?: { id?: number }): Promise<void>
  readSnapshot(): Promise<{ index: number; sourceTabId: number | null } | undefined>
}

async function openFixture(name: string): Promise<{ page: Page; tabId: number }> {
  const page = await h.context.newPage()
  const url = h.pageUrl(name)
  await page.goto(url)
  await page.bringToFront()
  const tabId = await h.sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url)
  if (typeof tabId !== 'number') throw new Error(`no tab for ${url}`)
  return { page, tabId }
}

const command = (c: string) =>
  h.sw.evaluate((name) => (globalThis as unknown as { __openspeech: Hook }).__openspeech.onCommand(name), c)
const menuClick = (menuItemId: string, tabId: number) =>
  h.sw.evaluate(
    ([id, tab]) => (globalThis as unknown as { __openspeech: Hook }).__openspeech.onContextMenuClicked({ menuItemId: id }, { id: tab }),
    [menuItemId, tabId] as const,
  )
/** The live status, from the offscreen document when one is open (cmd/get-snapshot through the worker). */
const status = () =>
  h.sw.evaluate(async () => {
    const open = (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType] })).length > 0
    if (!open) return 'none'
    const r = (await chrome.runtime.sendMessage({ type: 'cmd/get-snapshot' })) as { state?: { status: string } } | undefined
    return r?.state?.status ?? 'none'
  })
const hasOffscreen = () =>
  h.sw.evaluate(async () =>
    (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType] })).length > 0)
const highlightText = (page: Page) =>
  page.evaluate(() => {
    const hl = CSS.highlights.get('openspeech-reading')
    const [range] = hl ? [...hl] : []
    return range ? range.toString() : null
  })
/** Selects the whole text of the first element matching `selector`. */
const select = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const range = document.createRange()
    range.selectNodeContents(document.querySelector(sel)!)
    const s = getSelection()!
    s.removeAllRanges()
    s.addRange(range)
  }, selector)

test.describe('toggle-play', () => {
  test('idle reads the page, then pauses, then resumes', async () => {
    h = await launchWithExtension({ audioMs: 2500 })
    const { page } = await openFixture('article.html')

    await command('toggle-play')
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe(ARTICLE[0])
    await expect.poll(() => highlightText(page)).toBe(ARTICLE[0])
    await expect.poll(status).toBe('playing')

    await command('toggle-play')
    await expect.poll(status).toBe('paused')
    await page.waitForTimeout(500) // in-flight prefetches settle
    const callsAtPause = h.mock.calls.length
    await page.waitForTimeout(1500)
    expect(h.mock.calls.length).toBe(callsAtPause)
    expect(await status()).toBe('paused')

    await command('toggle-play')
    await expect.poll(status).toBe('playing')
  })

  test('with text selected it reads only the selection', async () => {
    h = await launchWithExtension({ audioMs: 2500 })
    const { page } = await openFixture('article.html')
    await select(page, 'blockquote p')
    await command('toggle-play')
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe('Quoted paragraph once.')
    await expect.poll(() => highlightText(page)).toBe('Quoted paragraph once.')
    expect(h.mock.calls.every((c) => c.input === 'Quoted paragraph once.')).toBe(true)
  })

  test('with nothing selected it falls back to the page', async () => {
    h = await launchWithExtension({ audioMs: 2500 })
    const { page } = await openFixture('article.html')
    await page.evaluate(() => getSelection()!.removeAllRanges())
    await command('toggle-play')
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe(ARTICLE[0])
  })
})

test.describe('errors with no side panel open', () => {
  const badge = () =>
    h.sw.evaluate(async () => ({ text: await chrome.action.getBadgeText({}), title: await chrome.action.getTitle({}) }))

  test('toggle-play on a page with no text shows "!" and the message on the toolbar button; a read clears it', async () => {
    h = await launchWithExtension()
    await openFixture('empty.html')
    await command('toggle-play')
    await expect.poll(badge).toEqual({ text: '!', title: 'openspeech_phonon: Nothing to read on this page.' })

    await openFixture('article.html')
    await command('toggle-play')
    await expect.poll(status, { timeout: 10_000 }).toBe('playing')
    await expect.poll(badge).toEqual({ text: '', title: 'openspeech_phonon' })
  })

  test('Ollama rejecting the origin during an Alt+A read shows on the toolbar button', async () => {
    h = await launchWithExtension({ originPolicy: 'block' })
    await openFixture('article.html')
    await command('toggle-play')
    await expect.poll(async () => (await badge()).text, { timeout: 10_000 }).toBe('!')
    expect((await badge()).title).toMatch(/^openspeech_phonon: Ollama rejected the extension origin/)
  })
})

test.describe('next-sentence / prev-sentence', () => {
  test('next-sentence while playing advances by one', async () => {
    h = await launchWithExtension({ audioMs: 4000 })
    const { page } = await openFixture('article.html')
    await command('toggle-play')
    await expect.poll(() => highlightText(page), { timeout: 5000 }).toBe(ARTICLE[0])
    await expect.poll(status).toBe('playing')
    await command('next-sentence')
    await expect.poll(() => highlightText(page)).toBe(ARTICLE[1])
    await command('prev-sentence')
    await expect.poll(() => highlightText(page)).toBe(ARTICLE[0])
  })

  test('while idle they create no offscreen document and send nothing', async () => {
    h = await launchWithExtension()
    await openFixture('article.html')
    await h.sw.evaluate(() => {
      const g = globalThis as unknown as { __sent: unknown[] }
      g.__sent = []
      const orig = chrome.runtime.sendMessage.bind(chrome.runtime)
      ;(chrome.runtime as { sendMessage: unknown }).sendMessage = (m: unknown, ...rest: unknown[]) => {
        g.__sent.push(m)
        return (orig as (...a: unknown[]) => unknown)(m, ...rest)
      }
    })
    await command('next-sentence')
    await command('prev-sentence')
    await new Promise((r) => setTimeout(r, 1000))
    expect(await hasOffscreen()).toBe(false)
    expect(await h.sw.evaluate(() => (globalThis as unknown as { __sent: unknown[] }).__sent)).toEqual([])
    expect(h.mock.calls).toEqual([])
  })
})

test.describe('context menu', () => {
  test('"Read selection aloud" reads the selection', async () => {
    h = await launchWithExtension({ audioMs: 2500 })
    const { page, tabId } = await openFixture('article.html')
    await select(page, 'article > p:last-of-type')
    await menuClick('read-selection', tabId)
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe('Third paragraph ends it.')
    expect(h.mock.calls.every((c) => c.input === 'Third paragraph ends it.')).toBe(true)
  })

  test('"Read this page aloud" reads the page even with a selection', async () => {
    h = await launchWithExtension({ audioMs: 2500 })
    const { page, tabId } = await openFixture('article.html')
    await select(page, 'article > p:last-of-type')
    await menuClick('read-page', tabId)
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe(ARTICLE[0])
    await expect.poll(() => highlightText(page)).toBe(ARTICLE[0])
  })

  test('both menu items exist after install', async () => {
    h = await launchWithExtension()
    // update() rejects for an id that was never created.
    const exist = await h.sw.evaluate(async () => {
      const has = (id: string) => chrome.contextMenus.update(id, {}).then(() => true, () => false)
      return [await has('read-selection'), await has('read-page'), await has('no-such-item')]
    })
    expect(exist).toEqual([true, true, false])
  })
})

test.describe('side panel', () => {
  test('lists the sentences, marks the current one and jumps to a clicked sentence', async () => {
    h = await launchWithExtension({ audioMs: 4000 })
    const { page } = await openFixture('article.html')
    const panel = await h.context.newPage()
    await panel.goto(`chrome-extension://${h.extensionId}/src/sidepanel/index.html`)
    await panel.locator('.panel').waitFor()
    await expect(panel.locator('.reader-empty')).toBeVisible()
    // Idle: the pill offers Play for the active tab, and the hint names the other ways to start.
    await expect(panel.locator('.rd-pill__main button')).toHaveAttribute('aria-label', 'Play')
    await expect(panel.locator('.reader-start')).toContainText('Alt+A')

    await page.bringToFront()
    await command('toggle-play')
    const sentences = panel.locator('button[data-index]')
    await expect(sentences).toHaveText(ARTICLE, { timeout: 5000 })
    await expect(panel.locator('[aria-current="true"]')).toHaveText(ARTICLE[0]!)
    await expect(panel.locator('.panel')).toHaveAttribute('data-status', 'playing')

    // The controller keeps the window [index, index + 3) synthesized: sentences 0-2 are fetched while 0 plays, so
    // the jump to 2 plays cached audio and the mock's next synthesis is sentence 3 (the window moving to [2, 5)).
    await expect.poll(() => h.mock.calls.map((c) => c.input)).toEqual(ARTICLE.slice(0, 3))
    const callsBefore = h.mock.calls.length
    await sentences.nth(2).click()
    await expect(panel.locator('[aria-current="true"]')).toHaveText(ARTICLE[2]!)
    await expect.poll(() => highlightText(page)).toBe(ARTICLE[2])
    await expect.poll(() => h.mock.calls[callsBefore]?.input).toBe(ARTICLE[3])
    await expect.poll(async () => (await h.sw.evaluate(() =>
      (globalThis as unknown as { __openspeech: Hook }).__openspeech.readSnapshot()))?.index).toBe(2)
  })

  test('clicking a sentence while idle sends no cmd/jump and shows a hint', async () => {
    h = await launchWithExtension({ audioMs: 2500 })
    const { page } = await openFixture('article.html')
    const panel = await h.context.newPage()
    await panel.goto(`chrome-extension://${h.extensionId}/src/sidepanel/index.html`)
    await page.bringToFront()
    await command('toggle-play')
    await expect(panel.locator('button[data-index]')).toHaveCount(ARTICLE.length, { timeout: 5000 })
    await panel.getByRole('button', { name: 'Close player' }).click()
    await expect(panel.locator('.panel')).toHaveAttribute('data-status', 'idle')
    const calls = h.mock.calls.length
    await panel.locator('button[data-index]').nth(3).click()
    await expect(panel.locator('.reader-hint')).toBeVisible()
    await panel.waitForTimeout(800)
    expect(h.mock.calls.length).toBe(calls)
    expect(await panel.locator('[aria-current="true"]').count()).toBe(0)
  })
})

test.describe('the toolbar button', () => {
  type ClickHook = { onActionClicked(tab: { id: number; url: string }): void }

  test('shows the on-page layer on a web page without disturbing it', async () => {
    h = await launchWithExtension()
    const { page, tabId } = await openFixture('article.html')
    const errors: Error[] = []
    page.on('pageerror', (e) => errors.push(e))
    // Playwright cannot click the toolbar button: sidePanel.open is refused without the gesture, the rest runs.
    await h.sw.evaluate(
      ([id, url]) => (globalThis as unknown as { __openspeech: ClickHook }).__openspeech.onActionClicked({ id, url }),
      [tabId, page.url()] as const,
    )
    // The content script is in place: it answers an extraction without being injected again.
    await expect
      .poll(() => h.sw.evaluate(async (id) =>
        ((await chrome.tabs.sendMessage(id, { type: 'content/extract', mode: 'page' }).catch(() => undefined)) as
          | { items: { text: string }[] }
          | undefined)?.items[0]?.text, tabId))
      .toBe(ARTICLE[0])
    expect(h.mock.calls).toEqual([]) // showing the layer reads nothing
    expect(errors).toEqual([])
  })
})

test.describe('the PDF viewer tab', () => {
  const TEXT_PDF_FIRST = 'Reading a PDF aloud is an example of what this extension does.'

  async function openViewer(): Promise<{ page: Page; tabId: number }> {
    const page = await h.context.newPage()
    const url = `chrome-extension://${h.extensionId}/src/pdf/viewer.html?src=${encodeURIComponent(h.pageUrl('text.pdf'))}`
    await page.goto(url)
    await page.bringToFront()
    await expect(page.locator('.rd-pill__main button')).toBeEnabled({ timeout: 10_000 }) // the PDF's sentences are in
    // The worker sees its own extension pages' URLs without activeTab or host access.
    const tabId = await h.sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url)
    if (typeof tabId !== 'number') throw new Error('no viewer tab')
    return { page, tabId }
  }
  const viewerStatus = (p: Page) => p.locator('.rd-shell').getAttribute('data-status')

  test('toggle-play on the viewer reads the PDF, then pauses', async () => {
    h = await launchWithExtension({ audioMs: 2500 })
    const { page } = await openViewer()
    await command('toggle-play')
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe(TEXT_PDF_FIRST)
    await expect(page.locator('.textLayer span.os-reading').first()).toBeVisible()
    await expect.poll(() => viewerStatus(page)).toBe('playing')
    await expect(page.locator('.rd-error')).toHaveCount(0)

    await command('toggle-play')
    await expect.poll(() => viewerStatus(page)).toBe('paused')
  })

  test('the context-menu click on the viewer tab reads the PDF', async () => {
    h = await launchWithExtension({ audioMs: 2500 })
    const { page, tabId } = await openViewer()
    await menuClick('read-page', tabId)
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe(TEXT_PDF_FIRST)
    await expect.poll(() => viewerStatus(page)).toBe('playing')
  })
})
