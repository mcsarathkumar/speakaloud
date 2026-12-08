// A small Word 97 file (.doc) built in code: a compound file holding the document stream (in ordinary sectors) and the
// table stream (in the small-stream area).

const END = 0xfffffffe
const SECTOR = 512
const TEXT_AT = 2048

export interface DocOptions {
  /** The text, in pieces; a piece is stored one byte a character unless it needs two. */
  pieces?: string[]
  /** How many characters are the body (the rest are notes, headers…). */
  body?: number
  encrypted?: boolean
  version?: number
  /** What the two streams are called. */
  names?: [string, string]
}

const PIECES = [
  'First paragraph.\r',
  'Un café — “quoted”.\r',
  'Привет.\r',
  'See \x13 HYPERLINK "https://evil.example/" \x14the web\x15 now.\x0bNext line.\r',
  '\x13 TOC \\o \x14Contents page 7\r\x15',
  'Cell A\x07Cell B\x07\x07Cell C\x07\x07',
  'Last\x02\x01 words\x1e here.\r',
  'A footnote after the body.\r',
]

function streams({ pieces = PIECES, body, encrypted, version = 193 }: DocOptions): { document: Buffer; table: Buffer } {
  const document = Buffer.alloc(4096)
  const cps = [0]
  const places: number[] = []
  let at = TEXT_AT
  for (const piece of pieces) {
    // “ ” and — fit one byte in Windows-1252.
    const bytes = Buffer.from(piece.replace(/“/g, '\x93').replace(/”/g, '\x94').replace(/—/g, '\x97'), 'latin1')
    // oxlint-disable-next-line no-control-regex -- anything outside one byte
    const wide = /[^\x00-\xff“”—]/.test(piece)
    const stored = wide ? Buffer.from(piece, 'utf16le') : bytes
    stored.copy(document, at)
    places.push(wide ? at : ((at * 2) | 0x40000000) >>> 0)
    at += stored.length
    cps.push(cps.at(-1)! + piece.length)
  }
  const plc = Buffer.alloc(cps.length * 4 + places.length * 8)
  cps.forEach((cp, i) => plc.writeUInt32LE(cp, i * 4))
  places.forEach((fc, i) => plc.writeUInt32LE(fc, cps.length * 4 + i * 8 + 2))
  const table = Buffer.concat([Buffer.from([0x02, 0, 0, 0, 0]), plc])
  table.writeUInt32LE(plc.length, 1)

  document.writeUInt16LE(0xa5ec, 0)
  document.writeUInt16LE(version, 2)
  document.writeUInt16LE(0x0200 | (encrypted ? 0x0100 : 0), 0x0a)
  document.writeUInt32LE(body ?? cps.at(-1)! - pieces.at(-1)!.length, 0x4c)
  document.writeUInt32LE(0, 0x1a2)
  document.writeUInt32LE(table.length, 0x1a6)
  return { document, table }
}

function entry(name: string, type: number, start: number, size: number, right = -1, child = -1): Buffer {
  const e = Buffer.alloc(128)
  e.write(name, 'utf16le')
  e.writeUInt16LE((name.length + 1) * 2, 64)
  e.writeUInt8(type, 66)
  e.writeInt32LE(-1, 68)
  e.writeInt32LE(right, 72)
  e.writeInt32LE(child, 76)
  e.writeUInt32LE(start, 116)
  e.writeUInt32LE(size, 120)
  return e
}

const sector = (numbers: number[]): Buffer => {
  const out = Buffer.alloc(SECTOR, 0xff)
  numbers.forEach((n, i) => out.writeUInt32LE(n >>> 0, i * 4))
  return out
}

export function doc(options: DocOptions = {}): Buffer {
  const { document, table } = streams(options)
  const header = Buffer.alloc(SECTOR)
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header)
  header.writeUInt16LE(9, 0x1e)
  header.writeUInt16LE(6, 0x20)
  header.writeUInt32LE(1, 0x2c) // one FAT sector
  header.writeUInt32LE(1, 0x30) // the directory
  header.writeUInt32LE(4096, 0x38)
  header.writeUInt32LE(2, 0x3c) // the small-stream FAT
  header.writeUInt32LE(1, 0x40)
  header.writeUInt32LE(END, 0x44)
  header.fill(0xff, 0x4c)
  header.writeUInt32LE(0, 0x4c)

  // Sectors: 0 FAT, 1 directory, 2 small-stream FAT, 3 small streams, 4 to 11 the document.
  const fat = sector([0xfffffffd, END, END, END, 5, 6, 7, 8, 9, 10, 11, END])
  const directory = Buffer.concat([
    entry('Root Entry', 5, 3, SECTOR, -1, 1),
    entry(options.names?.[0] ?? 'WordDocument', 2, 4, document.length, 2),
    entry(options.names?.[1] ?? '1Table', 2, 0, table.length),
    Buffer.alloc(128),
  ])
  const minis = Math.ceil(table.length / 64)
  const miniFat = sector(Array.from({ length: minis }, (_, i) => (i === minis - 1 ? END : i + 1)))
  const miniStream = Buffer.alloc(SECTOR)
  table.copy(miniStream)
  return Buffer.concat([header, fat, directory, miniFat, miniStream, document])
}

/** What Office makes of a .docx or .pptx with a password: the encrypted zip, wrapped in a compound file. */
export const lockedOffice = (): Buffer => doc({ names: ['EncryptionInfo', 'EncryptedPackage'] })
