// Playwright harness: launches Chrome with the built extension (dist/, run `npm run e2e` or
// `npx vite build` first) against a mock Ollama. Set OPENSPEECH_CHROME to a Chrome/Chromium binary
// when Playwright's own chromium is not installed (e.g. a cached Chrome for Testing).
import { createReadStream, existsSync, statSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext, type Worker } from '@playwright/test'
import { EXTENSION_PATH, extensionLaunchOptions } from '../../playwright.config'
import type { Settings } from '../../src/shared/settings'
import { startMockOllama } from '../support/mock-ollama'

const FIXTURES = path.resolve(import.meta.dirname, '../fixtures')
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.pdf': 'application/pdf',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.txt': 'text/plain; charset=utf-8',
}

async function serveFixtures(): Promise<{ server: Server; port: number }> {
  const server = createServer((req, res) => {
    const raw = (req.url ?? '/').split('?')[0]!
    let rel = raw
    try {
      rel = decodeURIComponent(raw)
    } catch {
      /* a raw "%" (e.g. /100%.pdf): serve the name as written */
    }
    const file = path.resolve(FIXTURES, '.' + rel)
    if (!file.startsWith(FIXTURES + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404)
      res.end()
      return
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
    createReadStream(file).pipe(res)
  })
  // Same host as pageUrl(), so the `http://localhost/*` host permission matches deterministically.
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, 'localhost', resolve)
  })
  return { server, port: (server.address() as AddressInfo).port }
}

function closeServer(server: Server): Promise<void> {
  return new Promise<void>((resolve) => {
    server.close(() => resolve())
    server.closeAllConnections()
  })
}

export async function launchWithExtension(o?: Parameters<typeof startMockOllama>[0]): Promise<{
  context: BrowserContext
  extensionId: string
  mock: Awaited<ReturnType<typeof startMockOllama>>
  pageUrl(name: string): string // serves tests/fixtures/* over http://localhost:<port>
  sw: Worker
  setSettings(p: Partial<Settings>): Promise<void>
  close(): Promise<void>
}> {
  if (!existsSync(path.join(EXTENSION_PATH, 'manifest.json'))) {
    throw new Error(`No built extension in ${EXTENSION_PATH}: run \`npx vite build\` (or \`npm run e2e\`).`)
  }
  const mock = await startMockOllama(o)
  let fixtures: { server: Server; port: number } | undefined
  let userDataDir: string | undefined
  let context: BrowserContext | undefined
  let sw: Worker
  let setSettings: (p: Partial<Settings>) => Promise<void>
  try {
    fixtures = await serveFixtures()
    userDataDir = await mkdtemp(path.join(tmpdir(), 'openspeech-e2e-'))
    context = await chromium.launchPersistentContext(userDataDir, extensionLaunchOptions)
    const ctx = context
    sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'))
    const worker = sw
    setSettings = async (p: Partial<Settings>) => {
      await worker.evaluate(async (patch) => {
        const cur = ((await chrome.storage.sync.get('settings')).settings ?? {}) as object
        await chrome.storage.sync.set({ settings: { ...cur, ...patch } })
      }, p)
    }
    await setSettings({ baseUrl: mock.url })
  } catch (err) {
    // Partial failure: release whatever was started, without masking the original error.
    try { await context?.close() } catch { /* ignore */ }
    try { await mock.close() } catch { /* ignore */ }
    try { if (fixtures) await closeServer(fixtures.server) } catch { /* ignore */ }
    try { if (userDataDir) await rm(userDataDir, { recursive: true, force: true }) } catch { /* ignore */ }
    throw err
  }
  const { server, port } = fixtures
  const extensionId = new URL(sw.url()).host

  return {
    context,
    extensionId,
    mock,
    pageUrl: (name) => `http://localhost:${port}/${name}`,
    sw,
    setSettings,
    async close() {
      await context.close().catch(() => {})
      await mock.close()
      await closeServer(server)
      await rm(userDataDir, { recursive: true, force: true })
    },
  }
}

/**
 * Evaluate `fn(arg)` inside the extension's offscreen document. Playwright does not list offscreen
 * documents as pages (CDP reports them as `background_page` targets), so this attaches over CDP.
 */
export async function evalInOffscreen<A, R>(
  context: BrowserContext,
  fn: (arg: A) => R | Promise<R>,
  arg?: A,
): Promise<R> {
  const page = context.pages()[0] ?? (await context.newPage())
  const cdp = await context.newCDPSession(page)
  try {
    const { targetInfos } = await cdp.send('Target.getTargets')
    const target = targetInfos.find((t) => t.type === 'background_page' && t.url.includes('/offscreen.html'))
    if (!target) throw new Error('No offscreen document is open.')
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: false })
    const expression = `(${fn.toString()})(${JSON.stringify(arg ?? null)})`
    const reply = new Promise<{ result?: { result: { value?: R }; exceptionDetails?: unknown }; error?: unknown }>(
      (resolve) => {
        cdp.on('Target.receivedMessageFromTarget', (e) => {
          if (e.sessionId !== sessionId) return
          const m = JSON.parse(e.message) as { id?: number }
          if (m.id === 1) resolve(m as never)
        })
      },
    )
    await cdp.send('Target.sendMessageToTarget', {
      sessionId,
      message: JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, awaitPromise: true, returnByValue: true },
      }),
    })
    const r = await reply
    await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {})
    if (r.error) throw new Error(`Offscreen evaluate failed: ${JSON.stringify(r.error)}`)
    if (r.result?.exceptionDetails) throw new Error(`Offscreen evaluate threw: ${JSON.stringify(r.result.exceptionDetails)}`)
    return r.result!.result.value as R
  } finally {
    await cdp.detach().catch(() => {})
  }
}
