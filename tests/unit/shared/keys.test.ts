// The in-page shortcut rules: which key presses the reader claims, and which belong to the page or a control.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claimsKey, isKeyOwner, readerKeyAction, type KeyLike } from '../../../src/shared/keys'

beforeEach(() => {
  document.body.innerHTML = `<main id="main"><input id="search" type="search" /><button id="btn">b</button>
    <div id="slider" role="slider" tabindex="0"></div><div id="dlg" role="dialog"><span id="inside">x</span></div></main>`
})
afterEach(() => { document.body.innerHTML = '' })

const ev = (o: Partial<KeyLike>): KeyLike => ({
  key: '', code: '', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false, defaultPrevented: false,
  target: document.body, ...o,
})
const at = (id: string) => document.getElementById(id)

describe('readerKeyAction', () => {
  const cases: [string, Partial<KeyLike>, ReturnType<typeof readerKeyAction>][] = [
    ['Space on the body', { key: ' ', code: 'Space' }, 'toggle'],
    ['Space by key only', { key: ' ', code: '' }, 'toggle'],
    ['Shift+Space', { key: ' ', code: 'Space', shiftKey: true }, null],
    ['Ctrl+Space', { key: ' ', code: 'Space', ctrlKey: true }, null],
    ['Space repeat', { key: ' ', code: 'Space', repeat: true }, null],
    ['Alt+S (mac key)', { altKey: true, key: 'ß', code: 'KeyS' }, 'slower'],
    ['Alt+D (mac key) repeat', { altKey: true, key: '∂', code: 'KeyD', repeat: true }, 'faster'],
    ['Alt+W', { altKey: true, key: 'w', code: 'KeyW' }, 'prev'],
    ['Alt+E', { altKey: true, key: 'e', code: 'KeyE' }, 'next'],
    ['Alt+E repeat', { altKey: true, key: 'e', code: 'KeyE', repeat: true }, null],
    ['Alt+W repeat', { altKey: true, key: 'w', code: 'KeyW', repeat: true }, null],
    ['Alt+A (the manifest command owns it)', { altKey: true, key: 'a', code: 'KeyA' }, null],
    ['Ctrl+Alt+S', { altKey: true, ctrlKey: true, key: 's', code: 'KeyS' }, null],
    ['Meta+Alt+S', { altKey: true, metaKey: true, key: 's', code: 'KeyS' }, null],
    ['Shift+Alt+S', { altKey: true, shiftKey: true, key: 'S', code: 'KeyS' }, null],
    ['Shift+Alt+W', { altKey: true, shiftKey: true, key: 'W', code: 'KeyW' }, 'prev-paragraph'],
    ['Shift+Alt+E', { altKey: true, shiftKey: true, key: 'E', code: 'KeyE' }, 'next-paragraph'],
    ['Shift+Alt+E repeat', { altKey: true, shiftKey: true, key: 'E', code: 'KeyE', repeat: true }, null],
    ['plain S', { key: 's', code: 'KeyS' }, null],
    ['already handled', { key: ' ', code: 'Space', defaultPrevented: true }, null],
    ['composing', { key: ' ', code: 'Space', isComposing: true }, null],
  ]
  for (const [name, e, want] of cases) {
    it(`${name} -> ${want}`, () => {
      expect(readerKeyAction(ev(e))).toBe(want)
      expect(claimsKey(ev(e))).toBe(want !== null)
    })
  }

  for (const [name, id] of [['a search input', 'search'], ['a button', 'btn'], ['a slider', 'slider'], ['a dialog', 'inside']] as const) {
    it(`Space in ${name} is not claimed`, () => {
      expect(readerKeyAction(ev({ key: ' ', code: 'Space', target: at(id) }))).toBeNull()
    })
  }
  it('is not claimed while a modal is open anywhere', () => {
    document.body.insertAdjacentHTML('beforeend', '<div aria-modal="true"></div>')
    expect(readerKeyAction(ev({ key: ' ', code: 'Space' }))).toBeNull()
    expect(readerKeyAction(ev({ altKey: true, key: 'd', code: 'KeyD' }))).toBeNull()
  })
})

describe('isKeyOwner', () => {
  it('knows the owners and ignores the body and non-elements', () => {
    expect(isKeyOwner(at('search'))).toBe(true)
    expect(isKeyOwner(at('main'))).toBe(false)
    expect(isKeyOwner(document.body)).toBe(false)
    expect(isKeyOwner(null)).toBe(false)
    expect(isKeyOwner(window)).toBe(false)
  })
  it('knows links, menus, listboxes, radiogroups and switches', () => {
    document.body.innerHTML = '<a href="#x" id="a">l</a><div role="menu"><i id="m"></i></div><div role="listbox"><i id="l"></i></div><div role="radiogroup"><i id="r"></i></div><div role="switch" id="sw"></div><a id="plain">p</a>'
    for (const id of ['a', 'm', 'l', 'r', 'sw']) expect(isKeyOwner(at(id)), id).toBe(true)
    expect(isKeyOwner(at('plain'))).toBe(false)
  })
})
