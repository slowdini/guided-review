// The one file that touches the mod's $.state: the engine reads each atom's
// plugin and key from this file's own consts, so the rest go through here.
//
// The review, its comments and what the guide is written from are kept with
// the conversation (`lasts`), so resuming a session brings the review back.

import type { EngineInterface } from 'claude-code'
import { atom, read, update } from 'claude-code'

import type { Offer, PaneState, Review, ReviewComment, Ticket } from '../types'
import { fitTickets } from './tickets'

const FRESH_PANE: PaneState = {
  isListOpen: false,
  folds: {},
  parts: {},
  picked: {},
  missed: null,
  commentOn: null,
}

// Change a shape tag when its value's fields change: a hot reload keeps what
// the earlier code stored, and the tag makes new code read it as the default.
const reviews = atom(
  { plugin: 'guided-review', key: 'reviews' } as const,
  {},
  { shape: 'reviews-1' },
)
const comments = atom(
  { plugin: 'guided-review', key: 'comments' } as const,
  {},
  { shape: 'comments-1' },
)
const active = atom({ plugin: 'guided-review', key: 'active' } as const, '')
const offers = atom({ plugin: 'guided-review', key: 'offers' } as const, [], { shape: 'offers-1' })
const settled = atom({ plugin: 'guided-review', key: 'settled' } as const, [])
const pane = atom({ plugin: 'guided-review', key: 'pane' } as const, FRESH_PANE, {
  shape: 'pane-1',
})
const drafts = atom({ plugin: 'guided-review', key: 'drafts' } as const, {})
const resets = atom({ plugin: 'guided-review', key: 'resets' } as const, {})
const prompts = atom({ plugin: 'guided-review', key: 'prompts' } as const, [])
const tickets = atom({ plugin: 'guided-review', key: 'tickets' } as const, [], {
  shape: 'tickets-1',
})
const isOpen = atom({ plugin: 'guided-review', key: 'isOpen' } as const, false)

export function getReviews($: EngineInterface) {
  return read($, reviews)
}

export async function getReview($: EngineInterface, root: string): Promise<Review | null> {
  return (await read($, reviews))[root] ?? null
}

export function putReview($: EngineInterface, review: Review) {
  return update($, reviews, all => ({ ...all, [review.root]: review }), { lasts: 'transcript' })
}

/** Changes one review where it is; a repository with none is left without. */
export function changeReview(
  $: EngineInterface,
  root: string,
  change: (review: Review) => Partial<Review>,
) {
  return update(
    $,
    reviews,
    all => {
      const review = all[root]

      return review ? { ...all, [root]: { ...review, ...change(review) } } : all
    },
    { lasts: 'transcript' },
  )
}

export async function getComments($: EngineInterface, root: string): Promise<ReviewComment[]> {
  return (await read($, comments))[root] ?? []
}

export function changeComments(
  $: EngineInterface,
  root: string,
  change: (list: ReviewComment[]) => ReviewComment[],
) {
  return update($, comments, all => ({ ...all, [root]: change(all[root] ?? []) }), {
    lasts: 'transcript',
  })
}

/** The root of the repository the pane shows; empty before the first review. */
export function getActive($: EngineInterface) {
  return read($, active)
}

export function setActive($: EngineInterface, root: string) {
  return update($, active, () => root, { lasts: 'transcript' })
}

/** What the row above the prompt offers to review: the repositories Claude's last turn changed. */
export function getOffers($: EngineInterface) {
  return read($, offers)
}

export function setOffers($: EngineInterface, list: Offer[]) {
  return update($, offers, () => list)
}

/** Hashes of the changes the person turned down, so they aren't offered twice. */
export function getSettled($: EngineInterface) {
  return read($, settled)
}

export function settle($: EngineInterface, hashes: readonly string[]) {
  return update($, settled, all => [...new Set([...all, ...hashes])].slice(-50))
}

export function getPane($: EngineInterface) {
  return read($, pane)
}

export function changePane($: EngineInterface, change: (now: PaneState) => Partial<PaneState>) {
  return update($, pane, now => ({ ...now, ...change(now) }))
}

/** Back to nothing opened or picked by hand, for a new guide. */
export function resetPane($: EngineInterface) {
  return update($, pane, () => FRESH_PANE)
}

// The fields' text as typed, beside `drafts`: the pane is drawn from this
// copy, which subscribes the drawing to nothing, because a redraw on every
// keystroke hands desktop a new value and it re-seats the field, flashing
// its focus ring.
const typed = new Map<string, string>()

/** Fills the typed copy from `drafts`, which outlives a reload of this code. */
export async function loadDrafts($: EngineInterface) {
  const all = await read($, drafts)

  typed.clear()
  for (const [field, text] of Object.entries(all)) typed.set(field, text)
}

/** What a field holds as typed. Reading it never redraws the pane. */
export function getDraft(field: string): string {
  return typed.get(field) ?? ''
}

export function setDraft($: EngineInterface, field: string, text: string) {
  typed.set(field, text)

  return update($, drafts, all => ({ ...all, [field]: text }))
}

/** How many times each field was filled or emptied by the pane; part of its Input's key. */
export function getResets($: EngineInterface) {
  return read($, resets)
}

/** Puts `text` in a field and draws it afresh: a surface keeps what was typed under the same key. */
export async function replaceDraft($: EngineInterface, field: string, text: string) {
  await setDraft($, field, text)
  await update($, resets, all => ({ ...all, [field]: (all[field] ?? 0) + 1 }))
}

/** The person's own messages this session, oldest first: what the guide takes the why from. */
export function getPrompts($: EngineInterface) {
  return read($, prompts)
}

export function changePrompts($: EngineInterface, change: (all: string[]) => string[]) {
  return update($, prompts, change, { lasts: 'transcript' })
}

/** The tickets those messages name. */
export function getTickets($: EngineInterface) {
  return read($, tickets)
}

export function changeTickets($: EngineInterface, change: (all: Ticket[]) => Ticket[]) {
  return update($, tickets, all => fitTickets(change(all)), { lasts: 'transcript' })
}

export function getIsOpen($: EngineInterface) {
  return read($, isOpen)
}

export function setIsOpen($: EngineInterface, value: boolean) {
  return update($, isOpen, () => value)
}
