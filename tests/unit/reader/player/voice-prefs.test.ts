import { beforeEach, describe, expect, it } from 'vitest'
import { installChromeFake } from '../../../support/chrome-fake'
import { loadVoicePrefs, noteRecent, toggleFavourite } from '../../../../src/reader/player/voice-prefs'
import { styleOf } from '../../../../src/reader/player/voice-catalog'

beforeEach(() => { installChromeFake() })

describe('voice prefs', () => {
  it('keeps recents most recent first, without duplicates, at most 5', async () => {
    for (const n of ['a', 'b', 'c', 'd', 'e', 'f', 'c']) await noteRecent(n)
    expect((await loadVoicePrefs()).recents).toEqual(['c', 'f', 'e', 'd', 'b'])
  })
  it('persists favourites in chrome.storage.local and toggles them off', async () => {
    await toggleFavourite('Delia')
    await toggleFavourite('Hugh')
    expect(((await chrome.storage.local.get('voicePrefs')) as { voicePrefs: { favourites: string[]; recents: string[] } }).voicePrefs.favourites).toEqual(['Delia', 'Hugh'])
    await toggleFavourite('Delia')
    expect((await loadVoicePrefs()).favourites).toEqual(['Hugh'])
  })
  it('ignores malformed stored data', async () => {
    await chrome.storage.local.set({ voicePrefs: { favourites: 3, recents: ['x', 1] } })
    expect(await loadVoicePrefs()).toEqual({ favourites: [], recents: ['x'] })
  })
})

describe('styleOf', () => {
  it('labels the shipped names and nothing else', () => {
    expect(styleOf('Delia')).toBe('Standard')
    expect(styleOf('default')).toBe('Standard')
    expect(styleOf('The Snow Queen')).toBe('Character')
    expect(styleOf('alba')).toBe('Unlabelled')
  })
})
