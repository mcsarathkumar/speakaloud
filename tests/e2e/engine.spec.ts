import { expect, test, type Page } from '@playwright/test'
import type { Snapshot } from '../../src/shared/messages'
import type { SentenceItem } from '../../src/shared/types'
import { makeWav, startMockOllama } from '../support/mock-ollama'
import { evalInOffscreen, launchWithExtension } from './fixtures'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>

const items: SentenceItem[] = Array.from({ length: 12 }, (_, i) => ({
  id: i,
  text: `Sentence number ${i}.`,
  paragraph: Math.floor(i / 3),
}))

let h: Harness
test.afterEach(async () => {
  await h?.close()
})

/** An extension page to broadcast commands from, like the side panel does. */
async function extensionPage(): Promise<Page> {
  const page = await h.context.newPage()
  await page.goto(`chrome-extension://${h.extensionId}/src/pages/sidepanel/index.html`)
  return page
}

const sendCmd = (page: Page, msg: object) =>
  page.evaluate((m) => chrome.runtime.sendMessage(m), msg) as Promise<unknown>
const getSnapshot = (page: Page) => sendCmd(page, { type: 'cmd/get-snapshot' }) as Promise<Snapshot>
const ensureOffscreen = () =>
  h.sw.evaluate(() => (globalThis as unknown as { __openspeech: { ensureOffscreen(): Promise<boolean> } })
    .__openspeech.ensureOffscreen())
const hasOffscreen = () =>
  h.sw.evaluate(async () =>
    (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType] })).length > 0)
type AudioState = {
  playbackRate: number; preservesPitch: boolean; baseUrl: string; muted: boolean; paused: boolean; currentTime: number
  state: { status: string; index: number }
}
const audioState = () =>
  evalInOffscreen(h.context, () =>
    (window as unknown as { __openspeech: { audioState(): AudioState } }).__openspeech.audioState())

test.describe('AudioEngine in the offscreen document', () => {
  test('plays at the given rate with preservesPitch, resolves started/ended, setRate mid-play, stop aborts', async () => {
    h = await launchWithExtension()
    expect(await ensureOffscreen()).toBe(true)
    const short = makeWav(300, 440, false).toString('base64')
    const long = makeWav(2000, 440, false).toString('base64')

    const r = await evalInOffscreen(h.context, async ({ short, long }) => {
      type Handle = { started: Promise<void>; ended: Promise<void> }
      type Engine = {
        audio: HTMLAudioElement
        play(b: Blob, r: number): Handle
        setRate(r: number): void
        stop(): void
      }
      const E = (window as unknown as { __openspeech: { AudioEngine: new () => Engine } }).__openspeech.AudioEngine
      const toBlob = (b64: string) =>
        new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'audio/wav' })
      const within = <T>(p: Promise<T>, ms: number) =>
        Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`timeout ${ms} ms`)), ms))])

      // 1) rate + pitch + started/ended for a 300 ms WAV
      const e = new E()
      const h1 = e.play(toBlob(short), 1.5)
      const rateAtPlay = e.audio.playbackRate
      const pitchAtPlay = e.audio.preservesPitch
      const t0 = performance.now()
      await within(h1.started, 3000)
      const rateWhilePlaying = e.audio.playbackRate
      await within(h1.ended, 3000)
      const elapsed = performance.now() - t0

      // 2) setRate(3) mid-play: rate changes, ended has not fired
      let ended2 = false
      const h2 = e.play(toBlob(long), 1)
      void h2.ended.then(() => { ended2 = true }, () => {})
      await within(h2.started, 3000)
      e.setRate(3)
      const rateAfterSet = e.audio.playbackRate
      const pitchAfterSet = e.audio.preservesPitch
      await new Promise((res) => setTimeout(res, 50))
      const endedAfterSet = ended2
      await within(h2.ended, 3000)

      // 3) stop() rejects ended with AbortError
      const h3 = e.play(toBlob(long), 1)
      await within(h3.started, 3000)
      e.stop()
      const stopErr = await h3.ended.then(() => 'resolved', (err: Error) => `${err.name}`)
      return { rateAtPlay, pitchAtPlay, rateWhilePlaying, elapsed, rateAfterSet, pitchAfterSet, endedAfterSet, stopErr }
    }, { short, long })

    expect(r.rateAtPlay).toBe(1.5)
    expect(r.pitchAtPlay).toBe(true)
    expect(r.rateWhilePlaying).toBe(1.5)
    expect(r.elapsed).toBeLessThan(2000)
    expect(r.rateAfterSet).toBe(3)
    expect(r.pitchAfterSet).toBe(true)
    expect(r.endedAfterSet).toBe(false)
    expect(r.stopErr).toBe('AbortError')
  })
})

// Non-default settings make a fresh document's configure change its state; that once dropped the snapshot.
const SETTINGS_VARIANTS: [string, { voice?: string; speed?: number }][] = [
  ['default settings', {}],
  ['voice alba and speed 2', { voice: 'alba', speed: 2 }],
]

/** Read, pause, settle and close the document; returns the paused index and the synth call count. */
async function readPauseAndClose(page: Page): Promise<{ index: number; callsBefore: number }> {
  await sendCmd(page, { type: 'cmd/read', items, sourceTabId: 0 })
  await expect.poll(async () => (await getSnapshot(page)).state.status, { timeout: 10_000 }).toBe('playing')
  await sendCmd(page, { type: 'cmd/pause' })
  await page.waitForTimeout(600) // let a queued `ended` and in-flight prefetches settle
  const before = await getSnapshot(page)
  expect(before.state.status).toBe('paused')
  const index = before.state.index
  const stored = await h.sw.evaluate(async () => (await chrome.storage.session.get('snapshot')).snapshot)
  expect(stored).toEqual({ items, index, sourceTabId: 0, status: 'paused' })
  await h.sw.evaluate(() => chrome.offscreen.closeDocument())
  await expect.poll(hasOffscreen).toBe(false)
  return { index, callsBefore: h.mock.calls.length }
}

test.describe('offscreen lifecycle', () => {
  for (const [name, settings] of SETTINGS_VARIANTS) {
    test(`resume straight after the document closed replays the same sentence (${name})`, async () => {
      h = await launchWithExtension()
      await h.setSettings(settings)
      const page = await extensionPage()
      const { index, callsBefore } = await readPauseAndClose(page)
      await page.waitForTimeout(300)
      expect(h.mock.calls.length).toBe(callsBefore) // nothing synthesized before resume

      await sendCmd(page, { type: 'cmd/resume' }) // the worker recreates, restores and configures the document
      await expect.poll(() => h.mock.calls.length).toBeGreaterThan(callsBefore)
      expect(h.mock.calls[callsBefore]).toMatchObject({ input: items[index]!.text, voice: settings.voice ?? 'default' })
      await expect.poll(async () => (await getSnapshot(page)).state).toMatchObject({ status: 'playing' })
      expect((await getSnapshot(page)).state.index).toBeGreaterThanOrEqual(index)
      expect((await audioState()).playbackRate).toBe(settings.speed ?? 1)
    })

    test(`a paused read survives the document closing, with no synthesis until resume (${name})`, async () => {
      h = await launchWithExtension()
      await h.setSettings(settings)
      const page = await extensionPage()
      const { index, callsBefore } = await readPauseAndClose(page)

      // With no document, the worker answers from the persisted snapshot.
      const fromWorker = await getSnapshot(page)
      expect(fromWorker.state).toMatchObject({ status: 'paused', index, total: items.length })
      expect(await hasOffscreen()).toBe(false)

      expect(await ensureOffscreen()).toBe(true)
      await expect.poll(async () => (await getSnapshot(page)).state.status).toBe('paused')
      const after = await getSnapshot(page)
      expect(after.state.index).toBe(index)
      expect(after.items).toEqual(items)
      expect(after.sourceTabId).toBe(0)
      await page.waitForTimeout(500)
      expect(h.mock.calls.length).toBe(callsBefore)

      expect((await audioState()).playbackRate).toBe(settings.speed ?? 1)

      await sendCmd(page, { type: 'cmd/resume' })
      await expect.poll(() => h.mock.calls.length).toBeGreaterThan(callsBefore)
      expect(h.mock.calls[callsBefore]).toMatchObject({ input: items[index]!.text, voice: settings.voice ?? 'default' })
      expect((await audioState()).playbackRate).toBe(settings.speed ?? 1)
    })
  }

  test('a command with no document creates it and is delivered once', async () => {
    h = await launchWithExtension()
    const page = await extensionPage()
    expect(await hasOffscreen()).toBe(false)
    await sendCmd(page, { type: 'cmd/stop' })
    await page.waitForTimeout(200)
    expect(await hasOffscreen()).toBe(false)
    await sendCmd(page, { type: 'cmd/read', items: items.slice(0, 2), sourceTabId: 3 })
    await expect.poll(hasOffscreen).toBe(true)
    await expect.poll(() => h.mock.calls.length).toBeGreaterThanOrEqual(2)
    await page.waitForTimeout(300)
    expect(h.mock.calls.map((c) => c.input)).toEqual([items[0]!.text, items[1]!.text])
  })

  test('settings changes reconfigure the document: new baseUrl and speed', async () => {
    h = await launchWithExtension()
    const other = await startMockOllama()
    try {
      const page = await extensionPage()
      await sendCmd(page, { type: 'cmd/read', items, sourceTabId: 0 })
      await expect.poll(async () => (await getSnapshot(page)).state.status, { timeout: 10_000 }).toBe('playing')
      await sendCmd(page, { type: 'cmd/pause' })
      expect(h.mock.calls.length).toBeGreaterThan(0)

      await h.setSettings({ baseUrl: other.url, speed: 2 })
      await expect.poll(async () => (await audioState()).baseUrl).toBe(other.url)
      expect((await audioState()).playbackRate).toBe(2)
      expect((await audioState()).preservesPitch).toBe(true)
      const snap = await getSnapshot(page)
      expect(snap.state.speed).toBe(2)
      expect(snap.state.status).toBe('paused') // configure never restarts playback

      const callsOnFirst = h.mock.calls.length
      await sendCmd(page, { type: 'cmd/jump', index: 10 })
      await expect.poll(() => other.calls.length).toBeGreaterThan(0)
      expect(other.calls[0]!.input).toBe(items[10]!.text)
      expect(h.mock.calls.length).toBe(callsOnFirst)
      await expect.poll(async () => (await audioState()).playbackRate).toBe(2)
    } finally {
      await other.close()
    }
  })
})

test.describe('mute and settings the document does not use', () => {
  /** Starts a read of long (8 s) sentences and waits until the first one is audibly playing. */
  async function startLongRead(): Promise<Page> {
    h = await launchWithExtension({ audioMs: 8000 })
    const page = await extensionPage()
    await sendCmd(page, { type: 'cmd/read', items, sourceTabId: 0 })
    await expect.poll(async () => (await getSnapshot(page)).state.status, { timeout: 10_000 }).toBe('playing')
    await expect.poll(async () => {
      const a = await audioState()
      return a.state.status === 'playing' && !a.paused && a.currentTime > 0
    }, { timeout: 10_000 }).toBe(true)
    return page
  }

  /**
   * Collects the cmd/configure (worker → document) and evt/state (document → all) broadcasts an extension page sees
   * from now on. The listener returns nothing, so it never answers a command.
   */
  async function recordMessages(page: Page): Promise<() => Promise<{ type: string; muted?: boolean }[]>> {
    await page.evaluate(() => {
      const w = window as unknown as { __seen: unknown[] }
      w.__seen = []
      chrome.runtime.onMessage.addListener((m: { type?: string }) => {
        if (m?.type === 'cmd/configure' || m?.type === 'evt/state') w.__seen.push(m)
      })
    })
    return () => page.evaluate(() => (window as unknown as { __seen: { type: string; muted?: boolean }[] }).__seen)
  }

  const inputs = () => h.mock.calls.map((c) => c.input)

  test('muted through settings mutes the offscreen audio mid-read without disturbing playback; unmuting restores it', async () => {
    const page = await startLongRead()
    const seen = await recordMessages(page)
    const before = await audioState()
    expect(before.muted).toBe(false)

    await h.setSettings({ muted: true })
    await expect.poll(async () => (await audioState()).muted).toBe(true)
    expect((await seen()).filter((m) => m.type === 'cmd/configure').map((m) => m.muted)).toEqual([true])
    const muted = await audioState()
    expect(muted.state).toMatchObject({ status: 'playing', index: before.state.index })
    expect(muted.paused).toBe(false)
    expect(muted.currentTime).toBeGreaterThanOrEqual(before.currentTime) // not restarted
    await expect.poll(async () => (await audioState()).currentTime).toBeGreaterThan(muted.currentTime) // still advancing

    await h.setSettings({ muted: false })
    await expect.poll(async () => (await audioState()).muted).toBe(false)
    const unmuted = await audioState()
    expect(unmuted.state).toMatchObject({ status: 'playing', index: before.state.index })
    expect(unmuted.paused).toBe(false)
    expect(unmuted.currentTime).toBeGreaterThanOrEqual(muted.currentTime)
    expect(new Set(inputs()).size).toBe(inputs().length) // nothing was synthesized twice
  })

  test('a theme change alone sends no configure: no state broadcast, no synthesis, playback undisturbed', async () => {
    const page = await startLongRead()
    await page.waitForTimeout(500) // let the read's prefetches settle
    const seen = await recordMessages(page)
    const calls = h.mock.calls.length
    const before = await audioState()

    await h.setSettings({ theme: 'dark' })
    await h.setSettings({ autoSpeed: true })
    await page.waitForTimeout(800)
    const after = await audioState()
    expect(await seen()).toEqual([]) // no configure sent, no state broadcast
    expect(h.mock.calls.length).toBe(calls)
    expect(after.state).toMatchObject({ status: 'playing', index: before.state.index })
    expect(after.currentTime).toBeGreaterThan(before.currentTime)
    expect(after.muted).toBe(false)
  })
})
