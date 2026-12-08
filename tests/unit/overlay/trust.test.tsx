// The page can reach our open shadow roots and our window listeners: nothing it synthesizes (element.click(),
// dispatchEvent) may send a command or change the read. `real.trust` stands in for a user's event.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOverlay, type Overlay } from '../../../src/content/overlay/host'
import { CLICK_DELAY_MS } from '../../../src/highlight/sentence-pointer'
import type { PlaybackStatus } from '../../../src/shared/types'
import { extractPage, type ReaderDoc } from '../../../src/text/extract'
import { installChromeFake } from '../../support/chrome-fake'

const real = vi.hoisted(() => ({ trust: false }))
vi.mock('../../../src/content/overlay/is-trusted', async (original) => {
  const actual = await original<typeof import('../../../src/content/overlay/is-trusted')>()
  return { isTrusted: (e: Event) => real.trust || actual.isTrusted(e) }
})

const fake = installChromeFake()
let overlay: Overlay
let sent: { type: string }[]
let top: number

const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms))
const root = () => document.querySelector('openspeech-overlay')!.shadowRoot!
const el = (label: string) => root().querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
const barButton = () => document.querySelector('openspeech-listen')!.shadowRoot!.querySelector('button')!
const paraButton = () => root().querySelector<HTMLButtonElement>('.os-para-play')!
const state = (status: PlaybackStatus, total = 3) =>
  ({ type: 'evt/state', state: { status, index: 0, total, voice: 'v', speed: 1 }, sourceTabId: 1 }) as const
const paragraph = () => document.querySelectorAll('p')[1]!
const move = () => paragraph().dispatchEvent(
  new PointerEvent('pointermove', { bubbles: true, composed: true, clientX: 105, clientY: 310 }),
)
/** A click on the page's own text, as page script (or, with real.trust, the user) makes it. */
const clickText = () => paragraph().dispatchEvent(
  new MouseEvent('click', { bubbles: true, composed: true, cancelable: true, detail: 1, button: 0, clientX: 105, clientY: 310 }),
)

/** `act` untrusted sends nothing; the same act by the user does. */
async function onlyForTheUser(act: () => void, expected: object[]): Promise<void> {
  act()
  await wait(CLICK_DELAY_MS + 50)
  expect(sent).toEqual([])
  real.trust = true
  act()
  await wait(CLICK_DELAY_MS + 50)
  expect(sent).toEqual(expected)
}

beforeEach(async () => {
  real.trust = false
  fake.reset()
  document.body.innerHTML = '<h1>Title here</h1><p>Alpha beta gamma.</p><p>Delta epsilon.</p>'
  top = 300
  Range.prototype.getClientRects = function () {
    return [{ left: 100, top, right: 200, bottom: top + 20 }] as unknown as DOMRectList
  }
  Element.prototype.scrollIntoView = vi.fn() as unknown as Element['scrollIntoView']
  ;(document as unknown as { caretPositionFromPoint: unknown }).caretPositionFromPoint = () =>
    ({ offsetNode: paragraph().firstChild, offset: 2 })
  sent = []
  overlay = createOverlay({ win: window, send: (m) => void sent.push(m) })
  overlay.show()
  overlay.setPreview((o) => extractPage(document, o) as ReaderDoc)
  await wait()
})
afterEach(() => {
  overlay.destroy()
  delete (document as unknown as { caretPositionFromPoint?: unknown }).caretPositionFromPoint
})

const playing = async () => {
  overlay.setRead(extractPage(document) as ReaderDoc)
  overlay.onEvent(state('playing'))
  overlay.onEvent({ type: 'evt/sentence', index: 0, sourceTabId: 1 })
  await wait()
}

describe('untrusted events', () => {
  it.each([
    ['Pause', { type: 'cmd/pause' }],
    ['Previous sentence', { type: 'cmd/prev' }],
    ['Next sentence', { type: 'cmd/next' }],
    ['Speed: 1×', { type: 'page/open-panel' }],
    ['Settings', { type: 'page/open-panel' }],
  ])('rail %s', async (label, message) => {
    await playing()
    await onlyForTheUser(() => el(label).click(), [message])
  })

  it('rail Close', async () => {
    await playing()
    el('Close').click()
    expect(document.querySelector('openspeech-overlay')).not.toBeNull()
    expect(sent).toEqual([])
    real.trust = true
    el('Close').click()
    expect(sent).toEqual([{ type: 'cmd/stop' }])
    expect(document.querySelector('openspeech-overlay')).toBeNull()
  })

  it('the error message\'s Dismiss', async () => {
    overlay.onEvent({
      type: 'evt/state', sourceTabId: 1,
      state: { status: 'error', index: 0, total: 0, voice: 'v', speed: 1, error: { kind: 'no-text', message: 'Nope.' } },
    })
    el('Dismiss').click()
    await wait()
    expect(root().querySelector('[role="alert"]')).not.toBeNull()
    real.trust = true
    el('Dismiss').click()
    await wait()
    expect(root().querySelector('[role="alert"]')).toBeNull()
  })

  it('the listening bar', async () => {
    await onlyForTheUser(() => barButton().click(), [{ type: 'page/read' }])
  })

  it('a listening bar button the page moved out of our shadow root', async () => {
    const button = barButton()
    document.body.append(button)
    button.click()
    expect(sent).toEqual([])
  })

  it('paragraph play', async () => {
    move()
    await wait()
    await onlyForTheUser(() => paraButton().click(), [{ type: 'page/read', startIndex: 2 }])
  })

  it('click to jump', async () => {
    await playing()
    await onlyForTheUser(() => void clickText(), [{ type: 'cmd/jump', index: 2 }])
  })

  it('"scroll to listening" does not scroll or follow again', async () => {
    await playing()
    top = 5000
    window.dispatchEvent(new Event('wheel'))
    window.dispatchEvent(new Event('scroll'))
    await wait()
    const chip = () => root().querySelector<HTMLButtonElement>('.rd-scroll-to')
    const scroll = Element.prototype.scrollIntoView as unknown as ReturnType<typeof vi.fn>
    scroll.mockClear()
    chip()!.click()
    await wait()
    expect(scroll).not.toHaveBeenCalled()
    expect(chip()).not.toBeNull()
    real.trust = true
    chip()!.click()
    await wait()
    expect(scroll).toHaveBeenCalled()
  })

  it('a pagehide the page dispatches forgets nothing', async () => {
    await playing()
    window.dispatchEvent(new Event('pagehide'))
    expect(el('Pause')).not.toBeNull()
    real.trust = true
    window.dispatchEvent(new Event('pagehide'))
    expect(document.querySelector('openspeech-overlay')).toBeNull()
  })
})
