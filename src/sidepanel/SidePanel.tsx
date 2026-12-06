// The side panel: the extension's player for web pages (the toolbar button opens it). A global view of whichever
// document is being read, with actions on the panel's own tab and the player pill docked at the bottom. Voice, speed,
// mute and auto speed are only ever changed through the saved settings: the worker pushes them to the audio.
import type { JSX } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { UNREADABLE } from '../background/tabs'
import { wordsRemaining } from '../reader/math'
import { PlayerPill } from '../reader/PlayerPill'
import type { PlaybackCommand, TabRequest } from '../shared/messages'
import { DEFAULT_SETTINGS } from '../shared/settings'
import type { ErrorInfo, PlaybackState } from '../shared/types'
import { HealthBanner } from '../ui/HealthBanner'
import { useHealth, useSettings } from '../ui/hooks'
import { currentPlatform } from '../ui/platform'
import { applyTheme } from '../ui-kit/theme'
import { PanelActions } from './PanelActions'
import { jumpCommand, ReaderList } from './ReaderList'
import { SiteSettings } from './SiteSettings'
import { isLoaded, usePlayback } from './use-playback'
import { useTargetTab } from './use-target-tab'

const PLATFORM = currentPlatform()

const CANNOT_SCRIPT =
  'This page cannot be read. If it is a web page or a PDF, click the openspeech_phonon toolbar button on it first.'

function send(msg: PlaybackCommand | TabRequest): void {
  chrome.runtime.sendMessage(msg).catch(() => {})
}

function ErrorCard({ error }: { error: ErrorInfo }): JSX.Element {
  const unscriptable = error.kind === UNREADABLE.kind && error.message === UNREADABLE.message
  return (
    <section class="panel-error" aria-label="Reading problem">
      <p role="alert">{unscriptable ? CANNOT_SCRIPT : error.message}</p>
      {error.fix && <pre class="panel-fix">{error.fix}</pre>}
    </section>
  )
}

/** Another tab's error is not shown here: a failed read looks idle, a read stopped mid-way keeps Retry. */
function withoutError(state: PlaybackState): PlaybackState {
  return { ...state, status: state.total > 0 ? state.status : 'idle', error: undefined }
}

export function SidePanel() {
  const playback = usePlayback()
  const { items, current, sourceTabId, showLoadedRead, dismiss } = playback
  const tab = useTargetTab()
  const foreign =
    playback.state.status === 'error' && sourceTabId !== null && tab.id !== null && sourceTabId !== tab.id
  const state = foreign ? withoutError(playback.state) : playback.state
  const failedRead = playback.state.status === 'error' && playback.state.total === 0
  // Another tab's failed read may hide a read still loaded underneath.
  useEffect(() => { if (foreign && failedRead) void showLoadedRead() }, [foreign, failedRead])
  const [hint, setHint] = useState(false)
  const [settings, update] = useSettings()
  const s = settings ?? DEFAULT_SETTINGS
  const [health, retry] = useHealth(settings?.baseUrl)
  const loaded = isLoaded(state)
  useEffect(() => { if (loaded) setHint(false) }, [loaded])

  const theme = s.theme
  useEffect(() => applyTheme(document.documentElement, theme), [theme]) // the cleanup runs before the next apply

  const onSelect = (index: number) => {
    const cmd = jumpCommand(state, index)
    setHint(cmd === null)
    if (cmd) send(cmd)
  }
  const wordsLeft = useMemo(() => wordsRemaining(items, current ?? 0), [items, current])
  const error = state.status === 'error' ? state.error : undefined
  // The pill stays, so closing means: stop the read (the pill sends cmd/stop itself), or dismiss an error.
  const onClose = () => {
    if (state.status !== 'error' || state.total > 0) return
    // With no read underneath, cmd/stop also resets a document left in that error (and the toolbar badge).
    void dismiss().then((r) => { if (r === 'none') send({ type: 'cmd/stop' }) })
  }
  const position = state.total > 0 && state.status !== 'idle' ? `${state.index + 1} / ${state.total}` : undefined

  return (
    <main class="panel" data-status={state.status} data-error-kind={error?.kind} data-position={position}>
      <header class="panel-top">
        {health && <HealthBanner health={health} platform={PLATFORM} onRetry={retry} />}
        <PanelActions tab={tab} send={send} />
        <SiteSettings tab={tab} />
        {error && <ErrorCard error={error} />}
        {!loaded && (
          <p class="panel-note reader-start" role="status">
            Press Play to read this page. Alt+A and the page’s right-click menu work too.
          </p>
        )}
        {hint && (
          <p class="panel-note reader-hint" role="status">
            Start reading to jump to a sentence.
          </p>
        )}
      </header>
      {items.length > 0 ? (
        <ReaderList items={items} current={current} follow={settings?.followScroll ?? true} onSelect={onSelect} />
      ) : (
        <p class="reader-empty">Nothing is being read.</p>
      )}
      <footer class="panel-dock">
        <PlayerPill
          state={{ ...state, speed: s.speed }}
          muted={s.muted}
          autoSpeed={s.autoSpeed}
          hideAutoSpeed
          wordsLeft={wordsLeft}
          voices={health?.ok ? health.voices : [s.voice]}
          voice={s.voice}
          baseUrl={s.baseUrl}
          hasDocument={tab.id !== null}
          onCommand={send}
          onPlayFromStart={() => { if (tab.id !== null) send({ type: 'tab/read', tabId: tab.id, mode: 'page' }) }}
          onMuted={(muted) => update({ muted })}
          onSpeed={(speed) => update({ speed })}
          onAutoSpeed={(autoSpeed) => update({ autoSpeed })}
          onVoice={(voice) => update({ voice })}
          closeDisabled={!loaded && state.status !== 'error'}
          onClose={onClose}
        />
      </footer>
    </main>
  )
}
