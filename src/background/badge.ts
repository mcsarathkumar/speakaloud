// Toolbar badge for errors. Alt+A and the context menu start reads with no popup or side panel open, so an error
// there (Ollama unreachable or rejecting the origin, a page that cannot be read, no text) would otherwise be silent.
// chrome.action needs no permission. The badge is global (not per tab), like the read itself.
import type { PlaybackState } from '../shared/types'

/** What the badge shows now: an error message, '' for clear, undefined before the first call (worker start). */
let shown: string | undefined

function defaultTitle(): string {
  try {
    return chrome.runtime.getManifest?.().action?.default_title ?? 'openspeech_phonon'
  } catch {
    return 'openspeech_phonon'
  }
}

/** "!" and the error message as the tooltip on an error state; any other state clears both. Never rejects. */
export function showStateOnBadge(state: Pick<PlaybackState, 'status' | 'error'>): void {
  const message = state.status === 'error' ? (state.error?.message ?? 'Something went wrong.') : ''
  if (message === shown) return // states arrive for every sentence: only touch the badge when it changes
  shown = message
  const title = defaultTitle()
  try {
    void chrome.action.setBadgeText({ text: message ? '!' : '' }).catch(() => {})
    void chrome.action.setTitle({ title: message ? `${title}: ${message}` : title }).catch(() => {})
  } catch {
    /* no action API (never in the extension) */
  }
}
