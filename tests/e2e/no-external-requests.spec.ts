import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { launchWithExtension } from './fixtures'

type Harness = Awaited<ReturnType<typeof launchWithExtension>>
let h: Harness
test.afterEach(async () => {
  await h?.close()
})

/**
 * Playwright's context 'request' event covers pages (the fixture tab and the side panel) but not the extension's
 * service worker or its offscreen document. Those are recorded over CDP: attach to their targets through a
 * page's session and enable the Network domain.
 */
async function recordExtensionTargets(context: BrowserContext, via: Page, urls: string[]): Promise<string[]> {
  const cdp = await context.newCDPSession(via)
  const { targetInfos } = await cdp.send('Target.getTargets')
  const targets = targetInfos.filter(
    (t) => (t.type === 'background_page' && t.url.includes('/offscreen.html')) || t.type === 'service_worker',
  )
  const sessions = new Set<string>()
  cdp.on('Target.receivedMessageFromTarget', (e) => {
    if (!sessions.has(e.sessionId)) return
    const m = JSON.parse(e.message) as { method?: string; params?: { request?: { url: string } } }
    if (m.method === 'Network.requestWillBeSent' && m.params?.request) urls.push(m.params.request.url)
  })
  for (const t of targets) {
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: false })
    sessions.add(sessionId)
    await cdp.send('Target.sendMessageToTarget', {
      sessionId,
      message: JSON.stringify({ id: 1, method: 'Network.enable', params: {} }),
    })
  }
  return targets.map((t) => t.type)
}

/** Host a request goes to; blob:/filesystem: URLs carry their origin inside. data: URLs make no request. */
function hostOf(url: string): string | null {
  if (url.startsWith('data:')) return null
  const inner = /^(blob|filesystem):/.test(url) ? url.slice(url.indexOf(':') + 1) : url
  return new URL(inner).hostname
}

test('a full read talks only to localhost, 127.0.0.1 and the extension itself', async () => {
  h = await launchWithExtension()
  const pageUrls: string[] = []
  const extUrls: string[] = []
  h.context.on('request', (r) => pageUrls.push(r.url()))

  // Create the offscreen document first so its traffic is recorded from the start.
  await h.sw.evaluate(() =>
    (globalThis as unknown as { __speakaloud: { ensureOffscreen(): Promise<boolean> } }).__speakaloud.ensureOffscreen())
  const page = await h.context.newPage()
  const url = h.pageUrl('article.html')
  await page.goto(url)
  const tabId = await h.sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url)
  const panel = await h.context.newPage()
  await panel.goto(`chrome-extension://${h.extensionId}/src/pages/sidepanel/index.html?tabId=${tabId}`)
  const attached = await recordExtensionTargets(h.context, panel, extUrls)
  expect(attached).toContain('background_page')
  expect(attached).toContain('service_worker')

  await panel.locator('.rd-pill__main button').click()
  await expect.poll(() => panel.locator('.panel').getAttribute('data-status')).toBe('playing')
  await expect.poll(() => panel.locator('.panel').getAttribute('data-status'), { timeout: 15_000 }).toBe('idle')
  expect(h.mock.calls).toHaveLength(7) // every sentence, once

  // The recorder really sees the offscreen document's synthesis traffic.
  expect(extUrls.filter((u) => u.includes('/v1/audio/speech')).length).toBeGreaterThanOrEqual(7)
  expect(pageUrls.some((u) => u.startsWith(url))).toBe(true)

  const allowed = new Set(['localhost', '127.0.0.1', h.extensionId])
  const hosts = new Set([...pageUrls, ...extUrls].map(hostOf).filter((x): x is string => x !== null))
  expect([...hosts].filter((x) => !allowed.has(x))).toEqual([])
})
