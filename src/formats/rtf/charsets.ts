// The code page of the text: one for the file (\ansicpg), and one per font that uses another alphabet (\fcharset).

/** Windows code page number -> TextDecoder label. */
export function codePage(page: number): string {
  if (page >= 1250 && page <= 1258) return `windows-${page}`
  const others: Record<number, string> = { 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 65001: 'utf-8' }
  return others[page] ?? 'windows-1252'
}

const CHARSET_PAGES: Record<number, number> = {
  128: 932, 129: 949, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258, 177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250,
}

/** A font's \fcharset -> label; undefined for the ones that follow the file's code page. */
export function fontEncoding(charset: number): string | undefined {
  const page = CHARSET_PAGES[charset]
  return page === undefined ? undefined : codePage(page)
}
