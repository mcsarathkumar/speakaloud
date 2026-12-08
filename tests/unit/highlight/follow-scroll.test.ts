// Follow-scroll pause: a user scroll that leaves the reading out of view pauses following; programmatic scrolls
// (ours) never count as the user's; resume() follows again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FollowScroll, PROGRAMMATIC_MS, RESUMES_FOLLOWING } from '../../../src/highlight/follow-scroll'

let now: number
let f: FollowScroll
let detach: () => void
beforeEach(() => {
  now = 1000
  document.body.innerHTML = '<main id="pages"><span id="s">x</span></main><input id="field" />'
  f = new FollowScroll(window, () => now)
  detach = f.attach()
})
afterEach(() => detach())

const wheel = () => window.dispatchEvent(new WheelEvent('wheel', { deltaY: 400 }))
const key = (k: string, target: Element = document.body) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))
const scroll = () => document.dispatchEvent(new Event('scroll'))

describe('FollowScroll', () => {
  it('follows while the user has not scrolled', () => {
    expect(f.next()).toBe(true)
    f.setInView(false) // the reading moved below the fold on its own
    expect(f.next()).toBe(true)
    expect(f.userScrolled).toBe(false)
  })

  it('a wheel scroll that takes the reading out of view pauses following until resume()', () => {
    wheel()
    expect(f.userScrolled).toBe(true)
    f.setInView(false)
    expect(f.next()).toBe(false)
    expect(f.next()).toBe(false) // still paused at the following sentence
    f.resume()
    expect(f.userScrolled).toBe(false)
    expect(f.next()).toBe(true)
  })

  it('a user scroll that keeps the reading in view does not pause, and following clears it', () => {
    wheel()
    f.setInView(true)
    expect(f.next()).toBe(true)
    expect(f.userScrolled).toBe(false)
  })

  it('the reading coming back into view (the user scrolled back) follows again', () => {
    wheel()
    f.setInView(false)
    expect(f.next()).toBe(false)
    f.setInView(true)
    expect(f.next()).toBe(true)
  })

  it('touch, scroll keys and plain scroll events count as user scrolling; keys typed in a field do not', () => {
    window.dispatchEvent(new Event('touchmove'))
    expect(f.userScrolled).toBe(true)
    f.resume()
    key('a')
    expect(f.userScrolled).toBe(false)
    key('PageDown', document.getElementById('field')!)
    expect(f.userScrolled).toBe(false)
    key('PageDown')
    expect(f.userScrolled).toBe(true)
    f.resume()
    scroll() // the scroll bar
    expect(f.userScrolled).toBe(true)
  })

  it('wheel, touch, keys and scrolling inside the thumbnails panel are not the document being scrolled', () => {
    document.body.insertAdjacentHTML('beforeend', '<nav class="rd-thumbs"><ul><li><span id="t">1</span></li></ul></nav>')
    const t = document.getElementById('t')!
    t.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true }))
    t.dispatchEvent(new Event('touchmove', { bubbles: true }))
    key('PageDown', t)
    key('ArrowDown', t)
    document.querySelector('.rd-thumbs')!.dispatchEvent(new Event('scroll')) // the panel's own scroll, seen by the capturing listener
    expect(f.userScrolled).toBe(false)
    wheel()
    expect(f.userScrolled).toBe(true)
  })

  it('scroll events that follow our own scrollIntoView are ignored (until scrollend or the window ends)', () => {
    const el = document.getElementById('s')!
    el.scrollIntoView = vi.fn()
    f.scrollIntoView(el)
    expect(el.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
    scroll()
    now += PROGRAMMATIC_MS - 1
    scroll()
    expect(f.userScrolled).toBe(false)
    document.dispatchEvent(new Event('scrollend'))
    now += 1
    scroll() // after our scroll ended: the user's
    expect(f.userScrolled).toBe(true)
  })

  it('without a scrollend, the programmatic window closes after PROGRAMMATIC_MS of quiet', () => {
    const el = document.getElementById('s')!
    el.scrollIntoView = vi.fn()
    f.scrollIntoView(el)
    now += PROGRAMMATIC_MS + 1
    scroll()
    expect(f.userScrolled).toBe(true)
  })

  it('a wheel during our own scroll is still the user', () => {
    const el = document.getElementById('s')!
    el.scrollIntoView = vi.fn()
    f.scrollIntoView(el)
    wheel()
    expect(f.userScrolled).toBe(true)
  })

  it('scrolls instantly when the user prefers reduced motion', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q }) as MediaQueryList)
    const el = document.getElementById('s')!
    el.scrollIntoView = vi.fn()
    f.scrollIntoView(el)
    expect(el.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'instant' })
    vi.unstubAllGlobals()
  })

  it('notifies subscribers when its state changes, and detach removes the listeners', () => {
    const cb = vi.fn()
    const off = f.subscribe(cb)
    wheel()
    f.setInView(false)
    f.resume()
    expect(cb).toHaveBeenCalledTimes(3)
    off()
    detach()
    wheel()
    expect(f.userScrolled).toBe(false)
    expect(cb).toHaveBeenCalledTimes(3)
  })
})

describe('RESUMES_FOLLOWING', () => {
  it('is Resume, Previous/Next sentence and paragraph, and nothing else', () => {
    expect([...RESUMES_FOLLOWING].sort()).toEqual(['cmd/next', 'cmd/next-paragraph', 'cmd/prev', 'cmd/prev-paragraph', 'cmd/resume'])
    for (const t of ['cmd/stop', 'cmd/pause', 'cmd/jump', 'cmd/read', 'cmd/configure']) expect(RESUMES_FOLLOWING.has(t)).toBe(false)
  })
})

describe('FollowScroll with the reader shortcuts', () => {
  const press = (init: KeyboardEventInit & { key: string }, target: Element = document.body) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))

  it('a handled Space does not count as a user scroll', () => {
    press({ key: ' ', code: 'Space' })
    expect(f.userScrolled).toBe(false)
  })
  it('a Space that was already prevented is not a scroll either (the shortcut hook ran first)', () => {
    window.addEventListener('keydown', (e) => e.preventDefault(), { capture: true, once: true })
    press({ key: ' ', code: 'Space' })
    expect(f.userScrolled).toBe(false)
  })
  it('Shift+Space still counts', () => {
    press({ key: ' ', code: 'Space', shiftKey: true })
    expect(f.userScrolled).toBe(true)
  })
  it('PageDown still counts', () => {
    press({ key: 'PageDown', code: 'PageDown' })
    expect(f.userScrolled).toBe(true)
  })
  it('keys typed in a link or a listbox are not the user scrolling the pages', () => {
    document.body.insertAdjacentHTML('beforeend', '<a href="#x" id="lnk">l</a><div role="listbox" id="lb"><i id="opt"></i></div>')
    press({ key: 'ArrowDown' }, document.getElementById('lnk')!)
    press({ key: 'ArrowDown' }, document.getElementById('opt')!)
    expect(f.userScrolled).toBe(false)
  })
})
