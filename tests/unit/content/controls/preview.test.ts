import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPreview, REBUILD_MS } from '../../../../src/content/controls/preview'
import type { ReaderDoc } from '../../../../src/text/extract'

let time: number
const docOf = (block: Element): ReaderDoc => ({ title: '', items: [{ id: 0, text: 'x', paragraph: 0 }], ranges: [[]], blocks: [block] })
/** Every extraction is of a block that is gone at once: a page that keeps replacing what it shows. */
const churning = () => vi.fn(() => docOf(document.createElement('p')))

beforeEach(() => {
  time = 1000
  document.body.innerHTML = '<p>x</p>'
})

describe('how often the preview is extracted', () => {
  it('a few seconds apart at least', () => expect(REBUILD_MS).toBeGreaterThanOrEqual(2000))

  it('with blocks that keep leaving the page: once per interval, the old document served meanwhile', () => {
    const build = churning()
    const preview = createPreview(() => time)
    preview.set(build)
    const first = preview.get(true)
    // 10 s of pointer moves, one per frame.
    for (let i = 0; i < 625; i++) {
      time += 16
      preview.get(true)
    }
    expect(build.mock.calls.length).toBeLessThanOrEqual(1 + Math.floor(10_000 / REBUILD_MS))
    expect(build.mock.calls.length).toBeGreaterThan(1)
    build.mockClear()
    time += REBUILD_MS
    const next = preview.get(true)
    expect(next).not.toBe(first)
    time += 16
    expect(preview.get(true)).toBe(next)
    expect(build).toHaveBeenCalledTimes(1)
  })

  it('an empty page is tried again after the interval, not before', () => {
    const build = vi.fn<() => ReaderDoc | null>(() => null)
    const preview = createPreview(() => time)
    preview.set(build)
    expect(preview.get(true)).toBeNull()
    time += REBUILD_MS - 1
    expect(preview.get(true)).toBeNull()
    expect(build).toHaveBeenCalledTimes(1)
    build.mockImplementation(() => docOf(document.querySelector('p')!))
    time += 1
    expect(preview.get(true)).not.toBeNull()
  })

  it('a document whose blocks stay is not extracted again', () => {
    const build = vi.fn(() => docOf(document.querySelector('p')!))
    const preview = createPreview(() => time)
    preview.set(build)
    preview.get(true)
    time += 60_000
    preview.get(true)
    expect(build).toHaveBeenCalledTimes(1)
  })

  it('at once for a click (fresh), a new builder or another skipClutter', () => {
    const build = churning()
    const preview = createPreview(() => time)
    preview.set(build)
    preview.get(true)
    preview.fresh(true)
    preview.get(false)
    preview.set(build)
    preview.get(false)
    expect(build).toHaveBeenCalledTimes(4)
  })
})

describe('a slow extraction', () => {
  /** Each build takes `took` ms of the fake clock and is stale at once. */
  const slow = (took: number) => vi.fn(() => {
    time += took
    return docOf(document.createElement('p'))
  })

  it('is repeated by itself only after 20 times as long as it took', () => {
    const build = slow(500)
    const preview = createPreview(() => time)
    preview.set(build)
    preview.get(true)
    expect(preview.gap()).toBe(10_000)
    time += 9999
    preview.get(true)
    expect(build).toHaveBeenCalledTimes(1)
    time += 1
    preview.get(true)
    expect(build).toHaveBeenCalledTimes(2)
  })

  it('a quick one keeps the usual interval, and a click does not wait', () => {
    const build = slow(500)
    const preview = createPreview(() => time)
    preview.set(build)
    preview.get(true)
    preview.fresh(true)
    expect(build).toHaveBeenCalledTimes(2)
    build.mockImplementation(() => docOf(document.createElement('p')))
    preview.fresh(true)
    expect(preview.gap()).toBe(REBUILD_MS)
  })
})
