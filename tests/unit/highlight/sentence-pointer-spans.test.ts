// The hover tint follows replaced spans: new spans for the same text layer re-resolve the sentence under a
// still pointer, so a tint never stays on text that is no longer read (or on the old sentence number).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { attachSentencePointer, HOVER_CLASS } from '../../../src/highlight/sentence-pointer'
import { SentenceTargets } from '../../../src/pages/pdf/sentences'

let container: HTMLElement
let divs: HTMLElement[]
let detach: () => void
let targets: SentenceTargets
const frames: FrameRequestCallback[] = []
const flushFrames = () => { while (frames.length) frames.shift()!(0) }

beforeEach(() => {
  document.body.innerHTML = '<div id="pages"><span>Header</span><span>Body one.</span><span>Body two.</span></div>'
  container = document.getElementById('pages')!
  divs = [...container.querySelectorAll('span')] as HTMLElement[]
  targets = new SentenceTargets()
  targets.register(1, divs)
  const win = {
    requestAnimationFrame: (cb: FrameRequestCallback) => frames.push(cb),
    cancelAnimationFrame: () => {},
    getSelection: () => null,
    document,
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as Window
  detach = attachSentencePointer(container, targets, { onSentenceClick: () => {}, clickDelayMs: 0, win })
})
afterEach(() => detach?.())

const hover = (el: HTMLElement) => {
  el.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 1, clientY: 1 }))
  flushFrames()
}
const tinted = () => divs.map((d) => d.classList.contains(HOVER_CLASS))

describe('sentence pointer after setSpans', () => {
  it('a tint on text that is no longer read clears when the spans are rebuilt', () => {
    targets.setSpans([{ page: 1, itemIndexes: [0] }, { page: 1, itemIndexes: [1, 2] }]) // the header is read
    hover(divs[0]!)
    expect(tinted()).toEqual([true, false, false])
    targets.setSpans([{ page: 1, itemIndexes: [1, 2] }]) // headers skipped now
    flushFrames()
    expect(tinted()).toEqual([false, false, false])
  })

  it('a still pointer over text that is read gets the rebuilt sentence\'s tint', () => {
    targets.setSpans([{ page: 1, itemIndexes: [1] }, { page: 1, itemIndexes: [2] }])
    hover(divs[1]!)
    expect(tinted()).toEqual([false, true, false])
    // Rebuilt: sentence 0 is now the header; the body is one sentence (index 1) over both items.
    targets.setSpans([{ page: 1, itemIndexes: [0] }, { page: 1, itemIndexes: [1, 2] }])
    flushFrames()
    expect(tinted()).toEqual([false, true, true])
  })

  it('the same sentence number over different text is drawn again (the cached index is cleared)', () => {
    targets.setSpans([{ page: 1, itemIndexes: [1] }, { page: 1, itemIndexes: [2] }])
    hover(divs[1]!)
    expect(tinted()).toEqual([false, true, false])
    targets.setSpans([{ page: 1, itemIndexes: [1, 2] }]) // still sentence 0 under the pointer, now over both items
    flushFrames()
    expect(tinted()).toEqual([false, true, true])
  })
})
