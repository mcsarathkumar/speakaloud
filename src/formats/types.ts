// What every flowing-text format (EPUB and the others) gives the book viewer. Adding a format: a folder with its
// `load`, a row in registry.ts and in src/viewers/book/loaders.ts, and a test.

export interface TocEntry {
  label: string
  /** Index into `sections`. */
  section: number
  /** The `data-anchor` of an element in that section, or null for its start. */
  anchor: string | null
  depth: number
}

export interface BookSection {
  /**
   * Fills `into`, an empty element already in the page. A document is untrusted: build elements, never assign HTML
   * strings (safe-html.ts renders HTML).
   */
  render(into: HTMLElement): void | Promise<void>
}

export interface BookDocument {
  /** The document's own title; without one the file name is shown. */
  title?: string
  sections: BookSection[]
  toc: TocEntry[]
}

/** Rejects with a message for the reader when the file cannot be read. */
export type LoadBook = (bytes: Uint8Array) => Promise<BookDocument>
