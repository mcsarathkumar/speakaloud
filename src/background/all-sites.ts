// All-sites mode: the content script is registered for every page exactly while the user's flag is on and the optional
// <all_urls> permission is granted (the PDF reader may hold that permission without this mode). The permission is only
// ever requested by the side panel, and never removed here.
import { ALL_URLS, loadAllSites, onAllSitesChanged } from '../shared/site-settings'
import { CONTENT_SCRIPT } from './tabs'

export const ALL_SITES_ID = 'openspeech-all'

async function sync(): Promise<void> {
  const [flag, granted, registered] = await Promise.all([
    loadAllSites(),
    chrome.permissions.contains({ origins: [ALL_URLS] }),
    chrome.scripting.getRegisteredContentScripts({ ids: [ALL_SITES_ID] }),
  ])
  const wanted = flag && granted
  if (wanted === registered.length > 0) return
  if (!wanted) return chrome.scripting.unregisterContentScripts({ ids: [ALL_SITES_ID] })
  await chrome.scripting.registerContentScripts([
    { id: ALL_SITES_ID, js: [CONTENT_SCRIPT], matches: [ALL_URLS], runAt: 'document_idle', allFrames: false },
  ])
}

/** One at a time: two events at once must not both register. */
let queue: Promise<void> = Promise.resolve()

/** Make the registration match the flag and the permission. Never rejects. */
export function syncAllSites(): Promise<void> {
  queue = queue.then(sync).catch((err: unknown) => console.warn('openspeech: all-sites mode', err))
  return queue
}

/** Listeners of the worker: call at the top level, so that they exist whenever it starts. */
export function watchAllSites(): void {
  const resync = (): void => void syncAllSites()
  chrome.runtime.onInstalled.addListener(resync)
  chrome.runtime.onStartup.addListener(resync)
  chrome.permissions.onAdded.addListener(resync)
  chrome.permissions.onRemoved.addListener(resync)
  onAllSitesChanged(resync)
}
