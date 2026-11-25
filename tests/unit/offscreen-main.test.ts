import { beforeAll, describe, expect, it, vi } from 'vitest'

type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown
type AudioState = { muted: boolean; playbackRate: number; state: { status: string; voice: string; speed: number } }

let listener: Listener
const audioState = () =>
  (globalThis as unknown as { __openspeech: { audioState(): AudioState } }).__openspeech.audioState()
const send = (msg: object) => listener(msg, {}, () => {})
const configure = { type: 'cmd/configure', baseUrl: 'http://localhost:11434', voice: 'default', speed: 1 }

beforeAll(async () => {
  // The offscreen document only has chrome.runtime.
  vi.stubGlobal('chrome', {
    runtime: {
      onMessage: { addListener: (l: Listener) => void (listener = l) },
      sendMessage: vi.fn(async () => undefined),
    },
  })
  await import('../../src/offscreen/main')
})

describe('offscreen cmd/configure', () => {
  it('starts unmuted', () => {
    expect(audioState().muted).toBe(false)
  })

  it('applies muted when present and leaves it unchanged when absent', () => {
    send({ ...configure, muted: true })
    expect(audioState().muted).toBe(true)

    send({ ...configure, speed: 1.5 }) // an older worker's configure: no muted field
    expect(audioState().muted).toBe(true)
    expect(audioState().playbackRate).toBe(1.5)

    send({ ...configure, muted: false })
    expect(audioState().muted).toBe(false)

    send(configure)
    expect(audioState().muted).toBe(false)
  })

  it('ignores a non-boolean muted', () => {
    send({ ...configure, muted: true })
    send({ ...configure, muted: 'no' })
    expect(audioState().muted).toBe(true)
    send({ ...configure, muted: false })
  })

  it('muting does not change the playback state', () => {
    const before = audioState().state
    send({ ...configure, speed: before.speed, muted: true })
    expect(audioState().state).toEqual(before)
    send({ ...configure, speed: before.speed, muted: false })
  })
})
