// Live end-to-end checks against a REAL Ollama with the phonon model (no mock). Opt-in and slow-ish (~2 min):
//   SPEAKALOUD_CHROME=... npm run e2e:live          (OLLAMA_URL overrides http://localhost:11434)
// Ollama must accept chrome-extension:// origins (OLLAMA_ORIGINS), see the README. The extension ID is random per
// run, so OLLAMA_ORIGINS must be "chrome-extension://*" (or the proxy must allow any extension) for this to pass.
import { expect, test, type Page } from '@playwright/test'
import type { Snapshot } from '../../src/shared/messages'
import type { ErrorKind } from '../../src/shared/types'
import { fixFor } from '../../src/ollama/fixes'
import { evalInOffscreen, launchWithOllama } from './fixtures'
import { bandText } from './bands'

test.skip(process.env.OLLAMA_LIVE !== '1', 'live Ollama tests run only with OLLAMA_LIVE=1 (npm run e2e:live)')
test.describe.configure({ timeout: 120_000 })

const BASE_URL = (process.env.OLLAMA_URL ?? 'http://localhost:11434').replace(/\/+$/, '')
const PLATFORM = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux'
const FIRST_AUDIO_MS = 30_000 // a cold model load can take several seconds

type Harness = Awaited<ReturnType<typeof launchWithOllama>>
type AudioState = { playbackRate: number; currentTime: number; paused: boolean; state: { status: string; index: number; voice: string } }

let h: Harness | undefined
test.afterEach(async () => {
  await h?.close()
  h = undefined
})

test.beforeAll(async () => {
  // Node's fetch sends no Origin, so this only checks that Ollama is up; the origin path is test (a).
  const res = await fetch(`${BASE_URL}/api/tags`).catch((e: Error) => {
    throw new Error(`Cannot reach Ollama at ${BASE_URL} (${e.message}).\nFix: ${fixFor('unreachable', PLATFORM)}`)
  })
  const body = (await res.json()) as { models?: { name: string }[] }
  if (!(body.models ?? []).some((m) => /^phonon(:|$)/.test(m.name))) {
    throw new Error(`The phonon model is not installed in ${BASE_URL}.\nFix: ${fixFor('model-missing', PLATFORM)}`)
  }
})

// The side panel or the PDF viewer's reader shell (one of them per page).
const status = (p: Page) => p.locator('.panel, .rd-shell').first().getAttribute('data-status')
const mainButton = (p: Page) => p.locator('.rd-pill__main button')
const sentences = (p: Page) => p.evaluate(() => (window as unknown as { __sentences: number[] }).__sentences)
const snapshot = (p: Page) => p.evaluate(() => chrome.runtime.sendMessage({ type: 'cmd/get-snapshot' })) as Promise<Snapshot>
const audioState = () =>
  evalInOffscreen(h!.context, () =>
    (window as unknown as { __speakaloud: { audioState(): AudioState } }).__speakaloud.audioState())
const hasOffscreen = () =>
  h!.sw.evaluate(async () =>
    (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType] })).length > 0)

/** Records evt/sentence indexes broadcast to this extension page in window.__sentences. */
async function recordSentences(p: Page): Promise<void> {
  await p.evaluate(() => {
    const w = window as unknown as { __sentences: number[] }
    w.__sentences = []
    chrome.runtime.onMessage.addListener((m: { type?: string; index?: number }) => {
      if (m?.type === 'evt/sentence') w.__sentences.push(m.index!)
      return undefined
    })
  })
}

/** The extension's error, with the fix it would show, as an actionable test failure message. */
async function describeError(p: Page): Promise<string> {
  const kind = (await p.locator('.panel, .rd-shell').first().getAttribute('data-error-kind')) as ErrorKind | null
  const alert = await p.getByRole('alert').first().textContent().catch(() => null)
  return `The extension reported an error (${kind ?? 'unknown'}): ${alert ?? ''}` + (kind ? `\nFix: ${fixFor(kind, PLATFORM)}` : '')
}

async function waitForStatus(p: Page, want: string, timeout: number): Promise<void> {
  const end = Date.now() + timeout
  for (;;) {
    const s = await status(p)
    if (s === want) return
    if (s === 'error') throw new Error(await describeError(p))
    if (Date.now() > end) throw new Error(`Status stayed "${s}", expected "${want}" within ${timeout} ms (Ollama at ${BASE_URL}).`)
    await p.waitForTimeout(100)
  }
}

async function openFixture(name: string): Promise<{ page: Page; tabId: number }> {
  const page = await h!.context.newPage()
  const url = h!.pageUrl(name)
  await page.goto(url)
  const tabId = await h!.sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url)
  if (typeof tabId !== 'number') throw new Error(`no tab for ${url}`)
  // Every distinct text the reading band takes, sampled in the page (no polling gaps from the test side).
  await page.evaluate((source) => {
    const read = new Function(`return (${source})`)() as typeof bandText
    const w = window as unknown as { __highlights: string[] }
    w.__highlights = []
    setInterval(() => {
      const t = read()
      if (t && w.__highlights.at(-1) !== t) w.__highlights.push(t)
    }, 30)
  }, bandText.toString())
  return { page, tabId }
}

async function openPanel(tabId: number): Promise<Page> {
  const panel = await h!.context.newPage()
  await panel.goto(`chrome-extension://${h!.extensionId}/src/pages/sidepanel/index.html?tabId=${tabId}`)
  await panel.locator('.panel').waitFor()
  await recordSentences(panel)
  return panel
}

const highlights = (p: Page) => p.evaluate(() => (window as unknown as { __highlights: string[] }).__highlights)

test.describe('live Ollama', () => {
  test('(a) an extension page can call Ollama: OLLAMA_ORIGINS admits the chrome-extension:// origin', async () => {
    h = await launchWithOllama(BASE_URL)
    const page = await h.context.newPage()
    await page.goto(`chrome-extension://${h.extensionId}/src/pages/options/index.html`)
    const r = await page.evaluate(async (base) => {
      const tags = await fetch(`${base}/api/tags`)
      const speech = await fetch(`${base}/v1/audio/speech`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'phonon', input: 'Hi.', voice: 'default' }),
      })
      const bytes = speech.ok ? (await speech.arrayBuffer()).byteLength : 0
      return { origin: location.origin, tags: tags.status, speech: speech.status, bytes }
    }, BASE_URL)
    if (r.tags === 403 || r.speech === 403) {
      throw new Error(
        `Ollama rejected the extension origin ${r.origin} with HTTP 403. Set OLLAMA_ORIGINS and restart Ollama:\n` +
          fixFor('origin-blocked', PLATFORM),
      )
    }
    expect(r.tags).toBe(200)
    expect(r.speech).toBe(200)
    expect(r.bytes).toBeGreaterThan(44)
  })

  test('(b) reads a page: audio plays, the highlight advances, speed and voice change mid-read', async () => {
    h = await launchWithOllama(BASE_URL)
    await h.setSettings({ voice: 'Freya', speed: 1 })
    const { page, tabId } = await openFixture('live-article.html')
    const panel = await openPanel(tabId)
    const t0 = Date.now()
    await mainButton(panel).click()
    await waitForStatus(panel, 'playing', FIRST_AUDIO_MS)
    const firstAudioMs = Date.now() - t0

    // The <audio> clock moves while playing.
    await expect
      .poll(async () => { const a = await audioState(); return !a.paused && a.currentTime > 0 }, { timeout: 10_000 })
      .toBe(true)

    // The highlighted sentence moves on at least twice (three distinct sentences seen).
    await expect.poll(async () => new Set(await sentences(panel)).size, { timeout: 30_000 }).toBeGreaterThanOrEqual(3)
    await expect.poll(async () => (await highlights(page)).length, { timeout: 5_000 }).toBeGreaterThanOrEqual(3)

    // Speed 2 mid-sentence: playbackRate changes and the sentence is not restarted.
    await expect
      .poll(async () => { const a = await audioState(); return !a.paused && a.currentTime > 0.1 }, { timeout: 10_000 })
      .toBe(true)
    const before = await audioState()
    await panel.locator('.rd-pill button[aria-label^="Speed:"]').click()
    await panel.getByRole('dialog', { name: 'Playback speed' }).getByRole('button', { name: '2×', exact: true }).click()
    await panel.keyboard.press('Escape')
    await expect.poll(async () => (await audioState()).playbackRate, { timeout: 5_000 }).toBe(2)
    const after = await audioState()
    if (after.state.index === before.state.index) expect(after.currentTime).toBeGreaterThanOrEqual(before.currentTime)
    const log = await sentences(panel)
    for (let i = 1; i < log.length; i++) expect(log[i], `sentence ${log[i]} was started twice`).toBeGreaterThan(log[i - 1]!)

    // Voice change: later sentences are synthesized with Hadley; reading carries on with no error.
    const atVoice = (await sentences(panel)).at(-1)!
    await panel.locator('.rd-pill button[aria-label^="Voice:"]').click()
    await panel.getByRole('dialog', { name: 'Voices' }).getByRole('button', { name: 'Hadley' }).click()
    await expect.poll(async () => (await audioState()).state.voice, { timeout: 5_000 }).toBe('Hadley')
    await expect
      .poll(async () => {
        if ((await status(panel)) === 'error') throw new Error(await describeError(panel))
        return (await sentences(panel)).at(-1)!
      }, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(atVoice + 2)
    expect(await status(panel)).not.toBe('error')
    expect((await audioState()).playbackRate).toBe(2)
    test.info().annotations.push({ type: 'timing', description: `first audio after ${firstAudioMs} ms` })
  })

  test('(c) a 35 s pause then resume replays the same sentence and carries on', async () => {
    h = await launchWithOllama(BASE_URL)
    await h.setSettings({ voice: 'Freya', speed: 1 })
    const { tabId } = await openFixture('live-article.html')
    const panel = await openPanel(tabId)
    await mainButton(panel).click()
    await waitForStatus(panel, 'playing', FIRST_AUDIO_MS)
    await expect.poll(async () => (await sentences(panel)).at(-1) ?? -1, { timeout: 30_000 }).toBeGreaterThanOrEqual(1)

    await mainButton(panel).click()
    await waitForStatus(panel, 'paused', 5_000)
    await panel.waitForTimeout(600) // a queued `ended` and in-flight prefetches settle
    const index = (await snapshot(panel)).state.index

    let closedAfterMs: number | null = null
    const pausedAt = Date.now()
    while (Date.now() - pausedAt < 35_000) {
      if (closedAfterMs === null && !(await hasOffscreen())) closedAfterMs = Date.now() - pausedAt
      await panel.waitForTimeout(1_000)
    }
    expect(await status(panel)).toBe('paused')
    console.log(
      closedAfterMs === null
        ? 'live (c): the offscreen document stayed open during the 35 s pause; checked resume only'
        : `live (c): Chrome closed the offscreen document ~${(closedAfterMs / 1000).toFixed(0)} s into the pause; checked snapshot restore`,
    )

    const seen = (await sentences(panel)).length
    await mainButton(panel).click() // Resume
    await waitForStatus(panel, 'playing', FIRST_AUDIO_MS)
    if (closedAfterMs !== null) {
      // Restored from the snapshot: the paused sentence is synthesized and played again from its start.
      await expect.poll(async () => (await sentences(panel))[seen], { timeout: FIRST_AUDIO_MS }).toBe(index)
    }
    await expect
      .poll(async () => {
        if ((await status(panel)) === 'error') throw new Error(await describeError(panel))
        return (await sentences(panel)).at(-1) ?? -1
      }, { timeout: 30_000 })
      .toBeGreaterThan(index)
  })

  test('(d) reads a text PDF in the viewer: the first sentence plays and the highlight moves', async () => {
    h = await launchWithOllama(BASE_URL)
    await h.setSettings({ voice: 'Freya', speed: 1 })
    const page = await h.context.newPage()
    await page.goto(`chrome-extension://${h.extensionId}/src/pages/pdf/viewer.html?src=${encodeURIComponent(h.pageUrl('text.pdf'))}`)
    await page.locator('.rd-pill').waitFor()
    await expect(page.locator('.os-page')).toHaveCount(2)
    await recordSentences(page)
    const readingText = () => page.locator('.textLayer span.os-reading').evaluateAll((els) => els.map((e) => e.textContent).join(' '))

    await mainButton(page).click()
    await waitForStatus(page, 'playing', FIRST_AUDIO_MS)
    await expect.poll(async () => (await sentences(page))[0], { timeout: 10_000 }).toBe(0)
    await expect.poll(readingText, { timeout: 10_000 }).toContain('Reading a PDF aloud')
    await expect
      .poll(async () => {
        if ((await status(page)) === 'error') throw new Error(await describeError(page))
        return readingText()
      }, { timeout: 30_000 })
      .toContain('The second paragraph')
  })
})
