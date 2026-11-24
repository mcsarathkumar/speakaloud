import type { ErrorKind } from '../shared/types'

export function fixFor(kind: ErrorKind, platform: 'mac' | 'linux' | 'windows'): string {
  switch (kind) {
    case 'origin-blocked':
      if (platform === 'mac') {
        return 'Run: launchctl setenv OLLAMA_ORIGINS "chrome-extension://*"\nThen quit and reopen the Ollama app.'
      }
      if (platform === 'linux') {
        return 'Run: sudo systemctl edit ollama\nAdd under [Service]: Environment="OLLAMA_ORIGINS=chrome-extension://*"\nThen run: sudo systemctl restart ollama'
      }
      return 'Run: setx OLLAMA_ORIGINS "chrome-extension://*"\nThen quit and restart Ollama.'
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
