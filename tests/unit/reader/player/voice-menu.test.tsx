import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VoiceMenu, type VoiceMenuProps } from '../../../../src/reader/player/VoiceMenu'
import { installChromeFake } from '../../../support/chrome-fake'

let root: HTMLElement
let anchor: HTMLButtonElement
let fetchMock: ReturnType<typeof vi.fn>
let signals: AbortSignal[]
let audios: { src: string; paused: boolean; play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>; onended?: () => void }[]
let held: ((r: Response) => void)[]

const wav = () => new Response(new Uint8Array(60), { status: 200 })
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })

beforeEach(() => {
  installChromeFake()
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
  anchor = document.createElement('button')
  document.body.appendChild(anchor)
  signals = []; audios = []; held = []
  fetchMock = vi.fn((_url: string, init?: RequestInit) => {
    signals.push(init!.signal!)
    return new Promise<Response>((resolve, reject) => {
      held.push(resolve)
      init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    })
  })
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('Audio', function (this: unknown, src: string) {
    const a = { src, paused: false, play: vi.fn(() => Promise.resolve()), pause: vi.fn(), onended: undefined as (() => void) | undefined }
    audios.push(a)
    return a
  })
  URL.createObjectURL = vi.fn(() => 'blob:preview')
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => { vi.unstubAllGlobals() })

const VOICES = ['Delia', 'Hugh', 'The Snow Queen', 'alba']
function setup(over: Partial<VoiceMenuProps> = {}) {
  const props: VoiceMenuProps = { open: true, onClose: vi.fn(), anchor, voices: VOICES, voice: 'Hugh', onVoice: vi.fn(), baseUrl: 'http://ollama.test', reading: false, onPause: vi.fn(), ...over }
  act(() => { render(<VoiceMenu {...props} />, root) })
  return props
}
const reopen = (props: VoiceMenuProps, open: boolean) => act(() => { render(<VoiceMenu {...props} open={open} />, root) })
const btn = (name: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
const click = (name: string) => act(() => btn(name).click())
const names = () => [...root.querySelectorAll('.rd-voices__item .rd-voices__name')].map((n) => n.textContent)
const chip = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('.os-chip')].find((c) => c.textContent === name)!

describe('voice menu chips, favourites and recents', () => {
  it('filters by chip; Unlabelled only appears when such voices exist', () => {
    setup()
    expect([...root.querySelectorAll('.os-chip')].map((c) => c.textContent)).toEqual(['All', 'Favourites', 'Standard', 'Character', 'Unlabelled'])
    act(() => chip('Character').click())
    expect(names()).toEqual(['The Snow Queen'])
    act(() => chip('Standard').click())
    expect(names()).toEqual(['Delia', 'Hugh'])
    act(() => chip('Unlabelled').click())
    expect(names()).toEqual(['alba'])
    setup({ voices: ['Delia'] })
    expect(chip('Unlabelled')).toBeUndefined()
  })

  it('a favourite toggle is a pressed button, persists, and the Favourites chip lists it', async () => {
    setup()
    expect(btn('Favourite Delia').getAttribute('aria-pressed')).toBe('false')
    click('Favourite Delia'); await flush()
    expect(btn('Favourite Delia').getAttribute('aria-pressed')).toBe('true')
    expect(((await chrome.storage.local.get('voicePrefs')) as { voicePrefs: { favourites: string[]; recents: string[] } }).voicePrefs.favourites).toEqual(['Delia'])
    act(() => chip('Favourites').click())
    expect(names()).toEqual(['Delia'])
  })

  it('choosing a voice notes it as recent; Recent leads the list only when not searching', async () => {
    const p = setup()
    click('Preview Delia') // unrelated to choosing
    act(() => root.querySelectorAll<HTMLButtonElement>('.rd-voices__item')[1]!.click())
    await flush()
    expect(p.onVoice).toHaveBeenCalledWith('Hugh')
    expect(((await chrome.storage.local.get('voicePrefs')) as { voicePrefs: { favourites: string[]; recents: string[] } }).voicePrefs.recents).toEqual(['Hugh'])
    reopen(p, false); reopen(p, true); await flush()
    expect(root.querySelector('.rd-voices__group')!.textContent).toBe('Recent')
    expect(names()).toEqual(['Hugh', 'Delia', 'Hugh', 'The Snow Queen', 'alba'])
    const search = root.querySelector<HTMLInputElement>('input[type="search"]')!
    act(() => { search.value = 'hu'; search.dispatchEvent(new Event('input', { bubbles: true })) })
    expect(root.querySelector('.rd-voices__group')).toBeNull()
    expect(names()).toEqual(['Hugh'])
  })
})

describe('voice menu preview', () => {
  it('previews with the base URL and the fixed sentence, then plays it', async () => {
    setup()
    click('Preview Delia')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]![0]).toBe('http://ollama.test/v1/audio/speech')
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toMatchObject({ input: 'Hello, this is how I sound.', voice: 'Delia' })
    expect(btn('Preview Delia').getAttribute('aria-pressed')).toBe('true')
    held[0]!(wav()); await flush()
    expect(audios).toHaveLength(1)
    expect(audios[0]!.play).toHaveBeenCalled()
    act(() => audios[0]!.onended!())
    expect(btn('Preview Delia').getAttribute('aria-pressed')).toBe('false')
  })

  it('only one preview at a time: starting another aborts and stops the first', async () => {
    setup()
    click('Preview Delia'); held[0]!(wav()); await flush()
    click('Preview Hugh')
    expect(signals[0]!.aborted).toBe(true)
    expect(audios[0]!.pause).toHaveBeenCalled()
    expect(btn('Preview Delia').getAttribute('aria-pressed')).toBe('false')
    expect(btn('Preview Hugh').getAttribute('aria-pressed')).toBe('true')
  })

  it('pressing the same button again stops and aborts, without starting another', () => {
    setup()
    click('Preview Delia')
    click('Preview Delia')
    expect(signals[0]!.aborted).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(btn('Preview Delia').getAttribute('aria-pressed')).toBe('false')
  })

  it('closing the menu aborts the request; choosing a voice does too', () => {
    const p = setup()
    click('Preview Delia')
    reopen(p, false)
    expect(signals[0]!.aborted).toBe(true)
    reopen(p, true)
    click('Preview Hugh')
    act(() => root.querySelector<HTMLButtonElement>('.rd-voices__item')!.click())
    expect(signals[1]!.aborted).toBe(true)
  })

  it('an answer that arrives after stopping never plays', async () => {
    setup()
    click('Preview Delia'); click('Preview Delia')
    held[0]!(wav()); await flush()
    expect(audios).toHaveLength(0)
  })

  it('pauses an active read once, and never sends set-voice or resume', () => {
    const onCommands: unknown[] = []
    setup({ reading: true, onPause: () => onCommands.push('pause') })
    click('Preview Delia')
    expect(onCommands).toEqual(['pause'])
    click('Preview Delia')
    expect(onCommands).toEqual(['pause'])
  })

  it('does not pause when nothing is being read', () => {
    const p = setup()
    click('Preview Delia')
    expect(p.onPause).not.toHaveBeenCalled()
  })

  it('shows one error line when synthesis fails, and clears it on the next try', async () => {
    setup()
    click('Preview Delia')
    held[0]!(new Response('x', { status: 500 })); await flush()
    expect(root.textContent!.match(/Could not preview this voice/g)).toHaveLength(1)
    expect(btn('Preview Delia').getAttribute('aria-pressed')).toBe('false')
    click('Preview Hugh')
    expect(root.textContent).not.toContain('Could not preview')
  })

  it('shows the error when Ollama is unreachable', async () => {
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')))
    setup()
    click('Preview Delia'); await flush()
    expect(root.textContent).toContain('Could not preview this voice')
  })

  it('preview and favourite are native buttons with names', () => {
    setup()
    for (const n of ['Preview Delia', 'Favourite Delia']) expect(btn(n).tagName).toBe('BUTTON')
  })

  it('the read starting again stops the preview, in flight or playing', async () => {
    const p = setup({ reading: true })
    click('Preview Delia') // pauses the read
    reopen({ ...p, reading: false }, true)
    held[0]!(wav()); await flush()
    expect(audios).toHaveLength(1)
    reopen({ ...p, reading: true }, true) // resumed elsewhere
    expect(signals[0]!.aborted).toBe(true)
    expect(audios[0]!.pause).toHaveBeenCalled()
    expect(btn('Preview Delia').getAttribute('aria-pressed')).toBe('false')
  })

  it('the read starting again aborts a request still in flight', () => {
    const p = setup({ reading: false })
    click('Preview Delia')
    reopen({ ...p, reading: true }, true)
    expect(signals[0]!.aborted).toBe(true)
  })

  it('the error line clears when the menu closes', async () => {
    const p = setup()
    click('Preview Delia')
    held[0]!(new Response('x', { status: 500 })); await flush()
    expect(root.textContent).toContain('Could not preview this voice')
    reopen(p, false); reopen(p, true)
    expect(root.textContent).not.toContain('Could not preview')
  })
})
