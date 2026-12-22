// What the comment controls do: attach lines, add, edit, delete and send.

import type { EngineInterface } from 'claude-code'

import type { ReviewComment, ReviewHunk } from '../types'
import { commentsMessage, findLines } from './comments'
import { checkFresh } from './review'
import {
  changeComments,
  changePane,
  changeReview,
  getComments,
  getDraft,
  getPane,
  getReview,
  replaceDraft,
} from './state'

/** The key a file's typed comment is kept under. */
export const fieldOf = (root: string, path: string) => `${root}:${path}`

/** Makes the next comment on a file about the lines selected in its diff. */
export async function useSelection(
  $: EngineInterface,
  path: string,
  hunks: readonly ReviewHunk[],
): Promise<void> {
  const selection = await $.ui.selection()
  const lines = selection ? findLines(hunks, selection.text) : null

  await changePane($, now => ({
    missed: lines ? null : path,
    picked: lines ? { ...now.picked, [path]: lines } : now.picked,
  }))
}

/** Makes the next comment on a file about all of it. */
export function useWholeFile($: EngineInterface, path: string) {
  return changePane($, ({ picked: { [path]: _, ...picked } }) => ({ picked, missed: null }))
}

export async function addComment(
  $: EngineInterface,
  root: string,
  path: string,
  text: string,
): Promise<void> {
  if (!text.trim()) return

  const { picked } = await getPane($)
  const comment: ReviewComment = {
    id: `${await $.clock.now()}-${(await getComments($, root)).length}`,
    path,
    lines: picked[path] ?? null,
    text: text.trim(),
    isOld: false,
  }

  await changeComments($, root, list => [...list, comment])
  await changeReview($, root, () => ({ sent: 0 }))
  await useWholeFile($, path)
  await changePane($, () => ({ commentOn: null }))
  await replaceDraft($, fieldOf(root, path), '')
}

export function dropComment($: EngineInterface, root: string, id: string) {
  return changeComments($, root, list => list.filter(comment => comment.id !== id))
}

/** Puts a comment back in its file's field, ahead of anything being typed there. */
export async function editComment(
  $: EngineInterface,
  root: string,
  comment: ReviewComment,
): Promise<void> {
  const field = fieldOf(root, comment.path)
  const { lines, path } = comment

  await dropComment($, root, comment.id)
  // The terminal keeps the field closed until it is asked for.
  await changePane($, () => ({ commentOn: path }))
  if (lines) await changePane($, now => ({ picked: { ...now.picked, [path]: lines } }))
  else await useWholeFile($, path)
  await replaceDraft($, field, [comment.text, getDraft(field)].filter(Boolean).join('\n\n'))
}

/** Repositories whose comments are on their way: a second press would send them again. */
const sending = new Set<string>()

/** Sends every comment of a review to Claude as one message. */
export async function sendComments($: EngineInterface, root: string): Promise<void> {
  if (sending.has(root)) return
  sending.add(root)
  try {
    await submitComments($, root)
  } finally {
    sending.delete(root)
  }
}

async function submitComments($: EngineInterface, root: string): Promise<void> {
  await checkFresh($, root)

  const [review, comments] = await Promise.all([getReview($, root), getComments($, root)])

  if (!review || comments.length === 0) return

  const isStale = review.changed.length > 0 || comments.some(comment => comment.isOld)
  const sent = await $.prompt.submit({
    text: commentsMessage(comments, { name: review.name, base: review.base, isStale }),
    // The person pressed the button, so the turn this starts is theirs.
    consent: 'Pressed Send to Claude in the guided review',
  })

  if (sent.drop !== undefined) {
    $.ui.toast(`Your comments weren't sent: ${sent.drop}`)

    return
  }

  const ids = new Set(comments.map(comment => comment.id))

  await changeComments($, root, list => list.filter(comment => !ids.has(comment.id)))
  await changeReview($, root, () => ({ sent: comments.length }))
}
