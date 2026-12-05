// All-sites mode: the content script is registered for every page exactly while the user's flag is on and the optional
// <all_urls> permission is granted (the PDF reader may hold that permission without this mode). The permission is only
// ever requested by the side panel, and never removed here. Web pages only: file:// pages have no per-site switches.
import { ALL_URLS, loadAllSites, onAllSitesChanged, saveAllSites } from '../shared/site-settings'
import { CONTENT_SCRIPT } from './tabs'

export const ALL_SITES_ID = 'openspeech-all'
const MATCHES = ['http://*/*', 'https://*/*']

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
    { id: ALL_SITES_ID, js: [CONTENT_SCRIPT], matches: MATCHES, runAt: 'document_idle', allFrames: false },
  ])
}

/** One at a time: two events at once must not both register. */
let queue: Promise<void> = Promise.resolve()

function enqueue(task: () => Promise<void>): Promise<void> {
  queue = queue.then(task).catch((err: unknown) => console.warn('openspeech: all-sites mode', err))
  return queue
}

/** Make the registration match the flag and the permission. Never rejects. */
export function syncAllSites(): Promise<void> {
  return enqueue(sync)
}

/** The user took <all_urls> away: the mode is off, and a later grant (for a PDF, say) must not bring it back. */
async function forgetWithoutPermission(): Promise<void> {
  if (!(await chrome.permissions.contains({ origins: [ALL_URLS] })) && (await loadAllSites())) await saveAllSites(false)
}

/** Listeners of the worker: call at the top level, so that they exist whenever it starts. */
export function watchAllSites(): void {
  const resync = (): void => void syncAllSites()
  chrome.runtime.onInstalled.addListener(resync)
  chrome.runtime.onStartup.addListener(resync)
  chrome.permissions.onAdded.addListener(resync)
  chrome.permissions.onRemoved.addListener(() => {
    void enqueue(forgetWithoutPermission)
    resync()
  })
  onAllSitesChanged(resync)
}
