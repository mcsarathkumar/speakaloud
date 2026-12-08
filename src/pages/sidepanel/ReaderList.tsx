// The side panel's reader view: every sentence of the current document, grouped by paragraph, the one being read
// marked. Props-driven: no chrome.* here.
//
// Large documents (thousands of sentences): a plain nested list, each paragraph memoised so moving the mark only
// re-renders the two paragraphs involved, and `content-visibility: auto` (in sidepanel.css) so Chrome skips layout and
// paint of off-screen paragraphs. No windowing: the full text stays in the DOM, searchable with Ctrl+F.
import { memo } from 'preact/compat'
import { useEffect, useMemo, useRef } from 'preact/hooks'
import type { PlaybackCommand } from '../../shared/messages'
import type { PlaybackState, SentenceItem } from '../../shared/types'

export interface ReaderListProps {
  items: SentenceItem[]
  /** Index (into items) of the sentence being read, or null. */
  current: number | null
  /** Keep the current sentence scrolled into view (the followScroll setting). */
  follow: boolean
  onSelect(index: number): void
}

/**
 * cmd/jump only while a read is loaded (active, or an error mid-read: jumping is then a retry from that sentence).
 * While idle the worker would create an offscreen document for nothing.
 */
export function jumpCommand(state: PlaybackState, index: number): PlaybackCommand | null {
  const s = state.status
  const loaded = s === 'loading' || s === 'playing' || s === 'paused' || (s === 'error' && state.total > 0)
  return loaded ? { type: 'cmd/jump', index } : null
}

interface Group { start: number; items: SentenceItem[] }

function group(items: SentenceItem[]): Group[] {
  const out: Group[] = []
  items.forEach((it, i) => {
    const last = out[out.length - 1]
    if (last && last.items[0]!.paragraph === it.paragraph) last.items.push(it)
    else out.push({ start: i, items: [it] })
  })
  return out
}

interface ParagraphProps {
  group: Group
  /** Index of the current sentence if it is in this paragraph, else -1 (so other paragraphs skip re-rendering). */
  current: number
  onSelect(index: number): void
}

const Paragraph = memo(function Paragraph({ group: g, current, onSelect }: ParagraphProps) {
  return (
    <li class="reader-paragraph">
      <ol class="reader-sentences">
        {g.items.map((it, k) => {
          const index = g.start + k
          const isCurrent = index === current
          return (
            <li key={index}>
              <button
                type="button"
                class={isCurrent ? 'sentence current' : 'sentence'}
                data-index={index}
                aria-current={isCurrent ? 'true' : undefined}
                onClick={() => onSelect(index)}
              >
                {it.text}
              </button>
            </li>
          )
        })}
      </ol>
    </li>
  )
})

export function ReaderList({ items, current, follow, onSelect }: ReaderListProps) {
  const groups = useMemo(() => group(items), [items])
  const listRef = useRef<HTMLOListElement>(null)
  const select = useRef(onSelect)
  select.current = onSelect
  const stableSelect = useMemo(() => (i: number) => select.current(i), [])

  useEffect(() => {
    if (!follow || current === null) return
    const el = listRef.current?.querySelector(`[data-index="${current}"]`)
    el?.scrollIntoView?.({ block: 'nearest' })
  }, [current, follow, items])

  return (
    <ol class="reader" aria-label="Sentences" ref={listRef}>
      {groups.map((g) => {
        const inside = current !== null && current >= g.start && current < g.start + g.items.length
        return <Paragraph key={g.start} group={g} current={inside ? current : -1} onSelect={stableSelect} />
      })}
    </ol>
  )
}
