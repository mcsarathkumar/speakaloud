// Reading file: PDFs in the viewer: the XHR read, the access diagnosis, and the "Allow access to local files" button.
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../../../support/chrome-fake'
import {
  checkFileAccess,
  chromeNoticeDeps,
  loadErrorNotice,
  loadErrorNoticeOrFallback,
  LOCAL_FILES_DECLINED,
  readFileUrl,
  type NoticeDeps,
} from '../../../../src/pages/pdf/file-access'
import { FILE_ACCESS_HINT, FILE_PERMISSION_MESSAGE, FILE_UNREADABLE_MESSAGE } from '../../../../src/pages/pdf/errors'
import type { Notice } from '../../../../src/reader/notice'
import { ReaderShell, type ReaderShellProps } from '../../../../src/reader/reader-shell'

/** A fake XMLHttpRequest that finishes the way `outcome` says when sent. */
function fakeXhr(outcome: { event: 'load' | 'error' | 'throw' | 'abort' | 'timeout'; status?: number; statusText?: string; bytes?: number }) {
  return class {
    status = 0
    statusText = ''
    response: ArrayBuffer | null = null
    responseType = ''
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    onabort: (() => void) | null = null
    ontimeout: (() => void) | null = null
    open = vi.fn()
    send() {
      if (outcome.event === 'throw') throw new Error('blocked')
      this.status = outcome.status ?? 0
      this.statusText = outcome.statusText ?? ''
      if (outcome.event === 'load') {
        this.response = new ArrayBuffer(outcome.bytes ?? 0)
        queueMicrotask(() => this.onload?.())
      } else if (outcome.event === 'abort') {
        queueMicrotask(() => this.onabort?.())
      } else if (outcome.event === 'timeout') {
        queueMicrotask(() => this.ontimeout?.())
      } else {
        queueMicrotask(() => this.onerror?.())
      }
    }
  } as unknown as typeof XMLHttpRequest
}

describe('readFileUrl', () => {
  it('resolves the bytes for status 0 (file:) or 200 with data', async () => {
    expect((await readFileUrl('file:///a.pdf', fakeXhr({ event: 'load', status: 0, bytes: 5 }))).byteLength).toBe(5)
    expect((await readFileUrl('file:///a.pdf', fakeXhr({ event: 'load', status: 200, bytes: 3 }))).byteLength).toBe(3)
  })
  it('rejects an empty response as a LoadError with reason "empty"', async () => {
    await expect(readFileUrl('file:///a.pdf', fakeXhr({ event: 'load', status: 0, bytes: 0 }))).rejects.toMatchObject({
      name: 'LoadError',
      reason: 'empty',
      debug: expect.stringContaining('status 0'),
    })
  })
  it('rejects a failed request as a LoadError with reason "error" and the XHR status as debug', async () => {
    await expect(readFileUrl('file:///a.pdf', fakeXhr({ event: 'error', status: 0 }))).rejects.toMatchObject({
      name: 'LoadError',
      reason: 'error',
      debug: 'XHR failed (status 0)',
    })
    await expect(
      readFileUrl('file:///a.pdf', fakeXhr({ event: 'load', status: 404, statusText: 'Not Found', bytes: 9 })),
    ).rejects.toMatchObject({ reason: 'error', debug: 'XHR failed (status 404 Not Found)' })
    await expect(readFileUrl('file:///a.pdf', fakeXhr({ event: 'throw' }))).rejects.toMatchObject({
      name: 'LoadError',
      reason: 'error',
    })
  })
  it('rejects (never hangs) when the request is aborted or times out', async () => {
    await expect(readFileUrl('file:///a.pdf', fakeXhr({ event: 'abort' }))).rejects.toMatchObject({
      name: 'LoadError',
      reason: 'error',
      debug: 'XHR aborted',
    })
    await expect(readFileUrl('file:///a.pdf', fakeXhr({ event: 'timeout' }))).rejects.toMatchObject({
      name: 'LoadError',
      reason: 'error',
      debug: 'XHR timed out',
    })
  })
  it('never puts file contents in the error', async () => {
    const err = await readFileUrl('file:///a.pdf', fakeXhr({ event: 'load', status: 500, bytes: 9 })).catch((e) => e)
    expect(Object.keys(err).sort()).toEqual(['debug', 'name', 'reason']) // no response/bytes are attached
    expect(err.debug).toBe('XHR failed (status 500)')
  })
})

describe('checkFileAccess', () => {
  it('reports the "Allow access to file URLs" toggle and the file:///* permission', async () => {
    const contains = vi.fn(async () => false)
    expect(await checkFileAccess({ isAllowedFileSchemeAccess: async () => true, contains })).toEqual({
      allowed: true,
      granted: false,
    })
    expect(contains).toHaveBeenCalledWith({ origins: ['file:///*'] })
    expect(await checkFileAccess({ isAllowedFileSchemeAccess: async () => false, contains: async () => true })).toEqual({
      allowed: false,
      granted: true,
    })
  })
  it('treats a failing API as "not allowed"', async () => {
    const boom = async (): Promise<boolean> => {
      throw new Error('x')
    }
    expect(await checkFileAccess({ isAllowedFileSchemeAccess: boom, contains: boom })).toEqual({ allowed: false, granted: false })
  })
  it('treats an API that throws synchronously as "not allowed", without rejecting', async () => {
    const sync = (): Promise<boolean> => {
      throw new TypeError('Cannot read properties of undefined')
    }
    await expect(checkFileAccess({ isAllowedFileSchemeAccess: sync, contains: async () => true })).resolves.toEqual({
      allowed: false,
      granted: true,
    })
    await expect(checkFileAccess({ isAllowedFileSchemeAccess: async () => true, contains: sync })).resolves.toEqual({
      allowed: true,
      granted: false,
    })
  })
  it('treats an API that returns no promise (callback-only) as "not allowed", without rejecting', async () => {
    const none = (() => undefined) as unknown as () => Promise<boolean>
    await expect(checkFileAccess({ isAllowedFileSchemeAccess: none, contains: async () => true })).resolves.toEqual({
      allowed: false,
      granted: true,
    })
    await expect(checkFileAccess({ isAllowedFileSchemeAccess: async () => true, contains: none })).resolves.toEqual({
      allowed: true,
      granted: false,
    })
  })
})

describe('chromeNoticeDeps (the viewer wrappers)', () => {
  it('copes with chrome.extension being undefined: the file-URL toggle hint, no crash', async () => {
    const reload = vi.fn()
    const d = chromeNoticeDeps(
      { runtime: { id: 'abc' }, extension: undefined, permissions: { contains: async () => false, request: async () => false } },
      reload,
    )
    const n = await loadErrorNotice(fileErr(), SRC, d)
    expect(n).toMatchObject({ kind: 'file-access', message: FILE_ACCESS_HINT })
  })
  it('copes with permissions.contains throwing synchronously', async () => {
    const d = chromeNoticeDeps(
      {
        runtime: { id: 'abc' },
        extension: { isAllowedFileSchemeAccess: async () => true },
        permissions: {
          contains: () => {
            throw new Error('x')
          },
          request: async () => false,
        },
      },
      () => {},
    )
    expect(await loadErrorNotice(fileErr(), SRC, d)).toMatchObject({ kind: 'file-permission' })
  })
  it('passes the extension id and calls the real methods', async () => {
    const isAllowed = vi.fn(async () => true)
    const contains = vi.fn(async () => true)
    const d = chromeNoticeDeps(
      { runtime: { id: 'xyz' }, extension: { isAllowedFileSchemeAccess: isAllowed }, permissions: { contains, request: async () => true } },
      () => {},
    )
    expect(d.extensionId).toBe('xyz')
    expect(await loadErrorNotice(fileErr(), SRC, d)).toMatchObject({ kind: 'file-unreadable' })
    expect(isAllowed).toHaveBeenCalled()
    expect(contains).toHaveBeenCalledWith({ origins: ['file:///*'] })
  })
})

describe('loadErrorNoticeOrFallback', () => {
  it('uses the full notice when it can be built', async () => {
    const n = await loadErrorNoticeOrFallback(fileErr(), SRC, deps({ allowed: true, granted: false }))
    expect(n).toMatchObject({ kind: 'file-permission' })
  })
  it('falls back to the plain describeLoadError message when building the notice throws or rejects', async () => {
    const syncThrow = () => {
      throw new Error('boom')
    }
    const rejecting = async () => {
      throw new Error('boom')
    }
    for (const build of [syncThrow, rejecting]) {
      const n = await loadErrorNoticeOrFallback(fileErr(), SRC, deps({ allowed: true, granted: true }), build)
      expect(n).toMatchObject({ kind: 'file-access', message: FILE_ACCESS_HINT, debug: 'XHR failed (status 0)' })
      expect(n.detail).toContain('chrome://extensions/?id=abc')
    }
    const web = await loadErrorNoticeOrFallback(
      Object.assign(new Error('x'), { name: 'LoadError' }),
      new URL('https://e.com/a.pdf'),
      deps({ allowed: true, granted: true }),
      syncThrow,
    )
    expect(web).toMatchObject({ kind: 'network' })
  })
})

const fileErr = () => Object.assign(new Error('Could not read'), { name: 'LoadError', reason: 'error', debug: 'XHR failed (status 0)' })
const SRC = new URL('file:///Users/me/a.pdf')

function deps(p: { allowed: boolean; granted: boolean; grant?: boolean }): NoticeDeps & {
  request: ReturnType<typeof vi.fn>
  reload: ReturnType<typeof vi.fn>
} {
  const request = vi.fn(async () => p.grant ?? false)
  const reload = vi.fn()
  return {
    extensionId: 'abc',
    isAllowedFileSchemeAccess: async () => p.allowed,
    permissions: { contains: async () => p.granted, request },
    reload,
    request,
  }
}

describe('loadErrorNotice', () => {
  it('toggle off: the file-URL toggle instructions, no button', async () => {
    const n = await loadErrorNotice(fileErr(), SRC, deps({ allowed: false, granted: false }))
    expect(n).toMatchObject({ kind: 'file-access', message: FILE_ACCESS_HINT, debug: 'XHR failed (status 0)' })
    expect(n.detail).toContain('chrome://extensions/?id=abc')
    expect(n.action).toBeUndefined()
  })
  it('toggle on, permission missing: asks for permission with an "Allow access to local files" button', async () => {
    const n = await loadErrorNotice(fileErr(), SRC, deps({ allowed: true, granted: false }))
    expect(n).toMatchObject({ kind: 'file-permission', message: FILE_PERMISSION_MESSAGE })
    expect(n.action?.label).toBe('Allow access to local files')
  })
  it('both fine: the file could not be read', async () => {
    const n = await loadErrorNotice(fileErr(), SRC, deps({ allowed: true, granted: true }))
    expect(n).toMatchObject({ kind: 'file-unreadable', message: FILE_UNREADABLE_MESSAGE })
    expect(n.action).toBeUndefined()
  })
  it('keeps the "Allow access to <host>" button for a failed web download', async () => {
    const d = deps({ allowed: true, granted: false, grant: true })
    const n = await loadErrorNotice(Object.assign(new Error('x'), { name: 'LoadError' }), new URL('https://e.com/a.pdf'), d)
    expect(n).toMatchObject({ kind: 'network' })
    expect(n.action?.label).toBe('Allow access to e.com')
    act(() => void n.action!.run())
    expect(d.request).toHaveBeenCalledWith({ origins: ['https://e.com/*'] })
  })
})

// The viewer's notice, rendered as a card by its reader shell, with the button clicked.
const fake = installChromeFake()
let root: HTMLElement

beforeEach(() => {
  fake.reset()
  const c = globalThis.chrome as unknown as Record<string, unknown>
  c.runtime = {
    id: 'abc',
    onMessage: { addListener: () => {}, removeListener: () => {} },
    sendMessage: vi.fn(async () => undefined),
  }
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
})
afterEach(() => {
  act(() => render(null, root))
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) })
async function mount(notice: Notice) {
  const props: ReaderShellProps = {
    title: 'a.pdf', tabId: 12, items: null, notice, localState: null, startIndexForPlay: () => 0, onSentence: () => {}, onIdle: () => {},
  }
  act(() => render(<ReaderShell {...props} />, root))
  await flush()
}
const button = () =>
  [...root.querySelectorAll('button')].find((b) => b.textContent === 'Allow access to local files') as HTMLButtonElement | undefined

describe('viewer: "Allow access to local files"', () => {
  it('shows the permission message, the button and the technical detail', async () => {
    await mount(await loadErrorNotice(fileErr(), SRC, deps({ allowed: true, granted: false })))
    expect(root.textContent).toContain('openspeech_phonon needs permission to read local files.')
    expect(root.textContent).not.toContain('Allow access to file URLs')
    expect(button()).toBeTruthy()
    expect(root.querySelector('small')?.textContent).toContain('XHR failed (status 0)')
  })
  it('requests file:///* in the click and reloads the tab when granted', async () => {
    const d = deps({ allowed: true, granted: false, grant: true })
    await mount(await loadErrorNotice(fileErr(), SRC, d))
    act(() => button()!.click())
    expect(d.request).toHaveBeenCalledTimes(1) // synchronously, inside the click (user gesture)
    expect(d.request).toHaveBeenCalledWith({ origins: ['file:///*'] })
    await flush()
    expect(d.reload).toHaveBeenCalledTimes(1)
    expect(root.textContent).not.toContain(LOCAL_FILES_DECLINED)
  })
  it('shows a short message and does not reload when declined', async () => {
    const d = deps({ allowed: true, granted: false, grant: false })
    await mount(await loadErrorNotice(fileErr(), SRC, d))
    act(() => button()!.click())
    await flush()
    expect(d.request).toHaveBeenCalledWith({ origins: ['file:///*'] })
    expect(d.reload).not.toHaveBeenCalled()
    expect(root.textContent).toContain(LOCAL_FILES_DECLINED)
  })
  it('treats a failing request as declined', async () => {
    const d = deps({ allowed: true, granted: false })
    d.request.mockImplementation(async () => { throw new Error('no gesture') })
    await mount(await loadErrorNotice(fileErr(), SRC, d))
    act(() => button()!.click())
    await flush()
    expect(d.reload).not.toHaveBeenCalled()
    expect(root.textContent).toContain(LOCAL_FILES_DECLINED)
  })
})
