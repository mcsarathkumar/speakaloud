// One keydown listener on the window (capture, so it runs before the page's own scrolling) for the reader shortcuts.
import { useEffect, useRef } from 'preact/hooks'
import { readerKeyAction, type ReaderKeyAction } from './reader-keys'

/** Calls `onAction` for each claimed key press and prevents its default (Space would scroll the page). */
export function useReaderKeys(onAction: (a: ReaderKeyAction) => void, win: Window = window): void {
  const cb = useRef(onAction)
  cb.current = onAction
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const action = readerKeyAction(e)
      if (!action) return
      e.preventDefault()
      cb.current(action)
    }
    win.addEventListener('keydown', onKey, true)
    return () => win.removeEventListener('keydown', onKey, true)
  }, [win])
}
