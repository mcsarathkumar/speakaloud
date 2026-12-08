// Moving by paragraph in the PDF reader: the pill's buttons and Alt+Shift+W / Alt+Shift+E.
import { expect, test } from '@playwright/test'
import { launchWithExtension } from './fixtures'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>
let h: Harness
test.afterEach(async () => {
  await h?.close()
})

// text.pdf (scripts/make-pdf-fixtures.mjs): paragraphs of one, two and one sentences.
test('moves between paragraphs and fits a narrow window', async () => {
  h = await launchWithExtension({ audioMs: 30_000 })
  const page = await h.context.newPage()
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(`chrome-extension://${h.extensionId}/src/pages/pdf/viewer.html?src=${encodeURIComponent(h.pageUrl('text.pdf'))}`)
  const button = (name: string) => page.locator('.rd-pill').getByRole('button', { name, exact: true })
  const shell = page.locator('.rd-shell')
  const at = (n: number) => expect(shell).toHaveAttribute('data-position', `${n} / 4`)
  await button('Play').click()
  await at(1)
  await button('Next paragraph').click()
  await at(2)
  await button('Next paragraph').click()
  await at(4)
  await button('Previous paragraph').click()
  await at(2)
  await page.locator('body').click({ position: { x: 5, y: 400 } })
  await page.keyboard.press('Alt+Shift+KeyE')
  await at(4)
  await page.keyboard.press('Alt+Shift+KeyW')
  await at(2)

  // Every width keeps the whole pill on screen; some leave out the paragraph buttons.
  for (const [width, paragraphs] of [[1000, true], [560, true], [480, false], [400, true], [320, false]] as const) {
    await page.setViewportSize({ width, height: 700 })
    await expect(button('Next paragraph')).toBeVisible({ visible: paragraphs })
    const box = (await page.locator('.rd-pill').boundingBox())!
    expect(box.x, `pill at ${width}px`).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width, `pill at ${width}px`).toBeLessThanOrEqual(width)
    const squeezed = await page.locator('.rd-pill').evaluate((el) => el.scrollWidth > el.clientWidth + 1)
    expect(squeezed, `pill squeezed at ${width}px`).toBe(false)
  }
})
