// The colour tokens as a page would see them for one light/dark theme and one colour theme: tokens.css and themes.css
// read, var() followed and color-mix() worked out. Opaque colours come out as #rrggbb, translucent ones as rgba().
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseHex, type Rgb } from './contrast'

export const readCss = (file: string): string =>
  readFileSync(path.resolve(import.meta.dirname, '../..', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

export interface Rule { selectors: string[]; vars: Record<string, string> }

export const rules = (css: string): Rule[] =>
  [...css.replace(/@import[^;]+;/g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({
    selectors: selectors!.split(',').map((s) => s.trim()),
    vars: Object.fromEntries([...body!.matchAll(/((?:--)?[\w-]+)\s*:\s*([^;]+);/g)].map((d) => [d[1]!, d[2]!.trim()])),
  }))

const NAMED: Record<string, string> = { white: '#ffffff', black: '#000000' }
const hex = (rgb: Rgb): string => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')

function resolve(value: string, vars: Record<string, string>): string {
  const flat = value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => resolve(vars[name] ?? '', vars))
  const mix = /^color-mix\(in srgb, (.+) (\d+)%, (white|black|transparent)\)$/.exec(flat)
  if (!mix) return flat
  const [, colour, percent, other] = mix
  const share = Number(percent) / 100
  const rgb = parseHex(colour!)
  if (other === 'transparent') return `rgba(${rgb.join(', ')}, ${share})`
  const base = parseHex(NAMED[other!]!)
  return hex(rgb.map((v, i) => v * share + base[i]! * (1 - share)) as Rgb)
}

export function themeVars(mode: 'light' | 'dark', colour: string): Record<string, string> {
  const wanted = [':root', `[data-cursor="${colour}"]`, `:root[data-theme="${mode}"]`]
  const found = [...rules(readCss('src/ui/kit/themes.css')), ...rules(readCss('src/ui/kit/tokens.css'))]
  // In order of strength: the plain :root, then the colour, then the light or dark block.
  const vars = Object.assign({}, ...wanted.flatMap((s) => found.filter((r) => r.selectors.includes(s)).map((r) => r.vars))) as Record<string, string>
  return Object.fromEntries(Object.entries(vars).map(([name, value]) => [name, resolve(value, vars)]))
}
