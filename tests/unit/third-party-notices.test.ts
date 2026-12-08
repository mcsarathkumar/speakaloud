// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BUNDLED, writeThirdPartyNotices } from '../../scripts/third-party-notices'

const ROOT = path.resolve(import.meta.dirname, '../..')
const DIST = path.join(ROOT, 'dist')

let tmp: string | undefined
afterEach(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true })
  tmp = undefined
})

function fakeRoot(pkgs: Record<string, { version: string; license: string; text?: string }>): string {
  tmp = mkdtempSync(path.join(tmpdir(), 'speakaloud-notices-'))
  for (const [name, p] of Object.entries(pkgs)) {
    const dir = path.join(tmp, 'node_modules', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version: p.version, license: p.license }))
    if (p.text !== undefined) writeFileSync(path.join(dir, 'LICENSE'), p.text)
  }
  return tmp
}

describe('writeThirdPartyNotices', () => {
  it('ships every bundled runtime dependency', () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
    expect(BUNDLED).toEqual(Object.keys(pkg.dependencies).sort())
    expect(BUNDLED).toContain('@mozilla/readability')
  })

  it('copies each LICENSE into licenses/ and lists name, version, license id and path', () => {
    const root = fakeRoot({
      alpha: { version: '1.2.3', license: 'Apache-2.0', text: 'ALPHA LICENSE TEXT' },
      beta: { version: '4.5.6', license: 'MIT', text: 'BETA LICENSE TEXT' },
    })
    const out = path.join(root, 'out')
    mkdirSync(out)
    writeThirdPartyNotices({ root, outDir: out, packages: ['alpha', 'beta'] })

    expect(readFileSync(path.join(out, 'licenses/alpha-LICENSE.txt'), 'utf8')).toBe('ALPHA LICENSE TEXT')
    expect(readFileSync(path.join(out, 'licenses/beta-LICENSE.txt'), 'utf8')).toBe('BETA LICENSE TEXT')
    const notices = readFileSync(path.join(out, 'THIRD_PARTY_NOTICES.txt'), 'utf8')
    expect(notices).toContain('alpha 1.2.3')
    expect(notices).toContain('License: Apache-2.0')
    expect(notices).toContain('licenses/alpha-LICENSE.txt')
    expect(notices).toContain('beta 4.5.6')
    expect(notices).toContain('License: MIT')
    expect(notices).toContain('licenses/beta-LICENSE.txt')
    expect(notices.indexOf('alpha')).toBeLessThan(notices.indexOf('beta'))
  })

  it('is deterministic: the same input writes the same bytes', () => {
    const root = fakeRoot({ alpha: { version: '1.0.0', license: 'MIT', text: 'x' } })
    const a = path.join(root, 'a')
    const b = path.join(root, 'b')
    mkdirSync(a)
    mkdirSync(b)
    writeThirdPartyNotices({ root, outDir: a, packages: ['alpha'] })
    writeThirdPartyNotices({ root, outDir: b, packages: ['alpha'] })
    expect(readFileSync(path.join(a, 'THIRD_PARTY_NOTICES.txt'))).toEqual(readFileSync(path.join(b, 'THIRD_PARTY_NOTICES.txt')))
  })

  it('takes a LICENSE.md and flattens a scoped package name', () => {
    const root = fakeRoot({ '@scope/alpha': { version: '1.0.0', license: 'Apache-2.0' } })
    writeFileSync(path.join(root, 'node_modules/@scope/alpha/LICENSE.md'), 'SCOPED TEXT')
    const out = path.join(root, 'out')
    mkdirSync(out)
    writeThirdPartyNotices({ root, outDir: out, packages: ['@scope/alpha'] })
    expect(readFileSync(path.join(out, 'licenses/@scope-alpha-LICENSE.txt'), 'utf8')).toBe('SCOPED TEXT')
    const notices = readFileSync(path.join(out, 'THIRD_PARTY_NOTICES.txt'), 'utf8')
    expect(notices).toContain('@scope/alpha 1.0.0')
    expect(notices).toContain('licenses/@scope-alpha-LICENSE.txt')
  })

  it('throws, naming the package, when a license file is missing', () => {
    const root = fakeRoot({ alpha: { version: '1.0.0', license: 'MIT' } })
    const out = path.join(root, 'out')
    mkdirSync(out)
    expect(() => writeThirdPartyNotices({ root, outDir: out, packages: ['alpha'] })).toThrow(/alpha.*LICENSE/)
  })

  it('throws when a package has no license identifier', () => {
    const root = fakeRoot({ alpha: { version: '1.0.0', license: '', text: 'x' } })
    const out = path.join(root, 'out')
    mkdirSync(out)
    expect(() => writeThirdPartyNotices({ root, outDir: out, packages: ['alpha'] })).toThrow(/alpha/)
  })
})

// Checks the real build output; skipped when dist/ has not been built (run `npm run build` first).
describe.skipIf(!existsSync(path.join(DIST, 'manifest.json')))('built dist/', () => {
  it('ships the third-party licenses and notices', () => {
    for (const f of ['licenses/@mozilla-readability-LICENSE.txt', 'licenses/lucide-preact-LICENSE.txt', 'licenses/pdfjs-dist-LICENSE.txt', 'licenses/preact-LICENSE.txt', 'THIRD_PARTY_NOTICES.txt']) {
      expect(existsSync(path.join(DIST, f)), `dist/${f} is missing: rebuild with \`npm run build\``).toBe(true)
    }
    const notices = readFileSync(path.join(DIST, 'THIRD_PARTY_NOTICES.txt'), 'utf8')
    expect(notices).toMatch(/@mozilla\/readability \d+\.\d+\.\d+/)
    expect(notices).toMatch(/pdfjs-dist \d+\.\d+\.\d+/)
    expect(notices).toContain('License: Apache-2.0')
    expect(notices).toMatch(/lucide-preact \d+\.\d+\.\d+/)
    expect(notices).toContain('License: ISC')
    expect(notices).toMatch(/preact \d+\.\d+\.\d+/)
    expect(notices).toContain('License: MIT')
  })

  it("ships SpeakAloud's own license and credit notice", () => {
    expect(readFileSync(path.join(DIST, 'LICENSE'), 'utf8')).toContain('Apache License')
    expect(readFileSync(path.join(DIST, 'NOTICE'), 'utf8')).toContain('https://github.com/mcsarathkumar/speakaloud')
  })

  it('exposes nothing to web pages: no web_accessible_resources in the manifest', () => {
    const manifest = JSON.parse(readFileSync(path.join(DIST, 'manifest.json'), 'utf8')) as Record<string, unknown>
    expect(manifest).not.toHaveProperty('web_accessible_resources')
  })

  it('contains no source maps', () => {
    const maps = (readdirSync(DIST, { recursive: true }) as string[]).filter((f) => f.endsWith('.map'))
    expect(maps).toEqual([])
  })
})
