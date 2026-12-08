// The player pill's proportions (player.css): 40px controls, a 48px main button, a plain speed value.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(path.resolve(import.meta.dirname, '../../../../src/reader/player/player.css'), 'utf8')
/** The declarations of the first rule whose selector list is exactly `selector` (outside media queries first). */
const rule = (selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf('}', at))
}

describe('player.css pill', () => {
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

describe('player.css speed popover', () => {
  it('draws the speed slider as a wide bar filled up to the value', () => {
    const r = rule('.rd-speed .os-range--vertical')
    expect(r).toMatch(/appearance:\s*none/)
    expect(r).toMatch(/width:\s*40px/)
    expect(r).toContain('var(--os-range-fill')
    expect(r).toContain('var(--os-accent)')
    expect(rule('.rd-speed .os-range--vertical::-webkit-slider-thumb')).toMatch(/appearance:\s*none/)
  })
  it('keeps a visible keyboard focus ring on the restyled slider', () => {
    expect(rule('.rd-speed .os-range--vertical:focus-visible')).toMatch(/outline:\s*2px solid var\(--os-focus\)/)
  })
  it('gives the stepper round filled buttons; the preset chips keep their border (visible on the dark overlay)', () => {
    expect(rule('.rd-speed__stepper .os-iconbtn')).toContain('var(--os-surface-raised)')
    expect(rule('.rd-speed__presets .os-chip')).not.toMatch(/border-color:\s*transparent/)
  })
})
