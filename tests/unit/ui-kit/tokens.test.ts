import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { contrast, over, parseHex } from '../../support/contrast'

const css = readFileSync(path.resolve(import.meta.dirname, '../../../src/ui-kit/tokens.css'), 'utf8')

function vars(selector: string): Record<string, string> {
  const esc = selector.replace(/[[\]"]/g, '\\$&')
  const m = new RegExp(`${esc}\\s*\\{([^}]*)\\}`).exec(css)
  if (!m) throw new Error(`no block for ${selector}`)
  const out: Record<string, string> = {}
  for (const d of m[1]!.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[d[1]!] = d[2]!.trim()
  return out
}

const REQUIRED = ['--os-bg', '--os-surface', '--os-surface-raised', '--os-overlay', '--os-border', '--os-text', '--os-text-muted',
  '--os-accent', '--os-accent-contrast', '--os-reading-band', '--os-reading-word', '--os-hover', '--os-danger', '--os-focus',
  '--os-radius-sm', '--os-radius-md', '--os-radius-lg', '--os-space-1', '--os-space-2', '--os-space-3', '--os-space-4',
  '--os-shadow-1', '--os-shadow-2', '--os-font']

function rgba(v: string): { rgb: [number, number, number]; a: number } {
  const m = /rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)/.exec(v)
  if (!m) throw new Error(`not rgba: ${v}`)
  return { rgb: [+m[1]!, +m[2]!, +m[3]!], a: +m[4]! }
}

const WHITE: [number, number, number] = [255, 255, 255]
const BLACK: [number, number, number] = [0, 0, 0]

describe.each(['dark', 'light'])('tokens (%s)', (theme) => {
  const v = { ...vars(':root'), ...vars(`:root[data-theme="${theme}"]`) }
  const c = (name: string) => parseHex(v[name]!)

  it('defines every required variable', () => {
    for (const k of REQUIRED) expect(v[k], k).toBeTruthy()
  })
  it('text meets 4.5:1 on surfaces', () => {
    expect(contrast(c('--os-text'), c('--os-surface'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(c('--os-text'), c('--os-bg'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(c('--os-text'), c('--os-surface-raised'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(c('--os-text-muted'), c('--os-surface'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(c('--os-text-muted'), c('--os-surface-raised'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(c('--os-accent-contrast'), c('--os-accent'))).toBeGreaterThanOrEqual(4.5)
  })
  it('UI components meet 3:1', () => {
    expect(contrast(c('--os-accent'), c('--os-surface'))).toBeGreaterThanOrEqual(3)
    expect(contrast(c('--os-focus'), c('--os-surface'))).toBeGreaterThanOrEqual(3)
    expect(contrast(c('--os-danger'), c('--os-surface'))).toBeGreaterThanOrEqual(3)
  })
  it('reading band and hover keep black page text readable over the white PDF page', () => {
    for (const k of ['--os-reading-band', '--os-reading-word', '--os-hover']) {
      const { rgb, a } = rgba(v[k]!)
      expect(contrast(BLACK, over(rgb, a, WHITE)), k).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('tokens.css structure', () => {
  it('has a dark fallback under plain :root equal to dark', () => {
    const base = vars(':root')
    const dark = vars(':root[data-theme="dark"]')
    for (const k of ['--os-bg', '--os-surface', '--os-text', '--os-accent']) expect(base[k]).toBe(dark[k])
    expect(base['--os-font']).toMatch(/system-ui/)
  })
  it('disables motion for reduced-motion users, and has a focus ring', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*--os-motion:\s*0s/)
    expect(css).toMatch(/:focus-visible\s*\{[^}]*var\(--os-focus\)/)
  })
})
