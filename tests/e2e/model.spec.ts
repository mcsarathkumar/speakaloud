// The settings page: choosing a phonon model loads its voices, and reading uses it.
import { expect, test } from '@playwright/test'
import { launchWithExtension } from './fixtures'

let h: Awaited<ReturnType<typeof launchWithExtension>>
test.afterEach(async () => {
  await h?.close()
})

test('picking a model reloads the voices, moves off a voice it lacks, and speaks with it', async () => {
  h = await launchWithExtension({
    models: ['phonon:latest', 'phonon:small', 'qwen3:0.6b'],
    voicesByModel: { 'phonon:small': ['pip', 'quill'] },
  })
  await h.setSettings({ voice: 'marius' })
  const page = await h.context.newPage()
  await page.goto(`chrome-extension://${h.extensionId}/src/pages/options/index.html`)
  const model = page.getByLabel('Model')
  const voice = page.getByLabel('Voice', { exact: true })
  await expect(model).toHaveValue('phonon:latest')
  await expect(model.locator('option')).toHaveText(['phonon:latest', 'phonon:small'])
  await expect(voice).toHaveValue('marius')

  await model.selectOption('phonon:small')
  await expect(voice.locator('option')).toHaveText(['pip', 'quill'])
  await expect(voice).toHaveValue('pip')
  await page.getByRole('button', { name: 'Test voice' }).click()
  await expect.poll(() => h.mock.rawBodies.map((b) => [b.model, b.voice])).toEqual([['phonon:small', 'pip']])

  await page.reload()
  await expect(model).toHaveValue('phonon:small')
  await expect(voice).toHaveValue('pip')
})
