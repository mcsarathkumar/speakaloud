// The on-page layer's per-site switches (chrome.storage.sync, one `site:<origin>` key per site that differs from the
// defaults) and the all-sites flag (chrome.storage.local: the permission it goes with is per device).

export interface SiteSettings {
  /** The control rail on the page. */
  sidePlayer: boolean
  listeningBar: boolean
  paragraphPlay: boolean
}

export const DEFAULT_SITE: SiteSettings = { sidePlayer: true, listeningBar: true, paragraphPlay: true }

/** The permission all-sites mode needs (the manifest's host permission). */
export const ALL_URLS = '<all_urls>'
export const ALL_SITES_KEY = 'allSites'

const siteKey = (origin: string): string => `site:${origin}`

function sanitise(raw: unknown): SiteSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const flag = (k: keyof SiteSettings): boolean => (typeof r[k] === 'boolean' ? (r[k] as boolean) : DEFAULT_SITE[k])
  return { sidePlayer: flag('sidePlayer'), listeningBar: flag('listeningBar'), paragraphPlay: flag('paragraphPlay') }
}

const isDefault = (s: SiteSettings): boolean => s.sidePlayer && s.listeningBar && s.paragraphPlay

export async function loadSite(origin: string): Promise<SiteSettings> {
  const key = siteKey(origin)
  return sanitise((await chrome.storage.sync.get(key))[key])
}

/** Site writes of this page, in order, so no patch is lost to another's read-modify-write. */
let writes: Promise<unknown> = Promise.resolve()

export function saveSite(origin: string, patch: Partial<SiteSettings>): Promise<SiteSettings> {
  const run = writes.then(async () => {
    const next = sanitise({ ...(await loadSite(origin)), ...patch })
    if (isDefault(next)) await chrome.storage.sync.remove(siteKey(origin))
    else await chrome.storage.sync.set({ [siteKey(origin)]: next })
    return next
  })
  writes = run.catch(() => {})
  return run
}

function onKeyChanged(areaName: string, key: string, cb: (value: unknown) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === areaName && key in changes) cb(changes[key]!.newValue)
  }
  chrome.storage.onChanged.addListener(listener)
  return () => chrome.storage.onChanged.removeListener(listener)
}

export function onSiteChanged(origin: string, cb: (s: SiteSettings) => void): () => void {
  return onKeyChanged('sync', siteKey(origin), (v) => cb(sanitise(v)))
}

/** Whether the layer is on for every site: yes until the user turns it off. It also needs the ALL_URLS permission. */
export async function loadAllSites(): Promise<boolean> {
  return (await chrome.storage.local.get(ALL_SITES_KEY))[ALL_SITES_KEY] !== false
}

export function saveAllSites(on: boolean): Promise<void> {
  return chrome.storage.local.set({ [ALL_SITES_KEY]: on })
}

export function onAllSitesChanged(cb: (on: boolean) => void): () => void {
  return onKeyChanged('local', ALL_SITES_KEY, (v) => cb(v !== false))
}
