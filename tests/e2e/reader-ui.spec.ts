// The reader UI of the PDF viewer end to end (mock Ollama): themes, the settings menu, Auto-Play, the pill's names, Play from the page in view,
// speed and mute reaching the offscreen audio, hover and click-to-jump, "Scroll to listening" with the follow-scroll
// pause, auto speed through the saved settings, and the cursor colour. Deeper hover/click/selection cases live in read-pdf.spec.ts.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { AUTO_SPEED_CAP } from '../../src/reader/math'
import { HELP_URL } from '../../src/reader/SettingsMenu'
import { DEFAULT_SKIP } from '../../src/shared/settings'
import { evalInOffscreen, launchWithExtension } from './fixtures'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>
type Audio = { playbackRate: number; muted: boolean; paused: boolean; currentTime: number; state: { status: string; index: number } }

let h: Harness
test.afterEach(async () => {
  await h?.close()
})

const TEXT_PDF_LAST = 'Page two has one paragraph only.'
const viewerUrl = (src: string) => `chrome-extension://${h.extensionId}/src/pdf/viewer.html?src=${encodeURIComponent(src)}`

/** Opens the viewer on fixture `name`; collects page errors and console errors (both must stay empty). */
async function openViewer(name: string, o: { colorScheme?: 'dark' | 'light'; height?: number } = {}): Promise<{ page: Page; problems: string[] }> {
  const page = await h.context.newPage()
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`) })
  await page.setViewportSize({ width: 1000, height: o.height ?? 760 })
  if (o.colorScheme) await page.emulateMedia({ colorScheme: o.colorScheme })
  await page.goto(viewerUrl(h.pageUrl(name)))
  await expect(mainButton(page)).toBeEnabled({ timeout: 10_000 })
  return { page, problems }
}

const mainButton = (p: Page) => p.locator('.rd-pill__main button')
const settingsButton = (p: Page) => p.locator('.rd-header').getByRole('button', { name: 'Settings', exact: true })
const menu = (p: Page) => p.getByRole('dialog', { name: 'Settings', exact: true })
const menuItem = (p: Page, title: string) => menu(p).locator('.rd-menu__item').filter({ hasText: title })
const menuSwitch = (p: Page, title: string) => menu(p).getByRole('switch', { name: new RegExp(`^${title}`) })
/** The element lies fully inside the viewport (polled: a popover re-places itself on the resize event). */
async function expectInside(p: Page, el: Locator, what: string): Promise<void> {
  const vp = p.viewportSize()!
  await expect(el).not.toHaveCSS('opacity', '0') // a popover is transparent until it is placed
  await expect(async () => {
    const b = (await el.boundingBox())!
    expect(b.x, `${what}: left`).toBeGreaterThanOrEqual(0)
    expect(b.y, `${what}: top`).toBeGreaterThanOrEqual(0)
    expect(b.x + b.width, `${what}: right`).toBeLessThanOrEqual(vp.width)
    expect(b.y + b.height, `${what}: bottom (${JSON.stringify(b)})`).toBeLessThanOrEqual(vp.height)
  }).toPass({ timeout: 3000 })
}
const status = (p: Page) => p.locator('.rd-shell').getAttribute('data-status')
const speedChip = (p: Page) => p.locator('.rd-pill button[aria-label^="Speed:"]')
const scrollButton = (p: Page) => p.getByRole('button', { name: /scroll to listening$/i })
const NO_AUDIO: Audio = { playbackRate: Number.NaN, muted: false, paused: true, currentTime: 0, state: { status: 'none', index: -1 } }
/** The offscreen audio's state; NO_AUDIO while the offscreen document (or its script) is not there yet, for polls. */
const audio = (): Promise<Audio> =>
  evalInOffscreen(h.context, () => (window as unknown as { __openspeech?: { audioState(): Audio } }).__openspeech?.audioState() ?? null)
    .then((a) => a ?? NO_AUDIO, () => NO_AUDIO)
const settings = () => h.sw.evaluate(async () => ((await chrome.storage.sync.get('settings')).settings ?? {}) as { speed?: number; autoSpeed?: boolean; theme?: string; clickToListen?: boolean; skip?: { headers: boolean } })
/** The first span of the sentence being read is (partly) visible below the sticky header. */
const readingInView = (p: Page) =>
  p.evaluate(() => {
    const el = document.querySelector('.textLayer span.os-reading')
    if (!el) return false
    const r = el.getBoundingClientRect()
    return r.bottom > 48 && r.top < innerHeight
  })
const readingText = (p: Page) => p.locator('.textLayer span.os-reading').first().textContent()
/** The page bands (sentence-bands.ts) over a span: '' (none), 'hover', 'reading'. */
const tint = (p: Page, text: string) => span(p, text).evaluate((e) => {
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
const span = (p: Page, text: string) => p.locator('.textLayer span').filter({ hasText: new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })

test.describe('reader UI', () => {
  test('renders dark and light with a white PDF page canvas', async () => {
    h = await launchWithExtension()
    for (const colorScheme of ['dark', 'light'] as const) {
      const { page, problems } = await openViewer('text.pdf', { colorScheme })
      await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe(colorScheme)
      await expect(page.locator('.os-page[data-page="1"] canvas')).toHaveCount(1)
      // A corner pixel of the drawn page: white in both themes (the canvas is never themed).
      await expect
        .poll(() => page.locator('.os-page[data-page="1"] canvas').evaluate((c: HTMLCanvasElement) =>
          [...c.getContext('2d')!.getImageData(4, 4, 1, 1).data].join(',')))
        .toBe('255,255,255,255')
      expect(problems).toEqual([])
      await page.close()
    }
  })

  test('every control of the pill has a name, and the main button shows a focus ring', async () => {
    h = await launchWithExtension()
    const { page, problems } = await openViewer('text.pdf')
    const names = await page.locator('.rd-pill button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').trim()))
    expect(names.length).toBeGreaterThanOrEqual(7)
    for (const n of names) expect(n).not.toBe('')
    for (const name of ['Mute', 'Previous sentence', 'Play', 'Next sentence', 'Close player']) {
      await expect(page.locator('.rd-pill').getByRole('button', { name, exact: true })).toBeVisible()
    }
    await expect(speedChip(page)).toHaveAccessibleName('Speed: 1')
    await expect(page.locator('.rd-pill button[aria-label^="Voice:"]')).toHaveCount(1)
    // Keyboard focus on the accent main button draws the focus ring (outline), wider than the default.
    await page.getByRole('button', { name: 'Voice: default' }).focus()
    await page.keyboard.press('Tab') // Previous (disabled) is skipped
    await expect(mainButton(page)).toBeFocused()
    const ring = await mainButton(page).evaluate((e) => {
      const cs = getComputedStyle(e)
      return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) }
    })
    expect(ring).toEqual({ style: 'solid', width: 3 })
    expect(problems).toEqual([])
  })

  test('Play from idle starts at the first page in view', async () => {
    h = await launchWithExtension({ audioMs: 2500 })
    const { page, problems } = await openViewer('many-pages.pdf')
    await page.locator('.os-page[data-page="5"]').evaluate((e) => e.scrollIntoView({ block: 'start' }))
    await mainButton(page).click()
    await expect.poll(() => h.mock.calls[0]?.input, { timeout: 5000 }).toBe('This is page 5 of the long document.')
    expect(problems).toEqual([])
  })

  test('a speed preset reaches the audio without restarting the sentence, and persists across a reload', async () => {
    h = await launchWithExtension({ audioMs: 6000 })
    const { page, problems } = await openViewer('text.pdf')
    await mainButton(page).click()
    await expect.poll(async () => (await audio()).currentTime, { timeout: 5000 }).toBeGreaterThan(0.4)
    const before = await audio()
    const calls = h.mock.calls.length
    await speedChip(page).click()
    await page.getByRole('dialog', { name: 'Playback speed' }).getByRole('button', { name: '2×', exact: true }).click()
    await expect.poll(async () => (await audio()).playbackRate).toBe(2)
    const after = await audio()
    expect(after.state.index).toBe(before.state.index)
    expect(after.currentTime).toBeGreaterThanOrEqual(before.currentTime) // same audio, still going: not restarted
    expect(after.paused).toBe(false)
    expect(h.mock.calls.slice(calls).map((c) => c.input)).not.toContain(h.mock.calls[0]!.input) // not synthesised again
    await expect.poll(async () => (await settings()).speed).toBe(2)
    await page.keyboard.press('Escape')
    await page.reload()
    await expect(mainButton(page)).toBeEnabled({ timeout: 10_000 })
    await expect(speedChip(page)).toHaveAccessibleName('Speed: 2')
    expect(problems).toEqual([])
  })

  test('the speed popover: a vertical slider (max on top, ArrowUp faster) and the popovers clear the pill', async () => {
    h = await launchWithExtension()
    const { page, problems } = await openViewer('text.pdf')
    const pillTop = (await page.locator('.rd-pill').boundingBox())!.y
    await speedChip(page).click()
    const dialog = page.getByRole('dialog', { name: 'Playback speed' })
    await expect(dialog).not.toHaveCSS('opacity', '0')
    const box = (await dialog.boundingBox())!
    expect(box.y + box.height).toBeLessThanOrEqual(pillTop) // not over the pill
    const slider = dialog.getByRole('slider', { name: 'Speed' })
    expect(await slider.evaluate((e) => getComputedStyle(e).writingMode)).toBe('vertical-lr')
    const s = (await slider.boundingBox())!
    expect(s.height).toBeGreaterThan(s.width * 3)
    const ticks = (await dialog.locator('.os-vslider__ticks').boundingBox())!
    expect(Math.abs(ticks.y - s.y)).toBeLessThanOrEqual(1) // ticks span the track
    expect(Math.abs(ticks.y + ticks.height - (s.y + s.height))).toBeLessThanOrEqual(1)
    await slider.focus()
    await page.keyboard.press('ArrowUp')
    await expect(speedChip(page)).toHaveAccessibleName('Speed: 1.05')
    // The minimum is at the bottom: a click near the bottom of the track gives a slow speed, near the top a fast one.
    await page.mouse.click(s.x + s.width / 2, s.y + s.height - 3)
    await expect.poll(async () => Number(await slider.inputValue())).toBeLessThan(0.7)
    await page.mouse.click(s.x + s.width / 2, s.y + 3)
    await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(2.8)
    await page.keyboard.press('Escape')
    await page.locator('.rd-pill button[aria-label^="Voice:"]').click()
    const voices = (await page.getByRole('dialog', { name: 'Voices' }).boundingBox())!
    expect(voices.y + voices.height).toBeLessThanOrEqual(pillTop)
    expect(problems).toEqual([])
  })

  test('mute mutes the offscreen audio and playback goes on', async () => {
    h = await launchWithExtension({ audioMs: 6000 })
    const { page, problems } = await openViewer('text.pdf')
    await mainButton(page).click()
    await expect.poll(async () => (await audio()).currentTime, { timeout: 5000 }).toBeGreaterThan(0.2)
    await page.getByRole('button', { name: 'Mute', exact: true }).click()
    await expect.poll(async () => (await audio()).muted).toBe(true)
    const t = (await audio()).currentTime
    await expect.poll(async () => (await audio()).currentTime).toBeGreaterThan(t + 0.3)
    expect(await status(page)).toBe('playing')
    await expect(page.getByRole('button', { name: 'Unmute', exact: true })).toHaveAttribute('aria-pressed', 'true')
    expect(problems).toEqual([])
  })

  test('hover tints a sentence and a click jumps there (smoke)', async () => {
    h = await launchWithExtension({ audioMs: 4000 })
    const { page, problems } = await openViewer('text.pdf')
    await mainButton(page).click()
    await expect.poll(() => status(page), { timeout: 5000 }).toBe('playing')
    const last = span(page, TEXT_PDF_LAST)
    expect(await tint(page, TEXT_PDF_LAST)).toBe('')
    await last.hover()
    await expect(last).toHaveClass(/os-hover/)
    await expect.poll(() => tint(page, TEXT_PDF_LAST)).toBe('hover')
    await page.locator('.rd-header').hover()
    await expect(page.locator('.os-hover')).toHaveCount(0)
    expect(await tint(page, TEXT_PDF_LAST)).toBe('')
    await last.click()
    await expect.poll(() => h.mock.calls.at(-1)?.input, { timeout: 5000 }).toBe(TEXT_PDF_LAST)
    await expect.poll(() => readingText(page)).toBe(TEXT_PDF_LAST)
    await expect.poll(() => tint(page, TEXT_PDF_LAST)).toBe('reading') // the band wins over the hover tint
    expect(problems).toEqual([])
  })

  test('"Scroll to listening" appears after scrolling away, brings the sentence back and resumes following', async () => {
    h = await launchWithExtension({ audioMs: 1500 })
    const { page, problems } = await openViewer('many-pages.pdf')
    await mainButton(page).click()
    await expect.poll(() => readingText(page), { timeout: 5000 }).toBe('This is page 1 of the long document.')
    await expect(scrollButton(page)).toHaveCount(0)

    await page.mouse.move(500, 300)
    await page.mouse.wheel(0, 5000) // the user scrolls away
    await expect(scrollButton(page)).toBeVisible({ timeout: 5000 })
    const scrolled = await page.evaluate(() => scrollY)
    // Following is paused: the next sentences do not pull the page back.
    await expect.poll(() => readingText(page), { timeout: 10_000 }).toBe('This is page 3 of the long document.')
    expect(await page.evaluate(() => scrollY)).toBe(scrolled)
    expect(await readingInView(page)).toBe(false)
    await expect(scrollButton(page)).toBeVisible()

    await scrollButton(page).click()
    await expect.poll(() => readingInView(page)).toBe(true)
    await expect(scrollButton(page)).toHaveCount(0)
    // Following again: the next sentence (on the next page) is scrolled into view by the viewer.
    const now = await readingText(page)
    await expect.poll(() => readingText(page), { timeout: 10_000 }).not.toBe(now)
    await expect.poll(() => readingInView(page)).toBe(true)
    await expect(scrollButton(page)).toHaveCount(0)
    expect(problems).toEqual([])
  })

  test('"Scroll to listening" shows the first word of the sentence being read', async () => {
    h = await launchWithExtension({ audioMs: 60_000 }) // long audio: the first sentence stays the one being read
    const { page, problems } = await openViewer('long.pdf')
    await mainButton(page).click()
    await expect.poll(() => readingText(page), { timeout: 5000 }).toContain('Sentence')
    await expect(scrollButton(page)).toHaveCount(0)
    await page.mouse.move(500, 300)
    await page.mouse.wheel(0, 5000) // the user scrolls away from sentence 0
    await expect(scrollButton(page)).toBeVisible({ timeout: 5000 })
    await expect(scrollButton(page)).toHaveText('Sentence')
    await expect(scrollButton(page)).toHaveAccessibleName('Sentence, scroll to listening')
    expect(problems).toEqual([])
  })

  // Headless Chrome never has audible output, so it closes the offscreen document ~30 s after creating it, also
  // mid-read (offscreen-closed.spec.ts covers that, the read then shows paused). Each read below therefore runs in its
  // own launch, with its own document: one read of long.pdf plus a re-read takes well under 30 s.
  test('auto speed: +0.05 per 650 words through the saved settings, the audio follows, no double count', async () => {
    test.setTimeout(90_000)
    h = await launchWithExtension({ audioMs: 120 })
    await h.setSettings({ autoSpeed: true, speed: 1 })
    const { page, problems } = await openViewer('long.pdf')
    const seen = new Set<number>()
    const watch = async (): Promise<number> => {
      const s = (await settings()).speed!
      seen.add(s)
      return s
    }
    await mainButton(page).click()
    // long.pdf: 35-word sentences, so 650 words are crossed at sentence 18 (0-based) and 1,300 at sentence 37.
    await expect.poll(watch, { timeout: 30_000, intervals: [50] }).toBe(1.05)
    await expect.poll(async () => (await audio()).playbackRate, { intervals: [50] }).toBeGreaterThanOrEqual(1.05)
    // Jump back to the start: the sentences read again are not counted a second time.
    await page.locator('.textLayer span').filter({ hasText: /^Sentence 0 / }).click()
    await expect.poll(() => h.mock.calls.filter((c) => c.input.startsWith('Sentence 0 ')).length, { timeout: 10_000 }).toBe(2)
    await expect.poll(() => status(page), { timeout: 60_000 }).toBe('idle') // read to the end
    expect(await watch()).toBe(1.1) // 1,400 words: two boundaries (a double count would give 1.15)
    expect([...seen].sort()).toEqual([1, 1.05, 1.1])
    await expect.poll(async () => (await audio()).playbackRate).toBe(1.1)
    expect(problems).toEqual([])
  })

  test('auto speed is capped: from 2.45 the first boundary gives 2.5 and the second changes nothing', async () => {
    test.setTimeout(90_000)
    h = await launchWithExtension({ audioMs: 120 })
    await h.setSettings({ autoSpeed: true, speed: 2.45 })
    const { page, problems } = await openViewer('long.pdf')
    await expect(speedChip(page)).toHaveAccessibleName('Speed: 2.45')
    await page.locator('.os-page[data-page="1"]').evaluate((e) => e.scrollIntoView({ block: 'start' }))
    await mainButton(page).click()
    await expect.poll(() => status(page), { timeout: 5000 }).not.toBe('idle')
    await expect.poll(() => status(page), { timeout: 60_000 }).toBe('idle')
    expect((await settings()).speed).toBe(AUTO_SPEED_CAP)
    await expect.poll(async () => (await audio()).playbackRate).toBe(AUTO_SPEED_CAP)
    expect(problems).toEqual([])
  })

  test('the pill keeps round controls and fits the window at every width (320-480 px), popovers inside', async () => {
    h = await launchWithExtension()
    const { page, problems } = await openViewer('text.pdf')
    // Around the compact breakpoint (viewer.css, 440 px) and the full pill's own width (~386 px + 16 px margins).
    for (const width of [320, 340, 380, 401, 405, 420, 440, 441, 480]) {
      await page.setViewportSize({ width, height: 700 })
      const pill = (await page.locator('.rd-pill').boundingBox())!
      expect(pill.x, `${width}px: pill left`).toBeGreaterThanOrEqual(0)
      expect(pill.x + pill.width, `${width}px: pill right`).toBeLessThanOrEqual(width)
      const buttons = await page.locator('.rd-pill .os-iconbtn').evaluateAll((els) => els.map((e) => {
        const r = e.getBoundingClientRect()
        return { name: e.getAttribute('aria-label'), w: r.width, h: r.height, clipped: e.scrollWidth > e.clientWidth + 1 }
      }))
      expect(buttons.length).toBeGreaterThanOrEqual(5)
      for (const b of buttons) {
        expect(Math.abs(b.w - b.h), `${width}px: ${b.name} is a circle (${b.w}x${b.h})`).toBeLessThanOrEqual(0.05)
        expect([32, 40, 44, 48], `${width}px: ${b.name} at its designed size (${b.w})`).toContain(Math.round(b.w * 10) / 10)
        expect(b.clipped).toBe(false)
      }
      for (const name of ['Speed', 'Voice']) {
        await page.locator(`.rd-pill button[aria-label^="${name}:"]`).click()
        const pop = (await page.locator('.os-popover').boundingBox())!
        expect(pop.x, `${width}px: ${name} popover left`).toBeGreaterThanOrEqual(0)
        expect(pop.x + pop.width, `${width}px: ${name} popover right`).toBeLessThanOrEqual(width)
        expect(pop.y).toBeGreaterThanOrEqual(0)
        await page.keyboard.press('Escape')
        await expect(page.locator('.os-popover')).toHaveCount(0)
      }
    }
    expect(problems).toEqual([])
  })

  test('Space toggles play and does not scroll; Alt+D/Alt+S change the saved speed and the audio; Alt+E moves on', async () => {
    h = await launchWithExtension({ audioMs: 8000 })
    const { page, problems } = await openViewer('long.pdf')
    await mainButton(page).click() // with the mouse
    await expect.poll(() => status(page), { timeout: 5000 }).toBe('playing')
    await expect.poll(async () => (await audio()).currentTime, { timeout: 5000 }).toBeGreaterThan(0.3)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()) // focus on the page, not on the pill button
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
    // Space pauses, and the page does not take it as a scroll (it would move by about a screen).
    await page.waitForTimeout(800) // any follow-scroll to the first sentence is over
    const y0 = await page.evaluate(() => scrollY)
    await page.keyboard.press('Space')
    await expect.poll(() => status(page)).toBe('paused')
    await page.waitForTimeout(400)
    expect(await page.evaluate(() => scrollY)).toBe(y0)
    await expect(scrollButton(page)).toHaveCount(0) // Space is not the user scrolling the reading away
    await page.keyboard.press('Space')
    await expect.poll(() => status(page)).toBe('playing')
    expect(await page.evaluate(() => scrollY)).toBe(y0)
    await expect.poll(async () => (await audio()).paused).toBe(false)

    // Alt+D: +0.05 on the audio and in the saved settings, without restarting the sentence.
    const before = await audio()
    const calls = h.mock.calls.length
    const currentInput = h.mock.calls[0]!.input
    await page.keyboard.press('Alt+KeyD')
    await expect.poll(async () => (await audio()).playbackRate).toBeCloseTo(before.playbackRate + 0.05, 5)
    await expect.poll(async () => (await settings()).speed).toBeCloseTo(before.playbackRate + 0.05, 5)
    const after = await audio()
    expect(after.state.index).toBe(before.state.index)
    expect(after.currentTime).toBeGreaterThanOrEqual(before.currentTime)
    expect(h.mock.calls.slice(calls).map((c) => c.input)).not.toContain(currentInput)
    await page.keyboard.press('Alt+KeyS')
    await expect.poll(async () => (await audio()).playbackRate).toBeCloseTo(before.playbackRate, 5)
    await expect.poll(async () => (await settings()).speed).toBeCloseTo(before.playbackRate, 5)

    // Alt+E moves to the next sentence.
    const index = (await audio()).state.index
    await page.keyboard.press('Alt+KeyE')
    await expect.poll(async () => (await audio()).state.index, { timeout: 5000 }).toBe(index + 1)
    await page.keyboard.press('Alt+KeyW')
    await expect.poll(async () => (await audio()).state.index, { timeout: 5000 }).toBe(index)
    expect(problems).toEqual([])
  })

  test('Space is ignored in the voice search and on a focused button; Alt+A is left to the extension command', async () => {
    h = await launchWithExtension({ audioMs: 8000 })
    const { page, problems } = await openViewer('long.pdf')
    await mainButton(page).click()
    await expect.poll(() => status(page), { timeout: 5000 }).toBe('playing')
    await page.locator('.rd-pill button[aria-label^="Voice:"]').click()
    const search = page.getByRole('searchbox', { name: 'Search voices' })
    await expect(search).toBeFocused()
    await page.keyboard.press('Space')
    await expect(search).toHaveValue(' ') // typed, not toggled
    expect(await status(page)).toBe('playing')
    await page.keyboard.press('Escape')
    // A focused button keeps Space: Next activates (Space on the focused main button would pause: native behaviour only).
    const next = page.locator('.rd-pill').getByRole('button', { name: 'Next sentence', exact: true })
    await next.focus()
    const index = (await audio()).state.index
    await page.keyboard.press('Space')
    await expect.poll(async () => (await audio()).state.index, { timeout: 5000 }).toBe(index + 1)
    expect(await status(page)).toBe('playing') // one press: the button moved on, nothing paused
    // Alt+A in the page does nothing: the manifest command owns it (Playwright cannot press extension commands).
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Alt+KeyA')
    await page.waitForTimeout(300)
    expect(await status(page)).toBe('playing')
    expect(problems).toEqual([])
  })

  for (const colorScheme of ['dark', 'light'] as const) {
    test(`the shortcuts dialog opens, traps focus, closes and returns focus (${colorScheme})`, async () => {
      h = await launchWithExtension({ audioMs: 8000 })
      const { page, problems } = await openViewer('text.pdf', { colorScheme })
      const opener = settingsButton(page) // where focus returns: the menu the dialog was opened from is gone
      const open = async () => {
        await opener.click()
        await menuItem(page, 'Keyboard Shortcuts').click()
        await expect(menu(page)).toHaveCount(0)
      }
      await open()
      const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
      await expect(dialog).toBeVisible()
      await expect(dialog).toHaveAttribute('aria-modal', 'true')
      const rows = await dialog.locator('.rd-shortcuts__row').evaluateAll((els) => els.map((e) => e.textContent))
      expect(rows).toHaveLength(5)
      expect(rows[0]).toMatch(/^Play or pauseSpace or (⌥A|Alt\+A)$/)
      expect(rows[1]).toMatch(/^Slower by 0\.05×(⌥S|Alt\+S)$/)
      await expect(dialog).toContainText('chrome://extensions/shortcuts')
      // Above the player pill and the header: the element at the pill's centre is the backdrop.
      const pill = (await page.locator('.rd-pill').boundingBox())!
      expect(await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.className, [pill.x + pill.width / 2, pill.y + pill.height / 2])).toBe('os-dialog-backdrop')
      await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused()
      // It is centred in the viewport (a transformed ancestor would move a fixed backdrop), and it traps Tab.
      const box = (await dialog.boundingBox())!
      const vp = page.viewportSize()!
      expect(Math.abs(box.x + box.width / 2 - vp.width / 2)).toBeLessThanOrEqual(2)
      expect(Math.abs(box.y + box.height / 2 - vp.height / 2)).toBeLessThanOrEqual(2)
      await page.keyboard.press('Tab')
      await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused() // the only control: it wraps to itself
      // Alt+D changes nothing while it is open; Space on the focused Close button only presses it (no play).
      await page.keyboard.press('Alt+KeyD')
      await page.waitForTimeout(300)
      expect((await settings()).speed ?? 1).toBe(1)
      await page.keyboard.press('Space')
      await expect(dialog).toHaveCount(0)
      expect(await status(page)).toBe('idle')
      await expect(opener).toBeFocused()
      await open()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(opener).toBeFocused()
      await open()
      await dialog.getByRole('button', { name: 'Close' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(opener).toBeFocused()
      await open()
      await page.mouse.click(5, 5) // the backdrop
      await expect(dialog).toHaveCount(0)
      expect(problems).toEqual([])
    })
  }

  for (const colorScheme of ['dark', 'light'] as const) {
    test(`settings menu: opens from the header, switches persist across a reload, opens the Auto-Skip and Shortcuts dialogs (${colorScheme})`, async () => {
      h = await launchWithExtension({ audioMs: 1500 })
      const { page, problems } = await openViewer('list.pdf', { colorScheme })
      const opener = settingsButton(page)
      const html = page.locator('html')
      await expect(opener).toHaveAttribute('aria-haspopup', 'dialog')
      await expect(opener).toHaveAttribute('aria-expanded', 'false')

      // Keyboard: Enter opens with focus on the checked theme, Escape closes and returns focus.
      await opener.focus()
      await page.keyboard.press('Enter')
      await expect(menu(page)).toBeVisible()
      await expect(opener).toHaveAttribute('aria-expanded', 'true')
      await expect(menu(page).getByRole('radio', { name: 'System' })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(menu(page)).toHaveCount(0)
      await expect(opener).toBeFocused()
      // Mouse: the button toggles; a press outside closes.
      await opener.click()
      await expect(menu(page)).toBeVisible()
      await opener.click()
      await expect(menu(page)).toHaveCount(0)
      await opener.click()
      await page.mouse.click(10, 400)
      await expect(menu(page)).toHaveCount(0)

      // The other theme than the system's, then back to Dark/Light as this run's scheme for the rest.
      await opener.click()
      for (const theme of colorScheme === 'dark' ? (['Light', 'Dark'] as const) : (['Dark', 'Light'] as const)) {
        await menu(page).getByRole('radio', { name: theme }).click()
        await expect(html).toHaveAttribute('data-theme', theme.toLowerCase())
        await expect.poll(async () => (await settings()).theme).toBe(theme.toLowerCase())
      }
      // Above the pill and below nothing: the popover is on top where it is.
      const help = menuItem(page, 'Help and feedback')
      await expect(help).toHaveAttribute('href', HELP_URL)
      await expect(help).toHaveAttribute('target', '_blank')
      await expect(help).toHaveAttribute('rel', 'noopener noreferrer')
      for (const [width, height] of [[1280, 760], [320, 640], [320, 420]] as const) {
        await page.setViewportSize({ width, height })
        await expectInside(page, menu(page), `menu at ${width}x${height}`)
        expect(await menu(page).evaluate((m) => {
          const r = m.getBoundingClientRect()
          return m.contains(document.elementFromPoint(r.x + r.width / 2, r.bottom - 12))
        }), 'the menu is on top (also over the pill)').toBe(true)
        expect(await menu(page).locator('.rd-menu').evaluate((e) => e.scrollWidth <= e.clientWidth), 'no sideways scroll').toBe(true)
        await page.screenshot({ path: test.info().outputPath(`menu-${colorScheme}-${width}x${height}.png`) })
      }
      await help.scrollIntoViewIfNeeded()
      await expect(help).toBeInViewport()
      await page.setViewportSize({ width: 1000, height: 760 })

      // Click to Listen off: no pointer cursor, no hover band, a click sends nothing. It stays off after a reload.
      await menuSwitch(page, 'Click to Listen').click()
      await expect(menuSwitch(page, 'Click to Listen')).toHaveAttribute('aria-checked', 'false')
      await expect.poll(async () => (await settings()).clickToListen).toBe(false)
      await page.keyboard.press('Escape')
      const sentence = span(page, 'Spot markets settle now')
      const noClick = async () => {
        await expect(sentence).toHaveCSS('cursor', 'text')
        await sentence.hover()
        await page.waitForTimeout(200)
        await expect(page.locator('.os-hover')).toHaveCount(0)
        expect(await tint(page, 'Spot markets settle now')).toBe('')
        await sentence.click()
        await page.waitForTimeout(800) // past the click delay
        expect(await status(page)).toBe('idle')
        expect(h.mock.calls).toHaveLength(0)
      }
      await noClick()
      await page.reload()
      await expect(mainButton(page)).toBeEnabled({ timeout: 10_000 })
      await expect(html).toHaveAttribute('data-theme', colorScheme)
      await opener.click()
      await expect(menuSwitch(page, 'Click to Listen')).toHaveAttribute('aria-checked', 'false')
      await page.keyboard.press('Escape')
      await noClick()

      // Auto-Skip: its dialog replaces the menu, the first switch focused; Escape returns focus to Settings.
      await opener.click()
      await menuItem(page, 'Auto-Skip Content').click()
      await expect(menu(page)).toHaveCount(0)
      const skip = page.getByRole('dialog', { name: 'Auto-Skip Content' })
      await expect(skip).toBeVisible()
      const headers = skip.getByRole('switch').filter({ hasText: 'Headers' })
      await expect(headers).toBeFocused()
      for (const width of [320, 1280]) {
        await page.setViewportSize({ width, height: 760 })
        await expectInside(page, skip, `Auto-Skip at ${width}`)
        await page.screenshot({ path: test.info().outputPath(`menu-skip-${colorScheme}-${width}.png`) })
      }
      await headers.click()
      await expect.poll(async () => (await settings()).skip?.headers).toBe(false)
      await page.keyboard.press('Escape')
      await expect(skip).toHaveCount(0)
      await expect(opener).toBeFocused()

      // Keyboard Shortcuts, by keyboard: five rows; Escape returns focus to Settings.
      await page.keyboard.press('Enter')
      await menuItem(page, 'Keyboard Shortcuts').focus()
      await page.keyboard.press('Enter')
      const keys = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
      await expect(keys.locator('.rd-shortcuts__row')).toHaveCount(5)
      await expect(menu(page)).toHaveCount(0)
      for (const width of [320, 1280]) {
        await page.setViewportSize({ width, height: 760 })
        await expectInside(page, keys, `Shortcuts at ${width}`)
        await page.screenshot({ path: test.info().outputPath(`menu-shortcuts-${colorScheme}-${width}.png`) })
      }
      await page.keyboard.press('Escape')
      await expect(keys).toHaveCount(0)
      await expect(opener).toBeFocused()
      expect(await status(page)).toBe('idle')
      expect(problems).toEqual([])
    })
  }

  test('cursor colour drives the reading band in both themes', async () => {
    h = await launchWithExtension({ audioMs: 30_000 })
    const { page, problems } = await openViewer('list.pdf')
    const GREEN = 'rgb(209, 240, 215)' // --os-page-band of green (tokens.css)
    const band = page.locator('.os-bands--reading .os-band').first()
    const html = page.locator('html')
    const radio = (name: string) => menu(page).getByRole('radiogroup', { name: 'Cursor colour' }).getByRole('radio', { name })
    const setTheme = async (theme: 'Dark' | 'Light') => {
      await menu(page).getByRole('radio', { name: theme }).click()
      await expect(html).toHaveAttribute('data-theme', theme.toLowerCase())
    }
    await expect(html).toHaveAttribute('data-cursor', 'blue')
    await mainButton(page).click()
    await expect(band).toHaveCSS('background-color', 'rgb(219, 230, 255)')

    await settingsButton(page).click()
    await radio('Green').click()
    await expect(radio('Green')).toHaveAttribute('aria-checked', 'true')
    await expect(band).toHaveCSS('background-color', GREEN) // recoloured at once, no redraw needed
    for (const theme of ['Dark', 'Light'] as const) {
      await setTheme(theme)
      await expect(band).toHaveCSS('background-color', GREEN)
    }
    expect(h.mock.calls.length).toBeGreaterThan(0)
    await page.keyboard.press('Escape')

    await page.locator('.rd-pill').getByRole('button', { name: 'Close player' }).click() // stop, then reload
    await page.reload()
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled({ timeout: 10_000 })
    await expect(html).toHaveAttribute('data-cursor', 'green')
    await mainButton(page).click()
    await expect(band).toHaveCSS('background-color', GREEN)

    // Keyboard: the chips are one tab stop, arrows move and wrap, and the focused chip has a ring.
    await settingsButton(page).click()
    await radio('Green').focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect(radio('Blue')).toBeFocused()
    await expect(radio('Blue')).toHaveAttribute('aria-checked', 'true')
    await expect(radio('Blue')).toHaveCSS('outline-style', 'solid')

    for (const theme of ['Dark', 'Light'] as const) {
      await setTheme(theme)
      for (const name of ['Blue', 'Pink', 'Red', 'Green', 'Orange']) {
        await radio(name).click()
        await expect(html).toHaveAttribute('data-cursor', name.toLowerCase())
        await page.screenshot({ path: test.info().outputPath(`cursor-${theme.toLowerCase()}-${name.toLowerCase()}.png`), animations: 'disabled' })
      }
    }
    await page.setViewportSize({ width: 320, height: 640 })
    await expectInside(page, menu(page), 'menu at 320x640')
    expect(await menu(page).locator('.rd-menu').evaluate((e) => e.scrollWidth <= e.clientWidth), 'no sideways scroll').toBe(true)
    await radio('Orange').focus()
    await page.keyboard.press('ArrowLeft')
    await page.screenshot({ path: test.info().outputPath('cursor-menu-320.png') })
    expect(problems).toEqual([])
  })

  test('Auto-Play starts list.pdf on open; an Auto-Skip rebuild afterwards starts nothing', async () => {
    h = await launchWithExtension({ audioMs: 4000 })
    await h.setSettings({ autoPlay: true })
    const { page, problems } = await openViewer('list.pdf')
    await expect.poll(() => status(page), { timeout: 5000 }).toBe('playing')
    await expect.poll(() => readingText(page)).not.toBeNull()
    expect(await page.locator('.rd-shell').getAttribute('data-position')).toMatch(/^1 \/ /)
    const first = h.mock.calls[0]!.input
    await page.waitForTimeout(500)
    expect(h.mock.calls.filter((c) => c.input === first)).toHaveLength(1) // one read
    await page.locator('.rd-pill').getByRole('button', { name: 'Close player' }).click() // stop
    await expect.poll(() => status(page)).toBe('idle')
    const calls = h.mock.calls.length
    await h.setSettings({ skip: { ...DEFAULT_SKIP, headers: false } })
    await page.waitForTimeout(800)
    expect(await status(page)).toBe('idle')
    expect(h.mock.calls).toHaveLength(calls)
    expect(problems).toEqual([])
  })

  test("Auto-Play never replaces another tab's read, playing or paused", async () => {
    h = await launchWithExtension({ audioMs: 8000 })
    const first = await openViewer('long.pdf')
    await mainButton(first.page).click()
    await expect.poll(() => status(first.page), { timeout: 5000 }).toBe('playing')
    await h.setSettings({ autoPlay: true })
    for (const state of ['playing', 'paused'] as const) {
      if (state === 'paused') {
        await mainButton(first.page).click()
        await expect.poll(() => status(first.page)).toBe('paused')
      }
      const position = await first.page.locator('.rd-shell').getAttribute('data-position')
      const second = await openViewer('list.pdf')
      await second.page.waitForTimeout(1000) // time for a cmd/read that must not come
      expect(await status(second.page), state).toBe('idle')
      expect(await status(first.page), state).toBe(state)
      expect(await first.page.locator('.rd-shell').getAttribute('data-position')).toBe(position)
      expect(second.problems).toEqual([])
      await second.page.close()
    }
    expect(h.mock.calls.every((c) => c.input.startsWith('Sentence '))).toBe(true) // only long.pdf was ever read
    expect(first.problems).toEqual([])
  })
})
