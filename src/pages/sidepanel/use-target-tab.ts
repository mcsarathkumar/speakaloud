// The tab the side panel acts on: `?tabId=` (the panel opened as a tab, as the e2e tests do), else the active tab of
// the panel's window. Its URL is visible only through activeTab (the toolbar button) or a host permission.
import { useEffect, useState } from 'preact/hooks'

export interface TargetTab { id: number | null; url?: string }

function fixedTabId(): number | null {
  const param = new URLSearchParams(location.search).get('tabId')
  return param !== null && /^\d+$/.test(param) ? Number(param) : null
}

async function lookUp(fixed: number | null): Promise<TargetTab> {
  try {
    if (fixed !== null) return { id: fixed, url: (await chrome.tabs.get(fixed).catch(() => undefined))?.url }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    return { id: tab?.id ?? null, url: tab?.url }
  } catch {
    return { id: null }
  }
}

/** Kept current through tab activation, navigation of that tab the toolbar button and a granted permission (both can make its URL visible). */
export function useTargetTab(): TargetTab {
  const [target, setTarget] = useState<TargetTab>({ id: null })

  useEffect(() => {
    const fixed = fixedTabId()
    let latest = 0 // only the newest lookup may land
    let id: number | null = fixed
    const refresh = () => {
      const mine = ++latest
      void lookUp(fixed).then((t) => {
        if (mine !== latest) return
        id = t.id
        setTarget(t)
      })
    }
    const updated = (tabId: number, change: { status?: string; url?: string }) => {
      if (tabId === id && (change.status || change.url)) refresh()
    }
    if (fixed === null) chrome.tabs.onActivated.addListener(refresh)
    chrome.tabs.onUpdated.addListener(updated)
    chrome.action.onClicked.addListener(refresh)
    chrome.permissions.onAdded.addListener(refresh)
    refresh()
    return () => {
      latest++
      chrome.tabs.onActivated.removeListener(refresh)
      chrome.tabs.onUpdated.removeListener(updated)
      chrome.action.onClicked.removeListener(refresh)
      chrome.permissions.onAdded.removeListener(refresh)
    }
  }, [])

  return target
}
