// Watches which repositories Claude's turns change, for the offer above the
// prompt. Nothing here asks a model anything.

import type { EngineInterface } from 'claude-code'

import type { Offer, Snapshot } from '../types'
import { readRepo, topLevel, workspaceRepos } from './repos'
import { getActive, getIsOpen, getReviews, getSettled, setOffers } from './state'

/** Tools that change files, by the field that names the file. */
const EDITORS: Record<string, string> = {
  Edit: 'file_path',
  Write: 'file_path',
  NotebookEdit: 'notebook_path',
}

let settings = { isOffered: true, minLines: 20 }

/** Each repository's changes as this turn began: their hash, by root. */
let before: Promise<Map<string, string>> = Promise.resolve(new Map())

/** Repositories Claude edited a file in this turn. */
let edited = new Set<string>()

export function configureOffer(options: { offer?: unknown; offerMinLines?: unknown }): void {
  const lines = Number(options.offerMinLines ?? 20)

  settings = {
    isOffered: options.offer !== false,
    minLines: Number.isFinite(lines) ? Math.max(1, lines) : 20,
  }
}

async function readAll($: EngineInterface, roots: Iterable<string>): Promise<Snapshot[]> {
  const read = await Promise.all([...roots].map(root => readRepo($, root)))

  return read.flatMap(result => (result.ok ? [result.snapshot] : []))
}

/** Notes how the code stands as a turn begins. Never waited for: the turn goes on. */
export function noteTurnStart($: EngineInterface): void {
  edited = new Set()
  if (!settings.isOffered) return

  before = workspaceRepos($)
    .then(roots => readAll($, roots))
    .then(all => new Map(all.map(snapshot => [snapshot.root, snapshot.hash])))
    .catch(() => new Map())
}

/** Whether a tool changes files. */
export const isEditor = (tool: unknown) => String(tool) in EDITORS

/** Notes the repository of a file Claude edited, as it may be outside the workspace. */
export async function noteEdit($: EngineInterface, call: { tool: unknown }): Promise<void> {
  const field = EDITORS[String(call.tool)]
  const path = field ? (call as Record<string, unknown>)[field] : undefined

  if (typeof path !== 'string') return

  const root = await topLevel($, path.slice(0, path.lastIndexOf('/')) || '/')

  if (root) edited.add(root)
}

/** The lines a person would read: generated files don't make a change worth a guide. */
function linesToRead(snapshot: Snapshot): number {
  return snapshot.files
    .filter(file => file.hidden === null)
    .reduce((sum, file) => sum + file.added + file.removed, 0)
}

/** Offers a review of what the turn that just ended changed, unless it was offered before. */
export async function offerChanges($: EngineInterface): Promise<void> {
  if (!settings.isOffered) return

  const was = await before
  const [own, roots, settled, reviews, shown] = await Promise.all([
    $.session.root().then(root => topLevel($, root)),
    workspaceRepos($),
    getSettled($),
    getReviews($),
    getIsOpen($).then(isOpen => (isOpen ? getActive($) : null)),
  ])
  const now = await readAll($, new Set([...roots, ...edited]))
  const offers = now
    .filter(
      snapshot =>
        (edited.has(snapshot.root) || was.get(snapshot.root) !== snapshot.hash) &&
        linesToRead(snapshot) >= settings.minLines &&
        !settled.includes(snapshot.hash) &&
        // The open pane says it itself, with a button of its own.
        !(snapshot.root === shown && reviews[shown]) &&
        reviews[snapshot.root]?.hash !== snapshot.hash,
    )
    .map(
      ({ root, name, files, added, removed, hash }): Offer => ({
        ...{ root, name, isOwn: root === own, files: files.length, added, removed, hash },
      }),
    )
    .sort((a, b) => b.added + b.removed - (a.added + a.removed))

  await setOffers($, offers)
}
