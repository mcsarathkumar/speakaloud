// The "say X as Y" list: add a row, remove one. Adding a word already listed replaces it.
import type { JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import {
  loadPronunciations, MAX_PRONUNCIATIONS, MAX_WORD, onPronunciationsChanged, savePronunciations, type Pronunciation,
} from '../../shared/pronunciations'

export function Pronunciations(): JSX.Element {
  const [list, setList] = useState<Pronunciation[]>([])
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const off = onPronunciationsChanged(setList)
    void loadPronunciations().then(setList)
    return off
  }, [])

  const save = (next: Pronunciation[]): Promise<boolean> =>
    savePronunciations(next).then(
      () => (setFailed(false), true),
      () => (setFailed(true), false),
    )
  const isNew = !list.some((p) => p.from.toLowerCase() === from.trim().toLowerCase())
  const full = list.length >= MAX_PRONUNCIATIONS && isNew
  const add = async (e: Event): Promise<void> => {
    e.preventDefault()
    if (!from.trim() || !to.trim() || full) return
    if (await save([...list, { from, to }])) {
      setFrom('')
      setTo('')
    }
  }

  return (
    <section aria-labelledby="say-h">
      <h2 id="say-h">Pronunciation</h2>
      <p class="say-note">Change how a word or phrase is spoken. The text on screen stays as it is.</p>
      {list.length > 0 && (
        <ul class="say-list">
          {list.map((p) => (
            <li key={p.from}>
              <span>{p.from}</span>
              <span class="say-list__as">is said as</span>
              <span>{p.to}</span>
              <button type="button" class="os-btn" aria-label={`Remove ${p.from}`} onClick={() => void save(list.filter((x) => x !== p))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <form class="row" onSubmit={(e) => void add(e)}>
        <input class="os-field" aria-label="Word" placeholder="Word, e.g. SQL" maxLength={MAX_WORD} value={from}
          onInput={(e) => setFrom(e.currentTarget.value)} />
        <input class="os-field" aria-label="Say it as" placeholder="Say it as, e.g. sequel" maxLength={MAX_WORD} value={to}
          onInput={(e) => setTo(e.currentTarget.value)} />
        <button type="submit" class="os-btn os-btn--primary" disabled={!from.trim() || !to.trim() || full}>Add</button>
      </form>
      {full && <p class="field-error" role="status">The list is full ({MAX_PRONUNCIATIONS} words).</p>}
      {failed && <p class="field-error" role="alert">Not saved: the list is too large to store.</p>}
    </section>
  )
}
