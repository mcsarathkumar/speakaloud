import { expect, test, type Page } from '@playwright/test'
import { evalInOffscreen, launchWithExtension } from './fixtures'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>

// First sentences of tests/fixtures/article.html (see read-page.spec.ts).
const ARTICLE = ['The Headline', 'First paragraph is short.', 'Second one starts here.']
const SPEECH = '/v1/audio/speech'

let h: Harness
test.afterEach(async () => {
  await h?.close()
})

async function openFixture(name: string): Promise<{ page: Page; tabId: number }> {
  const page = await h.context.newPage()
  const url = h.pageUrl(name)
  await page.goto(url)
  const tabId = await h.sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url)
  if (typeof tabId !== 'number') throw new Error(`no tab for ${url}`)
  return { page, tabId }
}

/** The built side panel page opened as a tab that targets `tabId`; records evt/sentence indexes. */
async function openPanel(tabId: number): Promise<Page> {
  const panel = await h.context.newPage()
  await panel.goto(`chrome-extension://${h.extensionId}/src/sidepanel/index.html?tabId=${tabId}`)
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
const errorKind = (panel: Page) => panel.locator('.panel').getAttribute('data-error-kind')
const mainButton = (panel: Page) => panel.locator('.rd-pill__main button')
const sentences = (panel: Page) => panel.evaluate(() => (window as unknown as { __sentences: number[] }).__sentences)
const highlightText = (page: Page) =>
  page.evaluate(() => {
    const hl = CSS.highlights.get('openspeech-reading')
    const [range] = hl ? [...hl] : []
    return range ? range.toString() : null
  })
const voiceChip = (panel: Page) => panel.locator('.rd-pill button[aria-label^="Voice:"]')
const speedChip = (panel: Page) => panel.locator('.rd-pill button[aria-label^="Speed:"]')
type AudioState = { playbackRate: number; paused: boolean; currentTime: number; state: { status: string; voice: string; speed: number; error?: { kind: string } } }
const audioState = () =>
  evalInOffscreen(h.context, () =>
    (window as unknown as { __openspeech: { audioState(): AudioState } }).__openspeech.audioState())
const storedSettings = () =>
  h.sw.evaluate(async () => (await chrome.storage.sync.get('settings')).settings as { baseUrl: string; voice: string; speed: number })
const rejectedSpeech = () => h.mock.rejected.filter((p) => p === SPEECH).length

/** Starts reading the article from the side panel and waits until the first sentence is playing and highlighted. */
async function startReading(): Promise<{ page: Page; panel: Page }> {
  const { page, tabId } = await openFixture('article.html')
  const panel = await openPanel(tabId)
  await mainButton(panel).click()
  await expect.poll(() => highlightText(page), { timeout: 5000 }).toBe(ARTICLE[0])
  await expect.poll(() => status(panel)).toBe('playing')
  return { page, panel }
}

test.describe('setup check', () => {
  test('origin blocked: the side panel shows the fix, and Play fails once without a retry loop', async () => {
    h = await launchWithExtension({ originPolicy: 'block' })
    const { tabId } = await openFixture('article.html')
    const panel = await openPanel(tabId)
    const banner = panel.locator('.health-banner[data-health-kind="origin-blocked"]')
    await expect(banner).toBeVisible()
    await expect(banner.locator('pre')).toContainText('OLLAMA_ORIGINS')
    await expect(mainButton(panel)).toBeEnabled()
    expect(rejectedSpeech()).toBe(0) // the health check never synthesizes

    await mainButton(panel).click()
    await expect.poll(() => status(panel), { timeout: 5000 }).toBe('error')
    expect(await errorKind(panel)).toBe('origin-blocked')
    await expect(panel.locator('.panel-fix')).toContainText('OLLAMA_ORIGINS')
    await expect.poll(rejectedSpeech).toBeGreaterThan(0)
    await panel.waitForTimeout(300) // prefetches refused alongside the first sentence settle
    const attempts = rejectedSpeech()
    expect(attempts).toBeLessThanOrEqual(3) // the first sentence plus its prefetch window, once each
    await panel.waitForTimeout(2000)
    expect(rejectedSpeech()).toBe(attempts)
    expect(h.mock.calls.length).toBe(0)
    expect(await status(panel)).toBe('error')
  })

  test('the side panel lists the live voices and shows no banner when Ollama is healthy', async () => {
    h = await launchWithExtension({ voices: ['alba', 'marius'] })
    const { tabId } = await openFixture('article.html')
    const panel = await openPanel(tabId)
    await expect(voiceChip(panel)).toHaveAttribute('aria-label', 'Voice: default')
    await voiceChip(panel).click()
    await expect(panel.getByRole('dialog', { name: 'Voices' }).locator('.rd-voices__name')).toHaveText(['alba', 'marius'])
    await expect(panel.locator('.health-banner')).toHaveCount(0)
  })
})

test.describe('controls mid-read', () => {
  test('changing speed in the side panel applies to the playing sentence without restarting it', async () => {
    h = await launchWithExtension({ audioMs: 8000 })
    const { page, panel } = await startReading()
    const before = await audioState()
    expect(before.playbackRate).toBe(1)
    const highlightBefore = await highlightText(page)
    const sentencesBefore = await sentences(panel)

    await speedChip(panel).click()
    await panel.getByRole('dialog', { name: 'Playback speed' }).getByRole('button', { name: '2×', exact: true }).click()
    await expect(speedChip(panel)).toHaveAttribute('aria-label', 'Speed: 2')
    await expect.poll(async () => (await audioState()).playbackRate).toBe(2)
    const after = await audioState()
    expect(after.state.speed).toBe(2)
    expect(after.currentTime).toBeGreaterThanOrEqual(before.currentTime) // not restarted
    expect(await highlightText(page)).toBe(highlightBefore)
    expect(await sentences(panel)).toEqual(sentencesBefore)
    expect(await status(panel)).toBe('playing')
    expect((await storedSettings()).speed).toBe(2)
  })

  test('changing voice in the side panel makes the next synthesis use it', async () => {
    h = await launchWithExtension({ audioMs: 8000 })
    const { panel } = await startReading()
    expect(h.mock.calls[0]!.voice).toBe('default')
    await panel.waitForTimeout(500) // the prefetch window settles
    const n = h.mock.calls.length

    await voiceChip(panel).click()
    await panel.getByRole('dialog', { name: 'Voices' }).getByRole('button', { name: 'marius' }).click()
    await expect.poll(async () => (await audioState()).state.voice).toBe('marius')
    await expect.poll(() => h.mock.calls.length).toBeGreaterThan(n)
    for (const c of h.mock.calls.slice(n)) expect(c.voice).toBe('marius')
    expect((await storedSettings()).voice).toBe('marius')
  })

  test('Ollama going away mid-read stops with unreachable and does not retry', async () => {
    h = await launchWithExtension({ audioMs: 400 })
    const { panel } = await startReading()
    await h.mock.close()
    await expect.poll(() => status(panel), { timeout: 10_000 }).toBe('error')
    expect(await errorKind(panel)).toBe('unreachable')
    const calls = h.mock.calls.length
    await panel.waitForTimeout(2000)
    expect(await status(panel)).toBe('error')
    const s = await audioState()
    expect(s.state.status).toBe('error')
    expect(s.paused).toBe(true)
    expect(h.mock.calls.length).toBe(calls)
  })

  test('HTTP 500 from synthesis halts playback with synthesis-failed and no further requests', async () => {
    h = await launchWithExtension({ audioMs: 400, failFromCall: 3 })
    const { tabId } = await openFixture('article.html')
    const panel = await openPanel(tabId)
    await mainButton(panel).click()
    await expect.poll(() => status(panel), { timeout: 10_000 }).toBe('error')
    expect(await errorKind(panel)).toBe('synthesis-failed')
    const calls = h.mock.calls.length
    await panel.waitForTimeout(2000)
    expect(h.mock.calls.length).toBe(calls)
    const s = await audioState()
    expect(s.state.status).toBe('error')
    expect(s.paused).toBe(true)
  })
})

test.describe('retry after an error mid-read', () => {
  test('a sentence that fails with HTTP 500 can be retried with Retry once Ollama recovers', async () => {
    h = await launchWithExtension({ audioMs: 400, failInputs: [ARTICLE[2]!] })
    const { page, tabId } = await openFixture('article.html')
    const panel = await openPanel(tabId)
    await mainButton(panel).click()
    await expect.poll(() => status(panel), { timeout: 10_000 }).toBe('error')
    expect(await errorKind(panel)).toBe('synthesis-failed')
    const position = panel.locator('.panel')
    await expect(position).toHaveAttribute('data-position', /^3 \/ \d+$/)
    await expect(mainButton(panel)).toHaveAttribute('aria-label', 'Retry')
    await expect(panel.getByRole('button', { name: 'Next sentence' })).toBeEnabled()

    h.mock.failInputs.clear() // Ollama recovers
    const calls = h.mock.calls.length
    await mainButton(panel).click()
    await expect.poll(() => status(panel), { timeout: 10_000 }).toBe('playing')
    expect(h.mock.calls[calls]?.input).toBe(ARTICLE[2])
    await expect(position).toHaveAttribute('data-position', /^3 \/ \d+$/)
    await expect.poll(() => highlightText(page), { timeout: 5000 }).toBe(ARTICLE[2])
  })
})

test.describe('options page', () => {
  async function openOptions(): Promise<Page> {
    const page = await h.context.newPage()
    await page.goto(`chrome-extension://${h.extensionId}/src/options/index.html`)
    await page.getByLabel('Ollama address').waitFor()
    return page
  }

  test('validates the base URL before saving', async () => {
    h = await launchWithExtension()
    const page = await openOptions()
    const input = page.getByLabel('Ollama address')
    await expect(input).toHaveValue(h.mock.url)
    await expect(page.locator('.health-status')).toHaveText('Connected, 3 voices')

    await input.fill('localhost:11434')
    await page.getByRole('button', { name: 'Save address' }).click()
    await expect(page.locator('#base-url-error')).toContainText('http://')
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await page.waitForTimeout(200)
    expect((await storedSettings()).baseUrl).toBe(h.mock.url)

    await input.fill('ftp://x')
    await page.getByRole('button', { name: 'Save address' }).click()
    await expect(page.locator('#base-url-error')).toBeVisible()
    expect((await storedSettings()).baseUrl).toBe(h.mock.url)

    const other = h.mock.url.replace('127.0.0.1', 'localhost') + '/'
    await input.fill(other)
    await page.getByRole('button', { name: 'Save address' }).click()
    await expect(page.locator('#base-url-error')).toHaveCount(0)
    await expect.poll(async () => (await storedSettings()).baseUrl).toBe(other.slice(0, -1))
    await expect(page.locator('.base-url-note')).toHaveCount(0)

    await input.fill('https://example.com')
    await expect(page.locator('.base-url-note')).toContainText('localhost')
  })

  test('voice, speed and toggles save; Test voice synthesizes and plays the sample', async () => {
    h = await launchWithExtension()
    const page = await openOptions()
    await expect(page.getByLabel('Voice', { exact: true }).locator('option')).toHaveText(['default (not available)', 'alba', 'marius', 'jean'])
    await page.getByLabel('Voice', { exact: true }).selectOption('jean')
    await page.getByLabel('Speed', { exact: true }).fill('1.5')
    await page.getByLabel('Highlight the sentence being read').uncheck()
    await page.getByLabel('Scroll to follow the reading').uncheck()
    await page.getByLabel('Skip citations, references and infoboxes').uncheck()
    await expect
      .poll(storedSettings)
      .toMatchObject({ voice: 'jean', speed: 1.5, highlight: false, followScroll: false, skipClutter: false })

    await page.getByRole('button', { name: 'Test voice' }).click()
    await expect.poll(() => h.mock.calls.length).toBe(1)
    expect(h.mock.calls[0]).toMatchObject({ input: 'This is a voice test.', voice: 'jean' })
    await expect(page.locator('.test-voice-status')).toHaveText(/Playing|Done/)
    await expect.poll(() => page.evaluate(() => document.querySelector('audio')?.playbackRate)).toBe(1.5)
  })

  test('Test voice reports the error when Ollama blocks the origin', async () => {
    h = await launchWithExtension({ originPolicy: 'block' })
    const page = await openOptions()
    await expect(page.locator('.health-banner[data-health-kind="origin-blocked"]')).toBeVisible()
    await page.getByRole('button', { name: 'Test voice' }).click()
    await expect(page.locator('.test-voice-status')).toContainText('403')
  })

  test('Keyboard shortcuts opens the Chrome shortcuts page', async () => {
    h = await launchWithExtension()
    const page = await openOptions()
    const opened = h.context.waitForEvent('page')
    await page.getByRole('button', { name: 'Keyboard shortcuts' }).click()
    const tab = await opened
    await expect.poll(() => tab.url()).toBe('chrome://extensions/shortcuts')
  })
})
