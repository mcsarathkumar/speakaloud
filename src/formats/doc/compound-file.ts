// The container of old Office files (OLE2 "compound file"): a small file system of sectors, where a table says which
// sector follows which. Only what is needed to take out a named stream at the top level.

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
/** Sector numbers from here up mark the end of a chain or an unused sector. */
const LAST_SECTOR = 0xfffffffa
const NONE = 0xffffffff

export interface CompoundFile {
  /** The stream called `name`, or null when the file has none. */
  stream(name: string): Uint8Array | null
}

const view = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

const numbers = (bytes: Uint8Array): number[] => {
  const data = view(bytes)
  return Array.from({ length: bytes.length >> 2 }, (_, i) => data.getUint32(i * 4, true))
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** The sectors from `start`, following `table`; a chain that goes round in circles is a broken file. */
function chain(table: number[], start: number, sector: (n: number) => Uint8Array): Uint8Array {
  const parts: Uint8Array[] = []
  for (let n = start; n < LAST_SECTOR; n = table[n] ?? NONE) {
    if (parts.length > table.length) throw new RangeError('The file is damaged.')
    parts.push(sector(n))
  }
  return join(parts)
}

interface Entry { name: string; left: number; right: number; child: number; start: number; size: number }

function entries(directory: Uint8Array): Entry[] {
  const data = view(directory)
  return Array.from({ length: directory.length >> 7 }, (_, i) => {
    const at = i * 128
    const length = Math.min(data.getUint16(at + 64, true), 64)
    return {
      name: new TextDecoder('utf-16le').decode(directory.subarray(at, at + Math.max(length - 2, 0))),
      left: data.getUint32(at + 68, true),
      right: data.getUint32(at + 72, true),
      child: data.getUint32(at + 76, true),
      start: data.getUint32(at + 116, true),
      size: data.getUint32(at + 120, true),
    }
  })
}

/** The entries directly inside the root (embedded objects have folders of their own, with the same stream names). */
function topLevel(all: Entry[]): Map<string, Entry> {
  const out = new Map<string, Entry>()
  const waiting = [all[0]?.child ?? NONE]
  const seen = new Set<number>()
  while (waiting.length) {
    const id = waiting.pop()!
    const entry = all[id]
    if (!entry || seen.has(id)) continue
    seen.add(id)
    out.set(entry.name, entry)
    waiting.push(entry.left, entry.right)
  }
  return out
}

export function openCompoundFile(bytes: Uint8Array): CompoundFile | null {
  if (bytes.length < 512 || !SIGNATURE.every((b, i) => bytes[i] === b)) return null
  const header = view(bytes)
  const size = 1 << header.getUint16(0x1e, true)
  const sector = (n: number): Uint8Array => {
    const at = (n + 1) * size
    if (at >= bytes.length) throw new RangeError('The file is cut short.')
    return bytes.subarray(at, at + size)
  }

  // Which sectors hold the sector table: 109 are listed in the header, big files list more in further sectors.
  const places = numbers(bytes.subarray(0x4c, 512))
  for (let n = header.getUint32(0x44, true), seen = 0; n < LAST_SECTOR && seen < bytes.length / size; seen++) {
    const more = numbers(sector(n))
    n = more.pop()!
    places.push(...more)
  }
  const table = places.slice(0, header.getUint32(0x2c, true)).flatMap((n) => numbers(sector(n)))

  const all = entries(chain(table, header.getUint32(0x30, true), sector))
  const streams = topLevel(all)
  // Streams under the cutoff share the root's stream, in 64 byte sectors with a table of their own.
  const cutoff = header.getUint32(0x38, true)
  const small = numbers(chain(table, header.getUint32(0x3c, true), sector))
  const smallStream = chain(table, all[0]?.start ?? NONE, sector)
  const smallSector = (n: number): Uint8Array => smallStream.subarray(n * 64, n * 64 + 64)

  return {
    stream(name) {
      const entry = streams.get(name)
      if (!entry) return null
      const data = entry.size < cutoff ? chain(small, entry.start, smallSector) : chain(table, entry.start, sector)
      if (data.length < entry.size) throw new RangeError('The file is cut short.')
      return data.subarray(0, entry.size)
    },
  }
}
