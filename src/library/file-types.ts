// The kinds of file the reader opens, and the reader page of each. A new kind adds a row here.
export const READERS: Record<string, string> = { '.pdf': 'src/viewers/pdf/viewer.html', '.epub': 'src/viewers/book/viewer.html' }

/** What the file picker offers. */
export const ACCEPT = Object.keys(READERS).join(',')

/**
 * A book kept as a folder (Apple Books does) is handed over by Chrome's file picker as a zip, "Name.epub.zip": that is
 * the book "Name.epub".
 */
export const bookName = (name: string): string => name.replace(/(\.epub)\.zip$/i, '$1')

export function readerFor(name: string): string | null {
  return READERS[/\.[^.]+$/.exec(bookName(name))?.[0].toLowerCase() ?? ''] ?? null
}
