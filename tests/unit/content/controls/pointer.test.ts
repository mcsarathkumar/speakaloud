import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOverlay, type Overlay } from '../../../../src/content/host'
import { itemAtPoint } from '../../../../src/content/controls/pointer'
import type { PlaybackEvent } from '../../../../src/shared/messages'
import { saveSettings } from '../../../../src/shared/settings'
import type { PlaybackState } from '../../../../src/shared/types'
import { extractPage, type ReaderDoc } from '../../../../src/text/extract'
import { installChromeFake } from '../../../support/chrome-fake'
import { at, stubLayout } from '../../../support/page-layout'

// jsdom's events are all untrusted: here they stand for the user's (see trust.test.tsx).
vi.mock('../../../../src/content/is-trusted', () => ({ isTrusted: () => true }))

const fake = installChromeFake()
let overlay: Overlay
let sent: unknown[]
let doc: ReaderDoc

// Items: 0 title, 1 "Alpha beta.", 2 "Gamma delta.", 3 "Epsilon link words zeta."
const PAGE = '<h1>Title here</h1><p>Alpha beta. Gamma delta.</p><p>Epsilon <a href="#x">link words</a> zeta.</p>'

const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms))
const state = (status: PlaybackState['status'], total = 4): PlaybackEvent =>
  ({ type: 'evt/state', state: { status, index: 0, total, voice: 'v', speed: 1 }, sourceTabId: 1 })
const para = (n: number) => document.querySelectorAll('p')[n]!
const root = () => document.querySelector('speakaloud-overlay')!.shadowRoot!
const hover = () => root().querySelectorAll('[data-os-band="hover"]')
const move = (target: Element, p: { x: number; y: number }) =>
  target.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, composed: true, clientX: p.x, clientY: p.y }))
const click = (target: Element, p: { x: number; y: number }, init: MouseEventInit = {}) => {
  const e = new MouseEvent('click', { bubbles: true, composed: true, cancelable: true, detail: 1, button: 0, clientX: p.x, clientY: p.y, ...init })
  target.dispatchEvent(e)
  return e
}
/** A click in "Gamma delta.", then the double-click delay. */
const clickGamma = async (init?: MouseEventInit, target: Element = para(0)) => {
  const e = click(target, at(1, 14), init)
  await wait(330)
  return e
}

beforeEach(async () => {
  fake.reset()
  document.documentElement.querySelectorAll('speakaloud-overlay, speakaloud-listen').forEach((e) => e.remove())
  document.body.innerHTML = PAGE
  document.getSelection()!.removeAllRanges()
  stubLayout()
  doc = extractPage(document) as ReaderDoc
  sent = []
  overlay = createOverlay({ win: window, send: (m) => void sent.push(m) })
  overlay.show()
  overlay.setRead(doc)
  await wait()
  overlay.onEvent(state('playing'))
})
afterEach(() => {
  overlay.destroy()
  vi.restoreAllMocks()
})

describe('itemAtPoint', () => {
  it('is the sentence whose characters are under the point, on a shared line too', () => {
    expect(itemAtPoint(doc, at(1, 2).x, at(1, 2).y, window)).toBe(1)
    expect(itemAtPoint(doc, at(1, 14).x, at(1, 14).y, window)).toBe(2)
    expect(itemAtPoint(doc, at(2, 10).x, at(2, 10).y, window)).toBe(3)
  })

  it('is null off the text: the caret API alone would give the nearest character', () => {
    expect(itemAtPoint(doc, 590, at(1, 0).y, window)).toBeNull()
    expect(itemAtPoint(doc, at(1, 2).x, at(1, 0).y + 40, window)).toBeNull()
    expect(itemAtPoint(doc, 5, 5, window)).toBeNull()
  })

  it('falls back to caretRangeFromPoint, and is null with neither API', () => {
    const d = document as unknown as { caretPositionFromPoint?: unknown; caretRangeFromPoint?: unknown }
    const position = d.caretPositionFromPoint as (x: number, y: number) => { offsetNode: Node; offset: number }
    d.caretPositionFromPoint = undefined
    d.caretRangeFromPoint = (x: number, y: number) => {
      const p = position(x, y)
      return { startContainer: p.offsetNode, startOffset: p.offset }
    }
    expect(itemAtPoint(doc, at(1, 14).x, at(1, 14).y, window)).toBe(2)
    d.caretRangeFromPoint = undefined
    expect(itemAtPoint(doc, at(1, 14).x, at(1, 14).y, window)).toBeNull()
  })
})

describe('hover tint', () => {
  it('tints the sentence under the pointer while a read is loaded, and clears off the text', async () => {
    move(para(0), at(1, 14))
    await wait()
    expect(hover()).toHaveLength(1)
    expect((hover()[0] as HTMLElement).style.width).toBe(`${'Gamma delta.'.length * 5 + 8}px`)
    move(document.body, { x: 5, y: 5 })
    await wait()
    expect(hover()).toHaveLength(0)
  })

  it('none without a loaded read', async () => {
    overlay.onEvent(state('idle'))
    move(para(0), at(1, 14))
    await wait()
    expect(hover()).toHaveLength(0)
  })

  it('goes when the read ends', async () => {
    move(para(0), at(1, 14))
    await wait()
    overlay.onEvent(state('idle'))
    expect(hover()).toHaveLength(0)
  })

  it('none with clickToListen off', async () => {
    await saveSettings({ clickToListen: false })
    move(para(0), at(1, 14))
    await wait()
    expect(hover()).toHaveLength(0)
  })

  it('none over a link', async () => {
    move(para(1).querySelector('a')!, at(2, 10))
    await wait()
    expect(hover()).toHaveLength(0)
  })
})

describe('click to jump', () => {
  it('a plain click jumps to the sentence after 300 ms, and is not prevented', async () => {
    const e = click(para(0), at(1, 14))
    await wait(200)
    expect(sent).toEqual([])
    await wait(150)
    expect(sent).toEqual([{ type: 'cmd/jump', index: 2 }])
    expect(e.defaultPrevented).toBe(false)
  })

  it.each(['paused', 'loading'] as const)('also with a %s read', async (status) => {
    overlay.onEvent(state(status))
    await clickGamma()
    expect(sent).toEqual([{ type: 'cmd/jump', index: 2 }])
  })

  it('not without a loaded read', async () => {
    overlay.onEvent(state('idle'))
    await clickGamma()
    expect(sent).toEqual([])
  })

  it('not with clickToListen off', async () => {
    await saveSettings({ clickToListen: false })
    await clickGamma()
    expect(sent).toEqual([])
  })

  it('not with another button', async () => {
    await clickGamma({ button: 1 })
    expect(sent).toEqual([])
  })

  it.each(['ctrlKey', 'metaKey', 'shiftKey', 'altKey'] as const)('not with %s', async (key) => {
    await clickGamma({ [key]: true })
    expect(sent).toEqual([])
  })

  it('not with a text selection', async () => {
    const range = document.createRange()
    range.selectNodeContents(para(0))
    document.getSelection()!.addRange(range)
    await clickGamma()
    expect(sent).toEqual([])
  })

  it('not when text got selected during the delay', async () => {
    click(para(0), at(1, 14))
    const range = document.createRange()
    range.selectNodeContents(para(0))
    document.getSelection()!.addRange(range)
    await wait(330)
    expect(sent).toEqual([])
  })

  it.each([
    '<a href="#y">x</a>', '<button>x</button>', '<input>', '<select></select>', '<textarea></textarea>',
    '<details><summary>x</summary></details>', '<label>x</label>', '<video></video>', '<audio></audio>',
    '<span contenteditable="true">x</span>', '<span role="button">x</span>', '<span role="link">x</span>',
    '<span role="tab">x</span>', '<span role="menuitem">x</span>', '<span role="checkbox">x</span>',
    '<span role="switch">x</span>', '<span role="option">x</span>', '<span onclick="void 0">x</span>',
  ])('not inside %s', async (markup) => {
    const box = document.createElement('span')
    box.innerHTML = markup
    para(0).append(box)
    const target = box.querySelector('summary') ?? box.firstElementChild!
    const inner = document.createElement('i')
    target.append(inner)
    await clickGamma(undefined, inner)
    expect(sent).toEqual([])
  })

  it('not when the page removed what was clicked, uncovering text the user did not click', async () => {
    const cover = document.createElement('div')
    document.body.append(cover) // e.g. a dropdown lying over the paragraph
    cover.addEventListener('click', () => cover.remove())
    await clickGamma(undefined, cover)
    expect(cover.isConnected).toBe(false)
    expect(sent).toEqual([])
  })

  it('not on something outside the sentence\'s block, even if it stays', async () => {
    const cover = document.createElement('div')
    document.body.append(cover)
    await clickGamma(undefined, cover)
    expect(sent).toEqual([])
  })

  it('an onclick on <body> or <html> (an old touch workaround) does not switch click-to-jump off', async () => {
    document.body.setAttribute('onclick', '')
    document.documentElement.setAttribute('onclick', '')
    await clickGamma()
    document.body.removeAttribute('onclick')
    document.documentElement.removeAttribute('onclick')
    expect(sent).toEqual([{ type: 'cmd/jump', index: 2 }])
  })

  it('an onclick on a wrapper around the article does not switch click-to-jump or the tint off', async () => {
    const wrapper = document.createElement('div')
    wrapper.setAttribute('onclick', 'void 0')
    wrapper.append(...document.body.childNodes)
    document.body.append(wrapper)
    overlay.setRead(extractPage(document) as ReaderDoc) // moving the text collapsed the old ranges
    move(para(0), at(1, 14))
    await wait()
    expect(hover()).toHaveLength(1)
    await clickGamma()
    expect(sent).toEqual([{ type: 'cmd/jump', index: 2 }])
  })

  it('an onclick on the sentence\'s own block is the page\'s click: no jump, no tint', async () => {
    para(0).setAttribute('onclick', 'void 0')
    move(para(0), at(1, 14))
    await wait()
    expect(hover()).toHaveLength(0)
    await clickGamma()
    expect(sent).toEqual([])
  })

  it('not when the page prevented it', async () => {
    para(0).addEventListener('click', (e) => e.preventDefault())
    await clickGamma()
    expect(sent).toEqual([])
  })

  it('not when a second click follows within 300 ms (nor from that second click)', async () => {
    click(para(0), at(1, 14))
    await wait(100)
    click(para(0), at(1, 14), { detail: 2 })
    await wait(330)
    expect(sent).toEqual([])
  })

  it('not when the pointer is pressed again within 300 ms', async () => {
    click(para(0), at(1, 14))
    para(0).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    await wait(330)
    expect(sent).toEqual([])
  })

  it('not off the text', async () => {
    click(para(0), { x: 590, y: at(1, 0).y })
    await wait(330)
    expect(sent).toEqual([])
  })

  it('a hidden layer listens to nothing', async () => {
    overlay.hide()
    await clickGamma()
    expect(sent).toEqual([])
  })

  it('a new read drops a pending jump', async () => {
    click(para(0), at(1, 14))
    overlay.setRead({ ...doc })
    await wait(330)
    expect(sent).toEqual([])
  })
})
