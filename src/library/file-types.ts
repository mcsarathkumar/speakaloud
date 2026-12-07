// The kinds of file the reader opens, and the reader page of each. A new kind adds a row here.
export const READERS: Record<string, string> = { '.pdf': 'src/pdf/viewer.html', '.epub': 'src/epub/viewer.html' }

/** What the file picker offers. */
export const ACCEPT = Object.keys(READERS).join(',')

export function readerFor(name: string): string | null {
  return READERS[/\.[^.]+$/.exec(name)?.[0].toLowerCase() ?? ''] ?? null
}
