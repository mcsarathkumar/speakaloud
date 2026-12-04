import type { ComponentChildren, JSX } from 'preact'
import { useId, useLayoutEffect, useRef } from 'preact/hooks'
import { IconButton } from './IconButton'

export interface DialogProps {
  open: boolean
  onClose(): void
  title: string
  children: ComponentChildren
  footer?: ComponentChildren
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * A modal dialog: a fixed, flex-centred backdrop (no transform: nothing here may become a containing block) around a
 * role="dialog" aria-modal panel. Focus moves on open to the first control of the body (to Close when it has none), Tab
 * and Shift+Tab stay inside, Escape or a pointerdown on the backdrop closes it, and focus goes back to what had it before.
 */
export function Dialog(p: DialogProps): JSX.Element | null {
  const ref = useRef<HTMLDivElement>(null)
  const onClose = useRef(p.onClose)
  onClose.current = p.onClose
  const titleId = useId()

  useLayoutEffect(() => {
    if (!p.open) return
    const node = ref.current
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const first = node?.querySelector('.os-dialog__body')?.querySelector<HTMLElement>(FOCUSABLE) ?? node?.querySelector<HTMLElement>(FOCUSABLE)
    first?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        e.preventDefault()
        onClose.current()
        return
      }
      if (e.key !== 'Tab' || !node) return
      const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)]
      const first = items[0]
      const last = items[items.length - 1]
      if (!first || !last) {
        e.preventDefault()
        return
      }
      const at = document.activeElement
      const outside = !at || !node.contains(at)
      if (e.shiftKey ? outside || at === first : outside || at === last) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      const a = document.activeElement
      // Back to the opener, unless the user already moved focus to another control outside the dialog.
      if (opener?.isConnected && (!a || a === document.body || node?.contains(a))) opener.focus({ preventScroll: true })
    }
  }, [p.open])

  if (!p.open) return null
  return (
    <div class="os-dialog-backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose.current() }}>
      <div ref={ref} class="os-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div class="os-dialog__head">
          <h2 id={titleId} class="os-dialog__title">{p.title}</h2>
          <IconButton icon="x" label="Close" size="sm" onClick={() => onClose.current()} />
        </div>
        <div class="os-dialog__body">{p.children}</div>
        {p.footer ? <div class="os-dialog__foot">{p.footer}</div> : null}
      </div>
    </div>
  )
}
