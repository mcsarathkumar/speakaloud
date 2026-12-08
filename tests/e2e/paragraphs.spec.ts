// Moving by paragraph in the PDF reader: the pill's buttons and Alt+Shift+W / Alt+Shift+E, and the sentence count.
import { expect, test } from '@playwright/test'
import { launchWithExtension } from './fixtures'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>
let h: Harness
test.afterEach(async () => {
  await h?.close()
})

// text.pdf (scripts/make-pdf-fixtures.mjs): paragraphs of one, two and one sentences.
test('moves between paragraphs, counts the sentences and fits a narrow window', async () => {
  h = await launchWithExtension({ audioMs: 30_000 })
  const page = await h.context.newPage()
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(`chrome-extension://${h.extensionId}/src/pages/pdf/viewer.html?src=${encodeURIComponent(h.pageUrl('text.pdf'))}`)
  const button = (name: string) => page.locator('.rd-pill').getByRole('button', { name, exact: true })
  const at = page.locator('.rd-pill__count')
  await button('Play').click()
  await expect(at).toHaveText('1/4')
  await button('Next paragraph').click()
  await expect(at).toHaveText('2/4')
  await button('Next paragraph').click()
  await expect(at).toHaveText('4/4')
  await button('Previous paragraph').click()
  await expect(at).toHaveText('2/4')
  await page.locator('body').click({ position: { x: 5, y: 400 } })
  await page.keyboard.press('Alt+Shift+KeyE')
  await expect(at).toHaveText('4/4')
  await page.keyboard.press('Alt+Shift+KeyW')
  await expect(at).toHaveText('2/4')

  // Every width keeps the whole pill on screen; the count goes first, then the paragraph buttons.
  for (const [width, counted, paragraphs] of [[1000, true, true], [560, false, true], [480, false, false], [400, false, true], [320, false, false]] as const) {
    await page.setViewportSize({ width, height: 700 })
    await expect(at).toBeVisible({ visible: counted })
    await expect(button('Next paragraph')).toBeVisible({ visible: paragraphs })
    const box = (await page.locator('.rd-pill').boundingBox())!
    expect(box.x, `pill at ${width}px`).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width, `pill at ${width}px`).toBeLessThanOrEqual(width)
    const squeezed = await page.locator('.rd-pill').evaluate((el) => el.scrollWidth > el.clientWidth + 1)
    expect(squeezed, `pill squeezed at ${width}px`).toBe(false)
  }
})
