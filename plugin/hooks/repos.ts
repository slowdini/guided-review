// Which repositories Claude may be changing, and the machine's side of
// reading one.

import type { EngineInterface } from 'claude-code'

import type { ReadResult } from './git'
import { git, readSnapshot } from './git'

/** The most repositories read in one workspace. */
const MAX_REPOS = 20

/** How long one git command may take. */
const GIT_TIMEOUT_MS = 30_000

let folder: Promise<string> | null = null
let indexes = 0

/** The plugin's own data folder, kept across updates. */
export function dataFolder($: EngineInterface): Promise<string> {
  folder ??= $.process.hookEnv().then(env => {
    if (!env.CLAUDE_PLUGIN_DATA) throw new Error('the plugin has no data folder')

    return env.CLAUDE_PLUGIN_DATA
  })

  return folder
}

/** Reads everything under review in the repository whose top level is `root`. */
export function readRepo($: EngineInterface, root: string): Promise<ReadResult> {
  return readSnapshot(
    {
      run: (argv, init) => $.process.run(argv, { timeoutMs: GIT_TIMEOUT_MS, ...init }),
      copy: (from, to) => $.fs.copy(from, to),
      remove: path => $.fs.remove(path),
      temp: async () => `${await dataFolder($)}/index-${await $.session.id()}-${++indexes}`,
    },
    root,
  )
}

/** The top level of the repository a folder is in; null when it is in none. */
export async function topLevel($: EngineInterface, dir: string): Promise<string | null> {
  try {
    const found = await git(
      { run: (argv, init) => $.process.run(argv, { timeoutMs: GIT_TIMEOUT_MS, ...init }) },
      dir,
      ['rev-parse', '--show-toplevel'],
    )

    return found.exitCode === 0 ? found.stdout.trim() || null : null
  } catch {
    return null
  }
}

/** The session's repository, and the ones in the folders right inside its folder. */
export async function workspaceRepos($: EngineInterface): Promise<string[]> {
  const root = await $.session.root()
  const [own, entries] = await Promise.all([topLevel($, root), $.fs.list(root).catch(() => [])])
  const children = await Promise.all(
    entries
      .filter(entry => entry.kind === 'dir' && !entry.name.startsWith('.'))
      .map(async entry => {
        const path = `${root}/${entry.name}`

        return (await $.fs.exists(`${path}/.git`).catch(() => false)) ? path : null
      }),
  )
  const found = [own, ...children].filter(path => path !== null)

  return [...new Set(found)].slice(0, MAX_REPOS)
}
