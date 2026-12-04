import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import {
  CURSOR_COLORS,
  DEFAULT_SETTINGS,
  DEFAULT_SKIP,
  clampSpeed,
  isLocalBaseUrl,
  loadSettings,
  onSettingsChanged,
  sanitise,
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

describe('theme, mute and auto-speed settings', () => {
  it('default to system theme, unmuted and auto-speed off', () => {
    expect(DEFAULT_SETTINGS.theme).toBe('system')
    expect(DEFAULT_SETTINGS.muted).toBe(false)
    expect(DEFAULT_SETTINGS.autoSpeed).toBe(false)
  })

  it('sanitise keeps valid values', () => {
    expect(sanitise({ theme: 'dark', muted: true, autoSpeed: true })).toMatchObject({
      theme: 'dark', muted: true, autoSpeed: true,
    })
    expect(sanitise({ theme: 'light' }).theme).toBe('light')
  })

  it('sanitise falls back to the defaults for an unknown theme and wrongly-typed flags', () => {
    expect(sanitise({ theme: 'purple', muted: 'yes', autoSpeed: 1 })).toMatchObject({
      theme: 'system', muted: false, autoSpeed: false,
    })
    expect(sanitise({ theme: 3 }).theme).toBe('system')
  })

  it('an old stored object without the new keys loads with their defaults', async () => {
    const old = { baseUrl: 'http://localhost:9999', voice: 'alba', speed: 2, highlight: false, followScroll: false }
    await chrome.storage.sync.set({ settings: old })
    expect(await loadSettings()).toEqual({ ...old, theme: 'system', muted: false, autoSpeed: false, skip: DEFAULT_SKIP, autoPlay: false, clickToListen: true, cursorColor: 'blue' })
  })

  it('round-trips through saveSettings and loadSettings', async () => {
    const saved = await saveSettings({ theme: 'dark', muted: true, autoSpeed: true })
    expect(saved).toMatchObject({ theme: 'dark', muted: true, autoSpeed: true })
    expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark', muted: true, autoSpeed: true })
    await saveSettings({ muted: false })
    expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark', muted: false, autoSpeed: true })
  })

  it('onSettingsChanged reports the new fields', async () => {
    const cb = vi.fn()
    onSettingsChanged(cb)
    await saveSettings({ muted: true, theme: 'light' })
    expect(cb.mock.calls[0][0]).toEqual({ ...DEFAULT_SETTINGS, muted: true, theme: 'light' })
  })
})

describe('Auto-Skip settings (skip)', () => {
  it('the default skip is DEFAULT_SKIP: headers, footers, footnotes and URLs on, the rest off', () => {
    expect(DEFAULT_SETTINGS.skip).toEqual(DEFAULT_SKIP)
    expect(DEFAULT_SKIP).toEqual({
      headers: true, footers: true, footnotes: true, tables: false, formulas: false,
      urls: true, citations: false, parentheses: false, brackets: false, braces: false,
    })
  })

  it('an old stored object without skip loads DEFAULT_SKIP', async () => {
    const old = { baseUrl: 'http://localhost:9999', voice: 'alba', speed: 2, highlight: false, followScroll: false, theme: 'dark', muted: true, autoSpeed: true }
    await chrome.storage.sync.set({ settings: old })
    expect(await loadSettings()).toEqual({ ...old, skip: DEFAULT_SKIP, autoPlay: false, clickToListen: true, cursorColor: 'blue' })
  })

  it('a partial or wrong-typed skip falls back key by key', async () => {
    await chrome.storage.sync.set({ settings: { skip: { urls: 'yes', tables: true } } })
    expect((await loadSettings()).skip).toEqual({ ...DEFAULT_SKIP, tables: true })
    expect(sanitise({ skip: { headers: false, braces: 1, extra: true } }).skip).toEqual({ ...DEFAULT_SKIP, headers: false })
  })

  it.each([null, 'all', 3, ['headers'], undefined])('skip %j loads DEFAULT_SKIP', (skip) => {
    expect(sanitise({ skip }).skip).toEqual(DEFAULT_SKIP)
  })

  it('a sanitised skip is a fresh object, never DEFAULT_SKIP itself', () => {
    const s = sanitise({})
    expect(s.skip).not.toBe(DEFAULT_SKIP)
    s.skip.headers = false
    expect(DEFAULT_SKIP.headers).toBe(true)
  })

  it('round-trips through saveSettings', async () => {
    const skip = { ...DEFAULT_SKIP, headers: false, citations: true, braces: true }
    await saveSettings({ skip })
    expect((await loadSettings()).skip).toEqual(skip)
    await saveSettings({ theme: 'light' })
    expect((await loadSettings()).skip).toEqual(skip)
  })
})

describe('Auto-Play and Click to Listen (autoPlay, clickToListen)', () => {
  it('default to autoPlay off and clickToListen on', () => {
    expect(DEFAULT_SETTINGS.autoPlay).toBe(false)
    expect(DEFAULT_SETTINGS.clickToListen).toBe(true)
  })

  it('wrong types fall back to the defaults', () => {
    expect(sanitise({ autoPlay: 'yes', clickToListen: 0 })).toMatchObject({ autoPlay: false, clickToListen: true })
    expect(sanitise({ autoPlay: 1, clickToListen: 'no' })).toMatchObject({ autoPlay: false, clickToListen: true })
  })

  it('keep valid values and round-trip through saveSettings', async () => {
    await saveSettings({ autoPlay: true, clickToListen: false })
    expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, autoPlay: true, clickToListen: false })
  })
})

describe('cursor colour (cursorColor)', () => {
  it('defaults to blue, one of the five colours', () => {
    expect(CURSOR_COLORS).toEqual(['blue', 'pink', 'red', 'green', 'orange'])
    expect(DEFAULT_SETTINGS.cursorColor).toBe('blue')
  })

  it.each(['purple', 'Blue', '', 3, null])('%j falls back to blue', (cursorColor) => {
    expect(sanitise({ cursorColor }).cursorColor).toBe('blue')
  })

  it.each(CURSOR_COLORS)('%s is kept and round-trips through saveSettings', async (cursorColor) => {
    await saveSettings({ cursorColor })
    expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, cursorColor })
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
