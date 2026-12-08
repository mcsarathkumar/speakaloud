// The side panel's styles: tokens only, and nothing that would capture the pill's position: fixed popovers.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (f: string) => readFileSync(path.resolve(import.meta.dirname, '../../../..', f), 'utf8')
const css = read('src/pages/sidepanel/sidepanel.css').replace(/\/\*[\s\S]*?\*\//g, '')

describe('sidepanel.css', () => {
  it('uses theme tokens, no hard-coded colours', () => {
    expect(css).toContain('var(--os-text)')
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i)
  })
  it('puts no transform, filter, will-change, contain, perspective or backdrop-filter on a popover ancestor', () => {
    const bad = /(^|[;{\s])(transform|filter|will-change|contain|container-type|perspective|backdrop-filter)\s*:/
    const ancestors = /(^|[,\s])(html|body|:root|#app|\.panel|\.panel-dock|\.rd-pill)(?![-\w])[^,{]*$/
    const offending = [...css.matchAll(/([^{}]+){([^{}]*)}/g)]
      .filter(([, sel, body]) => bad.test(body!) && sel!.split(',').some((s) => ancestors.test(s.trim())))
      .map(([, sel]) => sel!.trim())
    expect(offending).toEqual([])
  })
  it('keeps the compact pill for narrow windows in player.css, shared by the viewer and the panel', () => {
    const reader = read('src/reader/player/player.css')
    expect(reader).toMatch(/@media \(max-width: 440px\)[\s\S]*\.rd-pill \.os-iconbtn \{ width: 32px/)
  })
})
