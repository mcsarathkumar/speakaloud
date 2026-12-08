import type { JSX } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { Avatar, Chip, IconButton, Popover } from '../../ui/kit/components'
import { styleOf, type VoiceStyle } from './voice-catalog'
import { loadVoicePrefs, noteRecent, toggleFavourite, type VoicePrefs } from './voice-prefs'
import { useVoicePreview } from './use-voice-preview'

export interface VoiceMenuProps {
  open: boolean
  onClose(): void
  anchor: HTMLElement | null
  /** Kept clear by the popover (the player pill). */
  avoid?: HTMLElement | null
  voices: string[]
  voice: string
  onVoice(v: string): void
  /** The configured Ollama address, for previews. */
  baseUrl: string
  model?: string
  /** A read is playing or loading: a preview pauses it first. */
  reading: boolean
  onPause(): void
}

type Filter = 'All' | 'Favourites' | VoiceStyle

/** Searchable voice list with filter chips, favourites, recents and a short preview of each voice. */
export function VoiceMenu(p: VoiceMenuProps): JSX.Element | null {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('All')
  const [prefs, setPrefs] = useState<VoicePrefs>({ favourites: [], recents: [] })
  const preview = useVoicePreview({ baseUrl: p.baseUrl, model: p.model }, p.reading, p.onPause)
  const stopPreview = preview.stop
  useEffect(() => {
    if (p.open) { void loadVoicePrefs().then(setPrefs); return }
    setQuery('')
    setFilter('All')
    stopPreview()
  }, [p.open, stopPreview])

  const q = query.trim().toLowerCase()
  const hasUnlabelled = useMemo(() => p.voices.some((v) => styleOf(v) === 'Unlabelled'), [p.voices])
  const chips: Filter[] = ['All', 'Favourites', 'Standard', 'Character', ...(hasUnlabelled ? ['Unlabelled' as const] : [])]
  const shown = useMemo(() => p.voices.filter((v) =>
    (!q || v.toLowerCase().includes(q)) &&
    (filter === 'All' || (filter === 'Favourites' ? prefs.favourites.includes(v) : styleOf(v) === filter))), [p.voices, q, filter, prefs.favourites])
  const recents = filter === 'All' && !q ? prefs.recents.filter((v) => p.voices.includes(v)) : []

  const choose = (name: string): void => {
    stopPreview()
    void noteRecent(name)
    p.onVoice(name)
    p.onClose()
  }
  const row = (name: string, group: string): JSX.Element => (
    <div class="rd-voices__row" key={`${group}:${name}`}>
      <button type="button" class="rd-voices__item" aria-current={name === p.voice ? 'true' : undefined} onClick={() => choose(name)}>
        <Avatar name={name} size={28} />
        <span class="rd-voices__name">{name}</span>
        {name === p.voice ? <span class="rd-voices__check" aria-hidden="true">✓</span> : null}
      </button>
      <IconButton
        icon="heart" size="sm" label={`Favourite ${name}`} pressed={prefs.favourites.includes(name)}
        onClick={() => { void toggleFavourite(name).then(setPrefs) }}
      />
      <IconButton
        icon={preview.active === name ? 'square' : 'play'} size="sm" label={`Preview ${name}`} pressed={preview.active === name}
        onClick={() => preview.toggle(name)}
      />
    </div>
  )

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
        <div class="rd-voices__chips" role="group" aria-label="Filter voices">
          {chips.map((c) => <Chip key={c} label={c} selected={filter === c} onClick={() => setFilter(c)} />)}
        </div>
        {preview.failed ? <div class="rd-voices__error" role="status">Could not preview this voice</div> : null}
        <div class="rd-voices__list">
          {recents.length > 0 ? <div class="rd-voices__group">Recent</div> : null}
          {recents.map((n) => row(n, 'recent'))}
          {recents.length > 0 ? <div class="rd-voices__group">All voices</div> : null}
          {shown.map((n) => row(n, 'all'))}
          {shown.length === 0 ? <div class="rd-voices__empty">{filter === 'Favourites' && !q ? 'No favourites yet' : 'No voices found'}</div> : null}
        </div>
      </div>
    </Popover>
  )
}
