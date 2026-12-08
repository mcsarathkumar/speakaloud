// How every reader page starts, whatever its format: open the file, show why not, or resume where listening was.
import { act } from 'preact/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../../support/chrome-fake'
import { renderReader } from '../../../src/reader/Reader'
import type { ReaderSource, ReaderView } from '../../../src/reader/source'

const fake = installChromeFake()
let shell: HTMLElement
let pages: HTMLElement
let sent: { type: string; startIndex?: number }[]
let events: string[]
beforeEach(() => {
  fake.reset()
  document.body.innerHTML = '<div id="shell"></div><main id="pages"></main>'
  shell = document.getElementById('shell')!
  pages = document.getElementById('pages')!
  sent = []
  events = []
  const c = globalThis.chrome as unknown as Record<string, unknown>
  c.runtime = {
    id: 'ext',
    onMessage: { addListener: () => {}, removeListener: () => {} },
    sendMessage: vi.fn(async (m: { type: string; startIndex?: number }) => {
      sent.push(m)
      if (m.type === 'cmd/read') events.push(`read:${m.startIndex}`)
      return undefined
    }),
  }
  c.tabs = { getCurrent: async () => ({ id: 3 }) }
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
})

const start = (open: ReaderSource['open']) => act(async () => renderReader(shell, pages, { title: 'Book', loading: 'Opening…', open }))

/** Three sentences: one on page 1, two on page 2. */
function view(over: Partial<ReaderView> = {}): ReaderView {
  const starts = ['One.', 'Two.', 'Three.'].map(() => document.createElement('p'))
  starts.forEach((el, i) => {
    el.getBoundingClientRect = () => ({ top: 100, bottom: 120 }) as DOMRect
    el.scrollIntoView = () => void events.push(`reveal:${i}`)
  })
  pages.append(...starts)
  return {
    items: ['One.', 'Two.', 'Three.'].map((text, id) => ({ id, text, paragraph: id })),
    places: [{ page: 1 }, { page: 2 }, { page: 2 }],
    controls: { pageCount: 2, goToPage: () => {}, setZoom: () => {}, percentOf: () => 100, onResize: () => () => {}, onPageInView: () => () => {} },
    targets: { onChange: () => () => {}, sentenceOf: () => undefined, elementsOf: () => [], partsOf: () => [], pageOf: () => undefined },
    documentId: 'doc1',
    startOf: (i) => starts[i],
    firstVisiblePage: () => 1,
    highlight: (i) => void events.push(`highlight:${i}:${shell.querySelector('.rd-page') ? 'with' : 'without'}-controls`),
    drawWord: () => {},
    clearWord: () => {},
    clear: () => {},
    noText: 'Nothing to read here.',
    ...over,
  }
}

describe('a reader page', () => {
  it('shows why a file cannot be opened', async () => {
    await start(async () => ({ problem: { kind: 'other', message: 'This book is copy-protected.' } }))
    await vi.waitFor(() => expect(shell.textContent).toContain('This book is copy-protected.'))
  })

  it('shows anything the format throws instead of hanging on "Opening…"', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await start(async () => {
      throw new URIError('URI malformed')
    })
    await vi.waitFor(() => expect(shell.textContent).toContain('Could not open this file: URI malformed'))
    expect(shell.textContent).not.toContain('Opening…')
  })

  it('opens the file once, with this tab, after saying that it is opening', async () => {
    const open = vi.fn<ReaderSource['open']>(async ({ tabId, setTitle }) => {
      events.push(`open:${tabId}:${shell.textContent?.includes('Opening…')}`)
      setTitle('My file')
      return { view: view() }
    })
    await start(open)
    await vi.waitFor(() => expect(shell.textContent).toContain('My file'))
    await act(async () => {})
    expect(open).toHaveBeenCalledTimes(1)
    expect(events[0]).toBe('open:3:true')
    expect(document.title).toBe('My file – openspeech_phonon')
  })

  it('restores the last place under the header controls, and Auto-Play starts from it', async () => {
    await chrome.storage.sync.set({ settings: { autoPlay: true } })
    await chrome.storage.local.set({ 'pdfpos:doc1': { page: 2, sentence: 0 } })
    await start(async () => ({ view: view() }))
    await vi.waitFor(() => expect(sent.some((m) => m.type === 'cmd/read')).toBe(true))
    expect(events).toEqual(['highlight:1:with-controls', 'reveal:1', 'read:1'])
  })

  it('shows a locked file as its own screen, says when the password is wrong, then goes on opening', async () => {
    const given: string[] = []
    let refuse = () => {}
    await start(async ({ askPassword }) => {
      given.push(await askPassword(false))
      await new Promise<void>((resolve) => (refuse = resolve)) // the file is being tried
      given.push(await askPassword(true))
      return { view: view() }
    })
    const field = () => shell.querySelector<HTMLInputElement>('.rd-lock input')
    const open = () => shell.querySelector<HTMLButtonElement>('.rd-lock button[type="submit"]')!
    const enter = (value: string) =>
      act(async () => {
        field()!.value = value
        field()!.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      })
    await vi.waitFor(() => expect(field()).not.toBeNull())
    expect(shell.querySelector('.rd-lock')!.textContent).toContain('This file is locked')
    expect(shell.querySelector('.rd-lock')!.textContent).toContain('It is not saved')
    expect(field()!.labels![0]!.textContent).toBe('Password')
    expect(field()!.type).toBe('password')
    expect(field()!.getAttribute('autocomplete')).toBe('off')
    expect(shell.querySelector('.rd-pill')).toBeNull()

    const show = shell.querySelector<HTMLButtonElement>('button[aria-label="Show password"]')!
    await act(async () => show.click())
    expect(field()!.type).toBe('text')
    await act(async () => show.click())
    expect(field()!.type).toBe('password')

    await enter('')
    expect(given).toEqual([])
    await enter('guess')
    expect(open().disabled).toBe(true)
    expect(open().textContent).toBe('Opening…')
    expect(shell.querySelector('.rd-lock')).not.toBeNull()

    await act(async () => refuse())
    await vi.waitFor(() => expect(field()!.getAttribute('aria-invalid')).toBe('true'))
    const error = shell.querySelector('.rd-lock [role="alert"]')!
    expect(error.textContent).toBe('Wrong password. Try again.')
    expect(field()!.getAttribute('aria-describedby')).toContain(error.id)
    expect(field()!.value).toBe('')
    expect(open().disabled).toBe(false)

    await enter('secret')
    await vi.waitFor(() => expect(shell.querySelector('.rd-lock')).toBeNull())
    expect(shell.querySelector('.rd-pill')).not.toBeNull()
    expect(given).toEqual(['guess', 'secret'])
  })

  it('says a file has no text, in the reader’s error state, and starts nothing', async () => {
    await chrome.storage.sync.set({ settings: { autoPlay: true } })
    await start(async () => ({ view: view({ items: [], places: [] }) }))
    await vi.waitFor(() => expect(shell.querySelector('[data-status="error"]')).not.toBeNull())
    expect(shell.textContent).toContain('Nothing to read here.')
    expect(sent.some((m) => m.type === 'cmd/read')).toBe(false)
  })
})
