import type { JSX } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { Avatar, Popover } from '../ui-kit/components'

export interface VoiceMenuProps {
  open: boolean
  onClose(): void
  anchor: HTMLElement | null
  /** Kept clear by the popover (the player pill). */
  avoid?: HTMLElement | null
  voices: string[]
  voice: string
  onVoice(v: string): void
}

/** Flat searchable voice list (a full filterable drawer is phase B). */
export function VoiceMenu(p: VoiceMenuProps): JSX.Element | null {
  const [query, setQuery] = useState('')
  useEffect(() => { if (!p.open) setQuery('') }, [p.open])
  const q = query.trim().toLowerCase()
  const shown = useMemo(() => (q ? p.voices.filter((v) => v.toLowerCase().includes(q)) : p.voices), [p.voices, q])
  return (
    <Popover open={p.open} onClose={p.onClose} anchor={p.anchor} avoid={p.avoid} label="Voices" placement="top">
      <div class="rd-voices">
        <input
          type="search"
          class="rd-voices__search"
          aria-label="Search voices"
          placeholder="Search voices"
          value={query}
          onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
        />
        <div class="rd-voices__list">
          {shown.map((name) => (
            <button
              key={name}
              type="button"
              class="rd-voices__item"
              aria-current={name === p.voice ? 'true' : undefined}
              onClick={() => { p.onVoice(name); p.onClose() }}
            >
              <Avatar name={name} size={28} />
              <span class="rd-voices__name">{name}</span>
              {name === p.voice ? <span class="rd-voices__check" aria-hidden="true">✓</span> : null}
            </button>
          ))}
          {shown.length === 0 ? <div class="rd-voices__empty">No voices found</div> : null}
        </div>
      </div>
    </Popover>
  )
}
