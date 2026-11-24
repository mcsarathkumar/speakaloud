// Playback transport shared by the popup (and later the side panel). Props-driven: no chrome.* here.
import type { PlaybackCommand, TabRequest } from '../shared/messages'
import type { PlaybackState, PlaybackStatus } from '../shared/types'

export interface TransportProps {
  state: PlaybackState
  /** Tab that "Read page" / "Read selection" target; null disables them. */
  tabId: number | null
  onCommand(c: PlaybackCommand | TabRequest): void
}

const STATUS_TEXT: Record<PlaybackStatus, string> = {
  idle: 'Ready',
  loading: 'Loading voice…',
  playing: 'Playing',
  paused: 'Paused',
  error: 'Error',
}

/**
 * While idle (or after an error) only tab/read is ever sent: the worker creates the offscreen document for
 * any other playback command, and there is nothing to navigate. Stop stays usable after an error.
 */
export function Transport({ state, tabId, onCommand }: TransportProps) {
  const { status } = state
  const active = status === 'loading' || status === 'playing' || status === 'paused'
  const canRead = tabId !== null

  const main = active
    ? status === 'paused'
      ? { label: 'Resume', cmd: { type: 'cmd/resume' } as const }
      : { label: 'Pause', cmd: { type: 'cmd/pause' } as const }
    : canRead
      ? { label: 'Read page', cmd: { type: 'tab/read', tabId, mode: 'page' } as const }
      : { label: 'Read page', cmd: null }

  const nav: [string, string, PlaybackCommand][] = [
    ['Previous paragraph', '⏮', { type: 'cmd/prev-paragraph' }],
    ['Previous sentence', '◀', { type: 'cmd/prev' }],
    ['Next sentence', '▶', { type: 'cmd/next' }],
    ['Next paragraph', '⏭', { type: 'cmd/next-paragraph' }],
  ]

  return (
    <div class="transport" data-status={status} data-error-kind={state.error?.kind}>
      <div class="transport-status">
        <span data-status-text>{STATUS_TEXT[status]}</span>
        {state.total > 0 && status !== 'idle' && (
          <span data-position>{`${state.index + 1} / ${state.total}`}</span>
        )}
      </div>
      {state.error && (
        <div class="transport-error">
          <p role="alert">{state.error.message}</p>
          {state.error.fix && <pre class="transport-fix">{state.error.fix}</pre>}
        </div>
      )}
      <div class="transport-controls">
        <button
          type="button"
          data-main
          disabled={main.cmd === null}
          onClick={() => main.cmd && onCommand(main.cmd)}
        >
          {main.label}
        </button>
        {nav.map(([label, glyph, cmd]) => (
          <button type="button" key={label} aria-label={label} title={label} disabled={!active} onClick={() => onCommand(cmd)}>
            {glyph}
          </button>
        ))}
        <button type="button" aria-label="Stop" title="Stop" disabled={status === 'idle'} onClick={() => onCommand({ type: 'cmd/stop' })}>
          ■
        </button>
      </div>
      <button
        type="button"
        aria-label="Read selection"
        disabled={!canRead}
        onClick={() => tabId !== null && onCommand({ type: 'tab/read', tabId, mode: 'selection' })}
      >
        Read selection
      </button>
    </div>
  )
}
