import { defineConfig } from 'vite'
import { crx } from '@crxjs/vite-plugin'
import preact from '@preact/preset-vite'
import manifest from './manifest.config'

export default defineConfig({
  plugins: [preact(), crx({ manifest })],
  build: {
    rollupOptions: {
      // Pages the manifest does not reference directly.
      input: {
        offscreen: 'src/offscreen/offscreen.html',
        pdfViewer: 'src/pdf/viewer.html',
      },
    },
  },
  server: { port: 5173, strictPort: true, hmr: { port: 5173 } },
})
