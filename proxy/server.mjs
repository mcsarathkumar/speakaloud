#!/usr/bin/env node
// Optional local proxy: forwards a tiny allow-list of Ollama routes without an Origin
// header (so Ollama's OLLAMA_ORIGINS check never fires) and adds CORS for the extension.
import http from 'node:http'
import https from 'node:https'
import { createReadStream, realpathSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { SpeechCache, cacheKey } from './cache.mjs'

const MAX_BODY = 1024 * 1024
const EXT_ID = /^[a-p]{32}$/
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])
const HOST_HEADER = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i
const ROUTES = { '/api/tags': 'GET', '/api/show': 'POST', '/v1/audio/speech': 'POST' }
const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection',
  'te', 'trailer', 'trailers', 'transfer-encoding', 'upgrade',
])
const STRIP_UP = new Set(['origin', 'referer', 'cookie', 'host', 'content-length'])

const json = (res, status, obj) => {
  const b = Buffer.from(JSON.stringify(obj))
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': b.length })
  res.end(b)
}
const empty = (res, status) => {
  res.writeHead(status, { 'Content-Length': 0 })
  res.end()
}

function speechKey(body) {
  let j
  try {
    j = JSON.parse(body.toString('utf8'))
  } catch {
    return null
  }
  if (j === null || typeof j !== 'object' || Array.isArray(j)) return null
  if (Object.keys(j).sort().join(',') !== 'input,model,voice') return null
  if (![j.model, j.voice, j.input].every((v) => typeof v === 'string')) return null
  if (j.model.includes('\n') || j.voice.includes('\n')) return null
  return cacheKey(j.model, j.voice, j.input)
}

export function createProxy(options = {}) {
  const {
    port = 11435,
    host = '127.0.0.1',
    upstream = 'http://127.0.0.1:11434',
    allowExtensions = [],
    allowAnyExtension = false,
    exposed = false,
    cacheDir,
    cacheMaxMb = 512,
    timeoutMs = 120_000,
    quiet = false,
  } = options
  for (const id of allowExtensions) {
    if (!EXT_ID.test(id)) throw new Error(`invalid extension id "${id}" (expected 32 characters a-p)`)
  }
  if (!allowAnyExtension && allowExtensions.length === 0) {
    throw new Error('--allow-extension <id> is required (or pass --allow-any-extension)')
  }
  if (!LOOPBACK_HOSTS.has(host) && !exposed) {
    throw new Error(`--host ${host} is not loopback; pass --i-know-this-is-exposed to allow it`)
  }
  const up = new URL(upstream)
  const basePath = up.pathname.replace(/\/+$/, '')
  const transport = up.protocol === 'https:' ? https : http
  const agent = new transport.Agent({ keepAlive: true })
  const allowedOrigins = new Set(allowExtensions.map((id) => `chrome-extension://${id}`))
  const cache = cacheDir ? new SpeechCache(cacheDir, cacheMaxMb) : null

  const originAllowed = (o) =>
    allowedOrigins.has(o) || (allowAnyExtension && /^chrome-extension:\/\/[^/\s]+$/.test(o))

  const server = http.createServer((req, res) => {
    const t0 = Date.now()
    const pathname = (req.url || '/').split('?')[0]
    let cacheState = ''
    let originState = ''
    res.on('close', () => {
      if (quiet) return
      const safe = pathname.replace(/[^\x21-\x7e]/g, '?').slice(0, 100)
      const parts = [req.method, safe, res.statusCode, `${Date.now() - t0}ms`]
      if (cacheState) parts.push(`cache ${cacheState}`)
      if (originState) parts.push(`origin ${originState}`)
      process.stderr.write(parts.join(' ') + '\n')
    })
    handle(req, res, pathname, (s) => (cacheState = s), (s) => (originState = s)).catch(() => {
      if (!res.headersSent) json(res, 500, { error: { message: 'internal proxy error' } })
      else res.destroy()
    })
  })

  async function handle(req, res, pathname, setCache, setOrigin) {
    if (!exposed && !HOST_HEADER.test(req.headers.host || '')) return empty(res, 403)
    const origin = req.headers.origin
    if (origin !== undefined) {
      if (!originAllowed(origin)) {
        setOrigin('blocked')
        return empty(res, 403)
      }
      setOrigin('ok')
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
    }
    const expected = ROUTES[pathname]
    if (!expected) return empty(res, 404)
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
      res.setHeader('Access-Control-Max-Age', '600')
      return empty(res, 204)
    }
    if (req.method !== expected) {
      res.setHeader('Allow', `${expected}, OPTIONS`)
      return empty(res, 405)
    }
    const body = await readBody(req, res)
    if (!body) return

    // Only a body of exactly {model, voice, input} (all strings, no newline in model/voice,
    // which would make the key ambiguous) is cacheable; anything else bypasses the cache.
    let key = null
    if (cache && pathname === '/v1/audio/speech') {
      key = speechKey(body)
      if (!key) setCache('bypass')
    }
    if (key) {
      const hit = await cache.lookup(key)
      if (hit) {
        setCache('hit')
        res.writeHead(200, {
          'Content-Type': hit.contentType,
          'Content-Length': hit.bytes,
          'X-OpenSpeech-Cache': 'hit',
        })
        const f = createReadStream(hit.file)
        f.on('error', () => res.destroy())
        res.on('close', () => f.destroy())
        f.pipe(res)
        return
      }
      setCache('miss')
    }
    forward(req, res, pathname, body, key, cache && pathname === '/v1/audio/speech' && !key)
  }

  function readBody(req, res) {
    return new Promise((resolve) => {
      const tooBig = () => {
        res.setHeader('Connection', 'close')
        json(res, 413, { error: { message: 'request body too large' } })
        res.on('finish', () => req.socket.destroy())
        resolve(null)
      }
      if (Number(req.headers['content-length']) > MAX_BODY) return tooBig()
      const chunks = []
      let size = 0
      req.on('data', (c) => {
        size += c.length
        if (size > MAX_BODY) {
          chunks.length = 0
          req.removeAllListeners('data')
          return tooBig()
        }
        chunks.push(c)
      })
      req.on('end', () => size <= MAX_BODY && resolve(Buffer.concat(chunks)))
      req.on('error', () => resolve(null))
    })
  }

  function forward(req, res, pathname, body, key, bypassed) {
    const headers = {}
    for (const [k, v] of Object.entries(req.headers)) {
      if (!HOP_BY_HOP.has(k) && !STRIP_UP.has(k)) headers[k] = v
    }
    headers.host = up.host
    if (req.method !== 'GET' || body.length) headers['content-length'] = body.length

    const out = transport.request(
      { protocol: up.protocol, hostname: up.hostname, port: up.port, method: req.method, path: basePath + pathname, headers, agent },
      (ur) => {
        const rh = {}
        for (const [k, v] of Object.entries(ur.headers)) {
          if (!HOP_BY_HOP.has(k) && !k.startsWith('access-control-')) rh[k] = v
        }
        let writer = null
        if (bypassed) rh['x-openspeech-cache'] = 'bypass'
        if (key && ur.statusCode === 200) {
          writer = cache.beginWrite(key, ur.headers['content-type'] || 'audio/wav')
          rh['x-openspeech-cache'] = 'miss'
          ur.on('data', (c) => writer.write(c))
        }
        const vary = res.getHeader('Vary')
        if (vary && rh.vary) rh.vary = `${rh.vary}, ${vary}`
        res.writeHead(ur.statusCode, rh)
        ur.pipe(res, { end: false })
        ur.on('end', async () => {
          // Finish the cache write first so a follow-up request always sees the entry.
          const len = ur.headers['content-length']
          if (writer) await writer.commit(len === undefined ? null : Number(len)).catch(() => {})
          res.end()
        })
        ur.on('error', () => {})
        ur.on('close', () => {
          if (!ur.complete) {
            writer?.abort().catch(() => {})
            res.destroy()
          }
        })
        res.on('close', () => {
          if (!ur.complete) {
            writer?.abort().catch(() => {})
            ur.destroy()
          }
        })
      },
    )
    out.setTimeout(timeoutMs, () => out.destroy(Object.assign(new Error('upstream timeout'), { code: 'ETIMEDOUT_PROXY' })))
    out.on('error', (e) => {
      if (res.headersSent) return res.destroy()
      if (e.code === 'ETIMEDOUT_PROXY') return json(res, 504, { error: { message: 'upstream timeout' } })
      json(res, 502, { error: { message: `upstream unreachable: ${e.code || e.message}` } })
    })
    res.on('close', () => out.destroy())
    out.end(body)
  }

  return {
    server,
    async listen() {
      if (cache) await cache.init()
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, host, () => {
          server.off('error', reject)
          resolve()
        })
      })
      return { port: server.address().port }
    },
    close() {
      return new Promise((resolve) => {
        const done = () => {
          agent.destroy()
          resolve()
        }
        if (!server.listening) return done()
        server.close(done)
        server.closeAllConnections()
      })
    },
  }
}

// ---------------- CLI ----------------

async function main() {
  const fail = (msg) => {
    process.stderr.write(`error: ${msg}\n`)
    process.exit(2)
  }
  let values
  try {
    ;({ values } = parseArgs({
      options: {
        port: { type: 'string', default: '11435' },
        host: { type: 'string', default: '127.0.0.1' },
        upstream: { type: 'string', default: 'http://127.0.0.1:11434' },
        'allow-extension': { type: 'string', multiple: true, default: [] },
        'allow-any-extension': { type: 'boolean', default: false },
        'cache-dir': { type: 'string' },
        'cache-max-mb': { type: 'string', default: '512' },
        'timeout-ms': { type: 'string', default: '120000' },
        'i-know-this-is-exposed': { type: 'boolean', default: false },
        quiet: { type: 'boolean', default: false },
      },
    }))
  } catch (e) {
    return fail(e.message)
  }
  const num = (name, v, min) => {
    const n = Number(v)
    if (!Number.isFinite(n) || n < min) fail(`--${name} must be a number >= ${min}`)
    return n
  }
  try {
    new URL(values.upstream)
  } catch {
    fail(`--upstream is not a valid URL: ${values.upstream}`)
  }
  let proxy
  try {
    proxy = createProxy({
      port: num('port', values.port, 0),
      host: values.host,
      upstream: values.upstream,
      allowExtensions: values['allow-extension'],
      allowAnyExtension: values['allow-any-extension'],
      exposed: values['i-know-this-is-exposed'],
      cacheDir: values['cache-dir'],
      cacheMaxMb: num('cache-max-mb', values['cache-max-mb'], 0),
      timeoutMs: num('timeout-ms', values['timeout-ms'], 1),
      quiet: values.quiet,
    })
  } catch (e) {
    return fail(e.message)
  }
  let port
  try {
    ;({ port } = await proxy.listen())
  } catch (e) {
    return fail(`cannot start: ${e.message}`)
  }
  const allowed = values['allow-any-extension']
    ? 'any chrome-extension://*'
    : values['allow-extension'].map((id) => `chrome-extension://${id}`).join(', ')
  const cacheInfo = values['cache-dir'] ? `cache ${values['cache-dir']} (max ${values['cache-max-mb']} MB)` : 'cache off'
  process.stdout.write(`openspeech proxy http://${values.host}:${port} -> ${values.upstream} | allowed: ${allowed} | ${cacheInfo}\n`)
  const stop = () => proxy.close().then(() => process.exit(0))
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

/** True when this file is the script node was started with, also through a symlinked path (macOS /tmp is one). */
function isMain() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href
  }
}

if (isMain()) main()
