#!/usr/bin/env node
// Writes the PDF test fixtures in tests/fixtures (hand-written minimal PDF syntax, standard Helvetica, no
// dependencies): `node scripts/make-pdf-fixtures.mjs`.
//   text.pdf       2 pages: page 1 has a paragraph with a hyphenated line break and a two-sentence paragraph;
//                  page 2 has one paragraph.
//   scanned.pdf    1 page of graphics and an image only: no text layer.
//   fax.pdf        1 page with one black square stored as a fax (CCITT G4) image, as in scanned books.
//   locked.pdf     encrypted with the user password "secret" (standard security handler, revision 2): PDF.js asks for it.
//   not-a-pdf.pdf  a plain text file with a .pdf name.
//   many-pages.pdf 20 pages of one short paragraph each (canvas memory cap).
//   100%.pdf       text.pdf under a name with a raw "%" (not a valid percent-escape).
//   long.pdf       4 pages of one long paragraph each: 10 sentences of 35 words per page, 1,400 words in all (auto
//                  speed crosses 650 at sentence 18 and 1,300 at sentence 37, 0-based). Sentence k (0-based) starts with the
//                  word "Sentence" and its number spelled as digits, e.g. "Sentence 7 ...".
//   shared-line.pdf 1 page, one paragraph of 4 lines where sentences share lines: line 1 holds two whole sentences
//                  ("Alpha ... sentence. Bravo ... one."), line 3 ends one sentence and starts the next ("on the next.
//                  Delta follows."), and line 4 has a raised small "th" (a superscript: "the 26th of May").
//   list.pdf       3 pages, each with a running header ("Chapter 3 Options and Futures" at x 72 and "Study notes" at
//                  x 500, 9 pt, y 760) and a centred page number (10 pt, y 40). Page 1: an intro line at x 72, then a
//                  numbered list as a word processor writes it: markers "1." "2." "3." as separate runs at x 90, item
//                  text at x 108 on the same 14 pt pitch (items 1 and 3 wrap to a second line at x 108); "Bullets
//                  follow."; items marked "o", "\x95" (a bullet) and "a)"; then the prose line "He scored 3. Then he left.
//                  In 2009 prices rose 2. The next year fell." (one run). Pages 2 and 3 have one body sentence each.
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import path from 'node:path'

const OUT = path.resolve(import.meta.dirname, '../tests/fixtures')

const esc = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`)

/** Text lines at baselines `y` (points from the bottom of a US Letter page), Helvetica 12. */
const textStream = (lines) =>
  lines.map(([y, s]) => `BT /F1 12 Tf 72 ${y} Td (${esc(s)}) Tj ET`).join('\n')

/** Serialises objects (strings, 1-based) into a PDF with a correct cross-reference table. */
function pdf(objects, trailerExtra = '') {
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'
  const offsets = []
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'))
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailerExtra}>>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

const stream = (content) => `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`
const FONT = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
const page = (contents) =>
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contents} 0 R >>`

function textPdf() {
  const page1 = textStream([
    [720, 'Reading a PDF aloud is an exam-'],
    [706, 'ple of what this extension does.'],
    [678, 'The second paragraph has two sentences. It'],
    [664, 'ends on this line.'],
  ])
  const page2 = textStream([[720, 'Page two has one paragraph only.']])
  return pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [4 0 R 5 0 R] /Count 2 >>',
    FONT,
    page(6),
    page(7),
    stream(page1),
    stream(page2),
  ])
}

function sharedLinePdf() {
  const content = [
    'BT /F1 12 Tf 72 720 Td (Alpha is the first sentence. Bravo is the second one.) Tj ET',
    'BT /F1 12 Tf 72 706 Td (Charlie starts on this line and it ends) Tj ET',
    'BT /F1 12 Tf 72 692 Td (on the next. Delta follows here.) Tj ET',
    'BT /F1 12 Tf 72 678 Td (Echo came on the 26) Tj /F1 7 Tf 4 Ts (th) Tj /F1 12 Tf 0 Ts ( of May.) Tj ET',
  ].join('\n')
  return pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [4 0 R] /Count 1 >>',
    FONT,
    page(5),
    stream(content),
  ])
}

/** Text runs [x, y, text, size] (Helvetica). */
const runs = (list) => list.map(([x, y, t, size = 12]) => `BT /F1 ${size} Tf ${x} ${y} Td (${esc(t)}) Tj ET`).join('\n')

function listPdf() {
  const furniture = (n) => [
    [72, 760, 'Chapter 3 Options and Futures', 9],
    [500, 760, 'Study notes', 9],
    [303, 40, String(n), 10],
  ]
  const page1 = [
    [72, 716, 'Consider the following agreement between two parties:'],
    [90, 702, '1.'],
    [108, 702, 'Ajay pays an upfront fee of Rs.50,000 to Venu, which Venu'],
    [108, 688, 'keeps whatever Ajay pays'],
    [90, 674, '2.'],
    [108, 674, 'Against this fees, Venu agrees to sell the land after 6 months to Ajay'],
    [90, 660, '3.'],
    [108, 660, 'The price of the sale( which will take place after 6 months) is fixed'],
    [108, 646, 'today at Rs.500,000/-'],
    [72, 618, 'Bullets follow.'],
    [90, 604, 'o'],
    [108, 604, 'Spot markets settle now'],
    [90, 590, '\x95'],
    [108, 590, 'Forward markets settle later'],
    [90, 576, 'a)'],
    [108, 576, 'An option is a right, not a duty'],
    [72, 548, 'He scored 3. Then he left. In 2009 prices rose 2. The next year fell.'],
  ]
  const bodies = [page1, [[72, 716, 'Page two explains how futures are settled each day.']], [[72, 716, 'Page three ends the chapter.']]]
  return pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [4 0 R 5 0 R 6 0 R] /Count 3 >>',
    FONT,
    page(7),
    page(8),
    page(9),
    ...bodies.map((b, i) => stream(runs([...furniture(i + 1), ...b]))),
  ])
}

function manyPagesPdf(n) {
  const kids = Array.from({ length: n }, (_, i) => `${4 + i} 0 R`).join(' ')
  const pages = Array.from({ length: n }, (_, i) => page(4 + n + i))
  const contents = Array.from({ length: n }, (_, i) => stream(textStream([[720, `This is page ${i + 1} of the long document.`]])))
  return pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`,
    FONT,
    ...pages,
    ...contents,
  ])
}

const VOCAB = ['the', 'quiet', 'river', 'runs', 'past', 'old', 'mills', 'and', 'green', 'fields', 'where', 'birds',
  'sing', 'at', 'dawn', 'while', 'tall', 'trees', 'sway', 'in', 'a', 'soft', 'warm', 'wind']

/** Sentence k of long.pdf: "Sentence k" then 33 more vocabulary words, 35 words in all. */
function longSentence(k) {
  const words = ['Sentence', String(k)]
  for (let i = 0; words.length < 35; i++) words.push(VOCAB[(k * 7 + i) % VOCAB.length])
  return words.join(' ') + '.'
}

function longPdf() {
  const pagesN = 4
  const perPage = 10
  const contents = []
  for (let p = 0; p < pagesN; p++) {
    const words = Array.from({ length: perPage }, (_, i) => longSentence(p * perPage + i)).join(' ').split(' ')
    const lines = []
    for (let i = 0; i < words.length; i += 13) lines.push(words.slice(i, i + 13).join(' '))
    contents.push(stream(textStream(lines.map((s, i) => [740 - i * 15, s]))))
  }
  const kids = Array.from({ length: pagesN }, (_, i) => `${4 + i} 0 R`).join(' ')
  return pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${pagesN} >>`,
    FONT,
    ...Array.from({ length: pagesN }, (_, i) => page(4 + pagesN + i)),
    ...contents,
  ])
}

function scannedPdf() {
  // A grey "scan" rectangle, a frame, and a 2x2 grey-scale inline image (ASCII hex): graphics only, no text.
  const content = [
    '0.85 g 72 200 468 500 re f',
    '0 G 2 w 72 200 468 500 re S',
    'q 200 0 0 200 206 350 cm BI /W 2 /H 2 /CS /G /BPC 8 /F /AHx ID 00FF8040> EI Q',
  ].join('\n')
  return pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [4 0 R] /Count 1 >>',
    FONT,
    page(5),
    stream(content),
  ])
}

function faxPdf() {
  // 8x8, all one colour: in G4 each line is one "same as above" bit; BlackIs1 turns the all-white default into black.
  const image = '<< /Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 1 ' +
    '/Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns 8 /Rows 8 /BlackIs1 true >> /Length 1 >>\nstream\n\xFF\nendstream'
  return pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im 5 0 R >> >> /Contents 4 0 R >>',
    stream('q 300 0 0 300 156 246 cm /Im Do Q'),
    image,
  ])
}

// Standard security handler, revision 2 (40-bit RC4), PDF 1.7 section 7.6.3.
const PAD = Buffer.from('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A', 'hex')
const padded = (pw) => Buffer.concat([Buffer.from(pw, 'latin1'), PAD]).subarray(0, 32)
const md5 = (...parts) => createHash('md5').update(Buffer.concat(parts)).digest()

function rc4(key, data) {
  const s = Array.from({ length: 256 }, (_, i) => i)
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255
    ;[s[i], s[j]] = [s[j], s[i]]
  }
  const out = Buffer.alloc(data.length)
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255
    j = (j + s[i]) & 255
    ;[s[i], s[j]] = [s[j], s[i]]
    out[n] = data[n] ^ s[(s[i] + s[j]) & 255]
  }
  return out
}

function lockedPdf() {
  const id = md5(Buffer.from('openspeech_phonon locked fixture'))
  const P = -44 // print, copy etc. off; any value works for the fixture
  const O = rc4(md5(padded('owner')).subarray(0, 5), padded('secret'))
  const p = Buffer.alloc(4)
  p.writeInt32LE(P)
  const key = md5(padded('secret'), O, p, id).subarray(0, 5)
  const U = rc4(key, PAD)
  const hex = (b) => `<${b.toString('hex')}>`
  // Each object is encrypted with its own key, from the file's key and the object's number.
  const objectKey = (n) => md5(key, Buffer.from([n, 0, 0, 0, 0])).subarray(0, key.length + 5)
  return pdf(
    [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [4 0 R] /Count 1 >>',
      FONT,
      page(5),
      stream(rc4(objectKey(5), Buffer.from(textStream([[720, 'Secret text.']]), 'latin1')).toString('latin1')),
      `<< /Filter /Standard /V 1 /R 2 /O ${hex(O)} /U ${hex(U)} /P ${P} >>`,
    ],
    `/Encrypt 6 0 R /ID [${hex(id)} ${hex(id)}] `,
  )
}

writeFileSync(path.join(OUT, 'text.pdf'), textPdf())
writeFileSync(path.join(OUT, 'scanned.pdf'), scannedPdf())
writeFileSync(path.join(OUT, 'fax.pdf'), faxPdf())
writeFileSync(path.join(OUT, 'locked.pdf'), lockedPdf())
writeFileSync(path.join(OUT, 'many-pages.pdf'), manyPagesPdf(20))
writeFileSync(path.join(OUT, '100%.pdf'), textPdf())
writeFileSync(path.join(OUT, 'long.pdf'), longPdf())
writeFileSync(path.join(OUT, 'shared-line.pdf'), sharedLinePdf())
writeFileSync(path.join(OUT, 'list.pdf'), listPdf())
writeFileSync(path.join(OUT, 'not-a-pdf.pdf'), 'This is a plain text file with a .pdf name, not a PDF.\n')
console.log('Wrote text.pdf, scanned.pdf, locked.pdf, many-pages.pdf, 100%.pdf, long.pdf, shared-line.pdf, list.pdf and not-a-pdf.pdf to', OUT)
