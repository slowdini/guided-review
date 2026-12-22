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

/** How long the terminal takes to draw what a press changed. */
const REDRAW_MS = 80

/**
 * Puts the terminal's keyboard on a control after a press redrew the pane. It
 * asks twice. At once, or a press whose own control goes away hands the
 * keyboard back to the prompt. And after the redraw, because the terminal
 * counts controls: when some before it came or went, a neighbor has it now.
 */
export async function handOn($: EngineInterface, ctx: Pick<Ctx, 'e'>, key: string): Promise<void> {
  if (!isTerminal(ctx)) return
  $.clock.after(REDRAW_MS, () => void focus($, key))
  await focus($, key)
}

/** Refused when the person has moved on, and then the keyboard is theirs. */
async function focus($: EngineInterface, key: string): Promise<void> {
  await $.ui.focus({ requestId: PANE, key }).catch(() => undefined)
}
