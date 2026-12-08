// Office Open XML (Word, PowerPoint): the files one part of the zip refers to, by relationship id. Anything outside the
// zip (a web address) is left out.
import { resolvePath } from './paths'
import { all, attr, parse } from './xml'
import type { Zip } from './zip'

export interface Relationship {
  /** The zip entry referred to. */
  path: string
  /** The last part of its type: "image", "slide", "notesSlide"… */
  type: string
}

export async function relationships(zip: Zip, part: string): Promise<Map<string, Relationship>> {
  const slash = part.lastIndexOf('/') + 1
  const file = `${part.slice(0, slash)}_rels/${part.slice(slash)}.rels`
  const out = new Map<string, Relationship>()
  if (!zip.has(file)) return out
  for (const rel of all(parse(await zip.text(file)), 'Relationship')) {
    const to = attr(rel, 'TargetMode') === 'External' ? null : resolvePath(part, attr(rel, 'Target') ?? '')
    if (to) out.set(attr(rel, 'Id') ?? '', { path: to.path, type: attr(rel, 'Type')?.split('/').pop() ?? '' })
  }
  return out
}
