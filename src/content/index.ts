// Content script, injected on demand by the worker (chrome.scripting.executeScript) for 'tab/read'.
// Built as a self-contained IIFE (see vite.config.ts). It may be injected more than once into the same page;
// only the first run installs the listener, which then lives as long as the page.
import { loadSettings } from '../shared/settings'
import { Highlighter } from '../text/highlight'
import { createContentHandler } from './handler'

const FLAG = '__openspeechContent'
const g = globalThis as { [FLAG]?: boolean }

if (!g[FLAG]) {
  g[FLAG] = true
  const handler = createContentHandler({
    doc: document,
    async makeHighlighter() {
      const s = await loadSettings()
      return s.highlight ? new Highlighter(window, { followScroll: s.followScroll }) : null
    },
  })
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => handler.handle(msg, sendResponse))
}
