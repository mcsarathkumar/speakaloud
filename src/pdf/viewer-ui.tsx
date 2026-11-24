// PDF viewer toolbar: the shared Transport, voice/speed and setup check, wired to this tab. The popup's "Read page"
// injects a content script, which extension pages do not allow, so the viewer sends cmd/read itself with its own tab
// as the source. Like the popup it listens to evt/* only (never cmd/* or tab/*, never returning true), and only to
// events for its own tab (or state replies without a source).
import { render } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { PlaybackCommand, PlaybackEvent, Snapshot, TabRequest } from '../shared/messages'
import { DEFAULT_SETTINGS, type Settings } from '../shared/settings'
import type { PlaybackState, SentenceItem } from '../shared/types'
import { HealthBanner } from '../ui/HealthBanner'
import { useHealth, useSettings } from '../ui/hooks'
import { currentPlatform } from '../ui/platform'
import { SpeedSlider } from '../ui/SpeedSlider'
import { Transport } from '../ui/Transport'
import { VoiceSelect } from '../ui/VoiceSelect'

const PLATFORM = currentPlatform()

export interface Notice {
  kind: string
  message: string
  detail?: string
  action?: { label: string; run(): void }
}

export interface ViewerToolbarProps {
  /** This viewer's tab (null until known). */
  tabId: number | null
  /** Sentences of the PDF; null while loading or when there is nothing to read. */
  items: SentenceItem[] | null
  /** Loading progress or a load problem, shown under the controls. */
  notice: Notice | null
  /** A state the viewer itself decided (the no-text error), shown as if the controller had sent it. */
  localState: PlaybackState | null
  /** Highlight sentence `index` (playback moved there). */
  onSentence(index: number, settings: Settings): void
  /** Reading of this tab ended (stopped, finished, failed, or another tab took over). */
  onIdle(): void
}

const INITIAL: PlaybackState = { status: 'idle', index: 0, total: 0, voice: DEFAULT_SETTINGS.voice, speed: DEFAULT_SETTINGS.speed }

function send(msg: PlaybackCommand | TabRequest): void {
  chrome.runtime.sendMessage(msg).catch(() => {})
}

export function ViewerToolbar({ tabId, items, notice, localState, onSentence, onIdle }: ViewerToolbarProps) {
  const [state, setState] = useState<PlaybackState>(INITIAL)
  const [settings, update] = useSettings()
  const [health, retry] = useHealth(settings?.baseUrl)
  const settingsRef = useRef<Settings>(DEFAULT_SETTINGS)
  settingsRef.current = settings ?? DEFAULT_SETTINGS
  const cb = useRef({ onSentence, onIdle })
  cb.current = { onSentence, onIdle }

  const localRef = useRef(localState)
  localRef.current = localState
  useEffect(() => {
    if (localState) setState(localState)
  }, [localState])

  useEffect(() => {
    if (tabId === null) return
    let live = false // an evt/state arrived: it is newer than the snapshot reply
    const apply = (s: PlaybackState) => {
      setState(s)
      if (s.status === 'idle' || s.status === 'error') cb.current.onIdle()
    }
    const listener = (msg: unknown) => {
      const evt = msg as PlaybackEvent | null
      const type = typeof evt?.type === 'string' ? evt.type : ''
      if (!type.startsWith('evt/') || !evt) return undefined
      if (evt.type === 'evt/state' && evt.state && evt.sourceTabId === tabId) {
        live = true
        apply(evt.state)
      } else if (evt.type === 'evt/sentence' && evt.sourceTabId === tabId && Number.isInteger(evt.index)) {
        cb.current.onSentence(evt.index, settingsRef.current)
      }
      return undefined
    }
    chrome.runtime.onMessage.addListener(listener)
    ;(chrome.runtime.sendMessage({ type: 'cmd/get-snapshot' } satisfies PlaybackCommand) as Promise<Snapshot | undefined>)
      .then((snap) => {
        if (live || localRef.current || !snap?.state) return
        if (snap.sourceTabId === tabId) {
          setState(snap.state)
          if (snap.state.status !== 'idle' && snap.state.status !== 'error') cb.current.onSentence(snap.state.index, settingsRef.current)
        } else if (snap.sourceTabId === null) {
          setState(snap.state)
        }
      })
      .catch(() => {})
    return () => chrome.runtime.onMessage.removeListener(listener)
  }, [tabId])

  const onCommand = (c: PlaybackCommand | TabRequest) => {
    if (c.type === 'tab/read') {
      if (items && items.length > 0 && tabId !== null) send({ type: 'cmd/read', items, sourceTabId: tabId })
      return
    }
    send(c)
  }

  return (
    <div class="viewer-toolbar">
      <div class="viewer-controls">
        <Transport
          state={state}
          tabId={items && items.length > 0 ? tabId : null}
          onCommand={onCommand}
          readLabel="Read PDF"
          showSelection={false}
        />
        {settings && (
          <div class="viewer-settings">
            <VoiceSelect voices={health?.ok ? health.voices : []} value={settings.voice} onChange={(voice) => update({ voice })} />
            <SpeedSlider value={settings.speed} onChange={(speed) => update({ speed })} />
          </div>
        )}
      </div>
      {health && <HealthBanner health={health} platform={PLATFORM} onRetry={retry} />}
      {notice && (
        <section class="pdf-notice" data-notice-kind={notice.kind} aria-label="PDF status">
          <p role={notice.kind === 'loading' ? 'status' : 'alert'}>{notice.message}</p>
          {notice.detail && <p class="pdf-notice-detail">{notice.detail}</p>}
          {notice.action && (
            <button type="button" onClick={notice.action.run}>
              {notice.action.label}
            </button>
          )}
        </section>
      )}
    </div>
  )
}

/** Renders (or re-renders with new props) the toolbar into `el`. */
export function renderToolbar(el: HTMLElement, props: ViewerToolbarProps): void {
  render(<ViewerToolbar {...props} />, el)
}
