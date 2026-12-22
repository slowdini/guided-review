// What the pane's parts draw from.

import type { EngineInterface, RenderInput } from 'claude-code'

import type { PaneState, Review, ReviewComment, Snapshot } from '../types'

/** The pane's id. */
export const PANE = 'guided-review'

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

/**
 * Puts the terminal's keyboard on a control. It has to be said after every
 * press that redraws the buttons: the keyboard goes back to the prompt when
 * the control pressed is gone, and to a neighbor when others come before it.
 */
export async function handOn($: EngineInterface, ctx: Pick<Ctx, 'e'>, key: string): Promise<void> {
  if (!isTerminal(ctx)) return
  // Refused when the person has moved on, and then it is theirs.
  await $.ui.focus({ requestId: PANE, key }).catch(() => undefined)
}
