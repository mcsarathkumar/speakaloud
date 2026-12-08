// The release workflow's version rule (scripts/next-version.ts): which part of the version the commits since the last
// release raise, and the notes made from them.
import { describe, expect, it } from 'vitest'
import { bumpFor, releaseNotes } from '../../scripts/next-version'

describe('bumpFor', () => {
  it.each([
    [['feat!: drop the popup'], '1.4.0', 'major'],
    [['fix: x', 'refactor(reader)!: y'], '1.4.0', 'major'],
    [['fix: x\n\nBREAKING CHANGE: settings are reset'], '1.4.0', 'major'],
    [['feat!: drop the popup'], '0.4.0', 'minor'], // before 1.0 a breaking change does not make it 1.0
    [['fix: x', 'feat: y', 'docs: z'], '0.4.0', 'minor'],
    [['feat(pdf): y'], '1.4.0', 'minor'],
    [['docs: z', 'fix: x'], '1.4.0', 'patch'],
    [['perf: faster'], '1.4.0', 'patch'],
    [['docs: a', 'chore: b', 'test: c', 'refactor: d', 'style: e', 'ci: f', "Merge branch 'x'", 'no prefix'], '1.4.0', 'none'],
    [['docs: explain\n\nfeat: this line is only in the body'], '1.4.0', 'none'],
    [[], '1.4.0', 'none'],
  ])('%j at %s -> %s', (messages, version, bump) => expect(bumpFor(messages, version)).toBe(bump))
})

describe('releaseNotes', () => {
  it('lists breaking changes, new things and fixes by their subjects, and nothing else', () => {
    expect(releaseNotes(['feat: read aloud\n\nCo-Authored-By: x', 'feat!: drop the popup', 'fix(pdf): headers', 'docs: readme']))
      .toBe('## Breaking changes\n- drop the popup\n\n## New\n- read aloud\n\n## Fixed\n- headers\n')
  })

  it('says so when there is nothing to list', () => {
    expect(releaseNotes(['chore: tidy'])).toBe('Maintenance release.\n')
  })
})
