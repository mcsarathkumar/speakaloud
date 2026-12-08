import { defineManifest } from '@crxjs/vite-plugin'
import pkg from './package.json' with { type: 'json' }

export default defineManifest({
  manifest_version: 3,
  name: 'openspeech_phonon',
  version: pkg.version, // raised by the release workflow only
  description: 'Read webpages and PDFs aloud with your local Ollama phonon TTS model.',
  minimum_chrome_version: '116',
  icons: {
    '16': 'icons/icon-16.png',
    '32': 'icons/icon-32.png',
    '48': 'icons/icon-48.png',
    '128': 'icons/icon-128.png',
  },
  // No default_popup: the click reaches action.onClicked (which grants activeTab) and opens the side panel.
  action: {
    default_title: 'openspeech_phonon',
    default_icon: {
      '16': 'icons/icon-16.png',
      '32': 'icons/icon-32.png',
    },
  },
  side_panel: { default_path: 'src/pages/sidepanel/index.html' },
  options_ui: { page: 'src/pages/options/index.html', open_in_tab: true },
  background: { service_worker: 'src/background/index.ts', type: 'module' },
  permissions: ['activeTab', 'scripting', 'storage', 'contextMenus', 'offscreen', 'sidePanel'],
  // All sites by default: the on-page layer is registered for every http(s) page (background/all-sites.ts).
  host_permissions: ['<all_urls>'],
  commands: {
    'toggle-play': {
      suggested_key: { default: 'Alt+A' },
      description: 'Play / pause reading (reads the selection, else the page)',
    },
    // Not Alt+Left/Right: those navigate history on Windows and Linux.
    'next-sentence': {
      suggested_key: { default: 'Alt+Shift+Period' },
      description: 'Next sentence',
    },
    'prev-sentence': {
      suggested_key: { default: 'Alt+Shift+Comma' },
      description: 'Previous sentence',
    },
  },
  // No web_accessible_resources: the PDF viewer (built from vite.config.ts) is only opened by the extension itself
  // (chrome.tabs.update to its own chrome-extension:// URL), which needs no entry, so nothing is exposed to any site.
})
