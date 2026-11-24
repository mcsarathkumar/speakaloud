// Generates original icons (rounded blue square with white speaker + sound waves).
// Run: node scripts/make-icons.mjs  (no dependencies)
import { deflateSync } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

// Shape in unit coordinates (0..1). Returns coverage 0..1 at point.
function shape(x, y) {
  const inRound = (() => {
    const r = 0.22, dx = Math.max(Math.abs(x - 0.5) - (0.5 - r), 0), dy = Math.max(Math.abs(y - 0.5) - (0.5 - r), 0)
    return dx * dx + dy * dy <= r * r
  })()
  if (!inRound) return null
  // speaker body: rect + cone
  const rect = x >= 0.2 && x <= 0.34 && y >= 0.4 && y <= 0.6
  const cone = x > 0.34 && x <= 0.52 && Math.abs(y - 0.5) <= 0.1 + (x - 0.34) * (0.2 / 0.18) * 1.0
  // waves: arcs around (0.52, 0.5)
  const d = Math.hypot(x - 0.52, y - 0.5)
  const ang = Math.atan2(y - 0.5, x - 0.52)
  const wave = (r) => Math.abs(d - r) <= 0.035 && Math.abs(ang) <= 0.75
  const white = rect || cone || wave(0.2) || wave(0.32)
  return white ? [255, 255, 255, 255] : [37, 99, 235, 255]
}

function png(size) {
  const ss = 4
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const c = shape((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size)
        if (c) { r += c[0]; g += c[1]; b += c[2]; a += c[3] }
      }
      const n = ss * ss
      const o = py * (size * 4 + 1) + 1 + px * 4
      const alpha = a / n
      raw[o] = alpha ? Math.round(r / n / (alpha / 255)) : 0
      raw[o + 1] = alpha ? Math.round(g / n / (alpha / 255)) : 0
      raw[o + 2] = alpha ? Math.round(b / n / (alpha / 255)) : 0
      raw[o + 3] = Math.round(alpha)
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8; ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ])
}

mkdirSync('public/icons', { recursive: true })
for (const s of [16, 32, 48, 128]) writeFileSync(`public/icons/icon-${s}.png`, png(s))
