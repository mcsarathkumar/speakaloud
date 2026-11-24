import { describe, expect, it } from 'vitest'
import { segmentText } from '../../src/text/segment'

const texts = (raw: string, opts?: Parameters<typeof segmentText>[1]) => segmentText(raw, opts).map((s) => s.text)
const collapse = (s: string) => s.replace(/\s+/g, ' ').trim()

function expectContract(raw: string, opts?: Parameters<typeof segmentText>[1]) {
  const segs = segmentText(raw, opts)
  let prevEnd = 0
  for (const s of segs) {
    expect(s.start).toBeGreaterThanOrEqual(prevEnd)
    expect(s.end).toBeGreaterThan(s.start)
    expect(collapse(raw.slice(s.start, s.end))).toBe(s.text)
    expect(s.text.length).toBeLessThanOrEqual(opts?.maxLen ?? 300)
    prevEnd = s.end
  }
  return segs
}

describe('segmentText', () => {
  it('splits simple sentences with raw offsets', () => {
    const raw = 'Hello world. How are you?'
    expect(texts(raw)).toEqual(['Hello world.', 'How are you?'])
    for (const s of segmentText(raw)) expect(collapse(raw.slice(s.start, s.end))).toBe(s.text)
  })

  it('does not split after abbreviations mid-sentence', () => {
    const t = texts('Dr. Smith met Mr. Jones in the U.S. last week. They talked.')
    expect(t).toEqual(['Dr. Smith met Mr. Jones in the U.S. last week.', 'They talked.'])
    for (const x of t.slice(0, -1)) expect(x).not.toMatch(/(Dr|Mr|U\.S)\.$/)
  })

  it.each([
    ['We like fruit, e.g. apples and pears. Then we left.', 'We like fruit, e.g. apples and pears.'],
    ['It is a mammal, i.e. a warm animal. Then we left.', 'It is a mammal, i.e. a warm animal.'],
    ['Cats vs. dogs is a classic debate. Then we left.', 'Cats vs. dogs is a classic debate.'],
    ['We bought eggs, milk, etc. and went home. Then we left.', 'We bought eggs, milk, etc. and went home.'],
  ])('keeps %j together', (raw, first) => {
    const t = texts(raw)
    expect(t).toEqual([first, 'Then we left.'])
  })

  it('does not split decimals', () => {
    expect(texts('Pi is 3.14 and e is 2.71.')).toEqual(['Pi is 3.14 and e is 2.71.'])
  })

  it('returns [] for empty and whitespace-only input', () => {
    expect(segmentText('')).toEqual([])
    expect(segmentText(' \n\t  ')).toEqual([])
  })

  it('segments Japanese with locale ja', () => {
    expect(texts('こんにちは。元気ですか？', { locale: 'ja' })).toEqual(['こんにちは。', '元気ですか？'])
  })

  it('chunks 5000 chars of unpunctuated words to <=300 and preserves content', () => {
    const raw = 'word '.repeat(1000)
    const segs = expectContract(raw)
    expect(segs.every((s) => s.text.length <= 300)).toBe(true)
    expect(segs.map((s) => s.text).join(' ')).toBe(collapse(raw))
  })

  it('hard-splits a 400-char token at 300', () => {
    const raw = 'a'.repeat(400)
    const t = texts(raw)
    expect(t).toEqual(['a'.repeat(300), 'a'.repeat(100)])
  })

  it('splits a long sentence at the clause punctuation nearest 300 within the last 100 chars', () => {
    const a = 'x'.repeat(100) + ' ' + 'y'.repeat(100) // 201 chars
    const raw = `${a}, ${'w'.repeat(40)}; ${'z '.repeat(60)}end.` // >450, ';' near 245, no punctuation after
    expect(raw.length).toBeGreaterThan(300)
    const segs = expectContract(raw)
    expect(segs[0].text.endsWith(';')).toBe(true)
    expect(segs[0].text.length).toBeLessThanOrEqual(300)
  })

  it('prefers a comma in the last 100 chars over earlier ones', () => {
    const raw = `${'a'.repeat(50)}, ${'b'.repeat(240)}, ${'c'.repeat(150)}`
    const segs = expectContract(raw)
    expect(segs[0].text).toBe(`${'a'.repeat(50)}, ${'b'.repeat(240)},`)
  })

  it('keeps raw offsets valid with leading whitespace, newlines and tabs', () => {
    const raws = [
      '  \n\tHello   world.\n\n How\tare you?  \n',
      'Dr.\nSmith  arrived.\t\tHe\nsat.',
      '\n\n' + 'word\n'.repeat(200),
    ]
    for (const raw of raws) {
      const segs = expectContract(raw)
      expect(segs.length).toBeGreaterThan(0)
      expect(segs[0].start).toBe(raw.search(/\S/))
    }
  })

  it('honours a custom maxLen', () => {
    expectContract('one two three four five six seven eight nine ten', { maxLen: 10 })
  })

  it.each([
    [0, 300],
    [NaN, 300],
    [-3, 300],
    [Infinity, 300],
    [2.7, 2],
  ])('terminates with valid segments for maxLen %s (effective %s)', (maxLen, effective) => {
    const raw = 'abc def'
    const segs = segmentText(raw, { maxLen })
    expect(segs.length).toBeGreaterThan(0)
    expect(segs.length).toBeLessThanOrEqual(raw.length)
    let prevEnd = 0
    for (const s of segs) {
      expect(s.start).toBeGreaterThanOrEqual(prevEnd)
      expect(s.end).toBeGreaterThan(s.start)
      expect(collapse(raw.slice(s.start, s.end))).toBe(s.text)
      expect(s.text.length).toBeLessThanOrEqual(effective)
      prevEnd = s.end
    }
    expect(segs.map((s) => s.text).join(' ').replace(/ /g, '')).toBe('abcdef')
  })

  it.each(['xx-invalid-!', ''])('falls back to the default locale for %j', (locale) => {
    const raw = 'Hello world. Bye.'
    expect(() => segmentText(raw, { locale })).not.toThrow()
    expect(segmentText(raw, { locale })).toEqual(segmentText(raw))
    expect(texts(raw, { locale })).toEqual(['Hello world.', 'Bye.'])
  })
})
