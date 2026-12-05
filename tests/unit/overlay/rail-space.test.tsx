import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createOverlay, type Overlay } from '../../../src/content/overlay/host'
import { extractPage } from '../../../src/text/extract'
import { installChromeFake } from '../../support/chrome-fake'
import { stubLayout } from '../../support/page-layout'

// jsdom's events are all untrusted: here they stand for the user's (see trust.test.tsx).
vi.mock('../../../src/content/overlay/is-trusted', () => ({ isTrusted: () => true }))

const fake = installChromeFake()
let overlay: Overlay
let sent: unknown[]
const WIDE = window.innerWidth

// The longest line is 60 characters: with the layout stub its text ends at x = 400.
const PAGE = `<h1>Title</h1><p>${'word '.repeat(11)}word.</p>`

const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms))
const root = () => document.querySelector('openspeech-overlay')!.shadowRoot!
const rail = () => root().querySelector('[role="toolbar"]')
const toggle = () => root().querySelector<HTMLButtonElement>('.os-rail-toggle')
const resize = async (width: number) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  window.dispatchEvent(new Event('resize'))
  await wait()
}

beforeEach(async () => {
  fake.reset()
  document.documentElement.querySelectorAll('openspeech-overlay, openspeech-listen').forEach((e) => e.remove())
  document.body.innerHTML = PAGE
  stubLayout()
  sent = []
  overlay = createOverlay({ win: window, send: (m) => void sent.push(m) })
  overlay.show()
  overlay.setPreview(() => {
    const d = extractPage(document)
    return 'error' in d ? null : d
  })
  await wait()
})
afterEach(async () => {
  overlay.destroy()
  await resize(WIDE)
})

describe('the rail and the page text', () => {
  it('is whole while there is room beside the text', async () => {
    await resize(464)
    expect(rail()).not.toBeNull()
    expect(toggle()).toBeNull()
  })

  it('collapses to one button when it would cover the text, and comes back with room', async () => {
    await resize(463)
    expect(rail()).toBeNull()
    expect(toggle()!.getAttribute('aria-label')).toBe('Show player controls')
    expect(toggle()!.getAttribute('aria-expanded')).toBe('false')
    await resize(WIDE)
    expect(rail()).not.toBeNull()
    expect(toggle()).toBeNull()
  })

  it('the button opens the whole rail and closes it again', async () => {
    await resize(420)
    toggle()!.click()
    await wait()
    expect(rail()).not.toBeNull()
    expect(toggle()!.getAttribute('aria-label')).toBe('Hide player controls')
    expect(toggle()!.getAttribute('aria-expanded')).toBe('true')
    rail()!.querySelector<HTMLButtonElement>('button[aria-label="Play"]')!.click()
    expect(sent).toEqual([{ type: 'page/read' }])
    toggle()!.click()
    await wait()
    expect(rail()).toBeNull()
  })

  it('goes by the read\'s text while one is loaded', async () => {
    await resize(420)
    const d = extractPage(document)
    if ('error' in d) throw new Error('nothing read')
    overlay.setRead({ ...d, items: d.items.slice(0, 1), ranges: d.ranges.slice(0, 1), blocks: d.blocks.slice(0, 1) })
    overlay.onEvent({ type: 'evt/state', state: { status: 'playing', index: 0, total: 1, voice: 'v', speed: 1 }, sourceTabId: 1 })
    expect(rail()).not.toBeNull() // only the short title is read: there is room beside it
  })

  it('text that starts beyond the right edge (a carousel) does not count', async () => {
    Range.prototype.getClientRects = () => [{ left: 2000, top: 0, right: 2300, bottom: 20 }] as unknown as DOMRectList
    await resize(1000)
    expect(rail()).not.toBeNull()
  })
})
