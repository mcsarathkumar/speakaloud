import { useEffect, useState } from 'preact/hooks'

/** What the manifest declares for `toggle-play`; shown while chrome.commands is missing or has not answered. */
export const DEFAULT_TOGGLE_SHORTCUT = 'Alt+A'

/** The user's current `toggle-play` shortcut ('' when cleared), read again each time `open` becomes true. */
export function useToggleShortcut(open: boolean): string {
  const [shortcut, setShortcut] = useState(DEFAULT_TOGGLE_SHORTCUT)
  useEffect(() => {
    if (!open) return
    let live = true
    if (typeof chrome === 'undefined' || typeof chrome.commands?.getAll !== 'function') return
    Promise.resolve(chrome.commands.getAll())
      .then((all) => {
        const mine = all.find((c) => c.name === 'toggle-play')
        if (live && mine) setShortcut(mine.shortcut ?? '')
      })
      .catch(() => {})
    return () => { live = false }
  }, [open])
  return shortcut
}
