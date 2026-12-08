import type { ErrorKind } from '../shared/types'

/** What OLLAMA_ORIGINS has to allow: this extension alone (any extension, where its ID cannot be known). */
function ownOrigin(): string {
  const id = (globalThis as { chrome?: { runtime?: { id?: string } } }).chrome?.runtime?.id
  return `chrome-extension://${id ?? '*'}`
}

export function fixFor(kind: ErrorKind, platform: 'mac' | 'linux' | 'windows', extensionId?: string): string {
  const origin = extensionId ? `chrome-extension://${extensionId}` : ownOrigin()
  switch (kind) {
    case 'origin-blocked':
      if (platform === 'mac') {
        return `Run: launchctl setenv OLLAMA_ORIGINS "${origin}"\nThen quit Ollama (menu bar icon) and open it again.`
      }
      if (platform === 'linux') {
        return `Run: sudo systemctl edit ollama\nAdd under [Service]: Environment="OLLAMA_ORIGINS=${origin}"\nThen run: sudo systemctl restart ollama`
      }
      return `Run: setx OLLAMA_ORIGINS "${origin}"\nThen quit Ollama (tray icon) and start it again.`
    case 'unreachable':
      return 'Start Ollama with: ollama serve\nIf it is already running, restart it and check it listens on http://localhost:11434.'
    case 'model-missing':
      return 'Run: ollama pull phonon\nThen retry once the download finishes.'
    case 'synthesis-failed':
      return 'Restart Ollama (quit it, then run: ollama serve) and try again; if it keeps failing, check the Ollama logs.'
    case 'no-text':
      return 'Select some text on the page, or open a page with readable text, then try again.'
  }
}
