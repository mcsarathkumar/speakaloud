// Reads a zip (an EPUB is one) with the browser's own deflate: the central directory, then an entry on demand.
// No zip64 (nothing that large fits the library's storage).

export interface Zip {
  has(name: string): boolean
  read(name: string): Promise<Uint8Array>
  /** The entry as UTF-8 text. */
  text(name: string): Promise<string>
}

/** The largest entry unpacked (a guard against a zip bomb). */
const MAX_ENTRY = 100e6

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new DecompressionStream('deflate-raw')
  const writer = stream.writable.getWriter()
  // Failures surface on the readable side.
  void writer.write(data as Uint8Array<ArrayBuffer>).catch(() => {})
  void writer.close().catch(() => {})
  return new Uint8Array(await new Response(stream.readable).arrayBuffer())
}

export function openZip(bytes: Uint8Array): Zip {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (at: number) => view.getUint16(at, true)
  const u32 = (at: number) => view.getUint32(at, true)
  // The end record is last, followed only by a comment of at most 65535 bytes.
  let end = bytes.length - 22
  while (end >= 0 && end > bytes.length - 22 - 65536 && u32(end) !== 0x06054b50) end--
  if (end < 0 || u32(end) !== 0x06054b50) throw new Error('Not a zip file')
  const entries = new Map<string, { method: number; packed: number; size: number; at: number }>()
  const decoder = new TextDecoder()
  let at = u32(end + 16)
  for (let i = 0, count = u16(end + 10); i < count; i++) {
    if (u32(at) !== 0x02014b50) throw new Error('Damaged zip file')
    const nameLength = u16(at + 28)
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength))
    entries.set(name, { method: u16(at + 10), packed: u32(at + 20), size: u32(at + 24), at: u32(at + 42) })
    at += 46 + nameLength + u16(at + 30) + u16(at + 32)
  }
  // A book that was a folder may be zipped with that folder's name around everything.
  if (!entries.has('META-INF/container.xml')) {
    const inner = [...entries.keys()].find((name) => name.endsWith('/META-INF/container.xml') && !name.startsWith('__MACOSX/'))
    const folder = inner?.slice(0, -'META-INF/container.xml'.length)
    if (folder) for (const [name, entry] of [...entries]) if (name.startsWith(folder)) entries.set(name.slice(folder.length), entry)
  }
  const read = async (name: string): Promise<Uint8Array> => {
    const e = entries.get(name)
    if (!e) throw new Error(`Missing from the file: ${name}`)
    if (e.size > MAX_ENTRY) throw new Error(`Too large: ${name}`)
    const start = e.at + 30 + u16(e.at + 26) + u16(e.at + 28)
    const data = bytes.subarray(start, start + e.packed)
    if (e.method === 0) return data
    if (e.method !== 8) throw new Error(`Unsupported compression: ${name}`)
    return inflate(data)
  }
  return { has: (name) => entries.has(name), read, text: async (name) => decoder.decode(await read(name)) }
}
