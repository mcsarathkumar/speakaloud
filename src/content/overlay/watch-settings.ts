// The user's settings, kept current: `apply` gets them once known (the defaults when they cannot be read) and on every
// change. Returns the cleanup.
import { DEFAULT_SETTINGS, loadSettings, onSettingsChanged, type Settings } from '../../shared/settings'

export function watchSettings(apply: (s: Settings) => void): () => void {
  try {
    let changed = false
    const unwatch = onSettingsChanged((s) => { changed = true; apply(s) })
    loadSettings().then((s) => { if (!changed) apply(s) }).catch(() => apply(DEFAULT_SETTINGS))
    return unwatch
  } catch {
    apply(DEFAULT_SETTINGS)
    return () => {}
  }
}
