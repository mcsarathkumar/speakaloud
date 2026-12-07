// The reader's home page: open a file (button or drag and drop) and the recently opened books.
import type { JSX } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { DEFAULT_SETTINGS } from '../shared/settings'
import { useSettings } from '../ui/hooks'
import { IconButton } from '../ui-kit/components'
import { applyTheme } from '../ui-kit/theme'
import { keepBook, listBooks, removeBook, type Book } from './book-store'
import { ACCEPT, readerFor, refusal } from '../formats/registry'

const bookUrl = (reader: string, id: string): string => `${chrome.runtime.getURL(reader)}?book=${id}`

const size = (bytes: number): string => (bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} KB` : `${(bytes / 1e6).toFixed(1)} MB`)

export function Library(): JSX.Element {
  const [settings] = useSettings()
  const theme = (settings ?? DEFAULT_SETTINGS).theme
  useEffect(() => applyTheme(document.documentElement, theme), [theme])
  const [books, setBooks] = useState<Book[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const refresh = (): void => void listBooks().then(setBooks, () => setProblem('The recent books could not be loaded.'))
  // Again when the page comes back (Back from a reader): the order may have changed.
  useEffect(() => {
    refresh()
    window.addEventListener('pageshow', refresh)
    return () => window.removeEventListener('pageshow', refresh)
  }, [])

  const open = async (file: File | undefined): Promise<void> => {
    if (!file) return
    const reader = readerFor(file.name)
    if (!reader) return setProblem(refusal(file.name) ?? `"${file.name}" is not a file the reader opens (${ACCEPT.replaceAll(',', ', ')}).`)
    setProblem(null)
    try {
      location.assign(bookUrl(reader, await keepBook(file)))
    } catch {
      setProblem(`"${file.name}" could not be opened. A very large file may not fit in the browser's storage, and a book kept as a folder cannot be dropped: use Open file.`)
    }
  }

  return (
    <main
      class="lib"
      data-over={over}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        void open(e.dataTransfer?.files[0])
      }}
    >
      <h1>Reader</h1>
      <div class="lib-open">
        <button type="button" class="lib-btn" onClick={() => picker.current?.click()}>Open file</button>
        <p>or drop one anywhere on this page ({ACCEPT.replaceAll(',', ', ')})</p>
        <input
          ref={picker}
          type="file"
          accept={ACCEPT}
          hidden
          onChange={(e) => {
            const input = e.currentTarget
            void open(input.files?.[0])
            input.value = '' // the same file again is a change too
          }}
        />
      </div>
      {problem && <p class="lib-problem" role="alert">{problem}</p>}
      <h2>Recent</h2>
      {books.length === 0 ? (
        <p class="lib-empty">Files you open here are listed for next time.</p>
      ) : (
        <ul class="lib-list">
          {books.map((b) => (
            <li key={b.id}>
              <a href={bookUrl(readerFor(b.name) ?? '', b.id)}>
                <span class="lib-list__name">{b.name}</span>
                <span class="lib-list__size">{size(b.size)}</span>
              </a>
              <IconButton icon="x" label={`Remove ${b.name}`} onClick={() => void removeBook(b.id).then(refresh)} />
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
