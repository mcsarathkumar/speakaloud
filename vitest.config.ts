import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'jsdom',
    include: [
      'tests/unit/**/*.test.{ts,tsx}',
      'src/**/*.test.{ts,tsx}',
      // Live tests against a real Ollama: only collected with OLLAMA_LIVE=1 (`OLLAMA_LIVE=1 npx vitest run tests/live`).
      ...(process.env.OLLAMA_LIVE === '1' ? ['tests/live/**/*.test.ts'] : []),
    ],
  },
})
