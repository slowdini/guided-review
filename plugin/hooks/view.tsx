// The pane: the change's title and size, how far the review is, and one
// section of the guide at a time. Beside the conversation it is one column.
// With the whole window, the header and the list of sections stand on the
// left. On the terminal the header and the buttons stay put and the section
// scrolls between them.
//
// Every color is a theme key, so the pane follows the person's Claude theme.

import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import type { Review } from '../types'
import type { Ctx } from './ctx'
import { handOn, isTerminal } from './ctx'
import { progress, rule } from './progress'
import { guideModel, listOf, openReview, pickRepo, setFullWindow, writeGuide } from './review'
import { snapshotOf } from './saved'
import { getActive, getComments, getPane, getResets, getReviews } from './state'
import { body, homeKey, terminalFoot } from './steps'
import { basename, plural } from './text'

type PaneInput = RenderInput<'Pane'>

/** From this many cells across, the whole window has room for a second column. */
const TWO_COLUMNS = 90

/** Cells the left column takes. */
const LEFT_CELLS = 38

/** The pane. The app draws the whole window's content right up to its edge, so there it brings its own room. */
export async function renderPane($: EngineInterface, e: PaneInput): Promise<RenderElement> {
  const { Box } = $.ui.resolve(e)
  const drawn = await drawPane($, e)

  if (e.surface === 'terminal' || e.props.placement !== 'full') return drawn

  return (
    <Box flexDirection="column" paddingX={2} paddingY={1}>
      {drawn}
    </Box>
  )
}

async function drawPane($: EngineInterface, e: PaneInput): Promise<RenderElement> {
  const [root, reviews, pane, resets] = await Promise.all([
    getActive($),
    getReviews($),
    getPane($),
    getResets($),
  ])
  const review = reviews[root]

  if (!review) return emptyPane($, e)

  const snapshot = await snapshotOf($, review)
  const comments = await getComments($, root)

  if (e.props.placement === 'widget') return glance($, e, review, comments.length)
  if (!snapshot) return lostPane($, e, review)

  const ctx: Ctx = { e, review, snapshot, comments, pane, resets }
  const all = Object.values(reviews).sort((a, b) => a.name.localeCompare(b.name))

  if (isTerminal(ctx)) return terminalPane($, ctx, all)
  if (e.props.placement === 'full' && e.props.bodyColumns >= TWO_COLUMNS) {
    return widePane($, ctx, all)
  }

  const { Box } = $.ui.resolve(e)

  return (
    <Box flexDirection="column" gap={1}>
      {header($, ctx, all)}
      {notices($, ctx)}
      {review.guide && progress($, ctx, true)}
      {rule($, ctx)}
      {body($, ctx)}
    </Box>
  )
}

function widePane($: EngineInterface, ctx: Ctx, all: readonly Review[]): RenderElement {
  const { Box } = $.ui.resolve(ctx.e)

  return (
    <Box gap={4}>
      <Box width={LEFT_CELLS} flexShrink={0} flexDirection="column" gap={1}>
        {header($, ctx, all)}
        {ctx.review.guide && progress($, ctx, false)}
      </Box>
      <Box flexDirection="column" gap={1} flexGrow={1} flexShrink={1}>
        {notices($, ctx)}
        {body($, ctx)}
      </Box>
    </Box>
  )
}

function terminalPane($: EngineInterface, ctx: Ctx, all: readonly Review[]): RenderElement {
  const { Box } = $.ui.resolve(ctx.e)

  return (
    <Box flexDirection="column">
      {header($, ctx, all)}
      {notices($, ctx)}
      {ctx.review.guide && progress($, ctx, true)}
      {rule($, ctx)}
      <Box key="reading" overflowY="scroll" flexDirection="column" paddingRight={3}>
        {body($, ctx)}
      </Box>
      {rule($, ctx)}
      {terminalFoot($, ctx)}
    </Box>
  )
}

// ---- the header ---------------------------------------------------------------

function header($: EngineInterface, ctx: Ctx, all: readonly Review[]): RenderElement {
  const { Box, Button, Select, Text } = $.ui.resolve(ctx.e)
  const { review } = ctx
  const isFull = ctx.e.props.placement === 'full'
  // With several, the picker names it.
  const place = all.length > 1 ? '' : ` in ${review.name}`

  return (
    <Box flexDirection="column">
      <Box justifyContent="space-between" gap="md">
        <Text weight="semibold">{review.guide?.title ?? 'Guided review'}</Text>
        {!isTerminal(ctx) && (
          <Box flexShrink={0}>
            <Button
              key="size"
              plain
              dimColor
              label={isFull ? 'Back to side panel' : 'Full window'}
              onPress={() => setFullWindow($, !isFull)}
            />
          </Box>
        )}
      </Box>
      <Text dimColor size="footnote">
        {plural(review.files, 'file')} changed{place} since {review.base}{' '}
        <Text color="success">+{review.added}</Text> <Text color="error">−{review.removed}</Text>
      </Text>
      {all.length > 1 && (
        <Select
          key="repo"
          label="Repository"
          value={review.root}
          options={all.map(one => ({ value: one.root, label: one.name }))}
          onSelect={root => void pickRepo($, root)}
        />
      )}
    </Box>
  )
}

// ---- what stands between the person and the guide -------------------------------

function notices($: EngineInterface, ctx: Ctx): RenderElement | null {
  const { Box, Text } = $.ui.resolve(ctx.e)
  const { review } = ctx
  const { guide } = review

  if (review.status === 'writing') {
    return (
      <Box flexDirection="column">
        <Text>
          <Text color="suggestion">⋯</Text> {guideModel()} is grouping{' '}
          {plural(review.files, 'file')} into sections
        </Text>
        <Text dimColor size="footnote">
          {guide
            ? 'This usually takes under half a minute. The guide below stays until the new one is ready.'
            : 'This usually takes under half a minute. The files are below if you want to start now.'}
        </Text>
      </Box>
    )
  }
  if (review.status === 'failed') {
    return noticeCard($, ctx, {
      color: 'error',
      lead: `✗ The guide wasn't ${guide ? 'updated' : 'written'}: ${sentence(review.problem ?? '')}`,
      text: guide ? 'The one below is from before.' : 'You can still review the files one by one.',
      button: { key: 'guide:retry', label: 'Try again' },
    })
  }
  if (review.status === 'new') {
    return noticeCard($, ctx, {
      color: 'promptBorder',
      lead: 'No guide yet.',
      text: `${guideModel()} can group these files into sections and explain each one.`,
      button: { key: 'guide:write', label: 'Write the guide' },
    })
  }
  if (review.changed.length > 0) {
    return noticeCard($, ctx, {
      color: 'warning',
      lead: 'The code changed after this guide was written.',
      text: `You're reading the earlier version of ${listOf(review.changed.map(basename))}.`,
      button: { key: 'guide:update', label: 'Update guide' },
    })
  }

  return null
}

/** A sentence, whoever wrote it. */
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)

function noticeCard(
  $: EngineInterface,
  ctx: Ctx,
  card: {
    color: string
    lead: string
    text: string
    button: { key: string; label: string }
  },
): RenderElement {
  const { Box, Button, Text } = $.ui.resolve(ctx.e)
  const { root } = ctx.review

  return (
    <Box
      borderStyle="round"
      borderColor={card.color}
      paddingX={1}
      gap="md"
      justifyContent="space-between"
      alignItems="center"
    >
      <Box flexShrink={1}>
        <Text>
          <Text {...(card.color === 'promptBorder' ? {} : { color: card.color })}>{card.lead}</Text>{' '}
          {card.text}
        </Text>
      </Box>
      <Box flexShrink={0}>
        <Button
          key={card.button.key}
          variant="primary"
          label={card.button.label}
          // Not waited for: the button would show as pressed until the guide is written.
          onPress={async () => {
            $.clock.after(0, () => void writeGuide($, root))
            await handOn($, ctx, ctx.review.guide ? homeKey(ctx, ctx.review.step) : 'comment:open')
          }}
        />
      </Box>
    </Box>
  )
}

// ---- when there is no review to draw ------------------------------------------------------------

/** The small form of a minimized pane: clicks may not reach it, so it has no controls. */
function glance($: EngineInterface, e: PaneInput, review: Review, unsent: number): RenderElement {
  const { Box, Text } = $.ui.resolve(e)
  const total = review.guide?.sections.length ?? 0
  const reviewed = review.done.filter(Boolean).length
  const files = `${plural(review.files, 'file')} changed`
  const comments =
    unsent > 0
      ? `${plural(unsent, 'comment')} not sent`
      : review.sent > 0
        ? `✓ Sent ${plural(review.sent, 'comment')}`
        : 'No comments'

  if (review.status === 'writing') return twoLines($, e, 'Writing the guide', files)
  if (!review.guide) {
    return twoLines(
      $,
      e,
      review.status === 'failed' ? "The guide wasn't written" : files,
      review.name,
    )
  }
  if (reviewed === total) {
    return (
      <Box flexDirection="column">
        <Text color="success">✓ All {plural(total, 'section')} reviewed</Text>
        <Text dimColor size="footnote">
          {comments}
        </Text>
      </Box>
    )
  }

  return twoLines(
    $,
    e,
    review.step < total
      ? `Section ${review.step + 1} of ${total}`
      : `${reviewed} of ${total} reviewed`,
    comments,
  )
}

function twoLines($: EngineInterface, e: PaneInput, first: string, second: string): RenderElement {
  const { Box, Text } = $.ui.resolve(e)

  return (
    <Box flexDirection="column">
      <Text>{first}</Text>
      <Text dimColor size="footnote">
        {second}
      </Text>
    </Box>
  )
}

/** Open with nothing to show: just opened, or left open from an earlier session. */
function emptyPane($: EngineInterface, e: PaneInput): RenderElement {
  const { Box, Button, Text } = $.ui.resolve(e)

  return (
    <Box flexDirection="column" gap={1}>
      <Text dimColor>Reading the changes. If nothing shows, there may be none to review.</Text>
      <Box>
        <Button
          key="review:start"
          label="Review the current changes"
          onPress={async () => $.ui.toast(await openReview($))}
        />
      </Box>
    </Box>
  )
}

/** The review is known but the changes it was written for are gone from disk. */
function lostPane($: EngineInterface, e: PaneInput, review: Review): RenderElement {
  const { Box, Button, Text } = $.ui.resolve(e)

  return (
    <Box flexDirection="column" gap={1}>
      <Text>The changes this guide was written for are no longer saved.</Text>
      <Box>
        <Button
          key="guide:update"
          variant="primary"
          label="Write a new guide"
          onPress={() => void $.clock.after(0, () => void writeGuide($, review.root))}
        />
      </Box>
    </Box>
  )
}

/** What the pane shows when drawing it failed. */
export function renderFailure($: EngineInterface, e: PaneInput): RenderElement {
  const { Text } = $.ui.resolve(e)

  return (
    <Text color="error">The review couldn't be drawn. Close the pane and run /guided-review.</Text>
  )
}
