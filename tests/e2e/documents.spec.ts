// TXT, Markdown, Word, OpenDocument, PowerPoint and Rich Text in real Chrome (mock Ollama), opened with Open file on the reader's home page.
import { expect, test, type Page } from '@playwright/test'
import { doc } from '../support/doc-fixture'
import { docx } from '../support/docx-fixture'
import { odt } from '../support/odt-fixture'
import { pptx } from '../support/pptx-fixture'
import { RTF } from '../support/rtf-fixture'
import { launchWithExtension } from './fixtures'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>

let h: Harness
test.afterEach(async () => {
  await h?.close()
})

const FILES = [
  {
    name: 'notes.txt',
    buffer: Buffer.from('A short heading\r\n\r\nThis sentence is long enough that an editor would have wrapped it\r\nonto a second line of the file.\r\n'),
    spoken: ['A short heading', 'This sentence is long enough that an editor would have wrapped it onto a second line of the file.'],
    contents: [] as string[],
  },
  {
    name: 'guide.md',
    buffer: Buffer.from('# Guide\n\nThe **first** sentence.\n\n```\nnot spoken\n```\n\n## Install\n\nRun it.\n\n## Use\n\nSee [install](#install).\n'),
    spoken: ['Guide', 'The first sentence.', 'Install', 'Run it.'],
    contents: ['Guide', 'Install', 'Use'],
  },
  {
    name: 'report.docx',
    buffer: docx(),
    spoken: ['The report', 'First part', 'Plain, bold and added.', 'Bullet one'],
    contents: ['The report', 'First part', 'Second part'],
  },
  {
    name: 'letter.doc',
    buffer: doc(),
    spoken: ['First paragraph.', 'Un café — “quoted”.', 'Привет.'],
    contents: [],
  },
  {
    name: 'report.odt',
    buffer: odt(),
    spoken: ['First part', 'Plain, bold and slanted.', 'Bullet one'],
    contents: ['First part', 'Second part'],
  },
  {
    name: 'memo.rtf',
    buffer: Buffer.from(RTF, 'latin1'),
    spoken: ['First part', 'Plain, bold and slanted.'],
    contents: ['First part', 'Second part'],
  },
  {
    name: 'deck.pptx',
    buffer: pptx(),
    spoken: ['Quarterly results', 'Body before the title in the file.', 'Sales rose.'],
    contents: ['Quarterly results', 'Slide 2'],
  },
]

const play = (p: Page) => p.locator('.rd-pill__main button')
const contents = (p: Page) => p.getByRole('navigation', { name: 'Contents' })

async function open(file: { name: string; buffer: Buffer }): Promise<{ page: Page; errors: string[] }> {
  const page = await h.context.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(`chrome-extension://${h.extensionId}/src/pages/library/library.html`)
  await page.locator('input[type="file"]').setInputFiles({ name: file.name, mimeType: 'application/octet-stream', buffer: file.buffer })
  return { page, errors }
}

for (const file of FILES) {
  test(`${file.name} is shown, read and highlighted, with nothing fetched from outside`, async () => {
    h = await launchWithExtension({ audioMs: 1500 })
    const outside: string[] = []
    h.context.on('request', (r) => /^https?:/.test(r.url()) && !/\/\/(127\.0\.0\.1|localhost)/.test(r.url()) && outside.push(r.url()))
    const { page, errors } = await open(file)
    await expect(play(page)).toBeEnabled({ timeout: 15_000 })
    if (file.contents.length) await expect(contents(page).getByRole('button')).toHaveText(file.contents)
    else await expect(contents(page)).toHaveCount(0)

    await play(page).click()
    await expect(page.locator('.os-bands--reading .os-band').first()).toBeVisible({ timeout: 5000 })
    await expect.poll(() => h.mock.calls.map((c) => c.input), { timeout: 20_000 }).toEqual(expect.arrayContaining(file.spoken))
    expect(h.mock.calls.map((c) => c.input).join(' ')).not.toContain('not spoken')
    expect(outside).toEqual([])
    expect(errors).toEqual([])
  })
}

test('a file that cannot be read is answered with what to do', async () => {
  h = await launchWithExtension()
  const { page } = await open({ name: 'letter.doc', buffer: Buffer.from('x') })
  await expect(page.getByText('save it as .docx')).toBeVisible()
  const { page: other } = await open({ name: 'deck.ppt', buffer: Buffer.from('x') })
  await expect(other.getByText('save it as .pptx')).toBeVisible()
})
