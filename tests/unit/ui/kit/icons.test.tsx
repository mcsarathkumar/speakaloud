import { render } from 'preact'
import { describe, expect, it } from 'vitest'
import { Icon, type IconName } from '../../../../src/ui/kit/icons'

const NAMES: IconName[] = ['play', 'pause', 'skip-back', 'skip-forward', 'rotate-ccw', 'volume-2', 'volume-x', 'x',
  'search', 'chevron-up', 'chevron-down', 'chevron-right', 'plus', 'minus', 'settings', 'arrow-down-to-line',
  'heart', 'user-round', 'square', 'list', 'moon', 'sun', 'monitor', 'gauge',
  'ellipsis', 'keyboard', 'circle-help', 'lock', 'eye', 'eye-off']

describe('Icon', () => {
  it.each(NAMES)('%s renders a decorative svg', (name) => {
    const host = document.createElement('div')
    render(<Icon name={name} />, host)
    const svg = host.querySelector('svg')
    expect(svg).not.toBeNull()
    expect(svg!.getAttribute('aria-hidden')).toBe('true')
    expect(svg!.querySelector('path, circle, rect, line, polyline, polygon')).not.toBeNull()
  })

  it('with a title it is an img with an accessible name', () => {
    const host = document.createElement('div')
    render(<Icon name="play" title="Play" size={32} />, host)
    const svg = host.querySelector('svg')!
    expect(svg.getAttribute('role')).toBe('img')
    expect(svg.getAttribute('aria-hidden')).toBeNull()
    expect(svg.getAttribute('aria-label')).toBe('Play')
    expect(svg.getAttribute('width')).toBe('32')
  })
})
