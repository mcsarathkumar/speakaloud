import type { Settings, ThemeSetting } from '../../shared/settings'

export type { ThemeSetting }

export function resolveTheme(setting: ThemeSetting, prefersDark: boolean): 'light' | 'dark' {
  if (setting === 'system') return prefersDark ? 'dark' : 'light'
  return setting
}

/** The saved settings that decide how the extension looks. */
export type Appearance = Pick<Settings, 'theme' | 'cursorColor'>

/**
 * Sets data-theme (light or dark) and data-cursor (the colour theme, themes.css) on root; follows prefers-color-scheme
 * while 'system'. Returns a cleanup. Callers must call the previous cleanup before applying new settings (a second call
 * without cleanup leaves the old 'system' listener running). A window without matchMedia (e.g. jsdom) counts as
 * prefersDark = false.
 */
export function applyTheme(root: HTMLElement, { theme, cursorColor }: Appearance, win: Window = window): () => void {
  root.setAttribute('data-cursor', cursorColor)
  if (theme !== 'system' || typeof win.matchMedia !== 'function') {
    root.setAttribute('data-theme', resolveTheme(theme, false))
    return () => undefined
  }
  const mql = win.matchMedia('(prefers-color-scheme: dark)')
  const apply = (): void => root.setAttribute('data-theme', resolveTheme(theme, mql.matches))
  apply()
  mql.addEventListener('change', apply)
  return () => mql.removeEventListener('change', apply)
}
