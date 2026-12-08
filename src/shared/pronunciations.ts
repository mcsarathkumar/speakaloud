// The user's "say X as Y" list. It changes only the text sent to be spoken: never what is shown or highlighted.
export interface Pronunciation {
  from: string
  to: string
}

export const MAX_PRONUNCIATIONS = 100
/** Short enough that a full list still fits one chrome.storage.sync item in ordinary use. */
export const MAX_WORD = 40

const KEY = 'pronunciations'

/** Valid rows only, one per word whatever its case (the last wins), at most MAX_PRONUNCIATIONS. */
export function sanitisePronunciations(raw: unknown): Pronunciation[] {
  const byWord = new Map<string, Pronunciation>()
  for (const row of Array.isArray(raw) ? (raw as Partial<Pronunciation>[]) : []) {
    const from = typeof row?.from === 'string' ? row.from.trim().slice(0, MAX_WORD) : ''
    const to = typeof row?.to === 'string' ? row.to.trim().slice(0, MAX_WORD) : ''
    if (from && to) byWord.set(from.toLowerCase(), { from, to })
  }
  return [...byWord.values()].slice(0, MAX_PRONUNCIATIONS)
}

/** `text` with each listed word or phrase replaced, whole words only and in any case, in one pass. */
export function pronounce(text: string, list: readonly Pronunciation[]): string {
  if (list.length === 0) return text
  const say = new Map(list.map((p) => [p.from.toLowerCase(), p.to]))
  // The longest first, so that "SQL Server" is not taken as "SQL".
  const words = [...say.keys()].sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const found = new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.join('|')})(?![\\p{L}\\p{N}])`, 'giu')
  return text.replace(found, (word) => say.get(word.toLowerCase()) ?? word)
}

export async function loadPronunciations(): Promise<Pronunciation[]> {
  return sanitisePronunciations((await chrome.storage.sync.get(KEY))[KEY])
}

/** Rejects when sync storage refuses the list (it is limited in size). */
export async function savePronunciations(list: readonly Pronunciation[]): Promise<void> {
  await chrome.storage.sync.set({ [KEY]: sanitisePronunciations(list) })
}

export function onPronunciationsChanged(cb: (list: Pronunciation[]) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'sync' && KEY in changes) cb(sanitisePronunciations(changes[KEY].newValue))
  }
  chrome.storage.onChanged.addListener(listener)
  return () => chrome.storage.onChanged.removeListener(listener)
}
