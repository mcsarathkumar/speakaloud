// The worker's all-sites mode: the content script is registered exactly while the flag is on and <all_urls> granted.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { syncAllSites, watchAllSites } from '../../../src/background/all-sites'
import { CONTENT_SCRIPT } from '../../../src/background/tabs'
import { loadAllSites, saveAllSites, saveSite } from '../../../src/shared/site-settings'
import { FakeEvent, installChromeFake } from '../../support/chrome-fake'

const fake = installChromeFake()
let onInstalled: FakeEvent<() => unknown>
let onStartup: FakeEvent<() => unknown>

interface Scripts { registered: Record<string, unknown>[] }
interface Perms { granted: Set<string>; onAdded: FakeEvent<() => unknown>; onRemoved: FakeEvent<() => unknown> }
const registered = () => (chrome.scripting as unknown as Scripts).registered
const perms = () => chrome.permissions as unknown as Perms
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)) }
const grant = () => void perms().granted.add('<all_urls>')

const SCRIPT = {
  id: 'speakaloud-all', js: [CONTENT_SCRIPT], matches: ['http://*/*', 'https://*/*'], runAt: 'document_idle', allFrames: false,
}

beforeEach(() => {
  fake.reset()
  onInstalled = new FakeEvent()
  onStartup = new FakeEvent()
  ;(globalThis.chrome as unknown as { runtime: unknown }).runtime = { onInstalled, onStartup }
})

describe('syncAllSites', () => {
  it.each([
    { flag: false, permission: false, expected: [] },
    { flag: true, permission: false, expected: [] },
    { flag: false, permission: true, expected: [] },
    { flag: true, permission: true, expected: [SCRIPT] },
  ])('flag $flag, permission $permission', async ({ flag, permission, expected }) => {
    await saveAllSites(flag)
    if (permission) grant()
    await syncAllSites()
    expect(registered()).toEqual(expected)
  })

  it('unregisters when the flag or the permission goes, and never removes the permission', async () => {
    grant()
    await saveAllSites(true)
    await syncAllSites()
    await saveAllSites(false)
    await syncAllSites()
    expect(registered()).toEqual([])
    expect(perms().granted.has('<all_urls>')).toBe(true)
    await saveAllSites(true)
    await syncAllSites()
    perms().granted.clear()
    await syncAllSites()
    expect(registered()).toEqual([])
  })

  it('overlapping calls register once and none rejects', async () => {
    grant()
    await saveAllSites(true)
    const register = vi.spyOn(chrome.scripting, 'registerContentScripts')
    await Promise.all([syncAllSites(), syncAllSites(), syncAllSites()])
    expect(register).toHaveBeenCalledTimes(1)
  })

  it('does not reject when Chrome refuses', async () => {
    grant()
    await saveAllSites(true)
    chrome.scripting.registerContentScripts = async () => { throw new Error('no') }
    await expect(syncAllSites()).resolves.toBeUndefined()
  })
})

describe('watchAllSites', () => {
  const on = async () => {
    grant()
    await saveAllSites(true)
  }

  it.each([
    ['install', () => onInstalled.dispatch()],
    ['startup', () => onStartup.dispatch()],
    ['a granted permission', () => perms().onAdded.dispatch()],
  ])('syncs on %s', async (_name, fire) => {
    await on()
    watchAllSites()
    await flush()
    expect(registered()).toEqual([])
    fire()
    await flush()
    expect(registered()).toEqual([SCRIPT])
  })

  it('a removed <all_urls> turns the flag off, so a later grant (e.g. for a PDF) does not turn the mode on', async () => {
    grant()
    await saveAllSites(true)
    watchAllSites()
    perms().granted.clear()
    perms().onRemoved.dispatch()
    await flush()
    expect(await loadAllSites()).toBe(false)
    grant()
    perms().onAdded.dispatch()
    await flush()
    expect(registered()).toEqual([])
  })

  it('removing another permission keeps the mode while <all_urls> is held', async () => {
    grant()
    await saveAllSites(true)
    watchAllSites()
    perms().onRemoved.dispatch()
    await flush()
    expect(await loadAllSites()).toBe(true)
    expect(registered()).toEqual([SCRIPT])
  })

  it('syncs on a flag change and on a removed permission', async () => {
    grant()
    watchAllSites()
    await saveAllSites(true)
    await flush()
    expect(registered()).toEqual([SCRIPT])
    perms().granted.clear()
    perms().onRemoved.dispatch()
    await flush()
    expect(registered()).toEqual([])
  })

  it('ignores other storage changes', async () => {
    const get = vi.spyOn(chrome.scripting, 'getRegisteredContentScripts')
    watchAllSites()
    await saveSite('https://example.com', { sidePlayer: false })
    await chrome.storage.local.set({ other: 1 })
    await flush()
    expect(get).not.toHaveBeenCalled()
  })
})
