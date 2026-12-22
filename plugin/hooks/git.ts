// Reads what is under review: every change that isn't on the default branch
// yet, whether it is committed, staged, edited or in an untracked file. It
// never writes to the repository, its index included.

import type { ProcessRunInit, ProcessRunResult } from 'claude-code'

import type { Snapshot } from '../types'
import { parseDiff } from './diff'
import { hashOf } from './hash'
import { basename, plural } from './text'

/** The most untracked files read; past that, something is missing from .gitignore. */
export const MAX_UNTRACKED = 500

/** How many commit subjects the guide is given. */
const MAX_SUBJECTS = 50

/** What reading a repository needs from the machine, so it can be tested without one. */
export type GitIO = {
  run: (argv: string[], init?: ProcessRunInit) => Promise<ProcessRunResult>
  copy: (from: string, to: string) => Promise<void>
  remove: (path: string) => Promise<void>
  /** A path of our own to put an index at. */
  temp: () => Promise<string>
}

/** A branch, or a remote's `HEAD` with the branch it points at. */
export type GitRef = { name: string; target: string | null }

export type ReadResult = { ok: true; snapshot: Snapshot } | { ok: false; message: string }

/** Runs git in `root` without locks, a prompt for a password, or a file watcher started for it. */
export function git(
  io: Pick<GitIO, 'run'>,
  root: string,
  args: readonly string[],
  init: ProcessRunInit = {},
): Promise<ProcessRunResult> {
  return io.run(['git', '--no-optional-locks', '-C', root, '-c', 'core.fsmonitor=false', ...args], {
    ...init,
    env: { GIT_TERMINAL_PROMPT: '0', ...init.env },
  })
}

/** Reads `git for-each-ref --format=%(refname)%00%(symref)`. */
export function parseRefs(stdout: string): GitRef[] {
  return stdout
    .split('\n')
    .filter(Boolean)
    .map(line => {
      const [name = '', target = ''] = line.split('\0')

      return { name, target: target || null }
    })
}

const USUAL = ['main', 'master', 'trunk', 'develop', 'dev']

/**
 * The branch the work will be merged into: the remote's default, else one by
 * a usual name, on a remote if there is one. Null when there is nothing to
 * compare with but the last commit.
 */
export function pickBase(
  refs: readonly GitRef[],
  branch: string | null,
): { ref: string; label: string } | null {
  const remote = refs.filter(ref => ref.name.startsWith('refs/remotes/'))
  const defaults = remote.flatMap(ref => (ref.name.endsWith('/HEAD') && ref.target) || [])
  const found =
    defaults.find(ref => ref.startsWith('refs/remotes/origin/')) ??
    defaults[0] ??
    USUAL.map(name => `refs/remotes/origin/${name}`).find(name =>
      remote.some(ref => ref.name === name),
    )

  if (found) {
    const short = found.slice('refs/remotes/'.length)
    const name = short.slice(short.indexOf('/') + 1)

    return { ref: found, label: name === branch ? short : name }
  }

  const local = USUAL.find(name => refs.some(ref => ref.name === `refs/heads/${name}`))

  return local && local !== branch ? { ref: `refs/heads/${local}`, label: local } : null
}

/** Reads everything under review in the repository whose top level is `root`. */
export async function readSnapshot(io: GitIO, root: string): Promise<ReadResult> {
  let index: string | null = null

  try {
    const base = await readBase(io, root)
    const listed = await git(io, root, ['ls-files', '--others', '--exclude-standard', '-z'])
    // A trailing slash is a repository inside this one, whose files are its own.
    const untracked = listed.stdout.split('\0').filter(path => path && !path.endsWith('/'))
    const notes: string[] = []

    if (untracked.length > 0) {
      index = await indexWith(io, root, untracked.slice(0, MAX_UNTRACKED))
    }
    if (untracked.length > MAX_UNTRACKED) {
      const left = plural(untracked.length - MAX_UNTRACKED, 'untracked file')

      notes.push(`Left out ${left} past the first ${MAX_UNTRACKED}.`)
    }

    const [diff, log] = await Promise.all([
      git(
        io,
        root,
        [
          ...['-c', 'core.quotepath=off', '-c', 'diff.relative=false', 'diff'],
          ...['--no-color', '--no-ext-diff', '--no-textconv', '--submodule=short'],
          ...['--src-prefix=a/', '--dst-prefix=b/', '-M', '-U3', base.oid],
        ],
        index ? { env: { GIT_INDEX_FILE: index } } : {},
      ),
      base.hasCommits
        ? git(io, root, [
            'log',
            '--no-merges',
            `-n${MAX_SUBJECTS}`,
            '--format=%s',
            `${base.oid}..HEAD`,
          ])
        : null,
    ])

    if (diff.exitCode !== 0) return { ok: false, message: reason(diff.stderr) }

    let files = parseDiff(diff.stdout)

    if (diff.isStdoutTruncated) {
      // The last file is cut somewhere inside.
      if (files.length > 1) files = files.slice(0, -1)
      notes.push(
        files.length === 1
          ? 'This change is larger than 4 MB. Only its first file is here.'
          : `This change is larger than 4 MB. Only its first ${files.length} files are here.`,
      )
    }

    return {
      ok: true,
      snapshot: {
        root,
        name: basename(root),
        base: base.label,
        files,
        added: files.reduce((sum, file) => sum + file.added, 0),
        removed: files.reduce((sum, file) => sum + file.removed, 0),
        hash: hashOf(diff.stdout),
        subjects: log?.exitCode === 0 ? log.stdout.split('\n').filter(Boolean) : [],
        notes,
      },
    }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  } finally {
    if (index) await io.remove(index).catch(() => undefined)
  }
}

/** The commit or tree the changes are compared with, and its name for the person. */
async function readBase(
  io: GitIO,
  root: string,
): Promise<{ oid: string; label: string; hasCommits: boolean }> {
  const [head, branch, refs] = await Promise.all([
    git(io, root, ['rev-parse', '--verify', '--quiet', 'HEAD']),
    git(io, root, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
    git(io, root, [
      'for-each-ref',
      '--format=%(refname)%00%(symref)',
      'refs/heads',
      'refs/remotes',
    ]),
  ])

  if (head.exitCode !== 0) {
    // The empty tree, by the repository's own hash.
    const empty = await git(io, root, ['hash-object', '-t', 'tree', '--stdin'], { stdin: '' })

    return { oid: empty.stdout.trim(), label: 'the start', hasCommits: false }
  }

  const base = pickBase(parseRefs(refs.stdout), branch.stdout.trim() || null)

  if (base) {
    const fork = await git(io, root, ['merge-base', 'HEAD', base.ref])

    if (fork.exitCode === 0) return { oid: fork.stdout.trim(), label: base.label, hasCommits: true }
  }

  return { oid: head.stdout.trim(), label: 'the last commit', hasCommits: true }
}

/**
 * A copy of the index that knows the untracked files too, so one `git diff`
 * shows them as new. `--intent-to-add` stores no contents.
 */
async function indexWith(io: GitIO, root: string, untracked: readonly string[]): Promise<string> {
  const [found, index] = await Promise.all([
    git(io, root, ['rev-parse', '--git-path', 'index']),
    io.temp(),
  ])
  const path = found.stdout.trim()

  // A repository where nothing was ever staged has none: git starts one.
  await io.copy(path.startsWith('/') ? path : `${root}/${path}`, index).catch(() => undefined)

  const added = await git(
    io,
    root,
    [
      ...['--literal-pathspecs', 'add', '--intent-to-add'],
      ...['--pathspec-from-file=-', '--pathspec-file-nul'],
    ],
    { env: { GIT_INDEX_FILE: index }, stdin: untracked.map(file => `${file}\0`).join('') },
  )

  if (added.exitCode !== 0) throw new Error(reason(added.stderr))

  return index
}

/** The first line git gave as its reason. */
function reason(stderr: string): string {
  const line = stderr.split('\n').find(Boolean) ?? ''

  return line.replace(/^(fatal|error): /, '') || "git couldn't read the changes"
}
