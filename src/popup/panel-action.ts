// "Open reader panel" in the popup. sidePanel.open needs the user's gesture, so it is called synchronously from the
// click handler (before any await). Chrome without sidePanel.open gets the panel enabled for the tab instead, and the
// user opens it from Chrome's side panel menu.
type SidePanelApi = Partial<Pick<typeof chrome.sidePanel, 'open' | 'setOptions'>>

export type PanelResult = 'opened' | 'manual' | 'failed'

export function openReaderPanel(sidePanel: SidePanelApi | undefined, tabId: number, close: () => void): Promise<PanelResult> {
  try {
    if (typeof sidePanel?.open === 'function') {
      return sidePanel.open({ tabId }).then(
        () => {
          close()
          return 'opened' as const
        },
        () => 'failed' as const,
      )
    }
    if (typeof sidePanel?.setOptions === 'function') {
      return sidePanel.setOptions({ tabId, enabled: true }).then(
        () => 'manual' as const,
        () => 'failed' as const,
      )
    }
  } catch {
    /* fall through */
  }
  return Promise.resolve('failed')
}
