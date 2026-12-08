#!/usr/bin/env node
// The release workflow's version rule, from the commit prefixes since the last v* tag (see "Releasing" in the README).
//   node scripts/next-version.ts plan          -> "release=true|false" and "bump=major|minor|patch|none"
//   node scripts/next-version.ts notes [ref]   -> the release notes of ref (default HEAD), from the tag before it
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'

interface Commit { type: string; subject: string; breaking: boolean }
export type Bump = 'major' | 'minor' | 'patch' | 'none'

/** "type(scope)!: what" of a commit message's first line; null for any other message. */
function parse(message: string): Commit | null {
  const found = /^(\w+)(?:\([^)]*\))?(!)?:\s*(.+)/.exec(message.split('\n')[0]!)
  if (!found) return null
  const [, type, bang, subject] = found
  return { type: type!, subject: subject!, breaking: !!bang || /^BREAKING[ -]CHANGE:/m.test(message) }
}

const parsed = (messages: string[]): Commit[] => messages.map(parse).filter((c): c is Commit => c !== null)

/** Which part of `version` the commits raise. Before 1.0 a breaking change raises the minor part. */
export function bumpFor(messages: string[], version: string): Bump {
  const commits = parsed(messages)
  if (commits.some((c) => c.breaking)) return version.startsWith('0.') ? 'minor' : 'major'
  if (commits.some((c) => c.type === 'feat')) return 'minor'
  return commits.some((c) => c.type === 'fix' || c.type === 'perf') ? 'patch' : 'none'
}

export function releaseNotes(messages: string[]): string {
  const commits = parsed(messages)
  const titled: [string, Commit[]][] = [
    ['Breaking changes', commits.filter((c) => c.breaking)],
    ['New', commits.filter((c) => !c.breaking && c.type === 'feat')],
    ['Fixed', commits.filter((c) => !c.breaking && (c.type === 'fix' || c.type === 'perf'))],
  ]
  const sections = titled.filter(([, list]) => list.length > 0)
  if (sections.length === 0) return 'Maintenance release.\n'
  return sections.map(([title, list]) => `## ${title}\n${list.map((c) => `- ${c.subject}`).join('\n')}\n`).join('\n')
}

const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

/** The last v* tag reachable from `ref`, or null. */
function tagBefore(ref: string): string | null {
  try {
    return git('describe', '--tags', '--abbrev=0', '--match', 'v*', ref)
  } catch {
    return null
  }
}

const messagesIn = (range: string): string[] => git('log', '--format=%B%x00', range).split('\0').map((m) => m.trim()).filter(Boolean)

function main([command, ref = 'HEAD']: string[]): void {
  const { version } = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8')) as { version: string }
  if (command === 'plan') {
    const previous = tagBefore('HEAD')
    const bump = previous ? bumpFor(messagesIn(`${previous}..HEAD`), version) : 'none'
    // With no tag yet, the version as it stands is the first release.
    console.log(`release=${!previous || bump !== 'none'}\nbump=${bump}`)
  } else if (command === 'notes') {
    const previous = tagBefore(`${ref}^`)
    process.stdout.write(previous ? releaseNotes(messagesIn(`${previous}..${ref}`)) : 'First release.\n')
  } else {
    console.error('usage: next-version.ts plan | notes [ref]')
    process.exit(1)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) main(process.argv.slice(2))
