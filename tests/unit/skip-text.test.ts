// Auto-Skip text cuts: URLs, citations, (), [] and {} groups and footnote reference markers. A cut keeps its offsets
// (the band still covers it); it is only left out of the spoken text.
import { describe, expect, it } from 'vitest'
import { footnoteRefCuts, mergeCuts, textCuts, type TextSkip } from '../../src/pdf/skip-text'
import { spokenText } from '../../src/pdf/spoken-text'
import type { PdfParagraph } from '../../src/pdf/pdf-text'

const OFF: TextSkip = { urls: false, citations: false, parentheses: false, brackets: false, braces: false }
const URLS: TextSkip = { ...OFF, urls: true }
const CITES: TextSkip = { ...OFF, citations: true }
const PARENS: TextSkip = { ...OFF, parentheses: true }
const BRACKETS: TextSkip = { ...OFF, brackets: true }
const BRACES: TextSkip = { ...OFF, braces: true }
const ALL: TextSkip = { urls: true, citations: true, parentheses: true, brackets: true, braces: true }

const say = (t: string, skip: TextSkip) => spokenText(t, 0, t.length, textCuts(t, skip)).text

describe('textCuts: URLs', () => {
  it('cuts a scheme URL but keeps the full stop that ends the sentence', () => {
    expect(say('See https://example.org/a. Next', URLS)).toBe('See. Next')
    expect(say('Go to https://x.y/z.', URLS)).toBe('Go to.')
    expect(say('Go to HTTP://X.ORG/z!', URLS)).toBe('Go to!')
  })

  it('cuts www. links and bare domains with a path', () => {
    expect(say('Visit www.example.com, then stop.', URLS)).toBe('Visit, then stop.')
    expect(say('Mail example.org/x?q=1 now', URLS)).toBe('Mail now')
    expect(say('Filed at sebi.gov.in today.', URLS)).toBe('Filed at today.')
    expect(say('See bbc.co.uk and abc.com.au here.', URLS)).toBe('See and here.')
  })

  it('keeps a closing parenthesis the URL did not open, and one it did', () => {
    expect(say('(see https://x.org/a) ok', URLS)).toBe('(see) ok')
    expect(say('Read https://en.wikipedia.org/wiki/Foo_(bar). Done', URLS)).toBe('Read. Done')
  })

  it('cuts a whole e-mail address', () => {
    expect(say('Write to john.doe@example.com for help.', URLS)).toBe('Write to for help.')
  })

  it('keeps abbreviations, amounts, file names and words joined by a missing space', () => {
    for (const t of [
      'Prices, e.g. rice, rose.',
      'The fee is Rs.500,000/- today.',
      'Fig. 3 shows the U.S. data.',
      'Open report.pdf and Node.js now.',
      'It was approved.in addition, fees rose.',
      'The company.de facto owner left.',
      'Use the.app or the.info desk.',
      'Pay 3.5 crore.',
      'The ASP.NET stack.',
      'A na\u00efve.com idea and and/or.com here.',
    ]) {
      expect(say(t, URLS)).toBe(t)
    }
  })

  it('cuts a bare domain on an ambiguous TLD only with a path or three labels', () => {
    expect(say('See example.in/docs now.', URLS)).toBe('See now.')
    expect(say('See rbi.org.in now.', URLS)).toBe('See now.')
    expect(say('See example.in now.', URLS)).toBe('See example.in now.')
  })
})

describe('textCuts: citations', () => {
  it('cuts author-year groups', () => {
    expect(say('as shown (Smith, 1995) here', CITES)).toBe('as shown here')
    expect(say('as shown (Smith & Lee, 1995a; Brown et al., 2001) here', CITES)).toBe('as shown here')
    expect(say('as shown (Smith 1995, p. 4) here', CITES)).toBe('as shown here')
    expect(say('as shown (e.g., Smith, 1995, 2001; RBI, 2020) here.', CITES)).toBe('as shown here.')
    expect(say('as shown (van der Berg and O’Neil, 2019, pp. 4–7).', CITES)).toBe('as shown.')
  })

  it('cuts numeric brackets', () => {
    expect(say('as shown [3, 5–7].', CITES)).toBe('as shown.')
    expect(say('Paris is a city.[12] It is big.[3][4]', CITES)).toBe('Paris is a city. It is big.')
    expect(say('He developed relativity.[6]: 274 [7] Then', CITES)).toBe('He developed relativity. Then')
  })

  it('keeps everything that is not clearly a citation', () => {
    for (const t of [
      '(see 3)',
      '(see 3 above)',
      'option (a) holds',
      'In that year (2019) prices rose.',
      'Smith (2019) found it.',
      'held in (March 2019) and (May, 2019).',
      'under the (Companies Act, 2013) rules',
      'the plan (Vision 2030) and (Census 2011)',
      'the claim [sic] stands',
      'a legal case [2019] UKSC 5',
      'the vector x[3] and y[1, 2]',
      'a list [a] and [note 1]',
      '(Smith 1995)',
      '(FY, 2019)',
      '(Smith, 1995; see 3 above)',
    ]) {
      expect(say(t, CITES)).toBe(t)
    }
  })
})

describe('textCuts: (), [] and {} groups', () => {
  it('cuts the outermost balanced group, nesting allowed', () => {
    expect(say('(a (b) c) d', PARENS)).toBe('d')
    expect(say('x (y) z', PARENS)).toBe('x z')
  })

  it('ignores the other kinds inside and outside', () => {
    expect(say('x ( [y] ) z', BRACKETS)).toBe('x ( ) z')
    expect(say('x [ (y) ] z', PARENS)).toBe('x [ ] z')
    expect(say('x [0, 1) and [3] y', BRACKETS)).toBe('x [0, 1) and y')
  })

  it('leaves an unclosed group alone, ignores a stray close, and still cuts a balanced group after them', () => {
    expect(say('(a b', PARENS)).toBe('(a b')
    expect(say('(a (b) c', PARENS)).toBe('(a c')
    expect(say('a) one (two) three', PARENS)).toBe('a) one three')
  })

  it('leaves a group longer than 400 characters alone', () => {
    const long = `(${'a'.repeat(399)})`
    expect(long).toHaveLength(401)
    expect(say(long, PARENS)).toBe(long)
    const max = `(${'a'.repeat(398)}) b`
    expect(say(max, PARENS)).toBe('b')
  })

  it('a function call or plural glued to a word is kept; a spaced aside glued to a word is cut', () => {
    expect(say('Let f(x) be the word(s) here.', PARENS)).toBe('Let f(x) be the word(s) here.')
    expect(say('Under section 3(a)(ii) and Rule 4(1) here.', PARENS)).toBe('Under section 3(a)(ii) and Rule 4(1) here.')
    expect(say('the sale( which is later) is fixed', PARENS)).toBe('the sale is fixed')
  })

  it('braces', () => {
    expect(say('{xyz123} ok', BRACES)).toBe('ok')
    expect(say('{a {b} c} d {e', BRACES)).toBe('d {e')
  })

  it('cuts nothing with every category off', () => {
    expect(textCuts('See https://a.org (Smith, 1995) [3] {x} (y).', OFF)).toEqual([])
  })

  it('returns sorted, merged cuts across categories', () => {
    const t = 'A (see https://a.org/x) [3] b'
    const cuts = textCuts(t, ALL)
    expect(cuts).toEqual([{ start: 2, end: 23 }, { start: 24, end: 27 }])
    expect(say(t, ALL)).toBe('A b')
  })
})

describe('textCuts: fix round 1 (runaway pairing, linear URL trim, word TLDs, numeric brackets, bounds)', () => {
  it('a stray ( never pairs with a list closer or across an emoticon', () => {
    for (const t of [
      'Start (open never closed. Next sentence here. More text a) item b) item.',
      'The rate (as noted earlier was high. Choose a) red or b) blue.',
      'a :( sad face and then 1) first',
      'Note (see the steps iv) and x) here',
      'Smile :) then (a b',
      'Start (well :) ok',
      'a :( sad face, then it ended) here',
    ]) {
      expect(textCuts(t, PARENS)).toEqual([])
    }
  })

  it('a list closer and an emoticon do not stop a real group from being cut', () => {
    expect(say('a) one (two) three', PARENS)).toBe('a) one three')
    expect(say('1) first (aside) then x:( ok', PARENS)).toBe('1) first then x:( ok')
    expect(say('Rates (see below) rose; (a) holds, (2019) too.', PARENS)).toBe('Rates rose; holds, too.')
    expect(say('(a (b) c) d', PARENS)).toBe('d')
    expect(say('choose (a) or (b)', PARENS)).toBe('choose or')
  })

  it('a group with a sentence break inside (". " + capital) is not cut; an abbreviation or a digit is not a break', () => {
    expect(say('He (said so. Then left) home.', PARENS)).toBe('He (said so. Then left) home.')
    expect(say('He (was there! Then) home.', PARENS)).toBe('He (was there! Then) home.')
    expect(say('x (e.g. Smith) y', PARENS)).toBe('x y')
    expect(say('x (see Fig. 3 above) y', PARENS)).toBe('x y')
    // Limit: a group ending in a lone number or letter after a word looks like a list marker and is read.
    expect(say('x (see Fig. 3) and (see a) y', PARENS)).toBe('x (see Fig. 3) and (see a) y')
    expect(say('x (the U.S. Fed) y', PARENS)).toBe('x y')
    expect(say('x (by J. Smith) y', PARENS)).toBe('x y')
    expect(say('x (Co.Ltd. Board) y', PARENS)).toBe('x y')
    expect(say('x (it ended. then more) y', PARENS)).toBe('x y')
    expect(say('x [said so. Then left] y', BRACKETS)).toBe('x [said so. Then left] y')
  })

  it('trims a URL in linear time', () => {
    const t0 = performance.now()
    const a = 'http://a' + ')'.repeat(20000)
    expect(textCuts(a, URLS)).toEqual([{ start: 0, end: 8 }])
    const b = 'http://a' + ').'.repeat(5000)
    expect(textCuts(b, URLS)).toEqual([{ start: 0, end: 8 }])
    expect(performance.now() - t0).toBeLessThan(100)
    expect(say('Read (https://a.org/x_(y)). Done', URLS)).toBe('Read (). Done')
  })

  it('net is a word TLD: a two-label bare .net needs a path', () => {
    expect(say('The year.net profit and model.net result.', URLS)).toBe('The year.net profit and model.net result.')
    expect(say('See example.net now.', URLS)).toBe('See example.net now.')
    expect(say('See example.net/x and mail.example.net now.', URLS)).toBe('See and now.')
  })

  it('numeric brackets: an interval starting at 0 or a descending list is kept; limits pinned', () => {
    for (const t of ['on [0, 1] here', 'on [0] here', 'pick [5, 3] here', 'pick [7\u20133] here']) expect(say(t, CITES)).toBe(t)
    expect(say('as shown [1, 12] and [3, 3].', CITES)).toBe('as shown and.')
    // Limits: an ascending interval and an index glued to a longer word are taken for citations.
    expect(say('range [1, 100] ok', CITES)).toBe('range ok')
    expect(say('the arr[3] value', CITES)).toBe('the arr value')
  })

  it('years start at 1500', () => {
    expect(say('x (Smith, 1499) y', CITES)).toBe('x (Smith, 1499) y')
    expect(say('x (Smith, 1500) y', CITES)).toBe('x y')
    expect(say('x (Smith, 2099) y', CITES)).toBe('x y')
    expect(say('x (Smith, 2100) y', CITES)).toBe('x (Smith, 2100) y')
  })
})

describe('mergeCuts', () => {
  it('sorts and merges overlapping and touching cuts, dropping empty ones', () => {
    expect(mergeCuts([{ start: 0, end: 3 }, { start: 2, end: 5 }, { start: 7, end: 8 }])).toEqual([{ start: 0, end: 5 }, { start: 7, end: 8 }])
    expect(mergeCuts([{ start: 7, end: 8 }, { start: 3, end: 3 }, { start: 0, end: 3 }, { start: 3, end: 4 }])).toEqual([{ start: 0, end: 4 }, { start: 7, end: 8 }])
    expect(mergeCuts([{ start: 0, end: 10 }, { start: 2, end: 4 }])).toEqual([{ start: 0, end: 10 }])
    expect(mergeCuts([])).toEqual([])
  })
})

describe('footnoteRefCuts', () => {
  const para = (text: string, ranges: PdfParagraph['ranges']): PdfParagraph => ({ page: 1, text, itemIndexes: [0, 1, 2], ranges })
  const effect = para('effect3 holds', [
    { itemIndex: 0, start: 0, end: 6 },
    { itemIndex: 1, start: 6, end: 7, sup: true },
    { itemIndex: 2, start: 7, end: 13 },
  ])

  it('cuts a raised marker whose text is a footnote mark on the page', () => {
    expect(footnoteRefCuts(effect, new Set(['3']))).toEqual([{ start: 6, end: 7 }])
    expect(spokenText(effect.text, 0, 13, footnoteRefCuts(effect, new Set(['3']))).text).toBe('effect holds')
  })

  it('cuts nothing without marks, or for an exponent that is not a mark', () => {
    expect(footnoteRefCuts(effect, new Set())).toEqual([])
    const mc2 = para('mc2', [{ itemIndex: 0, start: 0, end: 2 }, { itemIndex: 1, start: 2, end: 3, sup: true }])
    expect(footnoteRefCuts(mc2, new Set(['3']))).toEqual([])
  })

  it('ignores a marker that is not raised, and trims spaces around a raised one', () => {
    const flat = para('effect3 holds', [{ itemIndex: 0, start: 0, end: 6 }, { itemIndex: 1, start: 6, end: 7 }])
    expect(footnoteRefCuts(flat, new Set(['3']))).toEqual([])
    const spaced = para('effect 3 holds', [{ itemIndex: 0, start: 0, end: 6 }, { itemIndex: 1, start: 6, end: 8, sup: true }])
    expect(footnoteRefCuts(spaced, new Set(['3']))).toEqual([{ start: 7, end: 8 }])
  })

  it('a raised list of marks is cut only when every one is a mark', () => {
    const two = para('effect3,4 holds', [{ itemIndex: 0, start: 0, end: 6 }, { itemIndex: 1, start: 6, end: 9, sup: true }])
    expect(footnoteRefCuts(two, new Set(['3', '4']))).toEqual([{ start: 6, end: 9 }])
    expect(footnoteRefCuts(two, new Set(['3']))).toEqual([])
  })

  it('a raised range of marks ("1\u20133", "1-3") is cut when both ends are marks', () => {
    const range = para('effect1\u20133 holds', [{ itemIndex: 0, start: 0, end: 6 }, { itemIndex: 1, start: 6, end: 9, sup: true }])
    expect(footnoteRefCuts(range, new Set(['1', '3']))).toEqual([{ start: 6, end: 9 }])
    expect(footnoteRefCuts(range, new Set(['1']))).toEqual([])
    const hyphen = para('effect1-3 holds', [{ itemIndex: 0, start: 0, end: 6 }, { itemIndex: 1, start: 6, end: 9, sup: true }])
    expect(footnoteRefCuts(hyphen, new Set(['1', '3']))).toEqual([{ start: 6, end: 9 }])
  })

  it('a paragraph without ranges gives no cuts', () => {
    expect(footnoteRefCuts({ page: 1, text: 'effect3', itemIndexes: [0] }, new Set(['3']))).toEqual([])
  })
})
