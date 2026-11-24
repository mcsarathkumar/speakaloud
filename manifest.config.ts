import { defineManifest } from '@crxjs/vite-plugin'

export default defineManifest({
  manifest_version: 3,
  name: 'openspeech_phonon',
  version: '0.1.0',
  description: 'Read webpages and PDFs aloud with your local Ollama phonon TTS model.',
  minimum_chrome_version: '116',
  icons: {
    '16': 'icons/icon-16.png',
    '32': 'icons/icon-32.png',
    '48': 'icons/icon-48.png',
    '128': 'icons/icon-128.png',
  },
  action: {
    default_title: 'openspeech_phonon',
    default_popup: 'src/popup/index.html',
    default_icon: {
      '16': 'icons/icon-16.png',
      '32': 'icons/icon-32.png',
    },
  },
  side_panel: { default_path: 'src/sidepanel/index.html' },
  options_ui: { page: 'src/options/index.html', open_in_tab: true },
  background: { service_worker: 'src/background/index.ts', type: 'module' },
  permissions: ['activeTab', 'scripting', 'storage', 'contextMenus', 'offscreen', 'sidePanel'],
  host_permissions: ['http://localhost/*', 'http://127.0.0.1/*'],
  // @ts-expect-error optional_host_permissions is missing from the CRXJS manifest type
  optional_host_permissions: ['<all_urls>'],
  commands: {
    'toggle-play': {
      suggested_key: { default: 'Alt+A' },
      description: 'Play / pause reading',
    },
  },
  // The PDF viewer is opened by the extension itself; only extension pages may load it.
  web_accessible_resources: [
    { resources: ['src/pdf/viewer.html'], matches: [], extension_ids: ['*'] },
  ],
})
