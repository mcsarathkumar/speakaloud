// The reader view's content: the title and the sentences of a read (or of what reading the page would read), grouped as
// the page groups them. One span per sentence; page text only ever becomes text nodes. Props-driven: reader-control.ts
// opens, follows and closes it.
import { Component, type JSX } from 'preact'
import { ScrollToListening } from '../../reader/ScrollToListening'
import type { ReaderDoc } from '../../text/extract'
import { Icon } from '../../ui-kit/icons'
import { byUser } from './by-user'

export interface WordSpan { from: number; to: number }
export type PickSentence = (doc: ReaderDoc, index: number, e: MouseEvent) => void

type Kind = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'li' | 'quote' | 'caption' | 'p'
interface Paragraph { kind: Kind; sentences: { index: number; text: string }[] }
/** Paragraphs shown in one element: a list, a quotation, or one paragraph on its own. */
interface Section { tag: 'ul' | 'ol' | 'blockquote' | null; of: Element | null; paragraphs: Paragraph[] }

function classify(block: Element): { kind: Kind; tag: Section['tag']; of: Element | null } {
  if (/^h[1-6]$/.test(block.localName)) return { kind: block.localName as Kind, tag: null, of: null }
  const item = block.closest('li')
  if (item) return { kind: 'li', tag: item.parentElement?.localName === 'ol' ? 'ol' : 'ul', of: item.parentElement }
  const quote = block.closest('blockquote')
  if (quote) return { kind: 'quote', tag: 'blockquote', of: quote }
  return { kind: block.localName === 'figcaption' ? 'caption' : 'p', tag: null, of: null }
}

const grouped = new WeakMap<ReaderDoc, Section[]>()

/** Computed once per document, so that unchanged paragraphs are recognised and not rendered again. */
function sectionsOf(doc: ReaderDoc): Section[] {
  const known = grouped.get(doc)
  if (known) return known
  const out: Section[] = []
  let paragraph: number | null = null
  doc.items.forEach((item, index) => {
    if (item.paragraph !== paragraph) {
      paragraph = item.paragraph
      const { kind, tag, of } = classify(doc.blocks[index]!)
      let section = out.at(-1)
      if (!tag || section?.tag !== tag || section.of !== of) out.push((section = { tag, of, paragraphs: [] }))
      section.paragraphs.push({ kind, sentences: [] })
    }
    out.at(-1)!.paragraphs.at(-1)!.sentences.push({ index, text: item.text })
  })
  grouped.set(doc, out)
  return out
}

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
  const titled = sections.some((s) => s.paragraphs.some((x) => x.kind === 'h1'))

  const paragraph = (x: Paragraph): JSX.Element => {
    const Tag = x.kind === 'li' ? 'li' : x.kind === 'quote' ? 'p' : x.kind === 'caption' ? 'p' : x.kind
    const mine = p.current !== null && x.sentences.some((s) => s.index === p.current)
    return (
      <Tag class={x.kind === 'caption' ? 'os-reader__caption' : undefined} dir="auto">
        <Sentences doc={p.doc!} paragraph={x} current={mine ? p.current : null} word={mine ? p.word : null} onPick={p.onPick} />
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
            {sections.map((section) => {
              const Wrap = section.tag
              const inside = section.paragraphs.map(paragraph)
              return Wrap ? <Wrap>{inside}</Wrap> : <>{inside}</>
            })}
          </article>
        </div>
      </div>
      <ScrollToListening
        visible={!!p.away} direction={p.away?.direction ?? 'down'} word={p.away?.word} onClick={byUser(p.onFollow)}
      />
    </>
  )
}
