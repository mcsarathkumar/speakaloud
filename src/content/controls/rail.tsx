// The control rail at the right edge of the page (folded into one button when it would cover text), and the message
// beside it when a read failed. Props-driven.
import type { JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { Icon } from '../../ui/kit/icons'
import { IconButton } from '../../ui/kit/components/IconButton'
import type { PlaybackStatus } from '../../shared/types'
import { byUser } from '../by-user'

export interface RailProps {
  status: PlaybackStatus
  /** A read is loaded: playing, paused, loading, or stopped by an error mid-read. */
  loaded: boolean
  speed: number
  /** The reader view is open. */
  reading: boolean
  onReader(): void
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
    <div class="os-rail" role="toolbar" aria-label="speakaloud reader" aria-orientation="vertical">
      <span class="os-rail__main" data-busy={p.status === 'loading'}>
        <IconButton icon={busy ? 'pause' : 'play'} label={busy ? 'Pause' : 'Play'} variant="accent" onClick={byUser(p.onToggle)} />
      </span>
      <IconButton icon="skip-back" label="Previous sentence" disabled={!p.loaded} onClick={byUser(p.onPrev)} />
      <IconButton icon="skip-forward" label="Next sentence" disabled={!p.loaded} onClick={byUser(p.onNext)} />
      <span class="os-rail__rule" />
      <IconButton icon="book-open" label="Reader view" pressed={p.reading} onClick={byUser(p.onReader)} />
      <button type="button" class="os-rail__speed" aria-label={`Speed: ${speed}`} title="Speed" onClick={byUser(p.onOpenPanel)}>
        {speed}
      </button>
      <IconButton icon="settings" label="Settings" onClick={byUser(p.onOpenPanel)} />
      <span class="os-rail__rule" />
      <IconButton icon="x" label="Close" onClick={byUser(p.onClose)} />
    </div>
  )
}

/** The rail, or, `collapsed`, a button at the bottom right that opens and closes it. */
export function RailDock({ collapsed, ...rail }: RailProps & { collapsed: boolean }): JSX.Element {
  const [open, setOpen] = useState(false)
  // Room again, or the reader view just opened: the folded rail starts closed next time.
  useEffect(() => {
    if (!collapsed || rail.reading) setOpen(false)
  }, [collapsed, rail.reading])
  if (!collapsed) return <Rail {...rail} />
  const label = open ? 'Hide player controls' : 'Show player controls'
  return (
    <>
      {open && <Rail {...rail} />}
      <button type="button" class="os-rail-toggle" aria-label={label} title={label} aria-expanded={open} onClick={byUser(() => setOpen(!open))}>
        <Icon name={open ? 'chevron-down' : 'ellipsis'} size={20} />
      </button>
    </>
  )
}

export function Notice(p: { message: string; onDismiss(): void }): JSX.Element {
  return (
    <div class="os-notice">
      <span role="alert">{p.message}</span>
      <IconButton icon="x" label="Dismiss" size="sm" onClick={byUser(p.onDismiss)} />
    </div>
  )
}
