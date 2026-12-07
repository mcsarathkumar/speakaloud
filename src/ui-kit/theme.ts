import type { ThemeSetting } from '../shared/settings'

export type { ThemeSetting }

export function resolveTheme(setting: ThemeSetting, prefersDark: boolean): 'light' | 'dark' {
  if (setting === 'system') return prefersDark ? 'dark' : 'light'
  return setting
}

/**
 * Sets data-theme on root; follows prefers-color-scheme while 'system'. Returns a cleanup. Callers must call the
 * previous cleanup before applying a new setting (a second call without cleanup leaves the old 'system' listener running).
 * A window without matchMedia (e.g. jsdom) counts as prefersDark = false.
 */
export function applyTheme(root: HTMLElement, setting: ThemeSetting, win: Window = window): () => void {
  if (setting !== 'system') {
    root.setAttribute('data-theme', resolveTheme(setting, false))
    return () => undefined
  }
  if (typeof win.matchMedia !== 'function') {
    root.setAttribute('data-theme', resolveTheme(setting, false))
    return () => undefined
  }
  const mql = win.matchMedia('(prefers-color-scheme: dark)')
  const apply = (): void => root.setAttribute('data-theme', resolveTheme(setting, mql.matches))
  apply()
  mql.addEventListener('change', apply)
  return () => mql.removeEventListener('change', apply)
}
