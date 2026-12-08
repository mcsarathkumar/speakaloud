import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  loadAllSites, loadSite, onAllSitesChanged, onSiteChanged, saveAllSites, saveSite,
} from '../../../src/shared/site-settings'
import { installChromeFake } from '../../support/chrome-fake'

const fake = installChromeFake()
beforeEach(() => fake.reset())

const ORIGIN = 'https://example.com'
const ALL = { sidePlayer: true, listeningBar: true, paragraphPlay: true }
const stored = async () => chrome.storage.sync.get(null)

describe('per-site settings', () => {
  it('everything is on for a site with nothing stored', async () => {
    expect(await loadSite(ORIGIN)).toEqual(ALL)
  })

  it('stores a changed site under site:<origin> in sync, and only that site', async () => {
    expect(await saveSite(ORIGIN, { listeningBar: false })).toEqual({ ...ALL, listeningBar: false })
    expect(await stored()).toEqual({ [`site:${ORIGIN}`]: { ...ALL, listeningBar: false } })
    expect(await loadSite(ORIGIN)).toEqual({ ...ALL, listeningBar: false })
    expect(await loadSite('http://example.com')).toEqual(ALL)
  })

  it('removes the key once everything is on again', async () => {
    await saveSite(ORIGIN, { sidePlayer: false })
    await saveSite(ORIGIN, { sidePlayer: true })
    expect(await stored()).toEqual({})
  })

  it('loses no patch of overlapping saves', async () => {
    await Promise.all([saveSite(ORIGIN, { sidePlayer: false }), saveSite(ORIGIN, { paragraphPlay: false })])
    expect(await loadSite(ORIGIN)).toEqual({ sidePlayer: false, listeningBar: true, paragraphPlay: false })
  })

  it('takes nothing but booleans from storage', async () => {
    await chrome.storage.sync.set({ [`site:${ORIGIN}`]: { sidePlayer: 'no', listeningBar: false, extra: 1 } })
    expect(await loadSite(ORIGIN)).toEqual({ ...ALL, listeningBar: false })
    await chrome.storage.sync.set({ [`site:${ORIGIN}`]: 5 })
    expect(await loadSite(ORIGIN)).toEqual(ALL)
  })

  it('reports changes of its own origin only, the removal included, until unsubscribed', async () => {
    const cb = vi.fn()
    const off = onSiteChanged(ORIGIN, cb)
    await saveSite('https://other.test', { sidePlayer: false })
    await chrome.storage.local.set({ [`site:${ORIGIN}`]: {} })
    expect(cb).not.toHaveBeenCalled()
    await saveSite(ORIGIN, { sidePlayer: false })
    expect(cb).toHaveBeenLastCalledWith({ ...ALL, sidePlayer: false })
    await saveSite(ORIGIN, { sidePlayer: true })
    expect(cb).toHaveBeenLastCalledWith(ALL)
    off()
    await saveSite(ORIGIN, { sidePlayer: false })
    expect(cb).toHaveBeenCalledTimes(2)
  })
})

describe('the all-sites flag', () => {
  it('is on by default, kept in local storage, and its changes are reported', async () => {
    expect(await loadAllSites()).toBe(true)
    const cb = vi.fn()
    const off = onAllSitesChanged(cb)
    await saveAllSites(false)
    expect(await chrome.storage.local.get(null)).toEqual({ allSites: false })
    expect(await stored()).toEqual({})
    expect(await loadAllSites()).toBe(false)
    await saveAllSites(true)
    expect(cb.mock.calls).toEqual([[false], [true]])
    off()
    await saveAllSites(false)
    expect(cb).toHaveBeenCalledTimes(2)
  })

  it('only an explicit false is off', async () => {
    await chrome.storage.local.set({ allSites: 'no' })
    expect(await loadAllSites()).toBe(true)
  })
})
