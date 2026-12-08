// Regression test for "extension offscreen audio is allowed without a user gesture".
// Every other spec launches Chrome with --autoplay-policy=no-user-gesture-required; this one launches with the
// DEFAULT autoplay policy and never clicks, types or otherwise gestures anywhere in the browser: the read is
// driven from the service worker, and the offscreen document is inspected over CDP (Runtime.evaluate with
// userGesture false, its default). Headless new mode is not headed Chrome: step 1 of docs/MANUAL-TESTING.md
// stays the human check on a real profile.
import { expect, test } from '@playwright/test'
import { extensionLaunchOptions } from '../../playwright.config'
import type { SentenceItem } from '../../src/shared/types'
import { makeWav } from '../support/mock-ollama'
import { evalInOffscreen, launchWithExtension } from './fixtures'

const AUTOPLAY_FLAG = '--autoplay-policy=no-user-gesture-required'
const defaultPolicyLaunch = {
  ...extensionLaunchOptions,
  args: extensionLaunchOptions.args.filter((a) => a !== AUTOPLAY_FLAG),
}

const items: SentenceItem[] = Array.from({ length: 3 }, (_, i) => ({ id: i, text: `Sentence ${i}.`, paragraph: 0 }))

type Harness = Awaited<ReturnType<typeof launchWithExtension>>
let h: Harness
test.afterEach(async () => {
  await h?.close()
})

test('the launch options really drop the autoplay flag and keep the rest', () => {
  expect(extensionLaunchOptions.args).toContain(AUTOPLAY_FLAG)
  expect(defaultPolicyLaunch.args).not.toContain(AUTOPLAY_FLAG)
  expect(defaultPolicyLaunch.args.length).toBe(extensionLaunchOptions.args.length - 1)
})

test('offscreen play() with no user gesture plays to the end under the default autoplay policy', async () => {
  h = await launchWithExtension({ audioMs: 400 }, defaultPolicyLaunch)
  await h.sw.evaluate(() =>
    (globalThis as unknown as { __speakaloud: { ensureOffscreen(): Promise<boolean> } }).__speakaloud.ensureOffscreen())

  // 1) A bare play() on a fresh element, and the AudioEngine's started/ended, inside the offscreen document.
  const wav = makeWav(400, 440, false).toString('base64')
  const direct = await evalInOffscreen(h.context, async (b64) => {
    const blob = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'audio/wav' })
    const within = <T>(p: Promise<T>, ms: number) =>
      Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`timeout ${ms} ms`)), ms))])
    const a = new Audio(URL.createObjectURL(blob))
    const playResult = await a.play().then(() => 'resolved', (e: Error) => `rejected ${e.name}: ${e.message}`)
    const endedBare = await within(new Promise<string>((res) => a.addEventListener('ended', () => res('ended'))), 3000)
      .catch((e: Error) => e.message)
    const timeBare = a.currentTime

    type Engine = { play(b: Blob, r: number): { started: Promise<void>; ended: Promise<void> } }
    const E = (window as unknown as { __speakaloud: { AudioEngine: new () => Engine } }).__speakaloud.AudioEngine
    const hd = new E().play(blob, 1)
    const engineEnded = await within(hd.ended, 3000).then(() => 'ended', (e: Error) => `${e.name}: ${e.message}`)
    return { playResult, endedBare, timeBare, engineEnded, activation: navigator.userActivation?.hasBeenActive ?? null }
  }, wav)
  console.log('[autoplay-policy] direct:', JSON.stringify(direct))
  expect(direct.activation).toBe(false) // nothing gave this document a user activation
  expect(direct.playResult).toBe('resolved')
  expect(direct.endedBare).toBe('ended')
  expect(direct.timeBare).toBeGreaterThan(0.3)
  expect(direct.engineEnded).toBe('ended')

  // 2) A whole read through the worker: every sentence is synthesized, played and the read ends (idle).
  await h.sw.evaluate((its) => chrome.runtime.sendMessage({ type: 'cmd/read', items: its, sourceTabId: 0 }), items)
  const state = () =>
    evalInOffscreen(h.context, () =>
      (window as unknown as { __speakaloud: { audioState(): { currentTime: number; state: { status: string } } } })
        .__speakaloud.audioState())
  await expect.poll(async () => (await state()).currentTime, { timeout: 10_000 }).toBeGreaterThan(0)
  await expect.poll(async () => (await state()).state.status, { timeout: 15_000 }).toBe('idle')
  expect(h.mock.calls.map((c) => c.input)).toEqual(items.map((i) => i.text))
  const snap = await h.sw.evaluate(async () => (await chrome.storage.session.get('snapshot')).snapshot)
  expect(snap).toBeUndefined() // the read ended normally (an error would leave the snapshot behind)
})

// Control: under the same launch a web page's play() without a gesture IS blocked, so the test above really runs
// under the default policy. (Playwright's page.evaluate counts as a user gesture, so the page plays from its own
// load-time script and the result is only read afterwards.)
test('control: a web page without a gesture is blocked under the same launch', async () => {
  h = await launchWithExtension({}, defaultPolicyLaunch)
  const page = await h.context.newPage()
  const wav = makeWav(400, 440, false).toString('base64')
  await page.route('**/autoplay-control.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<script>window.result = new Audio('data:audio/wav;base64,${wav}').play()
        .then(() => 'resolved', (e) => e.name)</script>`,
    }))
  await page.goto(h.pageUrl('autoplay-control.html'))
  await expect.poll(() => page.evaluate(() => (window as unknown as { result: Promise<string> }).result))
    .toBe('NotAllowedError')
})
