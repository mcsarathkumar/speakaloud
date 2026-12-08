// "Settings for <host>": the on-page layer's switches for the panel's tab (applied live by the page), and "Show on
// every site". The <all_urls> request must be made here, inside the click; the worker only follows the saved flag.
import type { JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import {
  ALL_URLS, loadAllSites, loadSite, onAllSitesChanged, onSiteChanged, saveAllSites, saveSite,
  type SiteSettings as Site,
} from '../../shared/site-settings'
import { Toggle } from '../../ui/kit/components'
import type { TargetTab } from './use-target-tab'

const SWITCHES: { key: keyof Site; label: string }[] = [
  { key: 'sidePlayer', label: 'Side player' },
  { key: 'listeningBar', label: 'Listening bar' },
  { key: 'paragraphPlay', label: 'Paragraph play' },
]

/** The web page's URL, or null: only http(s) pages have a site (and only a visible URL can be named). */
function webPage(url: string | undefined): URL | null {
  try {
    const u = new URL(url ?? '')
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null
  } catch {
    return null
  }
}

/** The site's stored switches, kept current; null until known. */
function useSite(origin: string | null): Site | null {
  const [loaded, setLoaded] = useState<{ origin: string; site: Site } | null>(null)
  useEffect(() => {
    if (origin === null) return
    let live = true
    let changed = false
    const off = onSiteChanged(origin, (site) => { changed = true; setLoaded({ origin, site }) })
    loadSite(origin).then((site) => { if (live && !changed) setLoaded({ origin, site }) }).catch(() => {})
    return () => { live = false; off() }
  }, [origin])
  return loaded && loaded.origin === origin ? loaded.site : null // never another site's
}

/** On means in effect: asked for, and the permission still granted. Null until known. */
function useAllSites(): boolean | null {
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => {
    let latest = 0 // only the newest lookup may land
    const refresh = (): void => {
      const mine = ++latest
      void Promise.all([loadAllSites(), chrome.permissions.contains({ origins: [ALL_URLS] })])
        .then(([flag, granted]) => { if (mine === latest) setOn(flag && granted) })
        .catch(() => {})
    }
    const off = onAllSitesChanged(refresh)
    chrome.permissions.onAdded.addListener(refresh)
    chrome.permissions.onRemoved.addListener(refresh)
    refresh()
    return () => {
      latest++
      off()
      chrome.permissions.onAdded.removeListener(refresh)
      chrome.permissions.onRemoved.removeListener(refresh)
    }
  }, [])
  return on
}

/** Runs in the click: permissions.request needs the user's gesture. Turning off keeps the permission (PDFs use it). */
function setAllSites(on: boolean): void {
  const allowed = on ? chrome.permissions.request({ origins: [ALL_URLS] }) : Promise.resolve(true)
  void allowed.then((ok) => (ok ? saveAllSites(on) : undefined)).catch(() => {})
}

export function SiteSettings({ tab }: { tab: TargetTab }): JSX.Element {
  const page = webPage(tab.url)
  const origin = page?.origin ?? null
  const site = useSite(origin)
  const allSites = useAllSites()
  return (
    <details class="panel-site">
      <summary>{page ? `Settings for ${page.host}` : 'Page settings'}</summary>
      {origin !== null && site && SWITCHES.map(({ key, label }) => (
        <Toggle
          key={key} label={label} checked={site[key]}
          onChange={(v) => void saveSite(origin, { [key]: v }).catch(() => {})}
        />
      ))}
      {allSites !== null && (
        <Toggle
          label="Show on every site" description="On article pages you open or reload from now on"
          checked={allSites} onChange={setAllSites}
        />
      )}
    </details>
  )
}
