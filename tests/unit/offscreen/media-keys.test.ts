import { describe, expect, it, vi } from 'vitest'
import { connectMediaKeys, type MediaKeys } from '../../../src/offscreen/media-keys'

function fake() {
  const handlers = new Map<string, () => void>()
  const session: MediaKeys = {
    playbackState: 'none',
    setActionHandler: (action, handler) => void handlers.set(action, () => handler!({ action })),
  }
  const controls = { resume: vi.fn(), pause: vi.fn(), prev: vi.fn(), next: vi.fn() }
  const report = connectMediaKeys(controls, session)
  return { session, controls, report, press: (action: string) => handlers.get(action)!() }
}

describe('media keys', () => {
  it('drive the read: play, pause, previous and next sentence', () => {
    const f = fake()
    for (const action of ['play', 'pause', 'previoustrack', 'nexttrack']) f.press(action)
    for (const command of Object.values(f.controls)) expect(command).toHaveBeenCalledTimes(1)
  })

  it.each([['loading', 'playing'], ['playing', 'playing'], ['paused', 'paused'], ['error', 'paused'], ['idle', 'none']] as const)(
    'a %s read shows as %s',
    (status, shown) => {
      const f = fake()
      f.report(status)
      expect(f.session.playbackState).toBe(shown)
    },
  )

  it('does nothing where there is no media session', () => {
    expect(() => connectMediaKeys({ resume: vi.fn(), pause: vi.fn(), prev: vi.fn(), next: vi.fn() }, undefined)('playing')).not.toThrow()
  })
})
