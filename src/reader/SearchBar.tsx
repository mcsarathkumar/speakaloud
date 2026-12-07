// The search bar under the header: live results as you type, "n/m", Next and Previous (Enter and Shift+Enter), Close
// (Escape). The input is a native field, so the reader's keys leave it alone (reader-keys.ts). The matching and the
// drawing are PdfSearch's (search-bands.ts); this only asks it.
import type { JSX, RefObject } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { IconButton } from '../ui-kit/components'
import type { SearchState } from '../formats/pdf/search-bands'

/** What the bar drives (PdfSearch). */
export interface SearchNav {
  search(query: string): SearchState
  step(dir: 1 | -1): SearchState
  close(): void
}

/** How long typing must pause before the file is searched again. */
export const SEARCH_DELAY_MS = 120

const NONE: SearchState = { count: 0, current: 0 }

export function SearchBar(p: { nav: SearchNav; onClose(): void; input: RefObject<HTMLInputElement | null> }): JSX.Element {
  const { nav } = p
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<SearchState>(NONE)
  /** The query `result` is for. */
  const applied = useRef<string | null>(null)
  /** The pending (debounced) search, cancelled when a query is applied at once. */
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const apply = (q: string): void => {
    clearTimeout(timer.current)
    applied.current = q
    setResult(nav.search(q))
  }
  useEffect(() => {
    p.input.current?.focus()
  }, [])
  useEffect(() => {
    if (applied.current === query) return
    timer.current = setTimeout(() => apply(query), query.trim() ? SEARCH_DELAY_MS : 0)
    return () => clearTimeout(timer.current)
  }, [query, nav])

  const go = (dir: 1 | -1): void => {
    if (applied.current !== query) apply(query) // typed a moment ago: search first, which shows the first match
    else if (result.count > 0) setResult(nav.step(dir))
  }
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      p.onClose()
    } else if (e.key === 'Enter' && !e.isComposing && e.target === p.input.current) {
      e.preventDefault()
      go(e.shiftKey ? -1 : 1)
    }
  }
  const none = result.count === 0

  return (
    <div class="rd-search" role="search" onKeyDown={onKeyDown}>
      <input
        ref={p.input}
        type="text"
        autoComplete="off"
        spellcheck={false}
        aria-label="Search in this file"
        placeholder="Search in this file"
        value={query}
        onInput={(e) => setQuery(e.currentTarget.value)}
      />
      <span class="rd-search__count" role="status" data-none={none && query.trim() !== '' ? 'true' : undefined}>
        {result.current}/{result.count}
      </span>
      <IconButton icon="chevron-down" label="Next match" size="sm" disabled={none} onClick={() => go(1)} />
      <IconButton icon="chevron-up" label="Previous match" size="sm" disabled={none} onClick={() => go(-1)} />
      <IconButton icon="x" label="Close search" size="sm" onClick={p.onClose} />
    </div>
  )
}
