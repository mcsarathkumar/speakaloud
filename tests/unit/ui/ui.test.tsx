import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HealthBanner } from '../../../src/ui/HealthBanner'
import { SpeedSlider } from '../../../src/ui/SpeedSlider'
import { VoiceSelect } from '../../../src/ui/VoiceSelect'
import { detectPlatform } from '../../../src/ui/platform'
import { fixFor } from '../../../src/ollama/fixes'
import type { Health } from '../../../src/ollama/client'
import type { ErrorKind } from '../../../src/shared/types'

let root: HTMLElement

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
})
afterEach(() => {
  act(() => render(null, root))
  vi.unstubAllGlobals()
})

const mount = (el: preact.JSX.Element) => act(() => { render(el, root) })

function setInput(el: HTMLInputElement | HTMLSelectElement, value: string, type: 'input' | 'change') {
  act(() => {
    el.value = value
    el.dispatchEvent(new Event(type, { bubbles: true }))
  })
}

describe('SpeedSlider', () => {
  it('is a labelled range 0.5–3 step 0.1 showing the speed as "1.5×"', () => {
    mount(<SpeedSlider value={1.5} onChange={() => {}} />)
    const input = root.querySelector<HTMLInputElement>('input[type="range"]')!
    expect(input.min).toBe('0.5')
    expect(input.max).toBe('3')
    expect(input.step).toBe('0.1')
    expect(input.value).toBe('1.5')
    expect(input.labels?.[0]?.textContent).toContain('Speed')
    expect(root.textContent).toContain('1.5×')
  })

  it('calls onChange(2) on a 2.0 input', () => {
    const onChange = vi.fn()
    mount(<SpeedSlider value={1} onChange={onChange} />)
    setInput(root.querySelector<HTMLInputElement>('input')!, '2.0', 'input')
    expect(onChange).toHaveBeenCalledExactlyOnceWith(2)
  })

  it('clamps out-of-range values with clampSpeed (input and display)', () => {
    const onChange = vi.fn()
    mount(<SpeedSlider value={7} onChange={onChange} />)
    expect(root.textContent).toContain('3.0×')
    const input = root.querySelector<HTMLInputElement>('input')!
    setInput(input, '0.1', 'input')
    expect(onChange).toHaveBeenLastCalledWith(0.5)
    setInput(input, '9', 'input')
    expect(onChange).toHaveBeenLastCalledWith(3)
  })
})

describe('VoiceSelect', () => {
  const options = () => [...root.querySelectorAll<HTMLOptionElement>('option')]

  it('lists exactly the provided voices, selects the value and is labelled', () => {
    mount(<VoiceSelect voices={['alba', 'marius', 'jean']} value="marius" onChange={() => {}} />)
    expect(options().map((o) => o.value)).toEqual(['alba', 'marius', 'jean'])
    const select = root.querySelector('select')!
    expect(select.value).toBe('marius')
    expect(select.labels?.[0]?.textContent).toContain('Voice')
  })

  it('keeps a stored voice that is not in the live list, marked, so the value never changes silently', () => {
    mount(<VoiceSelect voices={['alba', 'jean']} value="gone" onChange={() => {}} />)
    expect(options().map((o) => o.value)).toEqual(['gone', 'alba', 'jean'])
    expect(options()[0]!.textContent).toMatch(/gone.*not available/)
    expect(root.querySelector('select')!.value).toBe('gone')
  })

  it('with no live voices shows only the stored one', () => {
    mount(<VoiceSelect voices={[]} value="default" onChange={() => {}} />)
    expect(options().map((o) => o.value)).toEqual(['default'])
  })

  it('calls onChange with the chosen voice', () => {
    const onChange = vi.fn()
    mount(<VoiceSelect voices={['alba', 'jean']} value="alba" onChange={onChange} />)
    setInput(root.querySelector('select')!, 'jean', 'change')
    expect(onChange).toHaveBeenCalledExactlyOnceWith('jean')
  })
})

describe('HealthBanner', () => {
  const failing = (kind: ErrorKind, message = `msg for ${kind}`): Health => ({ ok: false, error: { kind, message } })

  it('renders nothing when healthy', () => {
    mount(<HealthBanner health={{ ok: true, voices: ['alba'], models: ['phonon:latest'], model: 'phonon:latest' }} platform="mac" onRetry={() => {}} />)
    expect(root.innerHTML).toBe('')
  })

  it.each(['mac', 'linux', 'windows'] as const)('origin-blocked shows the %s fix text', (platform) => {
    mount(<HealthBanner health={failing('origin-blocked')} platform={platform} onRetry={() => {}} />)
    expect(root.querySelector('pre')!.textContent).toBe(fixFor('origin-blocked', platform))
    expect(root.textContent).toContain('OLLAMA_ORIGINS')
    expect(root.querySelector('[data-health-kind]')!.getAttribute('data-health-kind')).toBe('origin-blocked')
  })

  it('Copy writes the fix text to the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    mount(<HealthBanner health={failing('origin-blocked')} platform="linux" onRetry={() => {}} />)
    const copy = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Copy')!
    await act(async () => { copy.click() })
    expect(writeText).toHaveBeenCalledExactlyOnceWith(fixFor('origin-blocked', 'linux'))
    expect(root.textContent).toContain('Copied')
  })

  it('Retry calls onRetry', () => {
    const onRetry = vi.fn()
    mount(<HealthBanner health={failing('unreachable')} platform="mac" onRetry={onRetry} />)
    const retry = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!
    act(() => retry.click())
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it.each(['unreachable', 'origin-blocked', 'model-missing', 'synthesis-failed', 'no-text'] as const)(
    '%s renders its message and fix',
    (kind) => {
      mount(<HealthBanner health={failing(kind)} platform="windows" onRetry={() => {}} />)
      expect(root.querySelector('[role="alert"]')!.textContent).toContain(`msg for ${kind}`)
      expect(root.querySelector('pre')!.textContent).toBe(fixFor(kind, 'windows'))
    },
  )
})

describe('detectPlatform', () => {
  it.each([
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', undefined, 'mac'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', undefined, 'windows'],
    ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', undefined, 'linux'],
    ['Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', undefined, 'linux'],
    ['', 'macOS', 'mac'],
    ['', 'Windows', 'windows'],
    ['', 'Linux', 'linux'],
    ['', undefined, 'linux'],
  ] as const)('%s / %s → %s', (ua, platform, expected) => {
    expect(detectPlatform(ua, platform)).toBe(expected)
  })

  it('prefers the platform hint over the user agent', () => {
    expect(detectPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'Windows')).toBe('windows')
  })
})
