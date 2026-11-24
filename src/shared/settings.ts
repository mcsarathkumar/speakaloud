export interface Settings {
  baseUrl: string
  voice: string
  speed: number
  highlight: boolean
  followScroll: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  baseUrl: 'http://localhost:11434',
  voice: 'default',
  speed: 1,
  highlight: true,
  followScroll: true,
}

const KEY = 'settings'

export function clampSpeed(n: number): number {
  if (Number.isNaN(n)) return 1
  return Math.min(3, Math.max(0.5, n))
}

function sanitise(raw: unknown): Settings {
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
  }
}

export async function loadSettings(): Promise<Settings> {
  const stored = await chrome.storage.sync.get(KEY)
  return sanitise(stored[KEY])
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = sanitise({ ...(await loadSettings()), ...patch })
  await chrome.storage.sync.set({ [KEY]: next })
  return next
}

export function onSettingsChanged(cb: (s: Settings) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'sync' && KEY in changes) cb(sanitise(changes[KEY].newValue))
  }
  chrome.storage.onChanged.addListener(listener)
  return () => chrome.storage.onChanged.removeListener(listener)
}
