// Content script, injected on demand by the worker (chrome.scripting.executeScript) for 'tab/read' and the toolbar
// button, and in all-sites mode registered for every page's top frame (src/background/all-sites.ts).
// Built as a self-contained IIFE (see vite.config.ts). It may be injected more than once into the same page;
// a run installs the listener only if no live one is there. The flag is a liveness probe bound to the runtime that
// installed it: after an extension reload or update the page's isolated world (and the flag) survive, but the old
// listener is dead and the old runtime's id is gone, so the next injection installs a fresh listener, after retiring
// what the old run left on the page (its layer's window listeners and timers would go on drawing).
import { loadSettings } from '../shared/settings'
import { loadAllSites } from '../shared/site-settings'
import { createContentHandler, mayShowByItself } from './handler'
import { createOverlay, type Overlay } from './overlay/host'
import { isTrusted } from './overlay/is-trusted'

const FLAG = '__openspeechContent'
const RETIRE = '__openspeechRetire'
const g = globalThis as { [FLAG]?: unknown; [RETIRE]?: () => void }

function alive(): boolean {
  try {
    return typeof g[FLAG] === 'function' && (g[FLAG] as () => boolean)()
  } catch {
    return false
  }
}

if (!alive()) {
  try {
    g[RETIRE]?.()
  } catch { /* what is left of the old run must not stop this one */ }
  const runtime = chrome.runtime
  g[FLAG] = () => {
    try {
      return !!runtime?.id
    } catch {
      return false // "Extension context invalidated."
    }
  }
  let overlay: Overlay | null = null
  const handler = createContentHandler({
    doc: document,
    async loadOptions() {
      return { skipClutter: (await loadSettings()).skipClutter }
    },
    createOverlay(onClose) {
      overlay = createOverlay({
        win: window,
        onClose,
        // Called inside the click: 'page/open-panel' needs the user gesture to reach the worker with it.
        send(msg) {
          try {
            void runtime.sendMessage(msg).catch(() => {})
          } catch {
            overlay?.destroy() // the extension was reloaded: this layer's buttons are dead
          }
        },
      })
      return overlay
    },
    mayAutoShow: () => mayShowByItself(window, loadAllSites),
  })
  void handler.autoShow()
  // Back/forward cache: the layer was dropped when the page was left, and no script is injected on the way back.
  const onPageShow = (e: PageTransitionEvent): void => {
    if (isTrusted(e) && e.persisted) void handler.autoShow()
  }
  window.addEventListener('pageshow', onPageShow)
  g[RETIRE] = () => {
    window.removeEventListener('pageshow', onPageShow)
    overlay?.destroy()
  }
  runtime.onMessage.addListener((msg, _sender, sendResponse) => handler.handle(msg, sendResponse))
}
