import { expect, test } from 'claude-code/testing'

import type { GitRef } from './git'
import { MAX_UNTRACKED, parseRefs, pickBase, readSnapshot } from './git'

const refs = (...names: string[]): GitRef[] => names.map(name => ({ name, target: null }))
const head = (remote: string, branch: string): GitRef => ({
  name: `refs/remotes/${remote}/HEAD`,
  target: `refs/remotes/${remote}/${branch}`,
})

test('parseRefs reads names and what a symbolic ref points at', () => {
  expect(
    parseRefs('refs/heads/dev\0\nrefs/remotes/origin/HEAD\0refs/remotes/origin/dev\n'),
  ).toEqual([
    { name: 'refs/heads/dev', target: null },
    { name: 'refs/remotes/origin/HEAD', target: 'refs/remotes/origin/dev' },
  ])
})

test("the base is the remote's default branch", () => {
  const all = [...refs('refs/heads/feat', 'refs/heads/main', 'refs/remotes/origin/dev')]

  expect(pickBase([...all, head('origin', 'dev')], 'feat')).toEqual({
    ref: 'refs/remotes/origin/dev',
    label: 'dev',
  })
})

test('on the default branch itself, the base is the remote copy of it', () => {
  expect(pickBase([...refs('refs/remotes/origin/main'), head('origin', 'main')], 'main')).toEqual({
    ref: 'refs/remotes/origin/main',
    label: 'origin/main',
  })
})

test('origin wins over other remotes, and another remote does when there is no origin', () => {
  const two = [head('fork', 'trunk'), head('origin', 'dev')]

  expect(pickBase(two, 'feat')?.label).toBe('dev')
  expect(pickBase([head('fork', 'trunk')], 'feat')?.label).toBe('trunk')
})

test('a remote that names no default is read by the usual names', () => {
  const all = refs('refs/remotes/origin/feat', 'refs/remotes/origin/master')

  expect(pickBase(all, 'feat')).toEqual({ ref: 'refs/remotes/origin/master', label: 'master' })
})

test('with no remote, the base is the local default branch', () => {
  expect(pickBase(refs('refs/heads/feat', 'refs/heads/main'), 'feat')).toEqual({
    ref: 'refs/heads/main',
    label: 'main',
  })
})

test('with no remote and the default branch checked out, there is no base but the last commit', () => {
  expect(pickBase(refs('refs/heads/main', 'refs/heads/old'), 'main')).toBeNull()
  expect(pickBase([], null)).toBeNull()
})

/** A repository that answers what `readSnapshot` asks git. */
function fakeGit(repo: {
  head?: string | null
  branch?: string
  refs?: string
  mergeBase?: string | null
  untracked?: string[]
  diff?: string
  isCut?: boolean
  subjects?: string[]
}) {
  const calls: { args: string[]; index: string | undefined; stdin: string | undefined }[] = []
  const removed: string[] = []
  const copied: [string, string][] = []
  const ok = (stdout: string) => ({
    exitCode: 0,
    stdout,
    stderr: '',
    isStdoutTruncated: false,
    isStderrTruncated: false,
  })
  const fail = (stderr: string) => ({ ...ok(''), exitCode: 128, stderr })
  const answer = (args: readonly string[]) => {
    const has = (word: string) => args.includes(word)

    if (has('rev-parse') && has('HEAD')) return repo.head === null ? fail('') : ok('headoid\n')
    if (has('rev-parse') && has('--git-path')) return ok('.git/index\n')
    if (has('symbolic-ref')) return ok(`${repo.branch ?? 'feat'}\n`)
    if (has('for-each-ref')) return ok(repo.refs ?? '')
    if (has('merge-base')) return repo.mergeBase === null ? fail('') : ok('baseoid\n')
    if (has('hash-object')) return ok('emptytree\n')
    if (has('ls-files')) return ok((repo.untracked ?? []).map(path => `${path}\0`).join(''))
    if (has('add')) return ok('')
    if (has('log')) return ok((repo.subjects ?? []).map(line => `${line}\n`).join(''))
    if (has('diff')) return { ...ok(repo.diff ?? ''), isStdoutTruncated: repo.isCut ?? false }

    return fail(`unexpected: ${args.join(' ')}`)
  }

  return {
    calls,
    copied,
    removed,
    io: {
      run: async (
        argv: readonly string[],
        init?: { env?: Record<string, string>; stdin?: string },
      ) => {
        calls.push({ args: [...argv], index: init?.env?.GIT_INDEX_FILE, stdin: init?.stdin })

        return answer(argv)
      },
      copy: async (from: string, to: string) => void copied.push([from, to]),
      remove: async (path: string) => void removed.push(path),
      temp: async () => '/data/index-1',
    },
    diffed: () => calls.find(call => call.args.includes('diff')),
  }
}

const DIFF = `diff --git a/a.ts b/a.ts
index 1111111..2222222 100644
--- a/a.ts
+++ b/a.ts
@@ -1 +1,2 @@
-x
+y
+z
`
const ORIGIN = 'refs/remotes/origin/HEAD\0refs/remotes/origin/dev\n'

test('a snapshot holds everything since the branch left the default branch', async () => {
  const git = fakeGit({ refs: ORIGIN, diff: DIFF, subjects: ['Add z', 'Swap x'] })
  const read = await readSnapshot(git.io, '/w/app')

  expect(read).toMatchObject({
    ok: true,
    snapshot: {
      root: '/w/app',
      name: 'app',
      base: 'dev',
      added: 2,
      removed: 1,
      subjects: ['Add z', 'Swap x'],
      notes: [],
    },
  })
  expect(git.diffed()?.args.at(-1)).toBe('baseoid')
  // The person's own index is read as it is.
  expect(git.diffed()?.index).toBeUndefined()
  expect(git.copied).toEqual([])
})

test("untracked files are read through a copy of the index, never the person's own", async () => {
  const git = fakeGit({ refs: ORIGIN, diff: DIFF, untracked: ['new file.ts', 'nested-repo/'] })

  await readSnapshot(git.io, '/w/app')

  const add = git.calls.find(call => call.args.includes('add'))

  expect(git.copied).toEqual([['/w/app/.git/index', '/data/index-1']])
  expect(add?.index).toBe('/data/index-1')
  // A repository inside this one is not a file of it.
  expect(add?.stdin).toBe('new file.ts\0')
  expect(git.diffed()?.index).toBe('/data/index-1')
  expect(git.removed).toEqual(['/data/index-1'])
})

test('a flood of untracked files is cut, and says so', async () => {
  const untracked = Array.from({ length: MAX_UNTRACKED + 3 }, (_, i) => `f${i}.ts`)
  const git = fakeGit({ refs: ORIGIN, diff: DIFF, untracked })
  const read = await readSnapshot(git.io, '/w/app')
  const add = git.calls.find(call => call.args.includes('add'))

  expect(add?.stdin?.split('\0').filter(Boolean)).toHaveLength(MAX_UNTRACKED)
  expect(read.ok && read.snapshot.notes).toEqual([
    `Left out 3 untracked files past the first ${MAX_UNTRACKED}.`,
  ])
})

test('a repository with no commits is compared with nothing', async () => {
  const git = fakeGit({ head: null, untracked: ['a.ts'], diff: DIFF })
  const read = await readSnapshot(git.io, '/w/app')

  expect(git.diffed()?.args.at(-1)).toBe('emptytree')
  expect(read.ok && read.snapshot.base).toBe('the start')
  expect(git.calls.some(call => call.args.includes('log'))).toBe(false)
})

test('with no base, the changes since the last commit are read', async () => {
  const git = fakeGit({ branch: 'main', refs: 'refs/heads/main\0\n', diff: DIFF })
  const read = await readSnapshot(git.io, '/w/app')

  expect(git.diffed()?.args.at(-1)).toBe('headoid')
  expect(read.ok && read.snapshot.base).toBe('the last commit')
})

test('a branch that shares no history with the base is read from its last commit', async () => {
  const git = fakeGit({ refs: ORIGIN, mergeBase: null, diff: DIFF })
  const read = await readSnapshot(git.io, '/w/app')

  expect(git.diffed()?.args.at(-1)).toBe('headoid')
  expect(read.ok && read.snapshot.base).toBe('the last commit')
})

test('a diff too big for one read keeps its whole files and says so', async () => {
  const cut = DIFF + DIFF.replaceAll('a.ts', 'b.ts').slice(0, -5)
  const git = fakeGit({ refs: ORIGIN, diff: cut, isCut: true })
  const read = await readSnapshot(git.io, '/w/app')

  expect(read.ok && read.snapshot.files.map(file => file.path)).toEqual(['a.ts'])
  expect(read.ok && read.snapshot.notes).toEqual([
    'This change is larger than 4 MB. Only its first file is here.',
  ])
})

test('the hash follows the changes', async () => {
  const hash = async (diff: string) => {
    const read = await readSnapshot(fakeGit({ refs: ORIGIN, diff }).io, '/w/app')

    return read.ok ? read.snapshot.hash : ''
  }

  expect(await hash(DIFF)).toBe(await hash(DIFF))
  expect(await hash(DIFF)).not.toBe(await hash(DIFF.replace('+z', '+w')))
})

test("git's own words come back when it can't read the changes", async () => {
  const git = fakeGit({ refs: ORIGIN })
  const run = git.io.run
  git.io.run = async (argv, init) =>
    argv.includes('diff')
      ? { ...(await run(argv, init)), exitCode: 128, stderr: 'fatal: bad object baseoid\n' }
      : run(argv, init)

  expect(await readSnapshot(git.io, '/w/app')).toEqual({
    ok: false,
    message: 'bad object baseoid',
  })
})
