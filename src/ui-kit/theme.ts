export type ThemeSetting = 'system' | 'light' | 'dark'

export function resolveTheme(setting: ThemeSetting, prefersDark: boolean): 'light' | 'dark' {
  if (setting === 'system') return prefersDark ? 'dark' : 'light'
  return setting
}

/** Sets data-theme on root; follows prefers-color-scheme while 'system'. Returns a cleanup. */
export function applyTheme(root: HTMLElement, setting: ThemeSetting, win: Window = window): () => void {
  const mql = win.matchMedia('(prefers-color-scheme: dark)')
  const apply = (): void => root.setAttribute('data-theme', resolveTheme(setting, mql.matches))
  apply()
  if (setting !== 'system') return () => undefined
  mql.addEventListener('change', apply)
  return () => mql.removeEventListener('change', apply)
}
