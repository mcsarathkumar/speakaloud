// A stylesheet as the build sees it: its relative @imports put in place.
import { readFileSync } from 'node:fs'
import path from 'node:path'

export function readStyles(file: string): string {
  const full = path.resolve(import.meta.dirname, '../..', file)
  return readFileSync(full, 'utf8').replace(/@import '(\.[^']+)';/g, (_, to: string) => readStyles(path.join(path.dirname(full), to)))
}
