// One keydown listener on the window (capture, so it runs before the page's own scrolling) for the reader shortcuts.
import { useEffect, useRef } from 'preact/hooks'
import { readerKeyAction, type ReaderKeyAction } from '../shared/keys'

/** Calls `onAction` for each claimed key press and prevents its default (Space would scroll the page), unless it
 *  returns false: it could not act, so the key keeps its normal meaning. */
export function useReaderKeys(onAction: (a: ReaderKeyAction) => boolean | void, win: Window = window): void {
  const cb = useRef(onAction)
  cb.current = onAction
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const action = readerKeyAction(e)
      if (!action) return
      if (cb.current(action) !== false) e.preventDefault()
    }
    win.addEventListener('keydown', onKey, true)
    return () => win.removeEventListener('keydown', onKey, true)
  }, [win])
}
