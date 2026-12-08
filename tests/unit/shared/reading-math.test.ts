import { describe, expect, it } from 'vitest'
import {
  AUTO_SPEED_CAP,
  AUTO_SPEED_INCREMENT,
  AUTO_SPEED_WORDS,
  SPEED_MAX,
  SPEED_MIN,
  SPEED_PRESETS,
  SPEED_STEP,
  WORDS_PER_MINUTE,
  autoSpeedAfter,
  countWords,
  estimateSeconds,
  firstWord,
  wordLabel,
  formatDuration,
  speedLabel,
  stepSpeed,
  wordsRemaining,
} from '../../../src/shared/reading-math'

describe('constants', () => {
  it('match the spec', () => {
    expect(SPEED_MIN).toBe(0.5)
    expect(SPEED_MAX).toBe(3)
    expect(SPEED_STEP).toBe(0.05)
    expect([...SPEED_PRESETS]).toEqual([0.8, 1, 1.2, 1.5, 2, 2.5])
    expect(WORDS_PER_MINUTE).toBe(150)
    expect(AUTO_SPEED_WORDS).toBe(650)
    expect(AUTO_SPEED_INCREMENT).toBe(0.05)
    expect(AUTO_SPEED_CAP).toBe(2.5)
  })
})

describe('countWords', () => {
  it('counts words', () => {
    expect(countWords('')).toBe(0)
    expect(countWords('   \n\t ')).toBe(0)
    expect(countWords(' a  b\nc ')).toBe(3)
    expect(countWords("don't stop.")).toBe(2)
    expect(countWords('well-known fact')).toBe(2)
    expect(countWords('one - two — three')).toBe(3)
    expect(countWords('... !!!')).toBe(0)
    expect(countWords('route 66')).toBe(2)
    expect(countWords('café naïve')).toBe(2)
  })
})

describe('wordsRemaining', () => {
  const items = [{ text: 'a b' }, { text: 'c d e' }, { text: 'f' }]
  it('sums from the index to the end', () => {
    expect(wordsRemaining(items, 0)).toBe(6)
    expect(wordsRemaining(items, 1)).toBe(4)
    expect(wordsRemaining(items, 2)).toBe(1)
  })
  it('is 0 past the end and tolerates bad indexes', () => {
    expect(wordsRemaining(items, 3)).toBe(0)
    expect(wordsRemaining(items, 99)).toBe(0)
    expect(wordsRemaining([], 0)).toBe(0)
    expect(wordsRemaining(items, -2)).toBe(6)
    expect(wordsRemaining(items, Number.NaN)).toBe(6)
  })
})

describe('estimateSeconds', () => {
  it('divides by speed', () => {
    expect(estimateSeconds(150, 1)).toBe(60)
    expect(estimateSeconds(150, 2)).toBe(30)
    expect(estimateSeconds(0, 1)).toBe(0)
  })
  it('clamps the speed', () => {
    expect(estimateSeconds(150, 0)).toBe(120)
    expect(estimateSeconds(150, -3)).toBe(120)
    expect(estimateSeconds(150, 100)).toBe(20)
  })
  it('never returns NaN or negatives', () => {
    expect(estimateSeconds(Number.NaN, 1)).toBe(0)
    expect(estimateSeconds(-10, 1)).toBe(0)
    expect(estimateSeconds(Infinity, 1)).toBe(0)
    expect(estimateSeconds(150, Number.NaN)).toBe(60)
    expect(estimateSeconds(150, Infinity)).toBe(60) // non-finite speed counts as 1x
  })
})

describe('formatDuration', () => {
  it('formats seconds, minutes and hours', () => {
    expect(formatDuration(45)).toBe('45s')
    expect(formatDuration(0)).toBe('0s')
    expect(formatDuration(59.4)).toBe('59s')
    expect(formatDuration(60)).toBe('1 min')
    expect(formatDuration(89)).toBe('1 min')
    expect(formatDuration(720)).toBe('12 min')
    expect(formatDuration(3900)).toBe('1 h 05 min')
    expect(formatDuration(3600)).toBe('1 h 00 min')
    expect(formatDuration(7200 + 125 * 60)).toBe('4 h 05 min')
  })
  it('never shows 60 min', () => {
    expect(formatDuration(3599)).toBe('1 h 00 min')
  })
  it('handles bad input', () => {
    expect(formatDuration(Number.NaN)).toBe('0s')
    expect(formatDuration(-5)).toBe('0s')
    expect(formatDuration(Infinity)).toBe('0s')
  })
})

describe('stepSpeed', () => {
  it('steps by 0.05 and clamps', () => {
    expect(stepSpeed(1.25, 1)).toBe(1.3)
    expect(stepSpeed(1.25, -1)).toBe(1.2)
    expect(stepSpeed(3, 1)).toBe(3)
    expect(stepSpeed(0.5, -1)).toBe(0.5)
    expect(stepSpeed(0.52, -1)).toBe(0.5)
    expect(stepSpeed(2.98, 1)).toBe(3)
  })
  it('does not accumulate float error', () => {
    let s = 1
    for (let i = 0; i < 10; i++) s = stepSpeed(s, 1)
    expect(s).toBe(1.5)
    for (let i = 0; i < 10; i++) s = stepSpeed(s, -1)
    expect(s).toBe(1)
    let up = SPEED_MIN
    for (let i = 0; i < 100; i++) {
      up = stepSpeed(up, 1)
      expect(up).toBe(Math.round(up * 100) / 100)
    }
    expect(up).toBe(3)
  })
  it('treats non-finite input as 1x', () => {
    expect(stepSpeed(Number.NaN, 1)).toBe(1.05)
    expect(stepSpeed(Infinity, -1)).toBe(0.95)
  })
})

describe('speedLabel', () => {
  it('has the right boundaries', () => {
    expect(speedLabel(0.5)).toBe('Slow')
    expect(speedLabel(0.94)).toBe('Slow')
    expect(speedLabel(0.95)).toBe('Normal')
    expect(speedLabel(1.29)).toBe('Normal')
    expect(speedLabel(1.3)).toBe('Fast')
    expect(speedLabel(1.99)).toBe('Fast')
    expect(speedLabel(2)).toBe('Very fast')
    expect(speedLabel(3)).toBe('Very fast')
    expect(speedLabel(Number.NaN)).toBe('Normal')
  })
})

describe('autoSpeedAfter', () => {
  it('fires once per boundary', () => {
    expect(autoSpeedAfter(0, 649, 1)).toBe(1)
    expect(autoSpeedAfter(649, 650, 1)).toBe(1.05)
    expect(autoSpeedAfter(0, 1300, 1)).toBe(1.1)
    expect(autoSpeedAfter(650, 650, 1)).toBe(1)
    expect(autoSpeedAfter(650, 1299, 1)).toBe(1)
    expect(autoSpeedAfter(650, 1300, 1)).toBe(1.05)
  })
  it('caps and never lowers', () => {
    expect(autoSpeedAfter(0, 100000, 1)).toBe(2.5)
    expect(autoSpeedAfter(0, 650, 2.8)).toBe(2.8)
    expect(autoSpeedAfter(0, 650, 2.5)).toBe(2.5)
    expect(autoSpeedAfter(0, 650, 2.48)).toBe(2.5)
  })
  it('ignores backwards movement and bad input', () => {
    expect(autoSpeedAfter(1300, 650, 1)).toBe(1)
    expect(autoSpeedAfter(0, Number.NaN, 1)).toBe(1)
    expect(autoSpeedAfter(Number.NaN, 650, 1)).toBe(1.05)
    expect(autoSpeedAfter(0, Infinity, 1)).toBe(1)
    expect(autoSpeedAfter(-100, 650, 1)).toBe(1.05)
    expect(autoSpeedAfter(0, 650, Number.NaN)).toBe(1.05)
  })
  it('does not drift over many steps', () => {
    let s = 1
    for (let i = 0; i < 30; i++) {
      s = autoSpeedAfter(i * 650, (i + 1) * 650, s)
      expect(s).toBe(Math.round(s * 100) / 100)
    }
    expect(s).toBe(2.5)
  })
})

describe('firstWord', () => {
  it('is the first word of the sentence', () => {
    expect(firstWord('Sentence 0 the quiet river')).toBe('Sentence')
    expect(firstWord('  Leading spaces')).toBe('Leading')
  })
  it('skips a leading list ordinal', () => {
    expect(firstWord('1. Ajay pays')).toBe('Ajay')
    expect(firstWord('a) An option')).toBe('An')
    expect(firstWord('(b) Another option')).toBe('Another')
    expect(firstWord('  1. Ajay')).toBe('Ajay')
    expect(firstWord('12) Twelfth')).toBe('Twelfth')
    expect(firstWord('iv. Fourth')).toBe('Fourth')
    expect(firstWord('(XII) Twelfth')).toBe('Twelfth')
  })
  it('keeps a short abbreviation that is not a list ordinal', () => {
    expect(firstWord('Dr. Rao arrived')).toBe('Dr')
    expect(firstWord('Mr. Rao arrived')).toBe('Mr')
    expect(firstWord('Mrs. Rao arrived')).toBe('Mrs')
    expect(firstWord('No. 5 is next')).toBe('No')
  })
  it('skips quotes and punctuation before the word', () => {
    expect(firstWord('“Hello,” she said')).toBe('Hello')
  })
  it('keeps a leading number that is not a list ordinal', () => {
    expect(firstWord('2009 was a year')).toBe('2009')
  })
  it('is empty when there is no word', () => {
    expect(firstWord('')).toBe('')
    expect(firstWord('  ... !!!')).toBe('')
  })
  it('cuts a long word to max characters, ending with an ellipsis', () => {
    const long = 'a'.repeat(30)
    const out = firstWord(long)
    expect(out).toBe('a'.repeat(19) + '…')
    expect([...out]).toHaveLength(20)
    expect(firstWord(long, 8)).toBe('a'.repeat(7) + '…')
    expect(firstWord('short', 20)).toBe('short')
  })
})

describe('wordLabel', () => {
  it('is the spoken word without the punctuation after it', () => {
    expect(wordLabel('knew,')).toBe('knew')
    expect(wordLabel('before—')).toBe('before')
    expect(wordLabel('end.”')).toBe('end')
    expect(wordLabel('Rs. 500.')).toBe('Rs. 500')
    expect(wordLabel('a'.repeat(30))).toBe('a'.repeat(19) + '…')
  })
})
