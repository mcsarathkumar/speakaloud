// The thumbnails panel: every page as a button "Page n" with its number, images drawn only near the panel's viewport
// (pages/pdf/thumbnails.ts). The page in view is marked and kept visible. On a narrow window the panel overlays the
// pages and closes after a click; on a wide one the pages make room for it (thumbnails.css).
import type { JSX } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { PageNav } from './PageControls'

/** What the panel draws with: `draw` puts page `num` in `canvas` and returns the function that lets go of it; `ratio` is a page's height over its width. */
export interface ThumbSource {
  draw(num: number, canvas: HTMLCanvasElement): () => void
  ratio(num: number): number
}

/** Thumbnails this far (px) outside the panel's viewport are drawn already. */
const NEAR = '300px 0px'
/** How long (ms) the panel leaves its scroll alone after the user's own wheel, pointer or keys in it. */
const QUIET_MS = 4000
/** A thumbnail's width in CSS pixels. */
export const THUMB_WIDTH = 130
/** The window width up to which the panel overlays the pages. */
export const NARROW = '(max-width: 440px)'

export function Thumbnails(p: { nav: Pick<PageNav, 'pageCount' | 'goToPage' | 'onPageInView'>; source: ThumbSource; onClose(): void; focusCurrent?: boolean }): JSX.Element {
  const { nav, source } = p
  const panel = useRef<HTMLElement>(null)
  const [current, setCurrent] = useState(1)
  useEffect(() => nav.onPageInView(setCurrent), [nav])

  // The user's own wheel, pointer or keys in the panel keep it from scrolling by itself for a while; the same outside it
  // (the page field, the document) end that, and so does a click on a thumbnail (pick).
  const quietUntil = useRef(0)
  useEffect(() => {
    const note = (e: Event): void => {
      quietUntil.current = e.target instanceof Node && panel.current?.contains(e.target) ? Date.now() + QUIET_MS : 0
    }
    const types = ['wheel', 'pointerdown', 'keydown'] as const
    for (const t of types) document.addEventListener(t, note, { capture: true, passive: true })
    return () => {
      for (const t of types) document.removeEventListener(t, note, { capture: true })
    }
  }, [])
  useEffect(() => {
    if (p.focusCurrent) panel.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus({ preventScroll: true })
  }, [])

  // The page in view stays visible in the panel.
  useEffect(() => {
    const box = panel.current
    if (Date.now() < quietUntil.current) return
    const el = box?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!box || !el) return
    const top = el.offsetTop - 12
    const bottom = el.offsetTop + el.offsetHeight + 12
    // Out of view (a jump, or a long scroll): centred, clear of the player pill at the bottom.
    if (top < box.scrollTop || bottom > box.scrollTop + box.clientHeight - 80) box.scrollTop = el.offsetTop - (box.clientHeight - el.offsetHeight) / 3
  }, [current])

  // Thumbnails are drawn while near the panel's viewport and let go of when not.
  useEffect(() => {
    const box = panel.current
    if (!box) return
    const releases = new Map<HTMLElement, { canvas: HTMLCanvasElement; release(): void }>()
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const el = e.target as HTMLElement
          const live = releases.get(el)
          if (e.isIntersecting && !live) {
            const canvas = document.createElement('canvas')
            canvas.setAttribute('aria-hidden', 'true')
            el.append(canvas)
            releases.set(el, { canvas, release: source.draw(Number(el.dataset.page), canvas) })
          } else if (!e.isIntersecting && live) {
            live.release()
            live.canvas.remove()
            releases.delete(el)
          }
        }
      },
      { root: box, rootMargin: NEAR },
    )
    for (const el of box.querySelectorAll<HTMLElement>('[data-page]')) io.observe(el)
    return () => {
      io.disconnect()
      for (const live of releases.values()) live.release()
    }
  }, [source, nav.pageCount])

  const pick = (num: number): void => {
    quietUntil.current = 0
    nav.goToPage(num)
    if (window.matchMedia(NARROW).matches) p.onClose()
  }
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      p.onClose()
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target instanceof HTMLElement) {
      const buttons = [...(panel.current?.querySelectorAll<HTMLElement>('button') ?? [])]
      const next = buttons[buttons.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1)]
      if (next) {
        e.preventDefault()
        next.focus()
      }
    }
  }

  const pages = Array.from({ length: nav.pageCount }, (_, i) => i + 1)
  return (
    <nav ref={panel} id="rd-thumbs" class="rd-thumbs" aria-label="Thumbnails" onKeyDown={onKeyDown}>
      <ul>
        {pages.map((n) => (
          // Only the page in view is a tab stop: 500 buttons are not 500 Tabs. The arrow keys move between them.
          <li key={n}>
            <button
              type="button"
              class="rd-thumb"
              aria-label={`Page ${n}`}
              aria-current={n === current ? 'page' : undefined}
              tabIndex={n === current ? 0 : -1}
              onClick={() => pick(n)}
            >
              <span class="rd-thumb__img" data-page={n} style={{ width: `${THUMB_WIDTH}px`, height: `${Math.round(THUMB_WIDTH * source.ratio(n))}px` }} />
              <span class="rd-thumb__num">{n}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}
