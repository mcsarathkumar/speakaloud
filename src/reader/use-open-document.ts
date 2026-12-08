// The state of a reader page while it starts: this tab, opening the document, resuming where listening was, and
// whatever goes wrong. A file type only gives a ReaderSource.
import { useEffect, useRef, useState } from 'preact/hooks'
import { FollowScroll } from '../highlight/follow-scroll'
import { DEFAULT_SETTINGS, loadSettings, type Settings } from '../shared/settings'
import type { PlaybackState } from '../shared/types'
import { createListeningPlace } from './listening-place'
import type { ReaderShellProps } from './reader-shell'
import type { ReaderSource, ReaderView } from './source'

type Screen = Pick<ReaderShellProps, 'title' | 'tabId' | 'items' | 'notice' | 'localState'> & {
  /** The open document; null while it opens or when it cannot be. */
  doc: ReaderView | null
}

const ASK_PASSWORD = 'This file is password-protected. Enter its password to open it.'
const WRONG_PASSWORD = 'That password is not right. Try again.'

const errorState = (s: Pick<Settings, 'voice' | 'speed'>, message: string): PlaybackState =>
  ({ status: 'error', index: 0, total: 0, voice: s.voice, speed: s.speed, error: { kind: 'no-text', message } })

/** Opens `source` once and gives the shell's props, which follow the document as it opens. */
export function useOpenDocument(source: ReaderSource): ReaderShellProps {
  const loading = { kind: 'loading', message: source.loading }
  const [screen, setScreen] = useState<Screen>(() => ({
    title: source.title,
    tabId: null,
    items: null,
    notice: loading,
    localState: null,
    doc: null,
  }))
  const show = (patch: Partial<Screen>): void => setScreen((s) => ({ ...s, ...patch }))
  const view = useRef<ReaderView | null>(null)
  // Made once: the shell and the open document hold on to these.
  const [reader] = useState(() => {
    const follow = new FollowScroll()
    const place = createListeningPlace({
      spans: () => view.current?.places ?? [],
      startOf: (index) => view.current?.startOf(index),
      firstVisiblePage: (top) => view.current?.firstVisiblePage(top) ?? 1,
      follow,
    })
    const shell: Pick<ReaderShellProps, 'follow' | 'startIndexForPlay' | 'onSentence' | 'onIdle' | 'drawWord' | 'clearWord'> = {
      follow,
      startIndexForPlay: () => (view.current ? place.startIndex() : 0),
      onSentence: (index, settings, follows) => {
        if (!view.current) return
        place.remember(index)
        void view.current.highlight(index, settings, follows)
      },
      onIdle: () => view.current?.clear(),
      drawWord: (index, from, to) => view.current?.drawWord(index, from, to),
      clearWord: () => view.current?.clearWord(),
    }
    return { follow, place, shell }
  })

  /** Whatever goes wrong, the tab shows it rather than hanging on "Opening…". */
  const fail = (error: unknown): void => {
    console.error(error)
    const why = error instanceof Error && error.message ? `: ${error.message}` : '.'
    show({ notice: null, localState: errorState(DEFAULT_SETTINGS, `Could not open this file${why}`) })
  }

  useEffect(() => {
    const setTitle = (title: string): void => {
      document.title = `${title} – openspeech_phonon`
      show({ title })
    }
    const askPassword = (wrong: boolean): Promise<string> =>
      new Promise((resolve) => {
        const submit = (value: string): void => {
          show({ notice: loading })
          resolve(value)
        }
        show({ notice: { kind: 'password', message: wrong ? WRONG_PASSWORD : ASK_PASSWORD, password: { submit } } })
      })
    const open = async (): Promise<void> => {
      const tabId = (await chrome.tabs.getCurrent().catch(() => undefined))?.id ?? null
      show({ tabId })
      const opened = await source.open({ tabId, follow: reader.follow, setTitle, askPassword })
      if ('problem' in opened) return show({ notice: opened.problem })
      view.current = opened.view
      show({ doc: opened.view })
    }
    void open().catch(fail)
  }, [])

  // After the render that shows the document's controls: resuming scrolls to below the header they are in.
  const { doc } = screen
  useEffect(() => {
    if (!doc) return
    const start = async (): Promise<void> => {
      if (doc.items.length === 0) {
        // Said in this tab's own shell, without starting the reader. Nothing is broadcast: playback events belong to
        // the offscreen controller (the worker ignores any other sender), and a popup on this tab points here.
        const settings = await loadSettings()
        return show({ notice: { kind: 'no-text', message: doc.noText }, localState: errorState(settings, doc.noText) })
      }
      // Before the items are shown, so that Auto-Play starts from the restored place too.
      const at = await reader.place.open(doc.documentId)
      if (at !== null) {
        await doc.highlight(at, { ...(await loadSettings()), highlight: true }, false)
        reader.place.reveal(at)
      }
      show({ items: doc.items, notice: doc.notice ?? null })
    }
    void start().catch(fail)
  }, [doc])

  const { title, tabId, items, notice, localState } = screen
  return { ...reader.shell, title, tabId, items, notice, localState, view: doc?.controls, targets: doc?.targets }
}
