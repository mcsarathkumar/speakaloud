import type { TextSkip } from '../pdf/skip-text'
import type { ThemeSetting } from '../ui-kit/theme'

/**
 * Auto-Skip (the PDF viewer only): the block kinds (skip-blocks.ts) and text cuts (skip-text.ts) left out of what is
 * read. Not part of the offscreen document's settings: changing it sends no cmd/configure.
 */
export interface SkipSettings extends TextSkip { headers: boolean; footers: boolean; footnotes: boolean; tables: boolean; formulas: boolean }

export const DEFAULT_SKIP: SkipSettings = Object.freeze({
  headers: true,
  footers: true,
  footnotes: true,
  tables: false,
  formulas: false,
  urls: true,
  citations: false,
  parentheses: false,
  brackets: false,
  braces: false,
})

const SKIP_KEYS = Object.keys(DEFAULT_SKIP) as (keyof SkipSettings)[]

/** A fresh SkipSettings: not an object -> the defaults; each key a boolean, else its default. */
function sanitiseSkip(raw: unknown): SkipSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out = { ...DEFAULT_SKIP }
  for (const k of SKIP_KEYS) if (typeof r[k] === 'boolean') out[k] = r[k]
  return out
}

/** The colour of the reading band in the PDF viewer; the values live in src/ui-kit/tokens.css. */
export type CursorColor = 'blue' | 'pink' | 'red' | 'green' | 'orange'
export const CURSOR_COLORS: readonly CursorColor[] = ['blue', 'pink', 'red', 'green', 'orange']

export interface Settings {
  baseUrl: string
  voice: string
  speed: number
  highlight: boolean
  followScroll: boolean
  theme: ThemeSetting
  /** Mutes the reading audio without pausing it. */
  muted: boolean
  /** Stored only for now; the reader's auto-speed logic uses it. */
  autoSpeed: boolean
  /** Auto-Skip categories of the PDF viewer. */
  skip: SkipSettings
  /** The PDF viewer starts reading when a file opens (viewer only: sends no cmd/configure). */
  autoPlay: boolean
  /** In the PDF viewer, hovering tints a sentence and clicking it starts there (viewer only, likewise). */
  clickToListen: boolean
  /** The reading band's colour (viewer only, likewise). */
  cursorColor: CursorColor
}

export const DEFAULT_SETTINGS: Settings = {
  baseUrl: 'http://localhost:11434',
  voice: 'default',
  speed: 1,
  highlight: true,
  followScroll: true,
  theme: 'system',
  muted: false,
  autoSpeed: false,
  skip: DEFAULT_SKIP,
  autoPlay: false,
  clickToListen: true,
  cursorColor: 'blue',
}

const THEMES: readonly ThemeSetting[] = ['system', 'light', 'dark']

const KEY = 'settings'

export function clampSpeed(n: number): number {
  if (Number.isNaN(n)) return 1
  return Math.min(3, Math.max(0.5, n))
}

/** Coerces stored (or patched) settings into a valid Settings, e.g. trailing slashes off baseUrl, speed clamped. */
export function sanitise(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_SETTINGS
  return {
    baseUrl:
      typeof r.baseUrl === 'string' && r.baseUrl.trim() !== ''
        ? r.baseUrl.trim().replace(/\/+$/, '')
        : d.baseUrl,
    voice: typeof r.voice === 'string' && r.voice !== '' ? r.voice : d.voice,
    speed: typeof r.speed === 'number' ? clampSpeed(r.speed) : d.speed,
    highlight: typeof r.highlight === 'boolean' ? r.highlight : d.highlight,
    followScroll: typeof r.followScroll === 'boolean' ? r.followScroll : d.followScroll,
    theme: THEMES.includes(r.theme as ThemeSetting) ? (r.theme as ThemeSetting) : d.theme,
    muted: typeof r.muted === 'boolean' ? r.muted : d.muted,
    autoSpeed: typeof r.autoSpeed === 'boolean' ? r.autoSpeed : d.autoSpeed,
    skip: sanitiseSkip(r.skip),
    autoPlay: typeof r.autoPlay === 'boolean' ? r.autoPlay : d.autoPlay,
    clickToListen: typeof r.clickToListen === 'boolean' ? r.clickToListen : d.clickToListen,
    cursorColor: CURSOR_COLORS.includes(r.cursorColor as CursorColor) ? (r.cursorColor as CursorColor) : d.cursorColor,
  }
}

export async function loadSettings(): Promise<Settings> {
  const stored = await chrome.storage.sync.get(KEY)
  return sanitise(stored[KEY])
}

/** Settings writes of this page, in order: a save's read-modify-write never interleaves with another's. */
let writes: Promise<unknown> = Promise.resolve()

/** Merges `patch` into the stored settings. Overlapping calls are serialised, so no patch is lost. */
export function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const run = writes.then(async () => {
    const next = sanitise({ ...(await loadSettings()), ...patch })
    await chrome.storage.sync.set({ [KEY]: next })
    return next
  })
  writes = run.catch(() => {})
  return run
}

/**
 * Writes complete settings now: chrome.storage.sync.set is called synchronously, with no read first, so a page that
 * is closing (pagehide) still gets the write out. Later saveSettings calls wait for it.
 */
export function storeSettings(settings: Settings): Promise<void> {
  const p = chrome.storage.sync.set({ [KEY]: sanitise(settings) })
  writes = writes.then(() => p).catch(() => {})
  return p
}

export function onSettingsChanged(cb: (s: Settings) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'sync' && KEY in changes) cb(sanitise(changes[KEY].newValue))
  }
  chrome.storage.onChanged.addListener(listener)
  return () => chrome.storage.onChanged.removeListener(listener)
}

export type BaseUrlCheck = { ok: true; url: string } | { ok: false; message: string }

const URL_HINT = 'Use a full http:// or https:// address, e.g. http://localhost:11434.'

/** Validates a user-typed Ollama base URL before it is saved (trailing slashes are stripped by saveSettings). */
export function validateBaseUrl(input: string): BaseUrlCheck {
  const url = input.trim()
  if (url === '') return { ok: false, message: `Enter the Ollama address. ${URL_HINT}` }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { ok: false, message: `That is not a valid address. ${URL_HINT}` }
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url) || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
    return { ok: false, message: `Only http:// and https:// addresses are supported. ${URL_HINT}` }
  }
  if (parsed.hostname === '') return { ok: false, message: `The address has no host. ${URL_HINT}` }
  return { ok: true, url }
}

/** True when the extension's default host permissions (http://localhost/*, http://127.0.0.1/*) cover the URL. */
export function isLocalBaseUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
  } catch {
    return false
  }
}
