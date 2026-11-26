// The spoken text of a slice of a paragraph minus cuts (bullets, and later URLs, citations, brackets), with the map
// from each spoken character back to the paragraph text.
import { describe, expect, it } from 'vitest'
import { spokenText } from '../../src/pdf/spoken-text'

describe('spokenText', () => {
  it('collapses whitespace runs to one space and maps each character back', () => {
    expect(spokenText('a  b\nc', 0, 6, [])).toEqual({ text: 'a b c', offsets: [0, 2, 3, 4, 5] })
  })

  it('a cut in the middle collapses the spaces around it', () => {
    const r = spokenText('one two three', 0, 13, [{ start: 4, end: 7 }])
    expect(r.text).toBe('one three')
    expect(r.offsets).toEqual([0, 1, 2, 7, 8, 9, 10, 11, 12])
  })

  it('drops a space left before closing punctuation', () => {
    expect(spokenText('See x.org/a. Next', 0, 12, [{ start: 4, end: 11 }]).text).toBe('See.')
    expect(spokenText('a [1], b [2]; c [3])', 0, 20, [{ start: 2, end: 5 }, { start: 9, end: 12 }, { start: 16, end: 19 }]).text).toBe('a, b; c)')
  })

  it('keeps the space between an opener and a closer left by a cut: "( [y] )" -> "( )"', () => {
    expect(spokenText('x ( [y] ) z', 0, 11, [{ start: 4, end: 7 }]).text).toBe('x ( ) z')
    expect(spokenText('x [ (y) ] z', 0, 11, [{ start: 4, end: 7 }]).text).toBe('x [ ] z')
  })

  it('trims and ignores cuts outside [start, end)', () => {
    const r = spokenText('xx  Hello world  yy', 2, 17, [{ start: 0, end: 2 }, { start: 17, end: 19 }])
    expect(r).toEqual({ text: 'Hello world', offsets: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14] })
    expect(spokenText('Hello world', 0, 11, [{ start: 2, end: 20 }]).text).toBe('He')
  })

  it('all cut gives the empty text', () => {
    expect(spokenText('gone', 0, 4, [{ start: 0, end: 4 }])).toEqual({ text: '', offsets: [] })
    expect(spokenText('  ', 0, 2, [])).toEqual({ text: '', offsets: [] })
  })
})
