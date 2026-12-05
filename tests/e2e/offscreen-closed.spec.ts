// Chrome closes the AUDIO_PLAYBACK offscreen document ~30 s after its audio stops being audible, also mid-read. Headless
// Chrome has no audible output, so here it closes ~30 s after creation while sentences play (in headed Chrome the same
// happens while the player is muted). Every UI must then show the read paused at its sentence, and Resume must carry
// on from that sentence in a restored document.
import { expect, test, type Page } from '@playwright/test'
import { launchWithExtension } from './fixtures'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>
let h: Harness
test.afterEach(async () => {
  await h?.close()
})

const CLOSE_MS = 45_000 // Chrome's ~30 s plus slack on a loaded machine
const hasOffscreen = () =>
  h.sw.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType] })).length > 0)
const stored = () =>
  h.sw.evaluate(async () => ((await chrome.storage.session.get('snapshot')).snapshot ?? null) as { index: number; status?: string; items: { text: string }[] } | null)
const badge = () => h.sw.evaluate(() => chrome.action.getBadgeText({}))
const synthesized = (text: string) => h.mock.calls.filter((c) => c.input === text).length

test.describe('Chrome closes the audio document mid-read', () => {
  test('web page: the side panel and the page show the read paused at its sentence; Resume restores it there', async () => {
    test.setTimeout(120_000)
    h = await launchWithExtension({ audioMs: 8000 })
    const page = await h.context.newPage()
    await page.goto(h.pageUrl('article.html'))
    const tabId = await h.sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, h.pageUrl('article.html'))
    const panel = await h.context.newPage()
    await panel.goto(`chrome-extension://${h.extensionId}/src/sidepanel/index.html?tabId=${tabId}`)
    const status = () => panel.locator('.panel').getAttribute('data-status')
    const highlight = () => page.evaluate(() => {
      const [range] = [...(CSS.highlights.get('openspeech-reading') ?? [])]
      return range ? range.toString() : null
    })
    await panel.locator('.rd-pill__main button').click()
    await expect.poll(status, { timeout: 5000 }).toBe('playing')

    await expect.poll(hasOffscreen, { timeout: CLOSE_MS, intervals: [500] }).toBe(false)
    await expect.poll(status, { timeout: 5000 }).toBe('paused')
    const snap = (await stored())!
    expect(snap.status).toBe('paused')
    const sentence = snap.items[snap.index]!.text
    expect(await highlight()).toBe(sentence) // the page keeps the sentence highlighted, as on any pause
    await expect(panel.locator('.rd-pill__main button')).toHaveAccessibleName(/Resume/)
    expect(await badge()).toBe('')

    const before = synthesized(sentence)
    await panel.locator('.rd-pill__main button').click() // Resume
    await expect.poll(status, { timeout: 5000 }).toBe('playing')
    expect(await hasOffscreen()).toBe(true)
    expect(synthesized(sentence)).toBe(before + 1) // the restored document replays the stored sentence
    expect(await highlight()).toBe(sentence)
  })

  test('PDF viewer: shows paused at the sentence being read; Resume carries on from it', async () => {
    test.setTimeout(120_000)
    h = await launchWithExtension({ audioMs: 6000 })
    const page: Page = await h.context.newPage()
    const problems: string[] = []
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`) })
    await page.goto(`chrome-extension://${h.extensionId}/src/pdf/viewer.html?src=${encodeURIComponent(h.pageUrl('long.pdf'))}`)
    const main = page.locator('.rd-pill__main button')
    await expect(main).toBeEnabled({ timeout: 10_000 })
    const status = () => page.locator('.rd-shell').getAttribute('data-status')
    const reading = () => page.locator('.textLayer span.os-reading').first().textContent()
    await main.click()
    await expect.poll(status, { timeout: 5000 }).toBe('playing')

    await expect.poll(hasOffscreen, { timeout: CLOSE_MS, intervals: [500] }).toBe(false)
    await expect.poll(status, { timeout: 5000 }).toBe('paused')
    const snap = (await stored())!
    expect(snap.index).toBeGreaterThan(0) // closed mid-read, not before the first sentence ended
    const sentence = snap.items[snap.index]!.text
    expect(sentence.startsWith(`Sentence ${snap.index} `)).toBe(true)
    expect(await reading()).toContain(`Sentence ${snap.index} `) // the reading band stays on that sentence

    const before = synthesized(sentence)
    await main.click() // Resume
    await expect.poll(status, { timeout: 5000 }).toBe('playing')
    expect(synthesized(sentence)).toBe(before + 1)
    expect(problems).toEqual([])
  })
})
