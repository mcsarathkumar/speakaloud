// The "say X as Y" list on the settings page changes what is sent to be spoken.
import { expect, test } from '@playwright/test'
import { launchWithExtension } from './fixtures'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>
let h: Harness
test.afterEach(async () => {
  await h?.close()
})

test('a listed word is spoken the new way and shown as before; removed, as before', async () => {
  h = await launchWithExtension({ audioMs: 500 })
  const options = await h.context.newPage()
  await options.goto(`chrome-extension://${h.extensionId}/src/pages/options/index.html`)
  await options.getByLabel('Word', { exact: true }).fill('PDF')
  await options.getByLabel('Say it as').fill('portable file')
  await options.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(options.getByRole('button', { name: 'Remove PDF' })).toBeVisible()

  const viewer = await h.context.newPage()
  await viewer.goto(`chrome-extension://${h.extensionId}/src/pages/pdf/viewer.html?src=${encodeURIComponent(h.pageUrl('text.pdf'))}`)
  const play = viewer.locator('.rd-pill__main button')
  await play.click()
  await expect.poll(() => h.mock.calls[0]?.input).toBe('Reading a portable file aloud is an example of what this extension does.')
  await expect(viewer.locator('.textLayer').first()).toContainText('Reading a PDF aloud')

  await options.getByRole('button', { name: 'Remove PDF' }).click()
  await expect(options.locator('.say-list')).toHaveCount(0)
  await viewer.bringToFront()
  await viewer.getByRole('button', { name: 'Previous paragraph', exact: true }).click()
  await expect.poll(() => h.mock.calls.some((c) => c.input.startsWith('Reading a PDF aloud'))).toBe(true)
})
