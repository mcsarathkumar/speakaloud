// All-sites mode and the per-site switches. Playwright cannot accept Chrome's permission prompt, so the optional
// <all_urls> permission is granted by patching a copy of the manifest.
import { expect, test, type Page } from '@playwright/test'
import { launchWithExtension } from './fixtures'

let h: Awaited<ReturnType<typeof launchWithExtension>>
test.afterEach(async () => {
  await h?.close()
})

const rail = (page: Page) => page.getByRole('toolbar', { name: 'openspeech reader' })
const bar = (page: Page) => page.locator('openspeech-listen')
const layer = (page: Page) => page.locator('openspeech-overlay')
const registered = () =>
  h.sw.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id))
const tabIdOf = (url: string) =>
  h.sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)!.id!, url)

async function panelFor(url: string): Promise<Page> {
  const panel = await h.context.newPage()
  await panel.goto(`chrome-extension://${h.extensionId}/src/sidepanel/index.html?tabId=${await tabIdOf(url)}`)
  await panel.getByText(`Settings for ${new URL(url).host}`).click()
  return panel
}

test('"Show on every site" shows the layer on long pages only; the site switches apply live', async () => {
  h = await launchWithExtension(undefined, undefined, { extraHostPermissions: ['<all_urls>'] })
  const page = await h.context.newPage()
  const errors: Error[] = []
  page.on('pageerror', (e) => errors.push(e))
  const url = h.pageUrl('long-article.html')
  await page.goto(url)
  expect(await registered()).toEqual([])

  const panel = await panelFor(url)
  const every = panel.getByRole('switch', { name: /^Show on every site/ })
  await expect(every).toHaveAttribute('aria-checked', 'false')
  await every.click()
  await expect(every).toHaveAttribute('aria-checked', 'true')
  await expect.poll(registered).toEqual(['openspeech-all'])

  // No activation of any kind: the reload alone brings the rail and the bar, and reads nothing.
  await page.bringToFront()
  await page.reload()
  await expect(rail(page)).toBeVisible()
  await expect(bar(page)).toHaveCount(1)
  expect(h.mock.calls).toEqual([])

  // A short page stays untouched.
  const short = await h.context.newPage()
  await short.goto(h.pageUrl('article.html'))
  await short.waitForTimeout(1500)
  await expect(layer(short)).toHaveCount(0)
  await expect(bar(short)).toHaveCount(0)

  const side = panel.getByRole('switch', { name: 'Side player' })
  const listening = panel.getByRole('switch', { name: 'Listening bar' })
  await side.click()
  await expect(rail(page)).toHaveCount(0)
  await expect(bar(page)).toHaveCount(1)
  await listening.click()
  await expect(bar(page)).toHaveCount(0)
  // The site keeps them across a reload.
  await page.reload()
  await expect(layer(page)).toHaveCount(1)
  await page.waitForTimeout(500)
  await expect(rail(page)).toHaveCount(0)
  await expect(bar(page)).toHaveCount(0)
  await side.click()
  await listening.click()
  await expect(rail(page)).toBeVisible()
  await expect(bar(page)).toHaveCount(1)
  await expect.poll(() => h.sw.evaluate(async () => Object.keys(await chrome.storage.sync.get(null)))).toEqual(['settings'])

  await every.click()
  await expect(every).toHaveAttribute('aria-checked', 'false')
  await expect.poll(registered).toEqual([])
  expect(await h.sw.evaluate(() => chrome.permissions.contains({ origins: ['<all_urls>'] }))).toBe(true)
  await page.reload()
  await page.waitForTimeout(1000)
  await expect(layer(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('the flag without the <all_urls> permission registers nothing', async () => {
  h = await launchWithExtension()
  await h.sw.evaluate(() => chrome.storage.local.set({ allSites: true }))
  const page = await h.context.newPage()
  await page.goto(h.pageUrl('long-article.html'))
  await page.waitForTimeout(1500)
  expect(await registered()).toEqual([])
  await expect(layer(page)).toHaveCount(0)
})
