// How far the review is: a bar with a segment for each section, the list of
// them, and where the comments stand.

import type { EngineInterface, RenderElement } from 'claude-code'

import type { GuideSection } from '../types'
import type { Ctx } from './ctx'
import { BAR, HAIRLINE, handOn, isTerminal } from './ctx'
import { goTo, markSection } from './review'
import { filesOf } from './section'
import { changePane } from './state'
import { send } from './steps'
import { plural } from './text'

/** A line across the pane. */
export function rule($: EngineInterface, ctx: Ctx): RenderElement {
  const { Box, Text } = $.ui.resolve(ctx.e)

  return isTerminal(ctx) ? (
    <Text color="promptBorder">{'─'.repeat(ctx.e.props.bodyColumns)}</Text>
  ) : (
    <Box height={HAIRLINE} backgroundColor="promptBorder" />
  )
}

export function progress($: EngineInterface, ctx: Ctx, canFold: boolean): RenderElement {
  const { Box, Button, Text } = $.ui.resolve(ctx.e)
  const { review, pane } = ctx
  const sections = review.guide?.sections ?? []
  const reviewed = review.done.filter(Boolean).length
  const isDone = review.step >= sections.length
  const place = isDone ? 'Sections' : `Section ${review.step + 1} of ${sections.length}`
  const said = `${place}, ${reviewed} reviewed`

  return (
    <Box flexDirection="column" gap={isTerminal(ctx) ? 0 : 'sm'}>
      {sectionBar($, ctx, sections)}
      {canFold && (
        <Box justifyContent="space-between" gap="md">
          <Button
            key="sections"
            plain
            dimColor
            label={`${pane.isListOpen ? '▾' : '▸'} ${said}`}
            onPress={() => changePane($, now => ({ isListOpen: !now.isListOpen }))}
          />
          {commentStatus($, ctx)}
        </Box>
      )}
      {(!canFold || pane.isListOpen) && sectionList($, ctx, sections)}
      {!canFold && (
        <Box flexDirection="column" gap="sm">
          {rule($, ctx)}
          <Text dimColor>{said}</Text>
          {commentStatus($, ctx)}
        </Box>
      )}
    </Box>
  )
}

/** Lines changed in each section: its share of the bar. */
function weights(ctx: Ctx, sections: readonly GuideSection[]): number[] {
  return sections.map((section, i) =>
    filesOf(ctx, section, i).reduce((sum, view) => sum + view.added + view.removed, 0),
  )
}

/** One segment for each section, as wide as its share of the changed lines. */
function sectionBar(
  $: EngineInterface,
  ctx: Ctx,
  sections: readonly GuideSection[],
): RenderElement {
  const { Box, Text } = $.ui.resolve(ctx.e)
  const shares = weights(ctx, sections)
  const all = shares.reduce((sum, lines) => sum + lines, 0) || 1
  const color = (i: number) => {
    if (ctx.review.done[i]) return 'success'

    return i === ctx.review.step ? 'text' : 'promptBorder'
  }

  if (isTerminal(ctx)) {
    const cells = share(shares, ctx.e.props.bodyColumns - sections.length + 1)

    return (
      <Text wrap="truncate-end">
        {cells.map((count, i) => (
          <Text color={color(i)}>
            {'━'.repeat(count)}
            {i < cells.length - 1 ? ' ' : ''}
          </Text>
        ))}
      </Text>
    )
  }

  return (
    <Box gap={0.4}>
      {shares.map((lines, i) => (
        <Box
          key={`segment:${i}`}
          flexGrow={Math.max(1, Math.round((lines / all) * 100))}
          minWidth={1}
          height={BAR}
          backgroundColor={color(i)}
        />
      ))}
    </Box>
  )
}

/** Splits `room` cells by weight, at least one each. */
export function share(weights: readonly number[], room: number): number[] {
  const all = weights.reduce((sum, weight) => sum + weight, 0) || 1
  const cells = weights.map(weight => Math.max(1, Math.floor((weight / all) * room)))
  let over = cells.reduce((sum, count) => sum + count, 0) - room

  while (over !== 0) {
    const widest = cells.indexOf(Math.max(...cells))
    const now = cells[widest] ?? 1

    // Too narrow a pane for a cell each: the line is cut at its edge.
    if (over > 0 && now <= 1) break
    cells[widest] = over > 0 ? now - 1 : now - over
    over = over > 0 ? over - 1 : 0
  }

  return cells
}

function sectionList(
  $: EngineInterface,
  ctx: Ctx,
  sections: readonly GuideSection[],
): RenderElement {
  const { Box, Button, Text } = $.ui.resolve(ctx.e)
  const { review } = ctx

  return (
    <Box flexDirection="column" gap={isTerminal(ctx) ? 0 : 'xs'}>
      {sections.map((section, i) => {
        const files = filesOf(ctx, section, i)
        const added = files.reduce((sum, view) => sum + view.added, 0)
        const removed = files.reduce((sum, view) => sum + view.removed, 0)

        return (
          <Box key={`section:${i}`} gap="sm">
            <Button
              key={`mark:${i}`}
              plain
              dimColor={!review.done[i]}
              label={review.done[i] ? '☑' : '☐'}
              onPress={() => markSection($, review.root, i)}
            />
            <Box flexGrow={1} flexShrink={1}>
              <Button
                key={`go:${i}`}
                plain
                onPress={async () => {
                  await goTo($, review.root, i)
                  await handOn($, ctx, 'sections')
                }}
              >
                <Text weight={i === review.step ? 'semibold' : 'regular'}>{section.title}</Text>
              </Button>
            </Box>
            <Box flexShrink={0}>
              <Text size="footnote">
                <Text color="success">+{added}</Text> <Text color="error">−{removed}</Text>
              </Text>
            </Box>
          </Box>
        )
      })}
    </Box>
  )
}

/** Where the comments stand. One line whatever it says, so nothing under it moves. */
function commentStatus($: EngineInterface, ctx: Ctx): RenderElement {
  const { Box, Button, Text } = $.ui.resolve(ctx.e)
  const { review, comments } = ctx
  const count = comments.length
  const isFinish = review.step >= (review.guide?.sections.length ?? 0)

  if (count === 0) {
    return review.sent > 0 ? (
      <Text color="success">✓ Sent {plural(review.sent, 'comment')}</Text>
    ) : (
      <Text dimColor>No comments</Text>
    )
  }

  return (
    <Box gap="md">
      <Text>{plural(count, 'comment')} not sent</Text>
      {!isFinish && !isTerminal(ctx) && (
        <Button key="send" plain label="Send to Claude" onPress={() => send($, ctx)} />
      )}
    </Box>
  )
}
