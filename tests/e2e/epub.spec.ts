// The EPUB reader in real Chrome (mock Ollama), reached the way a person does: Open file on the reader's home page.
import { expect, test, type Page } from '@playwright/test'
import { epub, xhtml } from '../epub-fixture'
import { launchWithExtension } from './fixtures'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>

let h: Harness
test.afterEach(async () => {
  await h?.close()
})

const home = () => `chrome-extension://${h.extensionId}/src/library/library.html`
const play = (p: Page) => p.locator('.rd-pill__main button')
const next = (p: Page) => p.getByRole('button', { name: 'Next sentence' })
const chapter = (p: Page) => p.getByRole('textbox', { name: 'Chapter' })
const band = (p: Page, kind = 'reading') =>
  p.evaluate((k) => {
    const boxes = [...document.querySelectorAll(`.os-bands--${k} .os-band`)].map((b) => b.getBoundingClientRect())
    return [...document.querySelectorAll('.os-s')]
      .filter((s) => [...s.getClientRects()].some((r) => boxes.some((b) => r.left + r.width / 2 > b.left && r.left + r.width / 2 < b.right && r.top + r.height / 2 > b.top && r.top + r.height / 2 < b.bottom)))
      .map((s) => s.textContent)
      .join('')
  }, kind)

async function openBook(options: Parameters<typeof epub>[0] = {}): Promise<{ page: Page; errors: string[] }> {
  const page = await h.context.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(home())
  await page.locator('input[type="file"]').setInputFiles({ name: 'test.epub', mimeType: 'application/epub+zip', buffer: epub(options) })
  await expect(play(page)).toBeEnabled({ timeout: 15_000 })
  return { page, errors }
}

test('a book is shown, read sentence by sentence, and a click jumps', async () => {
  h = await launchWithExtension({ audioMs: 20_000 })
  const { page, errors } = await openBook()
  await expect(page.getByRole('heading', { name: 'The Test Book' })).toBeVisible()
  await expect(page.locator('.os-chapter')).toHaveCount(3)
  await expect(page.locator('.os-chapter img').first()).toHaveJSProperty('naturalWidth', 1)

  await play(page).click()
  await expect.poll(() => band(page), { timeout: 5000 }).toBe('Chapter 1 title')
  await next(page).click()
  await expect.poll(() => band(page), { timeout: 5000 }).toBe('Chapter 1 sentence 0 walks along the quiet river past the old mills.')
  const word = page.locator('.os-bands--word .os-band')
  await expect(word).toHaveCount(1, { timeout: 5000 })
  const [w, r] = [(await word.boundingBox())!, (await page.locator('.os-bands--reading .os-band').first().boundingBox())!]
  expect(w.width).toBeLessThan(r.width / 2)
  expect(w.x).toBeGreaterThanOrEqual(r.x)

  await page.locator('.os-s', { hasText: 'Chapter 1 sentence 3' }).click()
  await expect.poll(() => band(page), { timeout: 5000 }).toContain('sentence 3 walks')
  expect(h.mock.calls.map((c) => c.input).join(' ')).not.toContain('footnote')
  expect(errors).toEqual([])
})

test('contents, chapter field, search and text size', async () => {
  h = await launchWithExtension()
  const { page, errors } = await openBook()
  await page.getByRole('button', { name: 'Contents' }).click()
  await page.getByRole('navigation', { name: 'Contents' }).getByRole('button', { name: 'Chapter 3' }).click()
  await expect(chapter(page)).toHaveValue('3')
  await chapter(page).fill('2')
  await chapter(page).press('Enter')
  await expect(page.getByRole('heading', { name: 'Chapter 2 title' })).toBeInViewport()

  await page.keyboard.press('ControlOrMeta+f')
  await page.getByRole('textbox', { name: 'Search in this file' }).fill('Chapter 3 sentence 7 walks')
  await expect(page.locator('.os-bands--search-current .os-band').first()).toBeInViewport()
  await page.getByRole('textbox', { name: 'Search in this file' }).press('Escape')
  await expect(page.locator('.os-bands--search-current .os-band')).toHaveCount(0)

  const size = () => page.locator('.os-chapter').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  expect(await size()).toBe(18)
  await page.getByRole('slider', { name: 'Zoom' }).fill('200')
  expect(await size()).toBe(36)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true) // reflows
  await page.getByRole('button', { name: 'Reset text size' }).click()
  expect(await size()).toBe(18)
  expect(errors).toEqual([])
})

test('a book opened again from Recent resumes where listening stopped', async () => {
  h = await launchWithExtension({ audioMs: 20_000 })
  const first = await openBook()
  await chapter(first.page).fill('3')
  await chapter(first.page).press('Enter')
  await play(first.page).click()
  await next(first.page).click()
  await next(first.page).click()
  await expect.poll(() => band(first.page), { timeout: 5000 }).toContain('Chapter 3 sentence 1 ')
  await first.page.close()

  const page = await h.context.newPage()
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(home())
  await page.getByRole('link', { name: /test\.epub/ }).click()
  await expect.poll(() => band(page), { timeout: 10_000 }).toContain('Chapter 3 sentence 1 ')
  await expect(page.locator('.os-bands--reading .os-band').first()).toBeInViewport()
  await play(page).click()
  await next(page).click()
  await expect.poll(() => band(page), { timeout: 5000 }).toContain('Chapter 3 sentence 2 ')
})

test('a hostile book stays inert and reaches nothing outside', async () => {
  h = await launchWithExtension()
  const urls: string[] = []
  h.context.on('request', (r) => urls.push(r.url()))
  const { page } = await openBook({
    extra: {
      'OPS/text/ch 1.xhtml': xhtml(
        '<script>document.title = "pwned"</script><style>body { background: url(https://evil.example/css) }</style>' +
          '<link rel="stylesheet" href="https://evil.example/x.css"/><img src="https://evil.example/pixel.png" onerror="document.title = 1"/>' +
          '<iframe src="https://evil.example/frame"></iframe><p style="background:url(https://evil.example/p)">The only sentence.</p>',
      ),
    },
  })
  await play(page).click()
  await expect.poll(() => h.mock.calls.length).toBeGreaterThan(0)
  await expect(page).toHaveTitle(/The Test Book/)
  expect(urls.filter((u) => u.includes('evil.example'))).toEqual([])
})
