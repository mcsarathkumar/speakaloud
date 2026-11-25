// Tiny on-disk cache for synthesized speech: <key>.wav + <key>.json metadata.
import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'

export function cacheKey(model, voice, input) {
  return createHash('sha256').update(`${model}\n${voice}\n${input}`).digest('hex')
}

export class SpeechCache {
  constructor(dir, maxMb = 512) {
    this.dir = path.resolve(dir)
    this.maxBytes = Math.floor(maxMb * 1024 * 1024)
  }

  /** Creates the directory (recursive, private: 0700); throws if the path exists but is not a directory. */
  async init() {
    try {
      const s = await stat(this.dir)
      if (!s.isDirectory()) throw new Error(`cache path is not a directory: ${this.dir}`)
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
      await mkdir(this.dir, { recursive: true, mode: 0o700 })
    }
  }

  wavPath(key) {
    return path.join(this.dir, `${key}.wav`)
  }

  /** Returns `{ file, contentType, bytes }` for a complete entry, else null. */
  async lookup(key) {
    try {
      const meta = JSON.parse(await readFile(path.join(this.dir, `${key}.json`), 'utf8'))
      const s = await stat(this.wavPath(key))
      if (s.size !== meta.bytes || typeof meta.contentType !== 'string') return null
      const now = new Date()
      utimes(this.wavPath(key), now, now).catch(() => {}) // keep recently used entries
      return { file: this.wavPath(key), contentType: meta.contentType, bytes: meta.bytes }
    } catch {
      return null
    }
  }

  /** Starts a write to a unique temp file. Nothing is visible until commit(). */
  beginWrite(key, contentType) {
    const tmp = path.join(this.dir, `${key}.tmp-${randomBytes(6).toString('hex')}`)
    const out = createWriteStream(tmp, { mode: 0o600 }) // cached audio is what the user listened to: owner only
    let bytes = 0
    let failed = false
    out.on('error', () => { failed = true })
    return {
      write: (chunk) => {
        bytes += chunk.length
        if (!failed) out.write(chunk)
      },
      /** Finalize: pass expected length when known. Resolves true if the entry was stored. */
      commit: async (expectedBytes) => {
        await new Promise((r) => out.end(r))
        if (failed || (expectedBytes != null && expectedBytes !== bytes)) {
          await rm(tmp, { force: true })
          return false
        }
        try {
          if (!(await this.makeRoom(bytes))) {
            await rm(tmp, { force: true })
            return false
          }
          const meta = { contentType, bytes, createdAt: new Date().toISOString() }
          await rename(tmp, this.wavPath(key))
          await writeFile(path.join(this.dir, `${key}.json`), JSON.stringify(meta), { mode: 0o600 })
          return true
        } catch {
          await rm(tmp, { force: true })
          return false
        }
      },
      abort: async () => {
        out.destroy()
        await rm(tmp, { force: true })
      },
    }
  }

  /** Evicts the oldest entries (by mtime) so that `incoming` more bytes fit under the cap. */
  async makeRoom(incoming) {
    if (incoming > this.maxBytes) return false
    const entries = []
    let total = 0
    for (const name of await readdir(this.dir)) {
      if (!name.endsWith('.wav')) continue
      const key = name.slice(0, -4)
      try {
        const s = await stat(path.join(this.dir, name))
        const m = await stat(path.join(this.dir, `${key}.json`)).catch(() => null)
        const size = s.size + (m ? m.size : 0)
        entries.push({ key, size, mtime: s.mtimeMs })
        total += size
      } catch { /* raced with another delete */ }
    }
    entries.sort((a, b) => a.mtime - b.mtime)
    while (total + incoming > this.maxBytes && entries.length) {
      const e = entries.shift()
      await rm(path.join(this.dir, `${e.key}.json`), { force: true })
      await rm(this.wavPath(e.key), { force: true })
      total -= e.size
    }
    return true
  }
}
