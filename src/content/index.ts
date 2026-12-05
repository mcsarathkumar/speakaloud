// Content script, injected on demand by the worker (chrome.scripting.executeScript) for 'tab/read'.
// Built as a self-contained IIFE (see vite.config.ts). It may be injected more than once into the same page;
// a run installs the listener only if no live one is there. The flag is a liveness probe bound to the runtime that
// installed it: after an extension reload or update the page's isolated world (and the flag) survive, but the old
// listener is dead and the old runtime's id is gone, so the next injection installs a fresh listener.
import { loadSettings } from '../shared/settings'
import { Highlighter } from '../text/highlight'
import { createContentHandler } from './handler'

const FLAG = '__openspeechContent'
const g = globalThis as { [FLAG]?: unknown }

function alive(): boolean {
  try {
    return typeof g[FLAG] === 'function' && (g[FLAG] as () => boolean)()
  } catch {
    return false
  }
}

if (!alive()) {
  const runtime = chrome.runtime
  g[FLAG] = () => {
    try {
      return !!runtime?.id
    } catch {
      return false // "Extension context invalidated."
    }
  }
  const handler = createContentHandler({
    doc: document,
    async loadOptions() {
      return { skipClutter: (await loadSettings()).skipClutter }
    },
    async makeHighlighter() {
      const s = await loadSettings()
      return s.highlight ? new Highlighter(window, { followScroll: s.followScroll }) : null
    },
  })
  runtime.onMessage.addListener((msg, _sender, sendResponse) => handler.handle(msg, sendResponse))
}
