import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, readdir, rm, writeFile, utimes, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import net from 'node:net'
import { createProxy } from './server.mjs'
import { cacheKey } from './cache.mjs'

const ID = 'a'.repeat(32)
const OTHER_ID = 'b'.repeat(32)
const ORIGIN = `chrome-extension://${ID}`
const SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url))

const cleanups = []
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()()
})

/** Fake upstream; `handler(req, res, body)` defaults to a small WAV reply. */
async function startUpstream(handler) {
  const seen = []
  const sockets = new Set()
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      seen.push({ method: req.method, url: req.url, headers: req.headers, body })
      if (handler) return handler(req, res, body)
      res.writeHead(200, { 'Content-Type': 'audio/wav' })
      res.end(Buffer.from('RIFFfakewav'))
    })
  })
  server.on('connection', (s) => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  cleanups.push(
    () => new Promise((r) => {
      for (const s of sockets) s.destroy()
      server.close(r)
    }),
  )
  return { seen, port: server.address().port, url: `http://127.0.0.1:${server.address().port}` }
}

async function startProxy(opts = {}) {
  const p = createProxy({
    port: 0,
    allowExtensions: [ID],
    quiet: true,
    ...opts,
  })
  const { port } = await p.listen()
  cleanups.push(() => p.close())
  return { ...p, port }
}

async function tmpDir() {
  const d = await mkdtemp(path.join(tmpdir(), 'phonon-proxy-test-'))
  cleanups.push(() => rm(d, { recursive: true, force: true }))
  return d
}

function req(port, { method = 'GET', path: p = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
      const chunks = []
      const t0 = Date.now()
      let firstByteAt = 0
      res.on('data', (c) => {
        if (!firstByteAt) firstByteAt = Date.now()
        chunks.push(c)
      })
      res.on('end', () =>
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks), firstByteAt, endAt: Date.now(), t0 }),
      )
      res.on('error', reject)
    })
    r.on('error', reject)
    if (body !== undefined) r.write(body)
    r.end()
  })
}

const speech = (over = {}) =>
  JSON.stringify({ model: 'phonon', input: 'Hello there.', voice: 'Freya', ...over })
const post = (port, body, headers = {}) =>
  req(port, { method: 'POST', path: '/v1/audio/speech', headers: { 'Content-Type': 'application/json', ...headers }, body })

async function cacheFiles(dir) {
  return (await readdir(dir)).sort()
}

// ---------- origin / headers ----------

test('upstream gets no Origin/Referer/Cookie and the upstream Host; origin-hostile upstream still 200', async () => {
  const up = await startUpstream((r, res) => {
    if (r.headers.origin) {
      res.writeHead(403)
      return res.end('forbidden')
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end('{"models":[]}')
  })
  const px = await startProxy({ upstream: up.url })
  const r = await req(px.port, {
    path: '/api/tags',
    headers: { Origin: ORIGIN, Referer: 'https://x.example/', Cookie: 'a=b' },
  })
  assert.equal(r.status, 200)
  assert.equal(r.body.toString(), '{"models":[]}')
  assert.equal(up.seen.length, 1)
  const h = up.seen[0].headers
  assert.equal(h.origin, undefined)
  assert.equal(h.referer, undefined)
  assert.equal(h.cookie, undefined)
  assert.equal(h.host, `127.0.0.1:${up.port}`)
  assert.equal(r.headers['access-control-allow-origin'], ORIGIN)
  assert.equal(r.headers.vary, 'Origin')
})

test('preflight with the allowed extension origin -> 204 with CORS headers', async () => {
  const up = await startUpstream()
  const px = await startProxy({ upstream: up.url })
  const r = await req(px.port, {
    method: 'OPTIONS',
    path: '/v1/audio/speech',
    headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' },
  })
  assert.equal(r.status, 204)
  assert.equal(r.headers['access-control-allow-origin'], ORIGIN)
  assert.equal(r.headers['access-control-allow-methods'], 'GET, POST, OPTIONS')
  assert.equal(r.headers['access-control-allow-headers'], 'Content-Type, Authorization')
  assert.equal(r.headers['access-control-max-age'], '600')
  assert.equal(r.headers.vary, 'Origin')
  assert.equal(up.seen.length, 0)
})

for (const [label, origin] of [
  ['another extension', `chrome-extension://${OTHER_ID}`],
  ['a web origin', 'https://evil.example'],
  ['null', 'null'],
]) {
  test(`preflight and POST from ${label} -> 403, no CORS, nothing forwarded`, async () => {
    const up = await startUpstream()
    const px = await startProxy({ upstream: up.url })
    const pre = await req(px.port, { method: 'OPTIONS', path: '/v1/audio/speech', headers: { Origin: origin } })
    assert.equal(pre.status, 403)
    assert.equal(pre.body.length, 0)
    assert.equal(pre.headers['access-control-allow-origin'], undefined)
    const r = await post(px.port, speech(), { Origin: origin })
    assert.equal(r.status, 403)
    assert.equal(r.body.length, 0)
    assert.equal(r.headers['access-control-allow-origin'], undefined)
    assert.equal(up.seen.length, 0)
  })
}

test('--allow-any-extension accepts any chrome-extension origin but not web origins', async () => {
  const up = await startUpstream()
  const px = await startProxy({ upstream: up.url, allowExtensions: [], allowAnyExtension: true })
  const ok = await post(px.port, speech(), { Origin: `chrome-extension://${OTHER_ID}` })
  assert.equal(ok.status, 200)
  assert.equal(ok.headers['access-control-allow-origin'], `chrome-extension://${OTHER_ID}`)
  const bad = await post(px.port, speech(), { Origin: 'https://evil.example' })
  assert.equal(bad.status, 403)
})

test('request without Origin is allowed', async () => {
  const up = await startUpstream()
  const px = await startProxy({ upstream: up.url })
  const r = await post(px.port, speech())
  assert.equal(r.status, 200)
  assert.equal(r.headers['access-control-allow-origin'], undefined)
  assert.equal(up.seen.length, 1)
})

test('DNS rebinding: unknown Host header -> 403, nothing forwarded; localhost/[::1] hosts ok', async () => {
  const up = await startUpstream()
  const px = await startProxy({ upstream: up.url })
  const bad = await req(px.port, { path: '/api/tags', headers: { Host: 'evil.example' } })
  assert.equal(bad.status, 403)
  const bad2 = await req(px.port, { path: '/api/tags', headers: { Host: `evil.example:${px.port}` } })
  assert.equal(bad2.status, 403)
  assert.equal(up.seen.length, 0)
  for (const host of ['localhost', `localhost:${px.port}`, '[::1]', `[::1]:${px.port}`, '127.0.0.1']) {
    const ok = await req(px.port, { path: '/api/tags', headers: { Host: host } })
    assert.equal(ok.status, 200, host)
  }
})

// ---------- allow-list ----------

test('allow-list is exact: others 404 / wrong method 405, never forwarded', async () => {
  const up = await startUpstream()
  const px = await startProxy({ upstream: up.url })
  for (const [method, p] of [
    ['GET', '/api/delete'],
    ['POST', '/api/pull'],
    ['POST', '/api/generate'],
    ['DELETE', '/api/delete'],
    ['GET', '/'],
    ['GET', '/api/tags/extra'],
    ['GET', '/v1/audio/speech/x'],
  ]) {
    const r = await req(px.port, { method, path: p })
    assert.equal(r.status, 404, `${method} ${p}`)
  }
  assert.equal((await req(px.port, { method: 'POST', path: '/api/tags' })).status, 405)
  assert.equal((await req(px.port, { method: 'GET', path: '/v1/audio/speech' })).status, 405)
  assert.equal((await req(px.port, { method: 'GET', path: '/api/show' })).status, 405)
  assert.equal(up.seen.length, 0)
})

test('allowed routes are forwarded; query string ignored for matching', async () => {
  const up = await startUpstream((r, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end('{"ok":true}')
  })
  const px = await startProxy({ upstream: up.url })
  assert.equal((await req(px.port, { path: '/api/tags' })).status, 200)
  const show = await req(px.port, { method: 'POST', path: '/api/show', headers: { 'Content-Type': 'application/json' }, body: '{"model":"phonon"}' })
  assert.equal(show.status, 200)
  assert.equal(up.seen[1].body.toString(), '{"model":"phonon"}')
  assert.equal(up.seen[1].url, '/api/show')
})

// ---------- bodies / errors ----------

test('upstream 400 JSON passes through unchanged', async () => {
  const errBody = '{"error":"speed must be 1"}'
  const up = await startUpstream((r, res) => {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(errBody)
  })
  const px = await startProxy({ upstream: up.url })
  const r = await post(px.port, speech({ speed: 2 }))
  assert.equal(r.status, 400)
  assert.equal(r.body.toString(), errBody)
  assert.match(r.headers['content-type'], /application\/json/)
})

test('unreachable upstream -> 502 JSON without stack trace', async () => {
  const dead = await startUpstream()
  const deadUrl = dead.url
  await cleanups.pop()() // close it so the port refuses connections
  const px = await startProxy({ upstream: deadUrl })
  const r = await req(px.port, { path: '/api/tags' })
  assert.equal(r.status, 502)
  const j = JSON.parse(r.body.toString())
  assert.match(j.error.message, /^upstream unreachable: /)
  assert.doesNotMatch(r.body.toString(), /\n\s+at /)
})

test('upstream timeout -> 504', async () => {
  const up = await startUpstream(() => {}) // never answers
  const px = await startProxy({ upstream: up.url, timeoutMs: 150 })
  const r = await req(px.port, { path: '/api/tags' })
  assert.equal(r.status, 504)
})

test('Content-Length over 1 MiB with no body sent -> 413 immediately, nothing forwarded', async () => {
  const up = await startUpstream()
  const px = await startProxy({ upstream: up.url })
  const raw = await new Promise((resolve, reject) => {
    const sock = net.connect(px.port, '127.0.0.1')
    let data = ''
    sock.on('data', (d) => {
      data += d
      if (data.includes('\r\n\r\n')) {
        sock.destroy()
        resolve(data)
      }
    })
    sock.on('error', reject)
    sock.write(
      'POST /v1/audio/speech HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 1048577\r\n\r\n',
    )
  })
  assert.match(raw, /^HTTP\/1\.1 413 /)
  assert.equal(up.seen.length, 0)
})

test('chunked body over 1 MiB -> 413 or connection error, nothing forwarded', async () => {
  const up = await startUpstream()
  const px = await startProxy({ upstream: up.url })
  const r = await new Promise((resolve) => {
    const rq = http.request(
      { host: '127.0.0.1', port: px.port, method: 'POST', path: '/v1/audio/speech', headers: { 'Content-Type': 'application/json' } },
      (res) => {
        res.resume()
        res.on('end', () => resolve({ status: res.statusCode }))
        res.on('error', (e) => resolve({ error: e.code }))
      },
    )
    rq.on('error', (e) => resolve({ error: e.code }))
    rq.write(Buffer.alloc(600 * 1024, 'a'))
    rq.end(Buffer.alloc(600 * 1024, 'a'))
  })
  assert.ok(r.status === 413 || r.error, JSON.stringify(r))
  assert.equal(up.seen.length, 0)
})

test('non-JSON content types are forwarded as received', async () => {
  const up = await startUpstream()
  const px = await startProxy({ upstream: up.url })
  const r = await req(px.port, { method: 'POST', path: '/api/show', headers: { 'Content-Type': 'text/plain' }, body: 'raw' })
  assert.equal(r.status, 200)
  assert.equal(up.seen[0].body.toString(), 'raw')
  assert.equal(up.seen[0].headers['content-type'], 'text/plain')
})

// ---------- streaming ----------

test('streams the response as it arrives, bytes identical', async () => {
  const parts = [Buffer.from('RIFF'), Buffer.alloc(1000, 1), Buffer.alloc(1000, 2), Buffer.alloc(1000, 3)]
  const up = await startUpstream(async (r, res) => {
    res.writeHead(200, { 'Content-Type': 'audio/wav' })
    for (const p of parts) {
      res.write(p)
      await new Promise((r2) => setTimeout(r2, 150))
    }
    res.end()
  })
  const px = await startProxy({ upstream: up.url })
  const r = await post(px.port, speech())
  assert.equal(r.status, 200)
  assert.deepEqual(r.body, Buffer.concat(parts))
  assert.equal(r.headers['content-type'], 'audio/wav')
  assert.ok(r.endAt - r.firstByteAt >= 250, `first byte should precede end by >=250ms, got ${r.endAt - r.firstByteAt}`)
})

// ---------- cache ----------

test('cache: same request twice hits upstream once; different voice/model go upstream', async () => {
  const dir = await tmpDir()
  const up = await startUpstream((r, res, body) => {
    res.writeHead(200, { 'Content-Type': 'audio/wav' })
    res.end(Buffer.from('WAV:' + body.toString()))
  })
  const px = await startProxy({ upstream: up.url, cacheDir: dir })
  const a = await post(px.port, speech())
  const b = await post(px.port, speech())
  assert.equal(a.headers['x-openspeech-cache'], 'miss')
  assert.equal(b.headers['x-openspeech-cache'], 'hit')
  assert.deepEqual(a.body, b.body)
  assert.equal(b.headers['content-type'], 'audio/wav')
  assert.equal(up.seen.length, 1)
  await post(px.port, speech({ voice: 'Other' }))
  assert.equal(up.seen.length, 2)
  await post(px.port, speech({ model: 'phonon2' }))
  assert.equal(up.seen.length, 3)
  const files = await cacheFiles(dir)
  assert.equal(files.filter((f) => f.endsWith('.wav')).length, 3)
  assert.equal(files.filter((f) => f.endsWith('.json')).length, 3)
  assert.equal(files.filter((f) => f.includes('.tmp-')).length, 0)
})

test('cache off: no X-OpenSpeech-Cache header', async () => {
  const up = await startUpstream()
  const px = await startProxy({ upstream: up.url })
  const r = await post(px.port, speech())
  assert.equal(r.headers['x-openspeech-cache'], undefined)
})

/** The client must see an error (reset/aborted), never a clean short 200. */
async function assertTruncated(promise) {
  await assert.rejects(promise, (e) => /ECONNRESET|aborted|socket hang up|premature/i.test(`${e.code} ${e.message}`))
}

test('truncated upstream response is not cached; later request goes upstream again', async () => {
  const dir = await tmpDir()
  let n = 0
  const up = await startUpstream((r, res) => {
    n++
    res.writeHead(200, { 'Content-Type': 'audio/wav' })
    res.write(Buffer.alloc(500, 1))
    if (n === 1) {
      setTimeout(() => res.socket.destroy(), 50)
    } else {
      res.end(Buffer.alloc(500, 2))
    }
  })
  const px = await startProxy({ upstream: up.url, cacheDir: dir })
  await assertTruncated(post(px.port, speech()))
  await new Promise((r) => setTimeout(r, 150))
  assert.deepEqual(await cacheFiles(dir), [])
  const second = await post(px.port, speech())
  assert.equal(second.headers['x-openspeech-cache'], 'miss')
  assert.equal(up.seen.length, 2)
  assert.equal((await cacheFiles(dir)).filter((f) => f.endsWith('.wav')).length, 1)
})

test('truncated response with Content-Length mismatch is not cached', async () => {
  const dir = await tmpDir()
  const up = await startUpstream((r, res) => {
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': '1000' })
    res.write(Buffer.alloc(400, 1))
    setTimeout(() => res.socket.destroy(), 30)
  })
  const px = await startProxy({ upstream: up.url, cacheDir: dir })
  await assertTruncated(post(px.port, speech()))
  await new Promise((r) => setTimeout(r, 150))
  assert.deepEqual(await cacheFiles(dir), [])
})

test('client abort mid-stream leaves no cache file and aborts upstream', async () => {
  const dir = await tmpDir()
  let upstreamClosed = false
  const up = await startUpstream((r, res) => {
    res.writeHead(200, { 'Content-Type': 'audio/wav' })
    res.write(Buffer.alloc(500, 1))
    res.on('close', () => { upstreamClosed = true })
    const t = setInterval(() => res.write(Buffer.alloc(100, 1)), 50)
    res.on('close', () => clearInterval(t))
  })
  const px = await startProxy({ upstream: up.url, cacheDir: dir })
  await new Promise((resolve) => {
    const r = http.request(
      { host: '127.0.0.1', port: px.port, method: 'POST', path: '/v1/audio/speech', headers: { 'Content-Type': 'application/json' } },
      (res) => {
        res.once('data', () => {
          r.destroy()
          resolve()
        })
        res.on('error', () => {})
      },
    )
    r.on('error', () => {})
    r.end(speech())
  })
  await new Promise((r) => setTimeout(r, 300))
  assert.deepEqual(await cacheFiles(dir), [])
  assert.ok(upstreamClosed, 'upstream connection should be aborted')
})

test('non-200 upstream is not cached', async () => {
  const dir = await tmpDir()
  const up = await startUpstream((r, res) => {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end('{"error":"x"}')
  })
  const px = await startProxy({ upstream: up.url, cacheDir: dir })
  const r = await post(px.port, speech())
  assert.equal(r.status, 400)
  assert.deepEqual(await cacheFiles(dir), [])
})

test('cache eviction deletes the OLDEST entry (by mtime), not the first written', async () => {
  const dir = await tmpDir()
  const up = await startUpstream((r, res) => {
    res.writeHead(200, { 'Content-Type': 'audio/wav' })
    res.end(Buffer.alloc(400 * 1024, 7))
  })
  // cap 1 MiB: two 400 KiB entries fit, three do not
  const px = await startProxy({ upstream: up.url, cacheDir: dir, cacheMaxMb: 1 })
  const wav = (voice) => path.join(dir, `${cacheKey('phonon', voice, 'Hello there.')}.wav`)
  await post(px.port, speech({ voice: 'v1' }))
  await post(px.port, speech({ voice: 'v2' }))
  // v2 was written later but is given the OLDEST mtime; v1 is newer
  const now = Date.now()
  await utimes(wav('v2'), new Date(now - 100_000), new Date(now - 100_000))
  await utimes(wav('v1'), new Date(now - 10_000), new Date(now - 10_000))
  await post(px.port, speech({ voice: 'v3' }))
  const files = await cacheFiles(dir)
  assert.ok(!files.includes(path.basename(wav('v2'))), 'oldest entry (v2) should be evicted')
  assert.ok(!files.includes(path.basename(wav('v2')).replace('.wav', '.json')), 'its metadata too')
  assert.ok(files.includes(path.basename(wav('v1'))), 'newer entry v1 stays')
  assert.ok(files.includes(path.basename(wav('v3'))), 'new entry v3 stored')
  let total = 0
  for (const f of files) total += (await stat(path.join(dir, f))).size
  assert.ok(total <= 1024 * 1024, `total ${total} exceeds cap`)
  assert.equal((await post(px.port, speech({ voice: 'v1' }))).headers['x-openspeech-cache'], 'hit')
  assert.equal((await post(px.port, speech({ voice: 'v3' }))).headers['x-openspeech-cache'], 'hit')
})

// ---------- cache key safety ----------

async function bypassSetup(handler) {
  const dir = await tmpDir()
  const up = await startUpstream(handler ?? ((r, res, body) => {
    const j = (() => { try { return JSON.parse(body.toString()) } catch { return null } })()
    if (j && j.speed !== undefined && j.speed !== 1) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      return res.end('{"error":"speed must be 1"}')
    }
    res.writeHead(200, { 'Content-Type': 'audio/wav' })
    res.end(Buffer.from('WAV:' + body.toString()))
  }))
  const px = await startProxy({ upstream: up.url, cacheDir: dir })
  return { dir, up, px }
}

test('keyed fields only: cached (miss then hit)', async () => {
  const { up, px } = await bypassSetup()
  assert.equal((await post(px.port, speech())).headers['x-openspeech-cache'], 'miss')
  assert.equal((await post(px.port, speech())).headers['x-openspeech-cache'], 'hit')
  assert.equal(up.seen.length, 1)
})

test('same body plus speed: 2 is not served from cache and gets the upstream 400', async () => {
  const { dir, up, px } = await bypassSetup()
  await post(px.port, speech())
  const before = await cacheFiles(dir)
  const r = await post(px.port, speech({ speed: 2 }))
  assert.equal(r.status, 400)
  assert.equal(r.headers['x-openspeech-cache'], 'bypass')
  assert.equal(up.seen.length, 2)
  assert.deepEqual(await cacheFiles(dir), before)
})

test('extra keys (response_format, speed: 1) bypass and are never written to the cache', async () => {
  const { dir, up, px } = await bypassSetup()
  for (const extra of [{ response_format: 'pcm' }, { response_format: 'wav' }, { speed: 1 }]) {
    for (let i = 0; i < 2; i++) {
      const r = await post(px.port, speech(extra))
      assert.equal(r.status, 200)
      assert.equal(r.headers['x-openspeech-cache'], 'bypass')
    }
  }
  assert.equal(up.seen.length, 6)
  assert.deepEqual(await cacheFiles(dir), [])
  // a keyed-only request after bypasses is still a normal miss (nothing poisoned)
  assert.equal((await post(px.port, speech())).headers['x-openspeech-cache'], 'miss')
})

test('non-string model/voice/input and non-object bodies bypass the cache', async () => {
  const { dir, up, px } = await bypassSetup()
  const bodies = [
    { model: 1, voice: 'Freya', input: 'x' },
    { model: 'phonon', voice: null, input: 'x' },
    { model: 'phonon', voice: 'Freya', input: ['x'] },
    { model: 'phonon', voice: 'Freya' },
    ['phonon', 'Freya', 'x'],
    'just a string',
    null,
  ]
  for (const b of bodies) {
    const r = await post(px.port, JSON.stringify(b))
    assert.equal(r.headers['x-openspeech-cache'], 'bypass', JSON.stringify(b))
  }
  assert.equal(up.seen.length, bodies.length)
  assert.deepEqual(await cacheFiles(dir), [])
})

test('invalid JSON bypasses the cache and is forwarded unchanged', async () => {
  const { dir, up, px } = await bypassSetup()
  const r = await post(px.port, '{not json')
  assert.equal(r.headers['x-openspeech-cache'], 'bypass')
  assert.equal(up.seen[0].body.toString(), '{not json')
  assert.deepEqual(await cacheFiles(dir), [])
})

test('newline-ambiguous model/voice do not collide', async () => {
  const { dir, up, px } = await bypassSetup()
  const a = await post(px.port, JSON.stringify({ model: 'phonon', voice: 'Freya\nhi', input: '' }))
  const b = await post(px.port, JSON.stringify({ model: 'phonon\nFreya', voice: 'hi', input: '' }))
  assert.equal(a.headers['x-openspeech-cache'], 'bypass')
  assert.equal(b.headers['x-openspeech-cache'], 'bypass')
  assert.notDeepEqual(a.body, b.body)
  assert.equal(up.seen.length, 2)
  assert.deepEqual(await cacheFiles(dir), [])
})

test('bypass header is absent for non-speech routes and when the cache is off', async () => {
  const { px } = await bypassSetup()
  assert.equal((await req(px.port, { path: '/api/tags' })).headers['x-openspeech-cache'], undefined)
  const up = await startUpstream()
  const off = await startProxy({ upstream: up.url })
  assert.equal((await post(off.port, speech({ speed: 2 }))).headers['x-openspeech-cache'], undefined)
})

test('cache survives a proxy restart', async () => {
  const dir = await tmpDir()
  const up = await startUpstream()
  const p1 = createProxy({ port: 0, upstream: up.url, allowExtensions: [ID], cacheDir: dir, quiet: true })
  const { port: port1 } = await p1.listen()
  assert.equal((await post(port1, speech())).headers['x-openspeech-cache'], 'miss')
  await p1.close()
  const px = await startProxy({ upstream: up.url, cacheDir: dir })
  const r = await post(px.port, speech())
  assert.equal(r.headers['x-openspeech-cache'], 'hit')
  assert.equal(up.seen.length, 1)
})

test('cacheDir that is a file is refused; missing dir is created', async () => {
  const dir = await tmpDir()
  const file = path.join(dir, 'f')
  await writeFile(file, 'x')
  const bad = createProxy({ port: 0, allowExtensions: [ID], cacheDir: file, quiet: true })
  await assert.rejects(bad.listen(), /not a directory/i)
  await bad.close()
  const nested = path.join(dir, 'a', 'b')
  const up = await startUpstream()
  const px = await startProxy({ upstream: up.url, cacheDir: nested })
  await post(px.port, speech())
  assert.ok((await stat(nested)).isDirectory())
})

// ---------- binding / CLI ----------

test('binds 127.0.0.1 by default', async () => {
  const px = await startProxy({ upstream: 'http://127.0.0.1:1' })
  assert.equal(px.server.address().address, '127.0.0.1')
})

function cli(...args) {
  return spawnSync(process.execPath, [SERVER, ...args], { encoding: 'utf8', timeout: 5000 })
}

test('CLI: bad extension id -> exit 2 with message', () => {
  const r = cli('--allow-extension', 'nope')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /extension id/i)
})

test('CLI: missing --allow-extension -> exit 2', () => {
  const r = cli('--port', '0')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /--allow-extension/)
})

test('CLI: non-loopback host without the flag -> exit 2', () => {
  const r = cli('--allow-extension', ID, '--host', '0.0.0.0')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /--i-know-this-is-exposed/)
})

test('CLI: starts, prints banner, serves, and exits on SIGTERM', async () => {
  const { spawn } = await import('node:child_process')
  const child = spawn(process.execPath, [SERVER, '--port', '0', '--allow-extension', ID, '--quiet'], { stdio: ['ignore', 'pipe', 'pipe'] })
  cleanups.push(async () => child.kill('SIGKILL'))
  const banner = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('no banner')), 4000)
    child.stdout.once('data', (d) => { clearTimeout(t); resolve(d.toString()) })
  })
  assert.match(banner, /127\.0\.0\.1/)
  assert.ok(banner.includes(ID))
  assert.match(banner, /cache off/)
  child.kill('SIGTERM')
  await new Promise((r) => child.once('exit', r))
})

test('CLI: started through a symlinked path, it still starts (macOS /tmp is a symlink)', async () => {
  const { spawn } = await import('node:child_process')
  const { symlink } = await import('node:fs/promises')
  const dir = await tmpDir()
  const link = path.join(dir, 'linked-proxy')
  await symlink(path.dirname(SERVER), link, 'dir')
  const child = spawn(process.execPath, [path.join(link, 'server.mjs'), '--port', '0', '--allow-extension', ID, '--quiet'], { stdio: ['ignore', 'pipe', 'pipe'] })
  cleanups.push(async () => child.kill('SIGKILL'))
  const banner = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('no banner')), 4000)
    child.stdout.once('data', (d) => { clearTimeout(t); resolve(d.toString()) })
    child.once('exit', (code) => { clearTimeout(t); reject(new Error(`exited ${code} without starting`)) })
  })
  assert.match(banner, /openspeech proxy http:\/\/127\.0\.0\.1:\d+/)
  child.kill('SIGTERM')
  await new Promise((r) => child.once('exit', r))
})

test('cache: the directory it creates is 0700 and cached files are 0600', { skip: process.platform === 'win32' }, async () => {
  const dir = path.join(await tmpDir(), 'a', 'cache')
  const up = await startUpstream()
  const px = await startProxy({ upstream: up.url, cacheDir: dir })
  const r = await post(px.port, speech())
  assert.equal(r.headers['x-openspeech-cache'], 'miss')
  assert.equal((await stat(dir)).mode & 0o777, 0o700)
  const files = await cacheFiles(dir)
  assert.equal(files.length, 2)
  for (const f of files) assert.equal((await stat(path.join(dir, f))).mode & 0o777, 0o600, f)
})
