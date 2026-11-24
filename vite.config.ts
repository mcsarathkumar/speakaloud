import path from 'node:path'
import { build, defineConfig, type Plugin } from 'vite'
import { crx } from '@crxjs/vite-plugin'
import preact from '@preact/preset-vite'
import manifest from './manifest.config'

/**
 * Builds src/content/index.ts as ONE self-contained classic script (IIFE) at dist/src/content/content.js, which
 * the worker injects with chrome.scripting.executeScript({ files }). CRXJS 2 beta's `?script` import was not used:
 * `?script&iife` is unimplemented ("IIFE content scripts are not implemented") and the default loader format
 * dynamic-imports shared chunks, which forces web_accessible_resources for http://* / https://* (exposing extension
 * files to every site). This needs no manifest entry at all.
 */
function contentScript(): Plugin {
  let outDir = 'dist'
  return {
    name: 'openspeech:content-script',
    apply: 'build',
    configResolved(c) {
      outDir = path.resolve(c.root, c.build.outDir)
    },
    async closeBundle() {
      await build({
        configFile: false,
        logLevel: 'warn',
        publicDir: false,
        build: {
          outDir: path.join(outDir, 'src/content'),
          emptyOutDir: false,
          rollupOptions: {
            input: path.resolve(import.meta.dirname, 'src/content/index.ts'),
            output: { format: 'iife', entryFileNames: 'content.js' },
          },
        },
      })
    },
  }
}

export default defineConfig({
  plugins: [preact(), crx({ manifest }), contentScript()],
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
