// bootReader: what every reader page does, whatever its format.
import { act } from 'preact/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../../support/chrome-fake'
import { bootReader } from '../../../src/reader/boot'

installChromeFake()
let shell: HTMLElement
let pages: HTMLElement
beforeEach(() => {
  document.body.innerHTML = '<div id="shell"></div><main id="pages"></main>'
  shell = document.getElementById('shell')!
  pages = document.getElementById('pages')!
  const c = globalThis.chrome as unknown as Record<string, unknown>
  c.runtime = { id: 'ext', onMessage: { addListener: () => {}, removeListener: () => {} }, sendMessage: vi.fn(async () => undefined) }
  c.tabs = { getCurrent: async () => ({ id: 3 }) }
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
})

const boot = (open: Parameters<typeof bootReader>[2]['open']) =>
  act(async () => {
    await bootReader(shell, pages, { title: 'Book', loading: 'Opening…', open })
  })

describe('bootReader', () => {
  it('shows why a file cannot be opened', async () => {
    await boot(async () => ({ problem: { kind: 'other', message: 'This book is copy-protected.' } }))
    expect(shell.textContent).toContain('This book is copy-protected.')
  })

  it('shows anything the format throws instead of hanging on "Opening…"', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await boot(async () => {
      throw new URIError('URI malformed')
    })
    expect(shell.textContent).toContain('Could not open this file: URI malformed')
    expect(shell.textContent).not.toContain('Opening…')
  })
})
