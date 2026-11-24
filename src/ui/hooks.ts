// Wiring hooks shared by the popup and the options page (they touch chrome.storage via settings and the network
// via OllamaClient). The components in this folder stay props-driven; only the page entry points use these.
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { OllamaClient, type Health } from '../ollama/client'
import { loadSettings, onSettingsChanged, sanitise, saveSettings, type Settings } from '../shared/settings'

/**
 * Current settings (null until loaded), kept in sync with chrome.storage. `update` shows the change at once and
 * saves it; the service worker pushes voice/speed/baseUrl to a running offscreen document (cmd/configure), so
 * UI pages never send cmd/set-* themselves. Speed saves are debounced: a dragged slider fires many input events
 * and chrome.storage.sync limits writes per minute.
 */
export function useSettings(): [Settings | null, (patch: Partial<Settings>) => void] {
  const [settings, setSettings] = useState<Settings | null>(null)
  const pending = useRef<Partial<Settings>>({})
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  /** Saves whatever is pending now (also cancels a scheduled save, so nothing is saved twice). */
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const patch = pending.current
    pending.current = {}
    if (Object.keys(patch).length > 0) saveSettings(patch).catch(() => {})
  }, [])

  useEffect(() => {
    let live = true
    const off = onSettingsChanged((s) => setSettings({ ...s, ...pending.current }))
    loadSettings()
      .then((s) => live && setSettings((cur) => cur ?? s))
      .catch(() => {})
    // A closing popup may never run effect cleanup: save a debounced value when the page goes away or hides.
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
  }, [flush])

  const update = useCallback(
    (patch: Partial<Settings>) => {
      setSettings((cur) => (cur ? sanitise({ ...cur, ...patch }) : cur)) // as saveSettings will store it
      pending.current = { ...pending.current, ...patch }
      if (timer.current) clearTimeout(timer.current)
      if ('speed' in patch) timer.current = setTimeout(flush, 150)
      else flush()
    },
    [flush],
  )

  return [settings, update]
}

/** Health of the Ollama at `baseUrl` (null while checking or before settings load); `retry` checks again. */
export function useHealth(baseUrl: string | undefined): [Health | null, () => void] {
  const [health, setHealth] = useState<Health | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (baseUrl === undefined) return
    let live = true
    setHealth(null)
    new OllamaClient(baseUrl)
      .health()
      .then((h) => live && setHealth(h))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [baseUrl, attempt])

  return [health, useCallback(() => setAttempt((n) => n + 1), [])]
}
