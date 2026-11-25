import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import {
  DEFAULT_SETTINGS,
  clampSpeed,
  isLocalBaseUrl,
  loadSettings,
  onSettingsChanged,
  saveSettings,
  validateBaseUrl,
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

  it('overlapping saves are serialised: neither patch is lost', async () => {
    await Promise.all([saveSettings({ speed: 2 }), saveSettings({ voice: 'alba' }), saveSettings({ highlight: false })])
    const s = await loadSettings()
    expect(s).toMatchObject({ speed: 2, voice: 'alba', highlight: false })
  })

  it('a save after a failed one still runs', async () => {
    const sync = chrome.storage.sync as unknown as { set(i: object): Promise<void> }
    const spy = vi.spyOn(sync, 'set').mockRejectedValueOnce(new Error('quota'))
    try {
      await expect(saveSettings({ speed: 2 })).rejects.toThrow('quota')
      await saveSettings({ voice: 'alba' })
      expect((await loadSettings()).voice).toBe('alba')
    } finally {
      spy.mockRestore()
    }
  })

  it('ignores non-sync areas', async () => {
    const cb = vi.fn()
    onSettingsChanged(cb)
    await chrome.storage.session.set({ settings: { voice: 'x' } })
    expect(cb).not.toHaveBeenCalled()
  })
})

describe('validateBaseUrl', () => {
  it.each(['', '   '])('rejects an empty value %j', (input) => {
    const r = validateBaseUrl(input)
    expect(r.ok).toBe(false)
  })

  it('rejects a URL without a scheme and hints to add http://', () => {
    const r = validateBaseUrl('localhost:11434')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toContain('http://')
  })

  it.each(['ftp://x', 'javascript:alert(1)', 'file:///etc/passwd', 'http://', 'not a url'])('rejects %s', (input) => {
    expect(validateBaseUrl(input).ok).toBe(false)
  })

  it.each([
    ['http://localhost:11434/', 'http://localhost:11434/'],
    ['http://127.0.0.1:11435', 'http://127.0.0.1:11435'],
    ['https://example.com', 'https://example.com'],
    ['  http://localhost:11434  ', 'http://localhost:11434'],
  ])('accepts %s', (input, url) => {
    expect(validateBaseUrl(input)).toEqual({ ok: true, url })
  })
})

describe('isLocalBaseUrl', () => {
  it.each([
    ['http://localhost:11434', true],
    ['http://127.0.0.1:11435/', true],
    ['https://localhost', false], // host permissions cover http:// only
    ['https://example.com', false],
    ['http://192.168.1.2:11434', false],
  ])('%s → %s', (url, local) => {
    expect(isLocalBaseUrl(url)).toBe(local)
  })
})
