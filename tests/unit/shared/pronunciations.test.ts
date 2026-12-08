import { beforeEach, describe, expect, it } from 'vitest'
import { loadPronunciations, MAX_PRONUNCIATIONS, pronounce, sanitisePronunciations, savePronunciations } from '../../../src/shared/pronunciations'
import { installChromeFake } from '../../support/chrome-fake'

const list = [
  { from: 'SQL', to: 'sequel' },
  { from: 'SQL Server', to: 'the sequel server' },
  { from: 'C++', to: 'see plus plus' },
  { from: 'sequel', to: 'follow-up' },
]

describe('pronounce', () => {
  it.each([
    ['SQL and sql.', 'sequel and sequel.'],
    ['NoSQL, SQLite and SQL2 stay.', 'NoSQL, SQLite and SQL2 stay.'],
    ['A SQL Server, in C++!', 'A the sequel server, in see plus plus!'],
    ['A sequel to SQL.', 'A follow-up to sequel.'], // one pass: a replacement is not replaced again
    ['“SQL”', '“sequel”'],
  ])('%s', (text, spoken) => expect(pronounce(text, list)).toBe(spoken))

  it('leaves the text alone without a list, and takes a $ literally', () => {
    expect(pronounce('Pay now.', [])).toBe('Pay now.')
    expect(pronounce('Pay now.', [{ from: 'now', to: '$& later' }])).toBe('Pay $& later.')
  })
})

describe('the saved list', () => {
  beforeEach(() => void installChromeFake())

  it('trims, drops incomplete rows, keeps the last of two for one word and no more than the limit', () => {
    expect(sanitisePronunciations([{ from: ' SQL ', to: 'sequel ' }, { from: '', to: 'x' }, { from: 'y' }, null, { from: 'sql', to: 'ess cue ell' }]))
      .toEqual([{ from: 'sql', to: 'ess cue ell' }])
    const many = Array.from({ length: MAX_PRONUNCIATIONS + 5 }, (_, i) => ({ from: `w${i}`, to: 'x' }))
    expect(sanitisePronunciations(many)).toHaveLength(MAX_PRONUNCIATIONS)
    expect(sanitisePronunciations('nonsense')).toEqual([])
  })

  it('is saved in sync storage and read back', async () => {
    await savePronunciations([{ from: 'SQL', to: 'sequel' }])
    expect(await loadPronunciations()).toEqual([{ from: 'SQL', to: 'sequel' }])
  })
})
