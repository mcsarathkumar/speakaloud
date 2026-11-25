import { render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import type { PlaybackCommand, PlaybackEvent, Snapshot, TabRequest } from '../shared/messages'
import { DEFAULT_SETTINGS } from '../shared/settings'
import type { PlaybackState } from '../shared/types'
import { HealthBanner } from '../ui/HealthBanner'
import { useHealth, useSettings } from '../ui/hooks'
import { currentPlatform } from '../ui/platform'
import { SpeedSlider } from '../ui/SpeedSlider'
import { Transport } from '../ui/Transport'
import { VoiceSelect } from '../ui/VoiceSelect'
import { openReaderPanel } from './panel-action'
import { openInPdfReader, pdfActionFor, type PdfAction } from './pdf-action'

const PLATFORM = currentPlatform()

const INITIAL: PlaybackState = { status: 'idle', index: 0, total: 0, voice: DEFAULT_SETTINGS.voice, speed: DEFAULT_SETTINGS.speed }

interface Target { id: number | null; url?: string }

/**
 * `?tabId=` (used when the popup is opened as a tab, e.g. by the e2e tests), else the active tab. Its URL is visible
 * through activeTab (granted by opening the popup) or a host permission.
 */
async function targetTab(): Promise<Target> {
  const param = new URLSearchParams(location.search).get('tabId')
  try {
    if (param !== null && /^\d+$/.test(param)) {
      const id = Number(param)
      return { id, url: (await chrome.tabs.get(id).catch(() => undefined))?.url }
    }
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
    return { id: tab?.id ?? null, url: tab?.url }
  } catch {
    return { id: null }
  }
}

function send(msg: PlaybackCommand | TabRequest): void {
  chrome.runtime.sendMessage(msg).catch(() => {})
}

function Popup() {
  const [state, setState] = useState<PlaybackState>(INITIAL)
  const [target, setTarget] = useState<Target>({ id: null })
  const [pdfNote, setPdfNote] = useState<string | null>(null)
  const [settings, update] = useSettings()
  // Checked on open; "Read page" stays enabled when it fails (the reading itself reports the error too).
  const [health, retry] = useHealth(settings?.baseUrl)

  useEffect(() => {
    let live = false // an evt/state arrived: it is newer than the snapshot reply
    // UI pages also receive every cmd/* and tab/* broadcast: ignore them and never return true.
    const listener = (msg: unknown) => {
      const evt = msg as PlaybackEvent | null
      if (evt?.type === 'evt/state' && evt.state) {
        live = true
        setState(evt.state)
      }
      return undefined
    }
    chrome.runtime.onMessage.addListener(listener)
    ;(chrome.runtime.sendMessage({ type: 'cmd/get-snapshot' } satisfies PlaybackCommand) as Promise<Snapshot | undefined>)
      .then((snap) => {
        if (!live && snap?.state) setState(snap.state)
      })
      .catch(() => {})
    void targetTab().then(setTarget)
    return () => chrome.runtime.onMessage.removeListener(listener)
  }, [])

  const tabId = target.id
  const pdf: PdfAction = pdfActionFor(target.url, location.origin)
  // Runs in the click handler: a permission request needs the user's gesture.
  const openPdf = () => {
    if (tabId === null || !target.url) return
    setPdfNote(null)
    void openInPdfReader(tabId, target.url, chrome.permissions, send).then((r) => {
      if (r === 'denied') {
        const local = target.url!.startsWith('file:')
        setPdfNote(`Without access to ${local ? 'local files' : 'this site'} the PDF cannot be read.`)
      }
    })
  }

  // sidePanel.open needs this click's gesture: openReaderPanel calls it before any await.
  const openPanel = () => {
    if (tabId === null) return
    setPdfNote(null)
    void openReaderPanel(chrome.sidePanel, tabId, () => window.close()).then((r) => {
      if (r === 'manual') setPdfNote('Open “openspeech_phonon” from Chrome’s side panel menu.')
      else if (r === 'failed') setPdfNote('The reader panel could not be opened.')
    })
  }

  return (
    <main class="popup">
      <h1>openspeech_phonon</h1>
      {health && <HealthBanner health={health} platform={PLATFORM} onRetry={retry} />}
      {pdf === 'viewer' && <p class="popup-hint">Use the controls in the PDF tab.</p>}
      {pdf === 'read-pdf' && (
        <button type="button" class="popup-pdf" data-pdf-action="read-pdf" onClick={openPdf}>
          Read this PDF
        </button>
      )}
      <Transport state={state} tabId={tabId} onCommand={send} showRead={pdf !== 'viewer'} showSelection={pdf !== 'viewer'} />
      {pdf === 'offer-open' && (
        <button type="button" class="popup-link" data-pdf-action="offer-open" onClick={openPdf}>
          Open current tab in PDF reader
        </button>
      )}
      <button type="button" class="popup-link" data-open-panel disabled={tabId === null} onClick={openPanel}>
        Open reader panel
      </button>
      {pdfNote && <p class="popup-note" role="status">{pdfNote}</p>}
      {settings && (
        <div class="popup-settings">
          <VoiceSelect
            voices={health?.ok ? health.voices : []}
            value={settings.voice}
            onChange={(voice) => update({ voice })}
          />
          <SpeedSlider value={settings.speed} onChange={(speed) => update({ speed })} />
        </div>
      )}
    </main>
  )
}

render(<Popup />, document.getElementById('app')!)
