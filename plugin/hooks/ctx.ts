// What the pane's parts draw from.

import type { RenderInput } from 'claude-code'

import type { PaneState, Review, ReviewComment, Snapshot } from '../types'

export type Ctx = {
  e: RenderInput<'Pane'>
  review: Review
  snapshot: Snapshot
  comments: ReviewComment[]
  pane: PaneState
  /** How many times each comment field was filled or emptied by the pane. */
  resets: Record<string, number>
}

/** A rule, a bar: a line this thin where the surface can draw one, and one row on the terminal. */
export const HAIRLINE = 0.06
export const BAR = 0.3

export const isTerminal = (ctx: Pick<Ctx, 'e'>) => ctx.e.surface === 'terminal'
