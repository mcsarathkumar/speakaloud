// The control rail at the right edge of the page, and the message beside it when a read failed. Props-driven.
import type { JSX } from 'preact'
import { IconButton } from '../../ui-kit/components/IconButton'
import type { PlaybackStatus } from '../../shared/types'

export interface RailProps {
  status: PlaybackStatus
  /** A read is loaded: playing, paused, loading, or stopped by an error mid-read. */
  loaded: boolean
  speed: number
  onToggle(): void
  onPrev(): void
  onNext(): void
  /** Speed and settings live in the side panel. */
  onOpenPanel(): void
  onClose(): void
}

export function Rail(p: RailProps): JSX.Element {
  const busy = p.status === 'loading' || p.status === 'playing'
  const speed = `${Math.round(p.speed * 100) / 100}×`
  return (
    <div class="os-rail" role="toolbar" aria-label="openspeech reader" aria-orientation="vertical">
      <span class="os-rail__main" data-busy={p.status === 'loading'}>
        <IconButton icon={busy ? 'pause' : 'play'} label={busy ? 'Pause' : 'Play'} variant="accent" onClick={p.onToggle} />
      </span>
      <IconButton icon="skip-back" label="Previous sentence" disabled={!p.loaded} onClick={p.onPrev} />
      <IconButton icon="skip-forward" label="Next sentence" disabled={!p.loaded} onClick={p.onNext} />
      <span class="os-rail__rule" />
      <button type="button" class="os-rail__speed" aria-label={`Speed: ${speed}`} title="Speed" onClick={p.onOpenPanel}>
        {speed}
      </button>
      <IconButton icon="settings" label="Settings" onClick={p.onOpenPanel} />
      <span class="os-rail__rule" />
      <IconButton icon="x" label="Close" onClick={p.onClose} />
    </div>
  )
}

export function Notice(p: { message: string; onDismiss(): void }): JSX.Element {
  return (
    <div class="os-notice">
      <span role="alert">{p.message}</span>
      <IconButton icon="x" label="Dismiss" size="sm" onClick={p.onDismiss} />
    </div>
  )
}
