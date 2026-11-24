import path from 'node:path'
import { defineConfig } from '@playwright/test'

/** Unpacked extension produced by `vite build`. */
export const EXTENSION_PATH = path.resolve(import.meta.dirname, 'dist')

/**
 * Launch options for a persistent context that loads the extension.
 * Set OPENSPEECH_CHROME to a Chrome/Chromium binary to use instead of
 * Playwright's bundled chromium (later e2e harnesses reuse this), e.g. a cached
 * Chrome for Testing: ~/Library/Caches/ms-playwright/chromium-<rev>/chrome-mac-arm64/
 * Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing.
 * The extension must be built first: `npm run e2e` runs `vite build && playwright test`.
 * Extensions require a persistent context and the new headless mode.
 */
export const extensionLaunchOptions = {
  headless: true,
  ...(process.env.OPENSPEECH_CHROME ? { executablePath: process.env.OPENSPEECH_CHROME } : {}),
  args: [
    '--headless=new',
    // Unattended playback: the offscreen <audio> plays without a user gesture.
    '--autoplay-policy=no-user-gesture-required',
    `--disable-extensions-except=${EXTENSION_PATH}`,
    `--load-extension=${EXTENSION_PATH}`,
  ],
}

export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  reporter: 'list',
  use: { launchOptions: extensionLaunchOptions },
})
