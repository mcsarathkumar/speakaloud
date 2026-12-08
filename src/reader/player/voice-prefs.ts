// Favourite and recently used voices (this browser only: chrome.storage.local, key `voicePrefs`).
export interface VoicePrefs { favourites: string[]; recents: string[] }

const KEY = 'voicePrefs'
export const MAX_RECENTS = 5

const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

export async function loadVoicePrefs(): Promise<VoicePrefs> {
  try {
    const raw = (await chrome.storage.local.get(KEY))[KEY] as Partial<VoicePrefs> | undefined
    return { favourites: names(raw?.favourites), recents: names(raw?.recents).slice(0, MAX_RECENTS) }
  } catch {
    return { favourites: [], recents: [] }
  }
}

async function update(change: (p: VoicePrefs) => VoicePrefs): Promise<VoicePrefs> {
  const next = change(await loadVoicePrefs())
  try { await chrome.storage.local.set({ [KEY]: next }) } catch { /* not saved: the list still works this time */ }
  return next
}

export const toggleFavourite = (name: string): Promise<VoicePrefs> =>
  update((p) => ({ ...p, favourites: p.favourites.includes(name) ? p.favourites.filter((n) => n !== name) : [...p.favourites, name] }))

/** Most recent first, no duplicates, at most MAX_RECENTS. */
export const noteRecent = (name: string): Promise<VoicePrefs> =>
  update((p) => ({ ...p, recents: [name, ...p.recents.filter((n) => n !== name)].slice(0, MAX_RECENTS) }))
