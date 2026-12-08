// The options page's reading switches.
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../../../support/chrome-fake'
import { loadSettings } from '../../../../src/shared/settings'

const fake = installChromeFake()

const settle = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) })

beforeEach(() => {
  fake.reset()
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  document.body.innerHTML = '<div id="app"></div>'
  vi.resetModules()
})
afterEach(() => vi.unstubAllGlobals())

describe('options page', () => {
  it('"Skip citations, references and infoboxes" is on by default and writes skipClutter', async () => {
    await act(async () => void (await import('../../../../src/pages/options/main')))
    await settle()
    const label = [...document.querySelectorAll('label')].find(
      (l) => l.textContent?.trim() === 'Skip citations, references and infoboxes',
    )!
    const box = label.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    expect(box.checked).toBe(true)
    act(() => box.click())
    await settle()
    expect((await loadSettings()).skipClutter).toBe(false)
  })
})
