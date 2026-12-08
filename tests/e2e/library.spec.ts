// The reader's home page in real Chrome: open a file, listen, find it again under Recent, remove it; and the ways in.
import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pdfBandText } from './bands'
import { launchWithExtension } from './fixtures'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>

let h: Harness
test.afterEach(async () => {
  await h?.close()
})

const home = () => `chrome-extension://${h.extensionId}/src/pages/library/library.html`
const pdf = (name: string) => ({
  name,
  mimeType: 'application/pdf',
  buffer: readFileSync(path.resolve(import.meta.dirname, '../fixtures/text.pdf')),
})
const choose = (page: Page, file: ReturnType<typeof pdf>) => page.locator('input[type="file"]').setInputFiles(file)

test('a file opened from the home page is read, listed under Recent, opened again and removed', async () => {
  h = await launchWithExtension({ audioMs: 20_000 })
  const page = await h.context.newPage()
  const errors: Error[] = []
  page.on('pageerror', (e) => errors.push(e))
  await page.goto(home())

  await page.locator('input[type="file"]').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('x') })
  await expect(page.getByRole('alert')).toContainText('not a file the reader opens')

  await choose(page, pdf('My book.pdf'))
  await expect(page).toHaveURL(/pdf\/viewer\.html\?book=[0-9a-f]{64}$/)
  await expect(page.getByRole('heading', { name: 'My book.pdf' })).toBeVisible()
  await expect(page.locator('.rd-pill__main button')).toBeEnabled({ timeout: 10_000 })
  await page.locator('.rd-pill__main button').click()
  await expect.poll(() => pdfBandText(page), { timeout: 5000 }).not.toBe('')

  // The side pane is open from the start; closing it lasts for this document. Home goes back to the home page.
  const pane = page.locator('.rd-thumbs')
  await expect(pane).toBeVisible()
  await page.getByRole('button', { name: 'Thumbnails', exact: true }).click()
  await expect(pane).toHaveCount(0)
  await page.getByRole('link', { name: 'Home' }).click()
  await expect(page).toHaveURL(home())
  await page.goBack()

  // A reload still has the file.
  await page.reload()
  await expect(page.locator('.rd-pill__main button')).toBeEnabled({ timeout: 10_000 })

  await page.goto(home())
  await page.getByRole('link', { name: /My book\.pdf/ }).click()
  await expect(page.locator('.os-page').first()).toBeVisible()

  await page.goto(home())
  await page.getByRole('button', { name: 'Remove My book.pdf' }).click()
  await expect(page.getByRole('link', { name: /My book\.pdf/ })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('the side panel and the toolbar menu open the reader, and reuse its tab', async () => {
  h = await launchWithExtension()
  const panel = await h.context.newPage()
  await panel.goto(`chrome-extension://${h.extensionId}/src/pages/sidepanel/index.html`)
  const opened = h.context.waitForEvent('page')
  await panel.getByRole('button', { name: 'Open reader' }).click()
  const reader = await opened
  await expect(reader).toHaveURL(home())

  await panel.bringToFront()
  const count = h.context.pages().length
  await h.sw.evaluate(() =>
    (globalThis as unknown as { __openspeech: { onContextMenuClicked(i: object): Promise<void> } }).__openspeech.onContextMenuClicked({ menuItemId: 'open-reader' }),
  )
  await expect.poll(() => reader.evaluate(() => document.visibilityState)).toBe('visible')
  expect(h.context.pages()).toHaveLength(count)
})

test('a password-protected PDF chosen on the home page asks for its password', async () => {
  h = await launchWithExtension()
  const page = await h.context.newPage()
  await page.goto(home())
  const buffer = readFileSync(path.resolve(import.meta.dirname, '../fixtures/locked.pdf'))
  await page.locator('input[type="file"]').setInputFiles({ name: 'locked.pdf', mimeType: 'application/pdf', buffer })
  await page.getByLabel('Password', { exact: true }).fill('secret')
  await page.getByLabel('Password', { exact: true }).press('Enter')
  await expect(page.locator('.textLayer')).toContainText('Secret text.')
})
