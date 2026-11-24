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

const PLATFORM = currentPlatform()

const INITIAL: PlaybackState = { status: 'idle', index: 0, total: 0, voice: DEFAULT_SETTINGS.voice, speed: DEFAULT_SETTINGS.speed }

/** `?tabId=` (used when the popup is opened as a tab, e.g. by the e2e tests), else the active tab. */
async function targetTab(): Promise<number | null> {
  const param = new URLSearchParams(location.search).get('tabId')
  if (param !== null && /^\d+$/.test(param)) return Number(param)
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
    return tab?.id ?? null
  } catch {
    return null
  }
}

function send(msg: PlaybackCommand | TabRequest): void {
  chrome.runtime.sendMessage(msg).catch(() => {})
}

function Popup() {
  const [state, setState] = useState<PlaybackState>(INITIAL)
  const [tabId, setTabId] = useState<number | null>(null)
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
    void targetTab().then(setTabId)
    return () => chrome.runtime.onMessage.removeListener(listener)
  }, [])

  return (
    <main class="popup">
      <h1>openspeech_phonon</h1>
      {health && <HealthBanner health={health} platform={PLATFORM} onRetry={retry} />}
      <Transport state={state} tabId={tabId} onCommand={send} />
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
