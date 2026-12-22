// The changes each review was written for. They are too big for $.state, so
// they are held in memory, and in a file for a resumed session.

import type { EngineInterface } from 'claude-code'

import type { Review, Snapshot } from '../types'
import { hashOf } from './hash'
import { dataFolder } from './repos'
import { getReview, putReview } from './state'

/** By root and hash. */
const snapshots = new Map<string, Snapshot>()

/** How long a file of changes is kept after it was written. */
const KEEP_MS = 30 * 86_400_000

/** Lets go of what is in memory, as a session starts. */
export const forgetSnapshots = () => snapshots.clear()

/** The changes a review shows; null when their file is gone. */
export async function snapshotOf($: EngineInterface, review: Review): Promise<Snapshot | null> {
  const key = `${review.root}\n${review.hash}`
  const held = snapshots.get(key)

  if (held) return held
  try {
    const saved = JSON.parse(await $.fs.read(await snapshotPath($, review))) as Snapshot

    if (saved.hash !== review.hash || !Array.isArray(saved.files)) return null
    snapshots.set(key, saved)

    return saved
  } catch {
    return null
  }
}

/** Puts a review on screen with its changes, and saves the changes so a resumed session has them. */
export async function keep($: EngineInterface, review: Review, snapshot: Snapshot): Promise<void> {
  const before = await getReview($, review.root)

  snapshots.set(`${review.root}\n${review.hash}`, snapshot)
  await putReview($, review)
  if (before && before.hash !== review.hash) snapshots.delete(`${before.root}\n${before.hash}`)

  try {
    await $.fs.write(await snapshotPath($, review), JSON.stringify(snapshot))
  } catch {
    // Only a resumed session misses it, and there the pane offers a new guide.
  }
}

/** Named by what it holds, so a fork of the conversation finds it too. */
async function snapshotPath($: EngineInterface, review: Review): Promise<string> {
  return `${await dataFolder($)}/changes-${hashOf(review.root)}-${review.hash}.json`
}

/** Removes the files of changes nothing has written for a month. */
export async function prune($: EngineInterface): Promise<void> {
  const folder = await dataFolder($)
  const now = await $.clock.now()

  for (const { name, kind, mtimeMs } of await $.fs.list(folder)) {
    if (kind !== 'file' || !/^(changes|index)-/.test(name) || now - mtimeMs < KEEP_MS) continue
    await $.fs.remove(`${folder}/${name}`)
  }
}
