// What the pane's and the row's controls do: open a review, have the guide
// written, step through it, and keep it with the conversation.

import type { EngineInterface, ModelCompleteResult, ModelEffort, RenderSurface } from 'claude-code'

import type { Review, Snapshot, Ticket } from '../types'
import { reanchor } from './comments'
import { PANE } from './ctx'
import {
  buildPrompt,
  carryMarks,
  changedFiles,
  modelName,
  readGuide,
  SCHEMA,
  SYSTEM,
} from './guide'
import { hashOf } from './hash'
import { dataFolder, readRepo, topLevel, workspaceRepos } from './repos'
import {
  changeComments,
  changePane,
  changeReview,
  changeTickets,
  getActive,
  getOffers,
  getPrompts,
  getReview,
  getReviews,
  getTickets,
  putReview,
  resetPane,
  setActive,
  setIsOpen,
  setOffers,
} from './state'
import { basename } from './text'
import { githubIssue, TICKET_CHARS, unreadNote } from './tickets'

const TITLE = 'Guided review'

const MODEL_TIMEOUT_MS = 120_000
const EFFORTS: readonly ModelEffort[] = ['low', 'medium', 'high', 'xhigh', 'max']
const DEFAULT_MODEL = 'claude-haiku-5-5'

let settings: { model: string; effort: ModelEffort } = { model: DEFAULT_MODEL, effort: 'medium' }

/** Each review's changes, by root and hash. They are too big for $.state, so a file holds them too. */
const snapshots = new Map<string, Snapshot>()

/** How long a file of changes is kept after it was written. */
const KEEP_MS = 30 * 86_400_000

/** How long the row above the prompt takes to go once it has nothing to say. */
const ROW_GONE_MS = 100

/** How long after an edit the code is compared with the review: edits come in bursts. */
const SETTLE_MS = 1000

/** The latest guide asked for in each repository, so an earlier one's answer is dropped. */
const asked = new Map<string, number>()

export function configureGuide(options: { guideModel?: unknown; guideEffort?: unknown }): void {
  const model = typeof options.guideModel === 'string' ? options.guideModel.trim() : ''

  settings = {
    model: model || DEFAULT_MODEL,
    effort: EFFORTS.find(effort => effort === options.guideEffort) ?? 'medium',
  }
}

/** The guide's model as the pane names it. */
export const guideModel = () => modelName(settings.model)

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

// ---- opening ----------------------------------------------------------------

/** Opens the pane, or brings it forward: opening an open one leaves it behind another tab. */
export async function raisePane($: EngineInterface): Promise<void> {
  const panes = await $.ui.panes()

  if (panes.some(pane => pane.id === PANE)) await $.ui.close({ id: PANE })
  await setIsOpen($, true)
  await $.ui.open({ id: PANE, title: TITLE, focus: true })
}

/**
 * Asks for the terminal's keyboard once more after the row above the prompt
 * opened the pane. The button pressed there still held it, and a pane is
 * refused the keyboard until the row has gone.
 */
export function takeKeyboard($: EngineInterface, surface: RenderSurface): void {
  if (surface !== 'terminal') return
  $.clock.after(ROW_GONE_MS, () => void $.ui.open({ id: PANE, title: TITLE, focus: true }))
}

/** Gives the pane the whole window, or puts it back beside the conversation. */
export async function setFullWindow($: EngineInterface, isFull: boolean): Promise<void> {
  // Asked twice in a row for the full window, the app ignores the second: a
  // plain open in between makes it a new request.
  await $.ui.open({ id: PANE, title: TITLE })
  if (isFull) await $.ui.open({ id: PANE, title: TITLE, placement: 'full' })
}

/** Opens the review the row above the prompt offers, and starts the guide for the largest change. */
export async function startOffered($: EngineInterface): Promise<void> {
  const [first, ...rest] = await getOffers($)

  if (!first) return
  await setActive($, first.root)
  await setOffers($, [])
  await raisePane($)
  $.clock.after(0, () => {
    void (async () => {
      for (const offer of rest) await showChanges($, offer.root)
      await writeGuide($, first.root)
    })()
  })
}

/** Opens the review of what is there now, for the command; what it answers with. */
export async function openReview($: EngineInterface): Promise<string> {
  if ((await getOffers($)).length > 0) {
    await startOffered($)

    return 'Opened the guided review.'
  }

  const root = await $.session.root()
  const own = await topLevel($, root)
  const active = await getActive($)
  const roots = new Set([...(await workspaceRepos($)), ...(active ? [active] : [])])

  if (roots.size === 0) return `Nothing to review: ${basename(root)} isn't a git repository.`

  const read = await Promise.all(
    [...roots].map(async root => ({ root, result: await readRepo($, root) })),
  )
  const changed = read
    .flatMap(({ result }) =>
      result.ok && result.snapshot.files.length > 0 ? [result.snapshot] : [],
    )
    .sort((a, b) => b.added + b.removed - (a.added + a.removed))
  const chosen = changed.find(snapshot => snapshot.root === active) ?? changed[0]

  if (!chosen) {
    const mine = read.find(one => one.root === own) ?? read[0]

    if (mine && !mine.result.ok) {
      return `Couldn't read the changes in ${basename(mine.root)}: ${mine.result.message}.`
    }
    if (mine?.result.ok && read.length === 1) {
      return `Nothing to review: ${mine.result.snapshot.name} has no changes since ${mine.result.snapshot.base}.`
    }

    return `Nothing to review: no repository in ${basename(root)} has changes.`
  }

  await setActive($, chosen.root)
  await raisePane($)
  $.clock.after(0, () => {
    void (async () => {
      for (const { root } of changed) if (root !== chosen.root) await showChanges($, root)

      const review = await getReview($, chosen.root)

      if (review?.guide) await checkFresh($, chosen.root)
      else await writeGuide($, chosen.root)
    })()
  })

  return 'Opened the guided review.'
}

/** Shows a repository's review in the pane. Its guide is written only when the person asks. */
export async function pickRepo($: EngineInterface, root: string): Promise<void> {
  await showChanges($, root)
  await resetPane($)
  await setActive($, root)
}

/** Has a repository's changes ready to look at, without a guide. */
async function showChanges($: EngineInterface, root: string): Promise<void> {
  const review = await getReview($, root)

  if (review && (review.guide || review.status === 'writing') && (await snapshotOf($, review)))
    return

  const read = await readRepo($, root)

  if (read.ok) await keep($, newReview(read.snapshot), read.snapshot)
}

function newReview(snapshot: Snapshot): Review {
  const { root, name, base, hash, files, added, removed, notes } = snapshot

  return {
    ...{ root, name, base, hash, files: files.length, added, removed },
    ...{
      status: 'new',
      guide: null,
      problem: null,
      notes,
      step: 0,
      done: [],
      changed: [],
      sent: 0,
    },
  }
}

// ---- the guide --------------------------------------------------------------

/**
 * Reads a repository's changes and has the guide for them written. A guide
 * that is already there stays on screen, with the changes it was written for,
 * until the new one takes its place.
 */
export async function writeGuide($: EngineInterface, root: string): Promise<void> {
  const ask = (asked.get(root) ?? 0) + 1
  asked.set(root, ask)

  const isCurrent = () => asked.get(root) === ask
  const read = await readRepo($, root)

  if (!read.ok) return failGuide($, root, `git couldn't read the changes: ${read.message}`)

  const { snapshot } = read

  if (snapshot.files.length === 0) {
    return failGuide($, root, `${snapshot.name} has no changes since ${snapshot.base}.`)
  }

  const old = await getReview($, root)
  const held = old?.guide ? await snapshotOf($, old) : null

  if (old?.guide && held) {
    await changeReview($, root, () => ({ status: 'writing', problem: null }))
  } else {
    await keep($, { ...newReview(snapshot), status: 'writing' }, snapshot)
  }

  const tickets = await readIssues($)
  const { prompt, cut } = buildPrompt(snapshot, await getPrompts($), tickets)
  const reply = await askModel($, prompt)

  if (!isCurrent()) return
  if (!reply.ok) return failGuide($, root, reply.problem)

  const guide = readGuide(reply.text, snapshot)

  if (!guide) return failGuide($, root, `${guideModel()}'s answer wasn't a guide.`)

  const unread = unreadNote(tickets)
  // Read again: the person may have marked sections while the guide was written.
  const now = await getReview($, root)

  // Gone with its conversation, as after /clear.
  if (!now) return

  const done =
    now.guide && held
      ? carryMarks({ guide: now.guide, done: now.done, snapshot: held }, { guide, snapshot })
      : guide.sections.map(() => false)
  const next = done.indexOf(false)

  await changeComments($, root, list => reanchor(list, snapshot.files))
  await resetPane($)
  await keep(
    $,
    {
      ...newReview(snapshot),
      ...{ status: 'ready', guide, done, step: next < 0 ? guide.sections.length : next },
      sent: now.sent,
      notes: [
        ...snapshot.notes,
        ...(cut.length > 0 ? [cutNote(cut)] : []),
        ...(unread ? [unread] : []),
      ],
    },
    snapshot,
  )
  await checkFresh($, root)
}

function cutNote(cut: readonly string[]): string {
  const names = listOf(cut.map(basename))

  return `The guide was written from only the start of ${names}. The whole diff is here.`
}

/** `a`, `a and b`, `a, b and 4 more files`. */
export function listOf(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  if (names.length <= 3) return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more files`
}

async function failGuide($: EngineInterface, root: string, problem: string): Promise<void> {
  await changeReview($, root, () => ({ status: 'failed', problem }))
}

async function askModel(
  $: EngineInterface,
  prompt: string,
): Promise<{ ok: true; text: string } | { ok: false; problem: string }> {
  let result: ModelCompleteResult

  try {
    result = await $.model.complete({
      model: settings.model,
      effort: settings.effort,
      system: SYSTEM,
      prompt,
      schema: SCHEMA,
      maxTokens: 16_000,
      timeoutMs: MODEL_TIMEOUT_MS,
    })
  } catch (error) {
    return { ok: false, problem: error instanceof Error ? error.message : String(error) }
  }
  if (result.isAnswered) return { ok: true, text: result.text }

  switch (result.reason) {
    case 'aborted':
      return { ok: false, problem: `${guideModel()} didn't answer within 2 minutes.` }
    case 'api-error':
      return { ok: false, problem: `${result.error}${result.status ? ` (${result.status})` : ''}` }
    default:
      return { ok: false, problem: `${guideModel()} sent back an empty answer.` }
  }
}

/** Reads the GitHub issues the person linked that nothing has read yet; the tickets as they then stand. */
async function readIssues($: EngineInterface): Promise<Ticket[]> {
  const tickets = await getTickets($)
  const texts = new Map<string, string>()

  await Promise.all(
    tickets.map(async ticket => {
      const issue = ticket.text === null ? githubIssue(ticket) : null

      if (!issue) return
      try {
        const { exitCode, stdout } = await $.process.run(
          ['gh', 'issue', 'view', issue.number, '--repo', issue.repo, '--json', 'title,body'],
          { timeoutMs: 15_000 },
        )

        if (exitCode !== 0) return

        const { title = '', body = '' } = JSON.parse(stdout) as { title?: string; body?: string }

        texts.set(ticket.id, `${title}\n\n${body}`.slice(0, TICKET_CHARS))
      } catch {
        // No gh, or nothing it can read: the pane says the ticket wasn't read.
      }
    }),
  )
  if (texts.size > 0) {
    await changeTickets($, all =>
      all.map(ticket => ({ ...ticket, text: ticket.text ?? texts.get(ticket.id) ?? null })),
    )
  }

  return getTickets($)
}

// ---- falling behind -----------------------------------------------------------

/** Notes which files have changed since the review on screen was read. */
export async function checkFresh($: EngineInterface, root: string): Promise<void> {
  const review = await getReview($, root)
  const held = review ? await snapshotOf($, review) : null

  if (!review || !held) return

  const read = await readRepo($, root)

  if (!read.ok) return

  const changed = changedFiles(held, read.snapshot)

  if (changed.join('\n') === review.changed.join('\n')) return
  await changeReview($, root, now => (now.hash === held.hash ? { changed } : {}))
}

/** Checks every review. */
export async function checkAllFresh($: EngineInterface): Promise<void> {
  await Promise.all(Object.keys(await getReviews($)).map(root => checkFresh($, root)))
}

let edits = 0

/** Checks every review once Claude has stopped editing for a moment. Never waited for. */
export function checkSoon($: EngineInterface): void {
  const edit = ++edits

  $.clock.after(SETTLE_MS, () => {
    if (edit === edits) void checkAllFresh($)
  })
}

// ---- stepping -----------------------------------------------------------------

/** Goes to a section, or past the last one to the finish. */
export async function goTo($: EngineInterface, root: string, step: number): Promise<void> {
  await changePane($, () => ({ isListOpen: false, missed: null, commentOn: null }))
  await changeReview($, root, review => ({
    step: Math.min(Math.max(step, 0), review.guide?.sections.length ?? 0),
  }))
  // The scroll is the pane's, so the next section would open where this one was left.
  await $.ui.scroll({ in: PANE, to: 'start' }).catch(() => undefined)
}

/** Marks a section reviewed, or takes the mark off. */
export function markSection($: EngineInterface, root: string, i: number, isDone?: boolean) {
  return changeReview($, root, review => ({
    done: review.done.map((was, k) => (k === i ? (isDone ?? !was) : was)),
  }))
}

/** Marks the section on screen and goes to the next. */
export async function finishSection($: EngineInterface, review: Review): Promise<void> {
  await markSection($, review.root, review.step, true)
  await goTo($, review.root, review.step + 1)
}

/** From the finish back to the sections: to the first one not reviewed. */
export function backToSections($: EngineInterface, review: Review) {
  return goTo($, review.root, Math.max(review.done.indexOf(false), 0))
}

// ---- keeping --------------------------------------------------------------------

/** Puts a review on screen with its changes, and saves the changes so a resumed session has them. */
async function keep($: EngineInterface, review: Review, snapshot: Snapshot): Promise<void> {
  const before = await getReview($, review.root)

  snapshots.set(`${review.root}\n${review.hash}`, snapshot)
  await putReview($, review)
  if (before && before.hash !== review.hash) snapshots.delete(`${before.root}\n${before.hash}`)

  await $.fs
    .write(await snapshotPath($, review), JSON.stringify(snapshot))
    // Only a resumed session misses it, and there the pane offers a new guide.
    .catch(() => undefined)
}

/** Named by what it holds, so a fork of the conversation finds it too. */
async function snapshotPath($: EngineInterface, review: Review): Promise<string> {
  return `${await dataFolder($)}/changes-${hashOf(review.root)}-${review.hash}.json`
}

/** Picks the reviews up again as a session starts or resumes, or this code reloads. */
export async function restoreReviews($: EngineInterface): Promise<void> {
  snapshots.clear()
  for (const review of Object.values(await getReviews($))) {
    if (review.status !== 'writing') continue
    await failGuide($, review.root, 'Claude Code restarted before it was finished.')
  }
  $.clock.after(0, () => {
    void checkAllFresh($)
    void prune($).catch(() => undefined)
  })
}

/** Removes the files of changes nothing has written for a month. */
async function prune($: EngineInterface): Promise<void> {
  const folder = await dataFolder($)
  const now = await $.clock.now()

  for (const { name, kind, mtimeMs } of await $.fs.list(folder)) {
    if (kind !== 'file' || !/^(changes|index)-/.test(name) || now - mtimeMs < KEEP_MS) continue
    await $.fs.remove(`${folder}/${name}`)
  }
}
