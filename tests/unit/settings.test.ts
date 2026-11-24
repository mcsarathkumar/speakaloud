import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import {
  DEFAULT_SETTINGS,
  clampSpeed,
  loadSettings,
  onSettingsChanged,
  saveSettings,
} from '../../src/shared/settings'

const fake = installChromeFake()
beforeEach(() => fake.reset())

describe('clampSpeed', () => {
  it('clamps to [0.5, 3] and maps NaN to 1', () => {
    expect(clampSpeed(0.1)).toBe(0.5)
    expect(clampSpeed(9)).toBe(3)
    expect(clampSpeed(NaN)).toBe(1)
    expect(clampSpeed(1.5)).toBe(1.5)
  })
})

describe('settings storage', () => {
  it('loads defaults on empty storage', async () => {
    expect(await loadSettings()).toEqual(DEFAULT_SETTINGS)
  })

  it('clamps speed on save and returns merged settings', async () => {
    const saved = await saveSettings({ speed: 10 })
    expect(saved.speed).toBe(3)
    expect(saved.voice).toBe('default')
    expect((await loadSettings()).speed).toBe(3)
  })

  it('strips trailing slash from baseUrl on save', async () => {
    await saveSettings({ baseUrl: 'http://host:11434/' })
    expect((await loadSettings()).baseUrl).toBe('http://host:11434')
  })

  it('falls back to defaults for wrongly-typed stored values', async () => {
    await chrome.storage.sync.set({ settings: { speed: 'fast', highlight: 'yes', voice: 5 } })
    expect(await loadSettings()).toEqual(DEFAULT_SETTINGS)
  })

  it('onSettingsChanged fires once per save and unsubscribes', async () => {
    const cb = vi.fn()
    const off = onSettingsChanged(cb)
    await saveSettings({ voice: 'a' })
    expect(cb).toHaveBeenCalledTimes(1)
    expect(cb.mock.calls[0][0]).toEqual({ ...DEFAULT_SETTINGS, voice: 'a' })
    off()
    await saveSettings({ voice: 'b' })
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('ignores non-sync areas', async () => {
    const cb = vi.fn()
    onSettingsChanged(cb)
    await chrome.storage.session.set({ settings: { voice: 'x' } })
    expect(cb).not.toHaveBeenCalled()
  })
})
