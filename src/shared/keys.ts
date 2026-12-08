// The reader's in-page shortcuts as pure rules. Space toggles play and pause; Alt+S / Alt+D change the speed and
// Alt+W / Alt+E move between sentences, with Shift between paragraphs. Letters are matched by `code` (on macOS Alt+S types "ß", so `key` is useless).
// Alt+A is NOT handled here: the manifest command `toggle-play` already owns it (it works in every tab and reaches this
// page as viewer/read), so handling it in the page too would toggle twice.
// A key typed in a control that owns it (a field, a button, a slider, a menu, a dialog) or while a modal is open is
// never claimed: Space must type a space in the voice search and press the focused button.

export type ReaderKeyAction = 'toggle' | 'slower' | 'faster' | 'prev' | 'next' | 'prev-paragraph' | 'next-paragraph'

export interface KeyLike {
  key: string
  code: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  repeat: boolean
  isComposing?: boolean
  defaultPrevented: boolean
  target: EventTarget | null
}

/** Controls that use Space and the arrow keys themselves. */
export const KEY_OWNERS =
  'input, textarea, select, button, a[href], [contenteditable=""], [contenteditable="true"], [role="slider"], [role="dialog"], [role="menu"], [role="radiogroup"], [role="listbox"], [role="switch"]'

/** `target` is inside a control that owns the key, or a modal (aria-modal) is open anywhere on the page. */
export function isKeyOwner(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return target.closest(KEY_OWNERS) !== null || target.ownerDocument.querySelector('[aria-modal="true"]') !== null
}

const ALT_ACTIONS: Record<string, ReaderKeyAction> = { KeyS: 'slower', KeyD: 'faster', KeyW: 'prev', KeyE: 'next' }
const ALT_SHIFT_ACTIONS: Record<string, ReaderKeyAction> = { KeyW: 'prev-paragraph', KeyE: 'next-paragraph' }

/** The action a key press is for, or null when it belongs to the page, a control, or another handler. */
export function readerKeyAction(e: KeyLike): ReaderKeyAction | null {
  if (e.defaultPrevented || e.isComposing || isKeyOwner(e.target)) return null
  if (e.code === 'Space' || e.key === ' ') {
    return !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.repeat ? 'toggle' : null
  }
  if (!e.altKey || e.ctrlKey || e.metaKey) return null
  const action = (e.shiftKey ? ALT_SHIFT_ACTIONS : ALT_ACTIONS)[e.code]
  if (!action) return null
  // Holding Alt+S / Alt+D keeps stepping the speed; the moves need one press each.
  return e.repeat && action !== 'slower' && action !== 'faster' ? null : action
}

export function claimsKey(e: KeyLike): boolean {
  return readerKeyAction(e) !== null
}
