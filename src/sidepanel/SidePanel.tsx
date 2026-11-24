// Side panel page: a global reader for whichever document is being read (any source tab), with the shared transport,
// voice/speed and setup check wired like the popup. Like the other UI pages it handles evt/* only (never cmd/* or
// tab/*), never returns true from its listener and never sends evt/*.
import { useEffect, useState } from 'preact/hooks'
import type { PlaybackCommand, PlaybackEvent, Snapshot, TabRequest } from '../shared/messages'
import { DEFAULT_SETTINGS } from '../shared/settings'
import type { PlaybackState, SentenceItem } from '../shared/types'
import { HealthBanner } from '../ui/HealthBanner'
import { useHealth, useSettings } from '../ui/hooks'
import { currentPlatform } from '../ui/platform'
import { SpeedSlider } from '../ui/SpeedSlider'
import { Transport } from '../ui/Transport'
import { VoiceSelect } from '../ui/VoiceSelect'
import { jumpCommand, ReaderList } from './ReaderList'

const PLATFORM = currentPlatform()

const INITIAL: PlaybackState = { status: 'idle', index: 0, total: 0, voice: DEFAULT_SETTINGS.voice, speed: DEFAULT_SETTINGS.speed }

const active = (s: PlaybackState) => s.status === 'loading' || s.status === 'playing' || s.status === 'paused'

function send(msg: PlaybackCommand | TabRequest): void {
  chrome.runtime.sendMessage(msg).catch(() => {})
}

/** The active tab of the panel's window: what "Read page" / "Read selection" target. */
function useActiveTab(): number | null {
  const [tabId, setTabId] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    const refresh = () => {
      chrome.tabs
        .query({ active: true, currentWindow: true })
        .then(([tab]) => live && setTabId(typeof tab?.id === 'number' && tab.id >= 0 ? tab.id : null))
        .catch(() => {})
    }
    refresh()
    chrome.tabs.onActivated?.addListener(refresh)
    return () => {
      live = false
      chrome.tabs.onActivated?.removeListener(refresh)
    }
  }, [])
  return tabId
}

export function SidePanel() {
  const [state, setState] = useState<PlaybackState>(INITIAL)
  const [items, setItems] = useState<SentenceItem[]>([])
  const [current, setCurrent] = useState<number | null>(null)
  const [hint, setHint] = useState(false)
  const [settings, update] = useSettings()
  const [health, retry] = useHealth(settings?.baseUrl)
  const tabId = useActiveTab()

  useEffect(() => {
    // Live events are newer than the snapshot reply, which may arrive after them.
    let liveState = false
    let liveDoc = false
    let liveSentence = false
    const listener = (msg: unknown) => {
      const evt = msg as PlaybackEvent | null
      if (evt?.type === 'evt/state' && evt.state) {
        liveState = true
        setState(evt.state)
        if (!active(evt.state)) setCurrent(null)
        else setHint(false)
      } else if (evt?.type === 'evt/doc' && Array.isArray(evt.items)) {
        liveDoc = true
        setItems(evt.items)
        setCurrent(null)
      } else if (evt?.type === 'evt/sentence' && Number.isInteger(evt.index)) {
        liveSentence = true
        setCurrent(evt.index)
      }
      return undefined
    }
    chrome.runtime.onMessage.addListener(listener)
    ;(chrome.runtime.sendMessage({ type: 'cmd/get-snapshot' } satisfies PlaybackCommand) as Promise<Snapshot | undefined>)
      .then((snap) => {
        if (!snap?.state) return
        if (!liveState) setState(snap.state)
        if (!liveDoc && Array.isArray(snap.items)) setItems(snap.items)
        if (!liveDoc && !liveSentence && !liveState && active(snap.state)) setCurrent(snap.state.index)
      })
      .catch(() => {})
    return () => chrome.runtime.onMessage.removeListener(listener)
  }, [])

  const onSelect = (index: number) => {
    const cmd = jumpCommand(state, index)
    setHint(cmd === null)
    if (cmd) send(cmd)
  }

  return (
    <main class="panel">
      <header class="panel-controls">
        {health && <HealthBanner health={health} platform={PLATFORM} onRetry={retry} />}
        <Transport state={state} tabId={tabId} onCommand={send} />
        {settings && (
          <div class="panel-settings">
            <VoiceSelect voices={health?.ok ? health.voices : []} value={settings.voice} onChange={(voice) => update({ voice })} />
            <SpeedSlider value={settings.speed} onChange={(speed) => update({ speed })} />
          </div>
        )}
        {hint && (
          <p class="reader-hint" role="status">
            Start reading to jump to a sentence.
          </p>
        )}
      </header>
      {items.length > 0 ? (
        <ReaderList items={items} current={current} follow={settings?.followScroll ?? true} onSelect={onSelect} />
      ) : (
        <p class="reader-empty">
          Nothing is being read. Start from the toolbar popup, the page’s context menu or the keyboard shortcut.
        </p>
      )}
    </main>
  )
}
