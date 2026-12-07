// The voice picker's favourites, recents and preview in the PDF viewer (mock Ollama).
import { expect, test, type Page } from '@playwright/test'
import { launchWithExtension } from './fixtures'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>
let h: Harness
test.afterEach(async () => { await h?.close() })

const VOICES = ['Delia', 'Hugh', 'The Snow Queen', 'Maeve', 'alba']

async function open(): Promise<Page> {
  const page = await h.context.newPage()
  await page.goto(`chrome-extension://${h.extensionId}/src/viewers/pdf/viewer.html?src=${encodeURIComponent(h.pageUrl('long.pdf'))}`)
  await expect(page.locator('.rd-pill__main button')).toBeEnabled({ timeout: 10_000 })
  return page
}
const status = (p: Page) => p.locator('.rd-shell').getAttribute('data-status')
const previews = () => h.mock.calls.filter((c) => c.input === 'Hello, this is how I sound.')

test('previewing pauses a read, plays once, is stopped by a second press, and never changes the voice', async () => {
  h = await launchWithExtension({ voices: VOICES, audioMs: 8000 })
  const page = await open()
  await page.locator('.rd-pill__main button').click()
  await expect.poll(() => status(page), { timeout: 5000 }).toBe('playing')
  await page.locator('.rd-pill button[aria-label^="Voice:"]').click()
  const delia = page.getByRole('button', { name: 'Preview Delia' })
  await delia.click()
  await expect.poll(() => status(page)).toBe('paused')
  await expect(delia).toHaveAttribute('aria-pressed', 'true')
  expect(previews().map((c) => c.voice)).toEqual(['Delia'])
  // A second voice replaces the first: still one at a time, the read stays paused.
  await page.getByRole('button', { name: 'Preview Maeve' }).click()
  await expect(delia).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: 'Preview Maeve' }).click()
  await expect(page.getByRole('button', { name: 'Preview Maeve' })).toHaveAttribute('aria-pressed', 'false')
  expect(await status(page)).toBe('paused')
  expect(await page.evaluate(async () => ((await chrome.storage.sync.get('settings')).settings as { voice?: string } | undefined)?.voice)).not.toBe('Delia')
})

test('favourite, recent and the Favourites chip', async () => {
  h = await launchWithExtension({ voices: VOICES })
  const page = await open()
  await page.locator('.rd-pill button[aria-label^="Voice:"]').click()
  await page.getByRole('button', { name: 'Favourite Maeve' }).click()
  await expect(page.getByRole('button', { name: 'Favourite Maeve' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Favourites', exact: true }).click()
  await expect(page.locator('.rd-voices__name')).toHaveText(['Maeve'])
  await page.getByRole('button', { name: 'Character', exact: true }).click()
  await expect(page.locator('.rd-voices__name')).toHaveText(['The Snow Queen'])
  await page.locator('.rd-voices__item', { hasText: 'The Snow Queen' }).click()
  await page.locator('.rd-pill button[aria-label^="Voice:"]').click()
  await expect(page.locator('.rd-voices__group').first()).toHaveText('Recent')
})

test('closing the menu mid-preview leaves no audio and no stuck state', async () => {
  h = await launchWithExtension({ voices: VOICES, synthDelayMs: 1500 })
  const page = await open()
  await page.locator('.rd-pill button[aria-label^="Voice:"]').click()
  await page.getByRole('button', { name: 'Preview Hugh' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Voices' })).toHaveCount(0)
  await page.locator('.rd-pill button[aria-label^="Voice:"]').click()
  await expect(page.getByRole('button', { name: 'Preview Hugh' })).toHaveAttribute('aria-pressed', 'false')
  expect(await page.evaluate(() => [...document.querySelectorAll('audio')].every((a) => a.paused))).toBe(true)
})
