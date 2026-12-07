// Ships the licenses of the runtime dependencies bundled into the extension (minified bundles drop their
// license headers). Called from vite.config.ts after the build; throws, failing the build, if anything is missing.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** Runtime dependencies bundled into dist/ (package.json "dependencies"). */
export const BUNDLED = ['@mozilla/readability', 'lucide-preact', 'marked', 'pdfjs-dist', 'preact']

export function writeThirdPartyNotices(o: { root: string; outDir: string; packages?: string[] }): void {
  const packages = o.packages ?? BUNDLED
  const licensesDir = path.join(o.outDir, 'licenses')
  mkdirSync(licensesDir, { recursive: true })
  const sections: string[] = []
  for (const name of packages) {
    const dir = path.join(o.root, 'node_modules', name)
    const pkgFile = path.join(dir, 'package.json')
    if (!existsSync(pkgFile)) throw new Error(`third-party notices: ${name} is not installed (${pkgFile} missing)`)
    const pkg = JSON.parse(readFileSync(pkgFile, 'utf8')) as { version?: string; license?: string }
    if (!pkg.version || !pkg.license) throw new Error(`third-party notices: ${name} has no version or license in package.json`)
    const licenseFile = ['LICENSE', 'LICENSE.md'].map((f) => path.join(dir, f)).find((f) => existsSync(f))
    if (!licenseFile) throw new Error(`third-party notices: ${name} has no LICENSE or LICENSE.md file (${dir})`)
    const target = `licenses/${name.replace('/', '-')}-LICENSE.txt` // a scoped name must not make a subfolder
    copyFileSync(licenseFile, path.join(o.outDir, target))
    sections.push(`${name} ${pkg.version}\nLicense: ${pkg.license}\nLicense text: ${target}\n`)
  }
  writeFileSync(
    path.join(o.outDir, 'THIRD_PARTY_NOTICES.txt'),
    'openspeech_phonon bundles the following third-party software.\n\n' + sections.join('\n'),
  )
}
