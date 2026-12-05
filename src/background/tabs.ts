// Service-worker helpers for talking to tabs (content script injection, extraction, event relay).
// Side-effect free so unit tests can import constants without registering listeners.
import type { ContentRequest, ContentResult, ExtractMode, PlaybackEvent } from '../shared/messages'
import type { Settings } from '../shared/settings'
import type { ErrorInfo, PlaybackState } from '../shared/types'

/**
 * The content script, built by the `content-script` plugin in vite.config.ts as one self-contained classic
 * script (IIFE). It is injected on demand with chrome.scripting.executeScript, so the manifest needs no
 * content_scripts, no <all_urls> and no web_accessible_resources for it.
 */
export const CONTENT_SCRIPT = 'src/content/content.js'

export const UNREADABLE: ErrorInfo = { kind: 'no-text', message: 'This page cannot be read.' }

const idleState = (s: Settings): PlaybackState => ({ status: 'idle', index: 0, total: 0, voice: s.voice, speed: s.speed })

export const errorState = (s: Settings, error: ErrorInfo): PlaybackState => ({ ...idleState(s), status: 'error', error })

/** chrome.tabs.sendMessage that never throws or rejects (closed tab, no content script, …). */
export async function sendToTab(tabId: number, msg: PlaybackEvent | ContentRequest): Promise<unknown> {
  try {
    return await chrome.tabs.sendMessage(tabId, msg)
  } catch {
    return undefined
  }
}

/** Forward a playback event to the tab whose text is being read, so it can highlight or clear. */
export function relayToTab(evt: PlaybackEvent): void {
  if (evt.sourceTabId === null || evt.sourceTabId < 0) return
  void sendToTab(evt.sourceTabId, evt)
}

/** Tell a tab that is no longer the reading source to clear its highlight. */
export function clearTab(tabId: number, s: Settings): Promise<unknown> {
  return sendToTab(tabId, { type: 'evt/state', state: idleState(s), sourceTabId: tabId })
}

/**
 * Inject the content script (it guards against running twice) and ask it for the text.
 * Pages the extension may not script (chrome://, the Web Store, …) yield UNREADABLE instead of throwing.
 */
export async function extractFromTab(tabId: number, mode: ExtractMode): Promise<ContentResult> {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: [CONTENT_SCRIPT] })
    const r = (await chrome.tabs.sendMessage(tabId, { type: 'content/extract', mode } satisfies ContentRequest)) as
      | ContentResult
      | undefined
    if (!r || !Array.isArray(r.items)) return { items: [], error: UNREADABLE }
    return r
  } catch {
    return { items: [], error: UNREADABLE }
  }
}

/** Inject the content script and have it show its on-page layer. Never rejects (a page that cannot be scripted). */
export async function showOnTab(tabId: number): Promise<void> {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: [CONTENT_SCRIPT] })
    await sendToTab(tabId, { type: 'content/show' })
  } catch {
    /* chrome://, the Web Store, a closed tab, … */
  }
}

/** The tab's URL, when the extension may see it (host permission or activeTab). */
export async function tabUrl(tabId: number): Promise<string | undefined> {
  try {
    return (await chrome.tabs.get(tabId)).url || undefined
  } catch {
    return undefined
  }
}

/** True when two URLs differ only by their #fragment (a same-document navigation). */
export function sameDocument(a: string, b: string): boolean {
  const strip = (u: string) => u.split('#')[0]
  return strip(a) === strip(b)
}
