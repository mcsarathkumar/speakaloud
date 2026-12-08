// Floating player pill. Props-driven: no chrome.* here. The host decides where "play from start" begins.
import type { JSX } from 'preact'
import { useState } from 'preact/hooks'
import type { PlaybackCommand } from '../../shared/messages'
import type { PlaybackState } from '../../shared/types'
import { Avatar, IconButton } from '../../ui/kit/components'
import { SpeedPopover } from './SpeedPopover'
import { VoiceMenu } from './VoiceMenu'

export interface PlayerPillProps {
  state: PlaybackState
  muted: boolean
  autoSpeed: boolean
  wordsLeft: number
  voices: string[]
  voice: string
  /** The configured Ollama address (voice previews are fetched from it). */
  baseUrl: string
  /** The speech model, for voice previews. */
  model?: string
  /** false while loading / nothing to read. */
  hasDocument: boolean
  onCommand(c: PlaybackCommand): void
  /** Idle: start a read (the host decides where). */
  onPlayFromStart(): void
  onMuted(v: boolean): void
  onSpeed(v: number): void
  onAutoSpeed(v: boolean): void
  onVoice(v: string): void
  /** The host does not speed up automatically, so the speed popover offers no switch for it. */
  hideAutoSpeed?: boolean
}

type Menu = 'voice' | 'speed' | null

/**
 * While idle (or after an error with nothing loaded) only onPlayFromStart is ever used: the worker creates the
 * offscreen document for any other cmd/*. After an error mid-read (total > 0) the read is still loaded, so the
 * main button is "Retry" (cmd/resume) and navigation / stop stay usable.
 */
export function PlayerPill(p: PlayerPillProps): JSX.Element {
  const [menu, setMenu] = useState<Menu>(null)
  const [voiceBtn, setVoiceBtn] = useState<HTMLElement | null>(null)
  const [speedBtn, setSpeedBtn] = useState<HTMLElement | null>(null)
  const [pill, setPill] = useState<HTMLElement | null>(null)
  const { status, total, speed } = p.state
  const retry = status === 'error' && total > 0
  const active = status === 'loading' || status === 'playing' || status === 'paused' || retry
  const toggle = (m: Exclude<Menu, null>): void => setMenu((cur) => (cur === m ? null : m))

  const mainBtn =
    status === 'loading' || status === 'playing' ? { label: 'Pause', icon: 'pause' as const, run: () => p.onCommand({ type: 'cmd/pause' }), off: false }
    : status === 'paused' ? { label: 'Resume', icon: 'play' as const, run: () => p.onCommand({ type: 'cmd/resume' }), off: false }
    : retry ? { label: 'Retry', icon: 'rotate-ccw' as const, run: () => p.onCommand({ type: 'cmd/resume' }), off: false }
    : { label: 'Play', icon: 'play' as const, run: p.onPlayFromStart, off: !p.hasDocument }

  const announce = status === 'error' ? (p.state.error?.message ?? 'Error')
    : status === 'loading' ? 'Loading voice…' : status === 'playing' ? 'Playing' : status === 'paused' ? 'Paused' : 'Ready'
  const speedText = String(Number(speed.toFixed(2)))
  /** Sentence n of total while a read is loaded (also paused or after an error mid-read). */
  const at = total > 0 ? Math.min(Math.max(p.state.index, 0), total - 1) + 1 : 0

  return (
    <div class="rd-pill" ref={setPill} role="group" aria-label="Reader controls" data-status={status}>
      {at > 0 ? (
        <div
          class="rd-pill__progress" role="progressbar" aria-label="Reading progress"
          aria-valuemin={1} aria-valuemax={total} aria-valuenow={at} aria-valuetext={`Sentence ${at} of ${total}`}
        >
          <div class="rd-pill__progress-fill" style={{ width: `${Math.round((at / total) * 1000) / 10}%` }} />
        </div>
      ) : null}
      <IconButton icon={p.muted ? 'volume-x' : 'volume-2'} label={p.muted ? 'Unmute' : 'Mute'} pressed={p.muted} onClick={() => p.onMuted(!p.muted)} />
      <button
        type="button"
        class="rd-pill__voice"
        ref={setVoiceBtn}
        aria-label={`Voice: ${p.voice}`}
        title={`Voice: ${p.voice}`}
        aria-haspopup="dialog"
        aria-expanded={menu === 'voice'}
        onClick={() => toggle('voice')}
      >
        <Avatar name={p.voice || '?'} size={32} />
      </button>
      <span class="rd-pill__para">
        <IconButton icon="chevrons-left" label="Previous paragraph" disabled={!active} onClick={() => p.onCommand({ type: 'cmd/prev-paragraph' })} />
      </span>
      <IconButton icon="skip-back" label="Previous sentence" disabled={!active} onClick={() => p.onCommand({ type: 'cmd/prev' })} />
      <span class="rd-pill__main" aria-busy={status === 'loading'} data-busy={status === 'loading' ? 'true' : undefined}>
        <IconButton icon={mainBtn.icon} label={mainBtn.label} size="lg" variant="accent" disabled={mainBtn.off} onClick={mainBtn.run} />
      </span>
      <IconButton icon="skip-forward" label="Next sentence" disabled={!active} onClick={() => p.onCommand({ type: 'cmd/next' })} />
      <span class="rd-pill__para">
        <IconButton icon="chevrons-right" label="Next paragraph" disabled={!active} onClick={() => p.onCommand({ type: 'cmd/next-paragraph' })} />
      </span>
      <button
        type="button"
        class="rd-pill__speed"
        ref={setSpeedBtn}
        aria-label={`Speed: ${speedText}`}
        title={`Speed: ${speedText}`}
        aria-haspopup="dialog"
        aria-expanded={menu === 'speed'}
        onClick={() => toggle('speed')}
      >
        {speedText}
      </button>
      {at > 0 ? <span class="rd-pill__count" aria-hidden="true">{at}/{total}</span> : null}
      <span class="rd-sr-only" role="status" aria-live="polite">{announce}</span>
      <VoiceMenu open={menu === 'voice'} onClose={() => setMenu(null)} anchor={voiceBtn} avoid={pill} voices={p.voices} voice={p.voice} onVoice={p.onVoice}
        baseUrl={p.baseUrl} model={p.model} reading={status === 'playing' || status === 'loading'} onPause={() => p.onCommand({ type: 'cmd/pause' })} />
      <SpeedPopover
        open={menu === 'speed'} onClose={() => setMenu(null)} anchor={speedBtn} avoid={pill} speed={speed} onSpeed={p.onSpeed}
        wordsLeft={p.wordsLeft} autoSpeed={p.autoSpeed} onAutoSpeed={p.onAutoSpeed} hideAutoSpeed={p.hideAutoSpeed}
      />
    </div>
  )
}
