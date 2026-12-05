// This page's per-site switches, kept current. Null until they are known, so that a part switched off never flashes.
import { DEFAULT_SITE, loadSite, onSiteChanged, type SiteSettings } from '../../shared/site-settings'

export function watchSite(origin: string, onChange: () => void) {
  let site: SiteSettings | null = null
  let unwatch = (): void => {}
  const apply = (next: SiteSettings): void => {
    site = next
    onChange()
  }
  return {
    get: (): SiteSettings | null => site,
    /** Separate from creation: onChange may use things made after this. */
    start(): void {
      try {
        let changed = false
        unwatch = onSiteChanged(origin, (s) => { changed = true; apply(s) })
        loadSite(origin).then((s) => { if (!changed) apply(s) }).catch(() => apply(DEFAULT_SITE))
      } catch {
        apply(DEFAULT_SITE)
      }
    },
    destroy: (): void => unwatch(),
  }
}
