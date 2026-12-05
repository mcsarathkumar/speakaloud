// The per-site switches on the page: the rail, the listening bar and paragraph play, applied live.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createOverlay, type Overlay } from '../../../src/content/overlay/host'
import { saveSite } from '../../../src/shared/site-settings'
import { extractPage, type ReaderDoc } from '../../../src/text/extract'
import { installChromeFake } from '../../support/chrome-fake'

const fake = installChromeFake()
let overlay: Overlay

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms))
const root = () => document.querySelector('openspeech-overlay')!.shadowRoot!
const rail = () => root().querySelector('[role="toolbar"]')
const bar = () => document.querySelector('openspeech-listen')
const para = () => root().querySelector('.os-para-play')
const hover = async () => {
  document.querySelector('p')!.dispatchEvent(
    new PointerEvent('pointermove', { bubbles: true, composed: true, clientX: 50, clientY: 310 }),
  )
  await tick()
}

async function open(): Promise<void> {
  overlay = createOverlay({ win: window, send: () => {} })
  overlay.show()
  overlay.setPreview((o) => extractPage(document, o) as ReaderDoc)
  await tick()
}

beforeEach(() => {
  fake.reset()
  document.body.innerHTML = '<h1>Title here</h1><p>Alpha beta gamma.</p><p>Delta epsilon.</p>'
  Range.prototype.getClientRects = function () {
    return [{ left: 100, top: 300, right: 200, bottom: 320 }] as unknown as DOMRectList
  }
  Element.prototype.scrollIntoView = () => {}
})
afterEach(() => overlay.destroy())

describe('per-site switches', () => {
  it('with everything on there is a rail, a bar and paragraph play', async () => {
    await open()
    await hover()
    expect(rail()).not.toBeNull()
    expect(bar()).not.toBeNull()
    expect(para()).not.toBeNull()
  })

  it('each switch hides its own part, live, and brings it back', async () => {
    await open()
    await hover()

    await saveSite(location.origin, { sidePlayer: false })
    await tick()
    expect(rail()).toBeNull()
    expect(bar()).not.toBeNull()
    expect(para()).not.toBeNull()

    await saveSite(location.origin, { sidePlayer: true, listeningBar: false })
    await tick()
    expect(rail()).not.toBeNull()
    expect(bar()).toBeNull()
    await hover()
    expect(para()).not.toBeNull()

    await saveSite(location.origin, { listeningBar: true, paragraphPlay: false })
    await tick()
    expect(bar()).not.toBeNull()
    expect(para()).toBeNull()
    await hover()
    expect(para()).toBeNull()

    await saveSite(location.origin, { paragraphPlay: true })
    await tick()
    await hover()
    expect(para()).not.toBeNull()
  })

  it('a site switched off before the layer is shown never gets those parts', async () => {
    await saveSite(location.origin, { sidePlayer: false, listeningBar: false, paragraphPlay: false })
    await open()
    await hover()
    expect(rail()).toBeNull()
    expect(bar()).toBeNull()
    expect(para()).toBeNull()
  })

  it('another site\'s switches change nothing', async () => {
    await saveSite('https://other.test', { sidePlayer: false, listeningBar: false })
    await open()
    expect(rail()).not.toBeNull()
    expect(bar()).not.toBeNull()
  })

  it('stops listening once destroyed', async () => {
    await open()
    overlay.destroy()
    await saveSite(location.origin, { sidePlayer: false })
    await tick()
    expect(document.querySelector('openspeech-overlay')).toBeNull()
  })
})
