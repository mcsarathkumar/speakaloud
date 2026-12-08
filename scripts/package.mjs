#!/usr/bin/env node
// Zips the built extension (dist/) into release/speakaloud-<version>.zip, with no dependencies:
// a small zip writer over node:zlib. Deterministic (sorted paths, fixed timestamps), skips dotfiles (.DS_Store,
// .vite/) and source maps, forward-slash paths, manifest.json at the zip root. Run via `npm run package` (builds first).
// Options (used by the tests): --dist <dir> (default dist), --out-dir <dir> (default release).
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { deflateRawSync } from 'node:zlib'

const ROOT = path.resolve(import.meta.dirname, '..')

function arg(name, fallback) {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : fallback
}

const distDir = arg('--dist', path.join(ROOT, 'dist'))
const outDir = arg('--out-dir', path.join(ROOT, 'release'))

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

// Dotfiles/dirs (.DS_Store, Vite's .vite/ build manifest) and source maps are not part of the extension.
const excluded = (name) => name.startsWith('.') || name.endsWith('.map')

/** Relative forward-slash paths of every file under `dir`, sorted by code point. */
function listFiles(dir, prefix = '') {
  const out = []
  for (const name of readdirSync(dir)) {
    if (excluded(name)) continue
    const full = path.join(dir, name)
    const rel = prefix ? `${prefix}/${name}` : name
    if (statSync(full).isDirectory()) out.push(...listFiles(full, rel))
    else out.push(rel)
  }
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

// 1980-01-01 00:00, the zip epoch: a fixed timestamp keeps the archive byte-identical between runs.
const DOS_TIME = 0
const DOS_DATE = (0 << 9) | (1 << 5) | 1

function zip(files) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const { name, data } of files) {
    const nameBuf = Buffer.from(name, 'utf8')
    const deflated = deflateRawSync(data, { level: 9 })
    const stored = deflated.length >= data.length
    const body = stored ? data : deflated
    const crc = crc32(data)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version needed
    local.writeUInt16LE(0x0800, 6) // UTF-8 names
    local.writeUInt16LE(stored ? 0 : 8, 8)
    local.writeUInt16LE(DOS_TIME, 10)
    local.writeUInt16LE(DOS_DATE, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, nameBuf, body)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(0x0314, 4) // made by: Unix, spec 2.0
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(stored ? 0 : 8, 10)
    central.writeUInt16LE(DOS_TIME, 12)
    central.writeUInt16LE(DOS_DATE, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(((0o100644 << 16) >>> 0), 38) // regular file, rw-r--r--
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBuf)

    offset += 30 + nameBuf.length + body.length
  }
  const centralBuf = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralBuf.length, 12)
  end.writeUInt32LE(offset, 16)
  if (files.length > 0xffff || offset > 0xffffffff) throw new Error('archive too large for a non-zip64 writer')
  return Buffer.concat([...locals, centralBuf, end])
}

/** `files` with the manifest's "key" removed, or null when it has none. */
function withoutKey(files) {
  const manifest = JSON.parse(files.find((f) => f.name === 'manifest.json').data.toString('utf8'))
  if (manifest.key === undefined) return null
  delete manifest.key
  const data = Buffer.from(JSON.stringify(manifest, null, 2))
  return files.map((f) => (f.name === 'manifest.json' ? { name: f.name, data } : f))
}

function write(zipPath, archive, count) {
  writeFileSync(zipPath, archive)
  console.log(`${zipPath} (${count} files, ${(archive.length / 1024).toFixed(1)} KiB)`)
}

function main() {
  if (!existsSync(path.join(distDir, 'manifest.json'))) {
    console.error(`package: no manifest.json in ${distDir}; run \`npm run build\` first (or use \`npm run package\`).`)
    process.exit(1)
  }
  const { version } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  const files = listFiles(distDir).map((name) => ({ name, data: readFileSync(path.join(distDir, ...name.split('/'))) }))
  const archive = zip(files)
  mkdirSync(outDir, { recursive: true })
  write(path.join(outDir, `speakaloud-${version}.zip`), archive, files.length)
  // The Web Store holds the key itself and may refuse a package that carries one.
  const storeFiles = withoutKey(files)
  if (storeFiles) write(path.join(outDir, `speakaloud-${version}-store.zip`), zip(storeFiles), storeFiles.length)
}

main()
