// The reader shell's wrapper around the pill's commands: which ones resume follow-scroll. The pill is replaced by a
// stub that hands out its onCommand, so commands the phase A pill has no button for (paragraph navigation) are covered.
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../../support/chrome-fake'
import type { PlayerPillProps } from '../../../src/reader/player/PlayerPill'
import type { PlaybackCommand } from '../../../src/shared/messages'

let pill: PlayerPillProps | null = null
vi.mock('../../../src/reader/player/PlayerPill', () => ({
  PlayerPill: (p: PlayerPillProps) => {
    pill = p
    return null
  },
}))
const { ReaderShell } = await import('../../../src/reader/reader-shell')
const { FollowScroll } = await import('../../../src/highlight/follow-scroll')

const fake = installChromeFake()
let sent: { type: string }[]
let root: HTMLElement

beforeEach(() => {
  fake.reset()
  sent = []
  pill = null
  const c = globalThis.chrome as unknown as Record<string, unknown>
  c.runtime = {
    id: 'ext',
    onMessage: { addListener: () => {}, removeListener: () => {} },
    sendMessage: vi.fn(async (m: { type: string }) => {
      sent.push(m)
      return m.type === 'cmd/get-snapshot'
        ? { state: { status: 'idle', index: 0, total: 0, voice: 'default', speed: 1 }, items: [], sourceTabId: null }
        : undefined
    }),
  }
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
})
afterEach(() => {
  act(() => render(null, root))
  vi.unstubAllGlobals()
})

async function mount() {
  const follow = new FollowScroll(window)
  act(() => render(
    <ReaderShell title="a.pdf" tabId={12} items={[{ id: 0, text: 'One.', paragraph: 0 }]} notice={null} localState={null}
      startIndexForPlay={() => 0} onSentence={() => {}} onIdle={() => {}} follow={follow} />, root))
  await act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) })
  act(() => { window.dispatchEvent(new WheelEvent('wheel', { deltaY: 600 })) }) // the user scrolled away
  expect(follow.userScrolled).toBe(true)
  return follow
}

describe('ReaderShell: commands that resume following', () => {
  const cases: [PlaybackCommand, boolean][] = [
    [{ type: 'cmd/prev-paragraph' }, true],
    [{ type: 'cmd/next-paragraph' }, true],
    [{ type: 'cmd/resume' }, true],
    [{ type: 'cmd/pause' }, false],
    [{ type: 'cmd/stop' }, false],
  ]
  for (const [cmd, resumes] of cases) {
    it(`${cmd.type} ${resumes ? 'resumes' : 'does not resume'} following and is sent`, async () => {
      const follow = await mount()
      act(() => pill!.onCommand(cmd))
      expect(follow.userScrolled).toBe(!resumes)
      expect(sent.filter((m) => m.type !== 'cmd/get-snapshot')).toEqual([cmd])
    })
  }
})
