// The reader view's content: the title and the sentences of a read (or of what reading the page would read), grouped as
// the page groups them (reader-sections.ts). One span per sentence; page text only ever becomes text nodes. Props-driven: reader-control.ts
// opens, follows and closes it.
import { Component, type JSX } from 'preact'
import { ScrollToListening } from '../../highlight/ScrollToListening'
import type { ReaderDoc } from '../../text/extract'
import { Icon } from '../../ui/kit/icons'
import { byUser } from '../by-user'
import { sectionsOf, type Paragraph, type Section } from './reader-sections'

export interface WordSpan { from: number; to: number }
export type PickSentence = (doc: ReaderDoc, index: number, e: MouseEvent) => void

interface SentencesProps {
  doc: ReaderDoc
  paragraph: Paragraph
  /** The sentence being read, when it is one of this paragraph's. */
  current: number | null
  word: WordSpan | null
  onPick: PickSentence
}

/** A paragraph's sentences. Rendered again only when its own marking changes: the word moves several times a second. */
class Sentences extends Component<SentencesProps> {
  override shouldComponentUpdate(next: SentencesProps): boolean {
    const p = this.props
    return next.paragraph !== p.paragraph || next.current !== p.current || next.word !== p.word || next.doc !== p.doc
  }

  render({ doc, paragraph, current, word, onPick }: SentencesProps): JSX.Element {
    return (
      <>
        {paragraph.sentences.map(({ index, text }, i) => (
          <>
            {i > 0 && ' '}
            <span class="os-reader__sentence" data-current={index === current ? '' : undefined} onClick={(e) => onPick(doc, index, e)}>
              {index === current && word ? (
                <>
                  {text.slice(0, word.from)}
                  <span class="os-reader__word">{text.slice(word.from, word.to)}</span>
                  {text.slice(word.to)}
                </>
              ) : text}
            </span>
          </>
        ))}
      </>
    )
  }
}

export interface ReaderViewProps {
  /** Null: nothing to read on this page. */
  doc: ReaderDoc | null
  lang: string
  current: number | null
  word: WordSpan | null
  /** A click on a sentence would read it. */
  clickable: boolean
  /** The user scrolled away from the sentence being read, which is `direction` from here; null while following. */
  away: { direction: 'up' | 'down'; word?: string } | null
  onPick: PickSentence
  onFollow(): void
  onClose(): void
}

export function ReaderView(p: ReaderViewProps): JSX.Element {
  const sections = p.doc ? sectionsOf(p.doc) : []
  const titled = !!p.doc?.blocks.some((b) => b.localName === 'h1')

  /** `bare`: the paragraph is all of its list item's text, which needs no element of its own. */
  const paragraph = (x: Paragraph, bare: boolean): JSX.Element => {
    const mine = p.current !== null && x.sentences.some((s) => s.index === p.current)
    const sentences = (
      <Sentences doc={p.doc!} paragraph={x} current={mine ? p.current : null} word={mine ? p.word : null} onPick={p.onPick} />
    )
    if (bare) return sentences
    const Tag = x.kind === 'caption' ? 'p' : x.kind
    return <Tag class={x.kind === 'caption' ? 'os-reader__caption' : undefined} dir="auto">{sentences}</Tag>
  }

  const section = (s: Section, bare = false): JSX.Element => {
    if (!('tag' in s)) return paragraph(s, bare)
    const Tag = s.tag
    const single = Tag === 'li' && s.children.filter((c) => !('tag' in c)).length === 1
    return (
      <Tag value={s.value} dir={Tag === 'li' ? 'auto' : undefined}>
        {s.children.map((c) => section(c, single && !('tag' in c) && c.kind === 'p'))}
      </Tag>
    )
  }

  return (
    <>
      <div class="os-reader" role="dialog" aria-modal="true" aria-label="Reader view" tabIndex={-1} data-clickable={p.clickable}>
        <div class="os-reader__page">
          <div class="os-reader__top">
            <button type="button" class="os-reader__close" aria-label="Close reader view" onClick={byUser(p.onClose)}>
              <Icon name="x" size={16} />
              <span>Close reader view</span>
            </button>
          </div>
          <article class="os-reader__article" lang={p.lang || undefined}>
            {p.doc && !titled && <h1 dir="auto">{p.doc.title}</h1>}
            {!p.doc && <p class="os-reader__empty">Nothing to read on this page.</p>}
            {sections.map((s) => section(s))}
          </article>
        </div>
      </div>
      <ScrollToListening
        visible={!!p.away} direction={p.away?.direction ?? 'down'} word={p.away?.word} onClick={byUser(p.onFollow)}
      />
    </>
  )
}
