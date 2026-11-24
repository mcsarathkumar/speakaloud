import { describe, expect, test } from 'vitest'
import manifest from '../../manifest.config'

// defineManifest may wrap a function; resolve to a plain object for inspection.
const m: any = typeof manifest === 'function' ? (manifest as any)({ mode: 'test', command: 'build' }) : manifest

describe('manifest', () => {
  test('permissions match the spec exactly', () => {
    expect([...m.permissions].sort()).toEqual(['activeTab', 'contextMenus', 'offscreen', 'scripting', 'sidePanel', 'storage'])
    expect(m.host_permissions).toEqual(['http://localhost/*', 'http://127.0.0.1/*'])
    expect(m.optional_host_permissions).toEqual(['<all_urls>'])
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
})
