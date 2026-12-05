import path from 'node:path'
import { build, defineConfig, type Plugin } from 'vite'
import { crx } from '@crxjs/vite-plugin'
import preact from '@preact/preset-vite'
import manifest from './manifest.config'
import { writeThirdPartyNotices } from './scripts/third-party-notices'

/**
 * Builds src/content/index.ts as ONE self-contained classic script (IIFE) at dist/src/content/content.js, which
 * the worker injects with chrome.scripting.executeScript({ files }). CRXJS 2 beta's `?script` import was not used:
 * `?script&iife` is unimplemented ("IIFE content scripts are not implemented") and the default loader format
 * dynamic-imports shared chunks, which forces web_accessible_resources for http://* / https://* (exposing extension
 * files to every site). This needs no manifest entry at all.
 * `apply: 'build'`: the dev server (`npm run dev`) does not produce content.js, so reading a page (the side panel's
 * and Alt+A's page reads) works only from `npm run build`.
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
        oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } }, // the on-page layer is TSX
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

/** Copies the bundled dependencies' licenses into dist/licenses/ and writes dist/THIRD_PARTY_NOTICES.txt; a missing
 * license fails the build. Not referenced by the manifest (no web_accessible_resources): they ship for the reader. */
function thirdPartyNotices(): Plugin {
  let root = '.'
  let outDir = 'dist'
  return {
    name: 'openspeech:third-party-notices',
    apply: 'build',
    configResolved(c) {
      root = c.root
      outDir = path.resolve(c.root, c.build.outDir)
    },
    closeBundle() {
      writeThirdPartyNotices({ root, outDir })
    },
  }
}

export default defineConfig({
  plugins: [preact(), crx({ manifest }), contentScript(), thirdPartyNotices()],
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
