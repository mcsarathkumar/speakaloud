import { describe, expect, it } from 'vitest'
import { applyTheme, resolveTheme } from '../../../src/ui-kit/theme'

function fakeWin(initialDark: boolean) {
  let dark = initialDark
  const listeners = new Set<() => void>()
  const mql = {
    get matches() { return dark },
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  }
  const win = { matchMedia: () => mql } as unknown as Window
  return { win, listeners, set(v: boolean) { dark = v; [...listeners].forEach((l) => l()) } }
}

describe('resolveTheme', () => {
  it('resolves system by preference and honours explicit settings', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
    expect(resolveTheme('light', true)).toBe('light')
    expect(resolveTheme('dark', false)).toBe('dark')
  })
})

describe('applyTheme', () => {
  it('sets data-theme and follows prefers-color-scheme only when system', () => {
    const root = document.createElement('div')
    const f = fakeWin(true)
    const stop = applyTheme(root, 'system', f.win)
    expect(root.getAttribute('data-theme')).toBe('dark')
    f.set(false)
    expect(root.getAttribute('data-theme')).toBe('light')
    stop()
    expect(f.listeners.size).toBe(0)
    f.set(true)
    expect(root.getAttribute('data-theme')).toBe('light')
  })

  it('ignores media changes for explicit light/dark', () => {
    for (const s of ['light', 'dark'] as const) {
      const root = document.createElement('div')
      const f = fakeWin(false)
      const stop = applyTheme(root, s, f.win)
      f.set(true)
      f.set(false)
      expect(root.getAttribute('data-theme')).toBe(s)
      stop()
    }
  })

  it('works with a window that has no matchMedia, for every setting', () => {
    const win = {} as unknown as Window
    for (const [setting, expected] of [['system', 'light'], ['light', 'light'], ['dark', 'dark']] as const) {
      const root = document.createElement('div')
      const stop = applyTheme(root, setting, win)
      expect(root.getAttribute('data-theme')).toBe(expected)
      expect(() => stop()).not.toThrow()
    }
  })

  it('does not touch matchMedia for explicit light/dark', () => {
    let calls = 0
    const win = { matchMedia: () => { calls++; throw new Error('should not be called') } } as unknown as Window
    applyTheme(document.createElement('div'), 'dark', win)()
    applyTheme(document.createElement('div'), 'light', win)()
    expect(calls).toBe(0)
  })

  it('works under plain jsdom with the default window', () => {
    const root = document.createElement('div')
    expect(() => applyTheme(root, 'system')()).not.toThrow()
    expect(root.getAttribute('data-theme')).toBe('light')
  })
})
