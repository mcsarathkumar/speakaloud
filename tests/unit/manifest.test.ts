import { createHash } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import manifest from '../../manifest.config'
import pkg from '../../package.json' with { type: 'json' }

// defineManifest may wrap a function; resolve to a plain object for inspection.
const resolve = manifest as unknown as ((env: { mode: string; command: string }) => unknown) | object
const m = (typeof resolve === 'function' ? resolve({ mode: 'test', command: 'build' }) : resolve) as Required<Omit<chrome.runtime.ManifestV3, 'commands'>> & {
  commands: Record<string, { suggested_key: { default: string }; description?: string }>
}

describe('manifest', () => {
  test('is named SpeakAloud', () => {
    expect(m.name).toBe('SpeakAloud')
    expect(pkg.name).toBe('speakaloud')
  })
  test("takes its version from package.json, as Chrome accepts it", () => {
    expect(m.version).toBe(pkg.version)
    expect(m.version).toMatch(/^\d+\.\d+\.\d+$/)
  })
  test("has the Web Store item's ID in every build", () => {
    const digest = createHash('sha256').update(Buffer.from(m.key, 'base64')).digest('hex').slice(0, 32)
    const id = [...digest].map((c) => 'abcdefghijklmnop'[parseInt(c, 16)]).join('')
    expect(id).toBe('gepgcpcdjffacolihgbfphlpklelnpcf')
  })
  test('permissions match the spec exactly', () => {
    expect([...m.permissions].sort()).toEqual(['activeTab', 'contextMenus', 'offscreen', 'scripting', 'sidePanel', 'storage'])
    expect(m.host_permissions).toEqual(['<all_urls>'])
    expect(m.optional_host_permissions).toBeUndefined()
  })
  test('has no remote code, telemetry hosts or externally_connectable', () => {
    expect(JSON.stringify(m)).not.toMatch(/speechify|analytics|externally_connectable/)
  })
  test('exposes no web_accessible_resources (the PDF viewer is opened by the extension itself)', () => {
    expect(m.web_accessible_resources ?? []).toEqual([])
  })
  test('Alt+A toggles play/pause and there are at most 4 commands', () => {
    expect(m.commands['toggle-play'].suggested_key.default).toBe('Alt+A')
    expect(Object.keys(m.commands).length).toBeLessThanOrEqual(4)
  })
  test('next/previous sentence commands use keys that do not clash with browser history (Alt+Left/Right)', () => {
    expect(Object.keys(m.commands).sort()).toEqual(['next-sentence', 'prev-sentence', 'toggle-play'])
    expect(m.commands['next-sentence'].suggested_key.default).toBe('Alt+Shift+Period')
    expect(m.commands['prev-sentence'].suggested_key.default).toBe('Alt+Shift+Comma')
    for (const c of Object.values(m.commands) as { description: string; suggested_key: { default: string } }[]) {
      expect(c.description).toBeTruthy()
      expect(c.suggested_key.default).not.toMatch(/Alt\+(Left|Right)$/)
    }
  })
  test('the toolbar button has no popup (its click opens the side panel)', () => {
    expect(m.action).toBeDefined()
    expect(m.action.default_popup).toBeUndefined()
  })
  test('the side panel page is the reader', () => {
    expect(m.side_panel.default_path).toBe('src/pages/sidepanel/index.html')
  })
})
