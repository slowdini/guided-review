// What a comment is about, and the one message all of them go to Claude in.

import type { LineRange, ReviewComment, ReviewFile, ReviewHunk } from '../types'
import { linesOf } from './diff'
import { plural } from './text'

/** How many of the lines a comment is about it quotes. */
export const QUOTE_LINES = 40

const flat = (text: string) => text.replace(/\s+/g, ' ').trim()
/** A line copied with the number and sign a diff shows beside it. */
const bare = (text: string) => flat(text.replace(/^\s*\d*\s*\d*\s*[+\-−]?\s?/, ''))

/** The lines of a file's diff that hold the selected text, whose first and last line may be partial. */
export function findLines(hunks: readonly ReviewHunk[], selected: string): LineRange | null {
  const raw = hunks.flatMap(hunk => hunk.lines)
  const all = linesOf(hunks)
  const written = all.flatMap((line, i) => {
    const text = flat(line.text)

    return text ? [{ i, text }] : []
  })

  for (const read of [flat, bare]) {
    const wanted = selected.split('\n').map(read).filter(Boolean)
    const at = firstMatch(
      written.map(line => line.text),
      wanted,
    )
    const first = at === null ? undefined : written[at]
    const last = at === null ? undefined : written[at + wanted.length - 1]

    if (!first || !last) continue

    const picked = all.slice(first.i, last.i + 1)
    const fresh = picked.flatMap(line => line.new ?? [])
    const numbers = fresh.length > 0 ? fresh : picked.flatMap(line => line.old ?? [])

    return {
      from: numbers[0] ?? 1,
      to: numbers.at(-1) ?? 1,
      isRemoved: fresh.length === 0,
      quote: quoteOf(raw.slice(first.i, last.i + 1)),
    }
  }

  return null
}

function quoteOf(lines: readonly string[]): string[] {
  const more = lines.length - QUOTE_LINES

  return more > 0 ? [...lines.slice(0, QUOTE_LINES), `(${more} more lines)`] : [...lines]
}

/**
 * The comments after the changes were read again: each follows its lines to
 * where they are now, or keeps its old numbers when they are gone.
 */
export function reanchor(
  comments: readonly ReviewComment[],
  files: readonly ReviewFile[],
): ReviewComment[] {
  return comments.map(comment => {
    if (comment.lines === null) return comment

    const { from, to, isRemoved, quote } = comment.lines
    const hunks = files.find(file => file.path === comment.path)?.hunks ?? []
    const raw = hunks.flatMap(hunk => hunk.lines)
    const wanted = quote.slice(0, QUOTE_LINES)
    const at = raw.findIndex((_, start) => wanted.every((line, k) => raw[start + k] === line))
    const line = at < 0 ? undefined : linesOf(hunks)[at + wanted.findIndex(isOn(isRemoved))]
    const now = isRemoved ? line?.old : line?.new

    if (!now) return { ...comment, isOld: true }

    return { ...comment, isOld: false, lines: { ...comment.lines, from: now, to: now + to - from } }
  })
}

/** Whether a line has a number on the side the comment counts by. */
const isOn = (isRemoved: boolean) => (line: string) => !line.startsWith(isRemoved ? '+' : '-')

/** Where `wanted` starts in `lines`, or null. */
function firstMatch(lines: readonly string[], wanted: readonly string[]): number | null {
  const [first = ''] = wanted

  if (wanted.length === 0) return null
  if (wanted.length === 1) {
    const whole = lines.indexOf(first)
    const part = whole >= 0 ? whole : lines.findIndex(line => line.includes(first))

    return part < 0 ? null : part
  }

  const at = lines.findIndex((_, start) =>
    wanted.every((want, k) => {
      const line = lines[start + k]

      if (line === undefined) return false
      if (k === 0) return line.endsWith(want)

      return k === wanted.length - 1 ? line.startsWith(want) : line === want
    }),
  )

  return at < 0 ? null : at
}

/** `Lines 2 to 3`, `Removed line 2`, `Whole file`. */
export function whereText(lines: LineRange | null): string {
  if (lines === null) return 'Whole file'

  const isOne = lines.from === lines.to
  const word = isOne ? 'line' : 'lines'
  const start = lines.isRemoved ? `Removed ${word}` : isOne ? 'Line' : 'Lines'

  return isOne ? `${start} ${lines.from}` : `${start} ${lines.from} to ${lines.to}`
}

/**
 * The message that carries the comments to Claude. Claude is told the plugin
 * sent it, so it says whose words the comments are.
 */
export function commentsMessage(
  comments: readonly ReviewComment[],
  review: { name: string; base: string; isStale: boolean },
): string {
  const intro = `The user went through a guided review of the changes in ${review.name} since ${review.base} and left ${plural(comments.length, 'comment')}, in their own words under each file below. Answer their questions without changing code, and make the changes they ask for.`
  const moved = review.isStale
    ? ' The code has changed since the version they read, so lines may have moved.'
    : ''
  const list = comments.map((comment, i) => {
    const quote = comment.lines ? `\n${fenced(comment.lines.quote)}` : ''

    return `${i + 1}. ${address(comment)}${quote}\n${comment.text}`
  })

  return [intro + moved, ...list].join('\n\n')
}

function address({ path, lines }: ReviewComment): string {
  if (lines === null) return path
  // An old number after the path would point at today's line.
  if (lines.isRemoved) return `${path}, ${whereText(lines).toLowerCase()}`

  return `${path}:${lines.from}${lines.to === lines.from ? '' : `-${lines.to}`}`
}

/** Code in a fence longer than any run of backticks in it. */
function fenced(quote: readonly string[]): string {
  const code = quote.join('\n')
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map(run => run.length))
  const fence = '`'.repeat(longest + 1)

  return `${fence}diff\n${code}\n${fence}`
}
