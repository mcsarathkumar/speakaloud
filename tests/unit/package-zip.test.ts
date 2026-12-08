// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../..')
const SCRIPT = path.join(ROOT, 'scripts/package.mjs')
const DIST = path.join(ROOT, 'dist')
const VERSION = (JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version: string }).version

let tmp: string | undefined
afterEach(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true })
  tmp = undefined
})

/** Minimal zip reader (central directory + stored/deflate entries): independent of the writer under test. */
function readZip(buf: Buffer): Map<string, Buffer> {
  let eocd = -1
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('no end of central directory')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const out = new Map<string, Buffer>()
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory entry')
    const method = buf.readUInt16LE(p + 10)
    const csize = buf.readUInt32LE(p + 20)
    const size = buf.readUInt32LE(p + 24)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const local = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error(`bad local header for ${name}`)
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const raw = buf.subarray(start, start + csize)
    const data = method === 0 ? Buffer.from(raw) : method === 8 ? inflateRawSync(raw) : null
    if (!data) throw new Error(`unsupported method ${method} for ${name}`)
    if (data.length !== size) throw new Error(`size mismatch for ${name}`)
    out.set(name, data)
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

function runPackage(args: string[]) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' })
}

function fixtureDist(): { dist: string; out: string } {
  tmp = mkdtempSync(path.join(tmpdir(), 'speakaloud-pkg-'))
  const dist = path.join(tmp, 'dist')
  mkdirSync(path.join(dist, 'src/popup'), { recursive: true })
  mkdirSync(path.join(dist, 'licenses'), { recursive: true })
  writeFileSync(path.join(dist, 'manifest.json'), '{"manifest_version":3}')
  writeFileSync(path.join(dist, 'src/popup/index.html'), '<p>' + 'popup '.repeat(500) + '</p>')
  writeFileSync(path.join(dist, 'src/popup/main.js.map'), '{}')
  writeFileSync(path.join(dist, '.DS_Store'), 'junk')
  writeFileSync(path.join(dist, 'src/.DS_Store'), 'junk')
  mkdirSync(path.join(dist, '.vite'))
  writeFileSync(path.join(dist, '.vite/manifest.json'), '{}')
  writeFileSync(path.join(dist, 'licenses/x-LICENSE.txt'), 'license')
  writeFileSync(path.join(dist, 'b.js'), 'b')
  writeFileSync(path.join(dist, 'a.js'), 'a')
  return { dist, out: path.join(tmp, 'release') }
}

describe('scripts/package.mjs', () => {
  it('zips a dist dir: sorted forward-slash paths, manifest at the root, no dotfiles (.DS_Store, .vite/) or source maps', () => {
    const { dist, out } = fixtureDist()
    const r = runPackage(['--dist', dist, '--out-dir', out])
    expect(r.status, r.stderr).toBe(0)
    const zipPath = path.join(out, `speakaloud-${VERSION}.zip`)
    expect(r.stdout).toContain(zipPath)
    const entries = readZip(readFileSync(zipPath))
    expect([...entries.keys()]).toEqual(['a.js', 'b.js', 'licenses/x-LICENSE.txt', 'manifest.json', 'src/popup/index.html'])
    expect(entries.get('manifest.json')!.toString()).toBe('{"manifest_version":3}')
    expect(entries.get('src/popup/index.html')!.toString()).toContain('popup popup')
  })

  it('writes a second zip for the Web Store, without the manifest key', () => {
    const { dist, out } = fixtureDist()
    writeFileSync(path.join(dist, 'manifest.json'), '{"manifest_version":3,"key":"abc"}')
    expect(runPackage(['--dist', dist, '--out-dir', out]).status).toBe(0)
    const manifestIn = (name: string) => JSON.parse(readZip(readFileSync(path.join(out, name))).get('manifest.json')!.toString()) as object
    expect(manifestIn(`speakaloud-${VERSION}.zip`)).toEqual({ manifest_version: 3, key: 'abc' })
    expect(manifestIn(`speakaloud-${VERSION}-store.zip`)).toEqual({ manifest_version: 3 })
  })

  it('is deterministic: two runs write identical bytes', () => {
    const { dist, out } = fixtureDist()
    expect(runPackage(['--dist', dist, '--out-dir', out]).status).toBe(0)
    const first = readFileSync(path.join(out, `speakaloud-${VERSION}.zip`))
    expect(runPackage(['--dist', dist, '--out-dir', out]).status).toBe(0)
    expect(readFileSync(path.join(out, `speakaloud-${VERSION}.zip`))).toEqual(first)
  })

  it('fails with a clear message when the dist dir has no manifest', () => {
    tmp = mkdtempSync(path.join(tmpdir(), 'speakaloud-pkg-'))
    const r = runPackage(['--dist', path.join(tmp, 'nothing'), '--out-dir', path.join(tmp, 'release')])
    expect(r.status).not.toBe(0)
    expect(r.stderr).toMatch(/manifest\.json.*npm run build/)
    expect(existsSync(path.join(tmp, 'release'))).toBe(false)
  })

  it.skipIf(spawnSync('unzip', ['-v']).status !== 0)('writes an archive the system unzip accepts', () => {
    const { dist, out } = fixtureDist()
    expect(runPackage(['--dist', dist, '--out-dir', out]).status).toBe(0)
    const t = spawnSync('unzip', ['-t', path.join(out, `speakaloud-${VERSION}.zip`)], { encoding: 'utf8' })
    expect(t.status, t.stdout + t.stderr).toBe(0)
    expect(t.stdout).toContain('No errors detected')
  })
})

// Packages the real build; skipped when dist/ has not been built (run `npm run build` first).
describe.skipIf(!existsSync(path.join(DIST, 'manifest.json')))('packaging the built dist/', () => {
  it('has the manifest and licenses at the root and no source maps or secrets', () => {
    tmp = mkdtempSync(path.join(tmpdir(), 'speakaloud-pkg-'))
    const r = runPackage(['--out-dir', tmp])
    expect(r.status, r.stderr).toBe(0)
    const entries = readZip(readFileSync(path.join(tmp, `speakaloud-${VERSION}.zip`)))
    const names = [...entries.keys()]
    expect(names).toContain('manifest.json')
    expect(names).toContain('THIRD_PARTY_NOTICES.txt')
    expect(names).toContain('licenses/pdfjs-dist-LICENSE.txt')
    expect(names).toContain('licenses/preact-LICENSE.txt')
    expect(names.filter((n) => n.endsWith('.map') || /(^|\/)\./.test(n) || n.includes('\\'))).toEqual([])
    expect(names.filter((n) => /(^|\/)\.env|\.pem$|\.key$|node_modules\//.test(n))).toEqual([])
    const manifest = JSON.parse(entries.get('manifest.json')!.toString()) as { version: string }
    expect(manifest.version).toBe(VERSION)
  })
})
