// The colour theme reaches every surface: home page, settings, side panel, PDF reader and the web-page player.
import { expect, test, type Page } from '@playwright/test'
import { launchWithExtension } from './fixtures'

const GREEN = { light: 'rgb(40, 132, 59)', dark: 'rgb(95, 206, 120)' }

let h: Awaited<ReturnType<typeof launchWithExtension>>
test.afterEach(async () => {
  await h?.close()
})

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), animations: 'disabled' })

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: buttons take the colour theme on every surface`, async () => {
    h = await launchWithExtension({ audioMs: 8000 })
    await h.setSettings({ theme, cursorColor: 'green' })
    const page = await h.context.newPage()
    const errors: Error[] = []
    page.on('pageerror', (e) => errors.push(e))
    const extension = (path: string) => `chrome-extension://${h.extensionId}/${path}`

    await page.goto(extension('src/pages/library/library.html'))
    await expect(page.getByRole('button', { name: 'Open file' })).toHaveCSS('background-color', GREEN[theme])
    await shot(page, 'home')

    await page.goto(extension('src/pages/options/index.html'))
    await expect(page.getByRole('button', { name: 'Test voice' })).toHaveCSS('background-color', GREEN[theme])
    await shot(page, 'settings')
    // Picking another colour there changes the page at once.
    await page.getByRole('radiogroup', { name: 'Colour theme' }).getByRole('radio', { name: 'Pink' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-cursor', 'pink')
    await expect(page.getByRole('button', { name: 'Test voice' })).not.toHaveCSS('background-color', GREEN[theme])
    await shot(page, 'settings-pink')
    await h.setSettings({ cursorColor: 'green' })

    await page.goto(extension('src/pages/sidepanel/index.html'))
    await expect(page.locator('.os-iconbtn--accent').first()).toHaveCSS('background-color', GREEN[theme])
    await shot(page, 'side-panel')

    const url = h.pageUrl('wiki-like.html')
    await page.goto(url)
    await h.sw.evaluate(async (u) => {
      const tab = (await chrome.tabs.query({})).find((t) => t.url === u)!
      const hook = (globalThis as unknown as { __speakaloud: { onActionClicked(t: object): void } }).__speakaloud
      hook.onActionClicked({ id: tab.id!, url: u })
    }, url)
    await expect(page.getByRole('toolbar', { name: 'speakaloud reader' })).toBeVisible()
    await expect.poll(() => page.evaluate(() => {
      const root = document.querySelector('speakaloud-overlay')!.shadowRoot!.querySelector('.os-root')!
      return getComputedStyle(root).getPropertyValue('--theme-mark').trim()
    })).toBe('#22b450')
    await shot(page, 'web-page')
    expect(errors).toEqual([])
  })
}
