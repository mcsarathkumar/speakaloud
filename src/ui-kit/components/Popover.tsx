import type { ComponentChildren, JSX } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'

export type Placement = 'top' | 'bottom'
export interface RectLike { top: number; left: number; width: number; height: number; bottom: number; right: number }

const GAP = 8
const MARGIN = 8

/** Pure placement: prefer `placement`; flip to the other side only when it does not fit there and the
 *  other side has more room. Horizontally centred on the anchor and clamped inside the viewport. */
export function placePopover(
  anchor: RectLike,
  pop: { width: number; height: number },
  viewport: { width: number; height: number },
  placement: Placement,
): { top: number; left: number; placement: Placement } {
  const below = viewport.height - anchor.bottom - GAP
  const above = anchor.top - GAP
  const fits = (side: Placement): boolean => (side === 'bottom' ? below : above) >= pop.height
  const other: Placement = placement === 'bottom' ? 'top' : 'bottom'
  const roomOther = other === 'bottom' ? below : above
  const roomPref = placement === 'bottom' ? below : above
  const side = !fits(placement) && roomOther > roomPref ? other : placement
  const top = side === 'bottom' ? anchor.bottom + GAP : anchor.top - GAP - pop.height
  const centred = anchor.left + anchor.width / 2 - pop.width / 2
  const left = Math.max(MARGIN, Math.min(centred, viewport.width - pop.width - MARGIN))
  const maxTop = viewport.height - pop.height - MARGIN
  return { top: Math.max(MARGIN, Math.min(top, maxTop)), left, placement: side }
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** `opacity: 0` (not `visibility: hidden`) while measuring: hidden elements cannot take focus. */
export interface PopoverProps {
  open: boolean
  onClose(): void
  anchor: HTMLElement | null
  label: string
  placement?: Placement
  /** An element around the anchor the popover must not cover (the player pill): it clears it vertically. */
  avoid?: HTMLElement | null
  children: ComponentChildren
}

/** The anchor's rect stretched vertically to cover `avoid` too (horizontal centring stays on the anchor). */
function anchorRect(anchor: HTMLElement, avoid: HTMLElement | null | undefined): RectLike {
  const a = anchor.getBoundingClientRect()
  if (!avoid) return a
  const v = avoid.getBoundingClientRect()
  const top = Math.min(a.top, v.top)
  const bottom = Math.max(a.bottom, v.bottom)
  return { top, bottom, height: bottom - top, left: a.left, right: a.right, width: a.width }
}

export function Popover(p: PopoverProps): JSX.Element | null {
  const ref = useRef<HTMLDivElement>(null)
  const onClose = useRef(p.onClose)
  onClose.current = p.onClose
  const [pos, setPos] = useState<{ top: number; left: number; placement: Placement } | null>(null)

  useLayoutEffect(() => {
    if (!p.open || !p.anchor || !ref.current) return
    const place = (): void => {
      const r = ref.current!.getBoundingClientRect()
      setPos(placePopover(
        anchorRect(p.anchor!, p.avoid), { width: r.width, height: r.height },
        { width: window.innerWidth, height: window.innerHeight }, p.placement ?? 'bottom',
      ))
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [p.open, p.anchor, p.avoid, p.placement])

  useLayoutEffect(() => {
    if (!p.open || !p.anchor) return
    const anchor = p.anchor
    const node = ref.current
    ;(node?.querySelector<HTMLElement>(FOCUSABLE) ?? node)?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); onClose.current() } }
    const onDown = (e: Event): void => {
      const t = e.target as Node | null
      if (t && (ref.current?.contains(t) || anchor?.contains(t))) return
      onClose.current()
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onDown, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onDown, true)
      setPos(null)
      // Focus returns to the anchor on Escape and whenever the dialog closes with focus still inside it
      // (or lost to <body>). If the user clicked another focusable control (outside pointerdown), that
      // control keeps focus: we never steal it back.
      const a = document.activeElement
      if (!a || a === document.body || node?.contains(a)) anchor.focus()
    }
  }, [p.open, p.anchor])

  if (!p.open || !p.anchor) return null
  return (
    <div
      ref={ref}
      class="os-popover"
      role="dialog"
      aria-label={p.label}
      tabIndex={-1}
      data-placement={pos?.placement ?? p.placement ?? 'bottom'}
      style={pos ? { top: `${pos.top}px`, left: `${pos.left}px` } : { top: '0px', left: '0px', opacity: 0, pointerEvents: 'none' }}
    >
      {p.children}
    </div>
  )
}
