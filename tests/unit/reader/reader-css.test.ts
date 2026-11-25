// The player pill's proportions (reader.css): 40px controls, a 48px main button, a plain speed value.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(path.resolve(import.meta.dirname, '../../../src/reader/reader.css'), 'utf8')
/** The declarations of the first rule whose selector list is exactly `selector` (outside media queries first). */
const rule = (selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf('}', at))
}

describe('reader.css pill', () => {
  it('sizes the controls 40px and the main button 48px, spaced 10px', () => {
    expect(rule('.rd-pill .os-iconbtn')).toMatch(/width:\s*40px/)
    expect(rule('.rd-pill .os-iconbtn')).toMatch(/height:\s*40px/)
    expect(rule('.rd-pill .rd-pill__main .os-iconbtn')).toMatch(/width:\s*48px/)
    expect(rule('.rd-pill .rd-pill__main .os-iconbtn')).toMatch(/height:\s*48px/)
    expect(rule('.rd-pill')).toMatch(/gap:\s*10px/)
  })
  it('shows the speed as a plain value (no chip border or fill)', () => {
    const rules = [...css.matchAll(/([^{}]*\.rd-pill__speed[^{}]*){([^}]*)}/g)].filter((m) => !m[1]!.includes(':hover')).map((m) => m[2]!)
    expect(rules.length).toBeGreaterThan(0)
    for (const r of rules) {
      expect(r).not.toMatch(/border-color:\s*var/)
      expect(r).not.toMatch(/background:\s*var\(--os-surface-raised\)/)
    }
  })
  it('draws the progress line along the top edge in the accent colour', () => {
    expect(rule('.rd-pill__progress')).toMatch(/position:\s*absolute/)
    expect(rule('.rd-pill__progress-fill')).toContain('var(--os-accent)')
    expect(rule('.rd-pill')).toMatch(/position:\s*relative/)
  })
})
