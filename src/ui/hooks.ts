// Wiring hooks shared by the side panel, the PDF viewer and the options page (they touch chrome.storage via settings and the network
// via OllamaClient). The components in this folder stay props-driven; only the page entry points use these.
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { OllamaClient, type Health } from '../ollama/client'
import { applyTheme, type Appearance } from '../ui-kit/theme'
import { loadSettings, onSettingsChanged, sanitise, saveSettings, storeSettings, type Settings } from '../shared/settings'

/**
 * Current settings (null until loaded), kept in sync with chrome.storage. `update` shows the change at once and
 * saves it; the service worker pushes voice/speed/baseUrl to a running offscreen document (cmd/configure), so
 * UI pages never send cmd/set-* themselves. Speed saves are debounced: a dragged slider fires many input events
 * and chrome.storage.sync limits writes per minute.
 */
export function useSettings(): [Settings | null, (patch: Partial<Settings>) => void] {
  const [settings, setState] = useState<Settings | null>(null)
  const pending = useRef<Partial<Settings>>({})
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** The settings this page shows (pending changes included), readable synchronously by flush. */
  const latest = useRef<Settings | null>(null)
  const setSettings = useCallback((s: Settings) => {
    latest.current = s
    setState(s)
  }, [])

  /**
   * Saves whatever is pending now (also cancels a scheduled save, so nothing is saved twice). Once the settings are
   * loaded the write is issued synchronously from them: a page closing on pagehide gets no later turn for a read.
   */
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const patch = pending.current
    pending.current = {}
    if (Object.keys(patch).length === 0) return
    const base = latest.current
    ;(base ? storeSettings({ ...base, ...patch }) : saveSettings(patch)).catch(() => {})
  }, [])

  useEffect(() => {
    let live = true
    const off = onSettingsChanged((s) => setSettings(sanitise({ ...s, ...pending.current })))
    loadSettings()
      .then((s) => { if (live && !latest.current) setSettings(s) })
      .catch(() => {})
    // A closing page may never run effect cleanup: save a debounced value when the page goes away or hides.
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      live = false
      off()
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onHidden)
      flush()
    }
  }, [flush, setSettings])

  const update = useCallback(
    (patch: Partial<Settings>) => {
      if (latest.current) setSettings(sanitise({ ...latest.current, ...patch })) // as it will be stored
      pending.current = { ...pending.current, ...patch }
      if (timer.current) clearTimeout(timer.current)
      if ('speed' in patch) timer.current = setTimeout(flush, 150)
      else flush()
    },
    [flush, setSettings],
  )

  return [settings, update]
}

/** Health of the Ollama at `baseUrl`, with the voices of `model` (null while checking or before settings load); `retry` checks again. */
export function useHealth(baseUrl: string | undefined, model?: string): [Health | null, () => void] {
  const [health, setHealth] = useState<Health | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (baseUrl === undefined) return
    let live = true
    setHealth(null)
    new OllamaClient(baseUrl, undefined, model)
      .health()
      .then((h) => live && setHealth(h))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [baseUrl, model, attempt])

  return [health, useCallback(() => setAttempt((n) => n + 1), [])]
}

/** The saved look (light or dark, and the colour theme) on this extension page. */
export function useAppearance({ theme, cursorColor }: Appearance): void {
  // The cleanup runs before the next apply.
  useEffect(() => applyTheme(document.documentElement, { theme, cursorColor }), [theme, cursorColor])
}
