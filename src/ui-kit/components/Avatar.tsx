import type { JSX } from 'preact'

/** FNV-1a (32-bit) over the UTF-16 code units of the trimmed, lower-cased name, modulo 360. */
export function avatarHue(name: string): number {
  let h = 0x811c9dc5
  for (const ch of name.trim().toLowerCase()) {
    for (let i = 0; i < ch.length; i++) {
      h ^= ch.charCodeAt(i)
      h = Math.imul(h, 0x01000193) >>> 0
    }
  }
  return h % 360
}

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const chars = (s: string): string[] => Array.from(s)
  const out = words.length >= 2 ? chars(words[0]!)[0]! + chars(words[1]!)[0]! : chars(words[0] ?? '').slice(0, 2).join('')
  return out.toUpperCase()
}

export function Avatar(p: { name: string; size?: number }): JSX.Element {
  const size = p.size ?? 32
  return (
    <span
      class="os-avatar"
      aria-hidden="true"
      style={{ '--os-avatar-hue': String(avatarHue(p.name)), width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.4)}px` }}
    >
      {initials(p.name)}
    </span>
  )
}
