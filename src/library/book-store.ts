// Copies of the files opened from the reader's home page, in the extension's own IndexedDB, so a recent book opens
// again without choosing the file (the reader cannot go back to a picked file's path). Nothing leaves the browser.

export interface Book {
  /** SHA-256 of the file's bytes: the same file is one book. */
  id: string
  name: string
  size: number
  openedAt: number
  data: Blob
}

/** The most books kept; opening another forgets the least recently opened. */
import { bookName } from '../formats/registry'

export const KEPT_BOOKS = 10

export function toForget(books: readonly Pick<Book, 'id' | 'openedAt'>[]): string[] {
  return [...books].sort((a, b) => b.openedAt - a.openedAt).slice(KEPT_BOOKS).map((b) => b.id)
}

const STORE = 'books'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('library', 1)
    req.onupgradeneeded = () => void req.result.createObjectStore(STORE, { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/** Runs one request in its own transaction and resolves when the transaction is done. */
async function run<T>(mode: IDBTransactionMode, use: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = use(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req.result)
      tx.onerror = tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

/** The kept books, the most recently opened first. */
export async function listBooks(): Promise<Book[]> {
  const books = await run<Book[]>('readonly', (s) => s.getAll() as IDBRequest<Book[]>)
  return books.sort((a, b) => b.openedAt - a.openedAt)
}

export const removeBook = (id: string): Promise<unknown> => run('readwrite', (s) => s.delete(id))

/** Keeps `file` (or notes that it was opened again) and returns its id. */
export async function keepBook(file: File): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  const id = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
  await run('readwrite', (s) => s.put({ id, name: bookName(file.name), size: file.size, openedAt: Date.now(), data: file } satisfies Book))
  for (const old of toForget(await listBooks())) await removeBook(old)
  return id
}

/** The book `id`, now the most recently opened; null when it is not kept (removed, or pushed out by newer ones). */
export async function openBook(id: string): Promise<Book | null> {
  const book = await run<Book | undefined>('readonly', (s) => s.get(id) as IDBRequest<Book | undefined>)
  if (!book) return null
  await run('readwrite', (s) => s.put({ ...book, openedAt: Date.now() }))
  return book
}
