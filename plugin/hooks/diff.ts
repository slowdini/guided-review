// Reads git's patch into files and numbered hunks, and turns hunks back into
// the text a pane's diff view draws.

import type { ReviewFile, ReviewHunk } from '../types'
import { hashOf } from './hash'

/** The most characters of one line a pane draws. */
const LINE_CHARS = 2000

/** Files nobody reads line by line: listed, never drawn or sent to the model. */
const GENERATED = [
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|deno\.lock)$/,
  /(^|\/)(Cargo|poetry|uv|Pipfile|Gemfile|composer|mix|flake|pdm|Podfile|pubspec)\.lock$/,
  /(^|\/)(go\.sum|Package\.resolved|gradle\.lockfile|packages\.lock\.json)$/,
  /\.(min\.(js|css)|(js|css)\.map)$/,
]

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/

/** Every file in a patch, its hunks numbered `h1`, `h2`, … from the first file to the last. */
export function parseDiff(patch: string): ReviewFile[] {
  const files: ReviewFile[] = []
  const lines = patch.split('\n')
  let file: ReviewFile | null = null

  for (let i = 0; i < lines.length; ) {
    const line = lines[i] ?? ''

    if (line.startsWith('diff --git ')) {
      file = {
        path: pathInHeader(line),
        from: null,
        status: 'modified',
        added: 0,
        removed: 0,
        hunks: [],
        hidden: null,
      }
      files.push(file)
      i++
      continue
    }

    const size = HUNK.exec(line)

    if (file && size) {
      const [hunk, end] = readHunk(lines, i, size)

      file.hunks.push({
        ...hunk,
        id: '',
        hash: hashOf(`${file.path}\n${hunk.lines.join('\n')}`),
      })
      file.added += hunk.added
      file.removed += hunk.removed
      i = end
      continue
    }
    if (file) readHeader(file, line)
    i++
  }

  let kept = 0

  // Numbered last, as a generated file's hunks are dropped.
  return files.map(one => {
    const hidden = hiddenAs(one)

    return {
      ...one,
      hidden,
      hunks: hidden ? [] : one.hunks.map(hunk => ({ ...hunk, id: `h${++kept}` })),
    }
  })
}

function hiddenAs(file: ReviewFile): ReviewFile['hidden'] {
  if (file.hidden) return file.hidden
  if (GENERATED.some(pattern => pattern.test(file.path))) return 'generated'
  if (file.hunks.length > 0) return null

  return file.status === 'renamed' ? 'renamed' : 'empty'
}

/** Reads one line of a file's header, above its first hunk. */
function readHeader(file: ReviewFile, line: string) {
  if (line.startsWith('new file mode')) file.status = 'added'
  else if (line.startsWith('deleted file mode')) file.status = 'deleted'
  else if (line.startsWith('rename from ')) {
    file.status = 'renamed'
    file.from = unquote(line.slice('rename from '.length))
  } else if (line.startsWith('rename to ')) file.path = unquote(line.slice('rename to '.length))
  else if (line.startsWith('Binary files ') || line === 'GIT binary patch') file.hidden = 'binary'
  else if (line.startsWith('+++ ') || line.startsWith('--- ')) {
    // `--- a/path`, a tab after it when the path holds a space; `/dev/null` names no file.
    const path = unquote(line.slice(4).replace(/\t$/, ''))

    if (path !== '/dev/null') file.path = path.slice(2)
  }
}

/** The new path in `diff --git a/x b/x`: read here for a file with no other header line naming it. */
function pathInHeader(line: string): string {
  const names = line.slice('diff --git '.length)

  if (names.endsWith('"')) {
    const start = names.lastIndexOf(' "b/')

    if (start >= 0) return unquote(names.slice(start + 1)).slice(2)
  }

  // Both names are the same but for a rename, which has lines of its own.
  return names.slice((names.length + 1) / 2 + 2)
}

/** A path as git prints it: C-quoted when it holds a quote, a control character or, by default, UTF-8. */
function unquote(path: string): string {
  if (!path.startsWith('"') || !path.endsWith('"')) return path

  const escapes: Record<string, string> = { t: '\t', n: '\n', r: '\r', a: '\x07', b: '\b' }
  const text = path.slice(1, -1).replace(/(?:\\[0-7]{3})+/g, run => {
    const bytes = run.replace(/\\([0-7]{3})/g, (_, octal: string) => {
      const hex = Number.parseInt(octal, 8).toString(16)

      return `%${hex.padStart(2, '0')}`
    })

    try {
      return decodeURIComponent(bytes)
    } catch {
      // Not UTF-8: shown as git shows it.
      return run.replaceAll('\\', '\\\\')
    }
  })

  return text.replace(/\\(.)/g, (_, char: string) => escapes[char] ?? char)
}

/** Reads a hunk by the counts in its header, so a line that looks like a header stays a line. */
function readHunk(
  lines: readonly string[],
  start: number,
  size: RegExpExecArray,
): [Omit<ReviewHunk, 'id' | 'hash'>, number] {
  const hunk = { header: clean(lines[start] ?? ''), lines: [] as string[], added: 0, removed: 0 }
  let old = Number(size[2] ?? 1)
  let fresh = Number(size[4] ?? 1)
  let i = start + 1

  for (; i < lines.length && (old > 0 || fresh > 0); i++) {
    const line = lines[i] ?? ''

    if (line.startsWith('\\')) continue
    if (line.startsWith('+')) {
      fresh--
      hunk.added++
    } else if (line.startsWith('-')) {
      old--
      hunk.removed++
    } else {
      old--
      fresh--
    }
    hunk.lines.push(clean(line === '' ? ' ' : line))
  }
  if (lines[i]?.startsWith('\\')) i++

  return [hunk, i]
}

/** A line as a pane takes it: no carriage return at its end, and a mark for any other control character. */
function clean(line: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: a pane refuses these.
  return line.replace(/\r+$/, '').replace(/[\x00-\x08\x0a-\x1f\x7f]/g, '\uFFFD')
}

/** Hunks as a diff again. */
export function patchOf(hunks: readonly ReviewHunk[]): string {
  return hunks.map(hunk => [hunk.header, ...hunk.lines].join('\n')).join('\n')
}

/** One line of a diff, numbered on the side or sides it is on. */
export type DiffLine = {
  kind: 'same' | 'add' | 'del'
  old: number | null
  new: number | null
  text: string
}

/** Every line of some hunks, in order. */
export function linesOf(hunks: readonly ReviewHunk[]): DiffLine[] {
  return hunks.flatMap(hunk => {
    const size = HUNK.exec(hunk.header)
    let old = Number(size?.[1] ?? 1)
    let fresh = Number(size?.[3] ?? 1)

    return hunk.lines.map((line): DiffLine => {
      const text = line.slice(1)

      if (line.startsWith('+')) return { kind: 'add', old: null, new: fresh++, text }
      if (line.startsWith('-')) return { kind: 'del', old: old++, new: null, text }

      return { kind: 'same', old: old++, new: fresh++, text }
    })
  })
}

/**
 * A file's diff in parts of at most `limit` characters, as one drawing holds
 * only so many. A hunk is cut only when it is longer than a part by itself,
 * and then each piece gets a header with its own numbers.
 */
export function pagesOf(hunks: readonly ReviewHunk[], limit: number): string[] {
  const pages: string[] = []
  let page = ''

  for (const piece of hunks.flatMap(hunk => piecesOf(hunk, limit))) {
    if (page !== '' && page.length + 1 + piece.length > limit) {
      pages.push(page)
      page = ''
    }
    page = page === '' ? piece : `${page}\n${piece}`
  }

  return page === '' ? pages : [...pages, page]
}

function piecesOf(hunk: ReviewHunk, limit: number): string[] {
  const lines = hunk.lines.map(line =>
    line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS)}…` : line,
  )
  const whole = [hunk.header, ...lines].join('\n')

  if (whole.length <= limit) return [whole]

  const size = HUNK.exec(hunk.header)
  // Room for the longest header a piece can get.
  const room = limit - hunk.header.length - 24
  const pieces: string[] = []
  let old = Number(size?.[1] ?? 1)
  let fresh = Number(size?.[3] ?? 1)
  let taken: string[] = []
  let length = 0

  const close = () => {
    const olds = taken.filter(line => !line.startsWith('+')).length
    const news = taken.filter(line => !line.startsWith('-')).length

    pieces.push([`@@ -${old},${olds} +${fresh},${news} @@${size?.[5] ?? ''}`, ...taken].join('\n'))
    old += olds
    fresh += news
    taken = []
    length = 0
  }

  for (const line of lines) {
    if (taken.length > 0 && length + line.length + 1 > room) close()
    taken.push(line)
    length += line.length + 1
  }
  if (taken.length > 0) close()

  return pieces
}
