// The pane: the change's title and size, how far the review is, and one
// section of the guide at a time. Beside the conversation it is one column.
// With the whole window, the header and the list of sections stand on the
// left. On the terminal the header and the buttons stay put and the section
// scrolls between them.
//
// Every color is a theme key, so the pane follows the person's Claude theme.

import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import type { GuideSection, Review } from '../types'
import type { Ctx } from './ctx'
import { BAR, HAIRLINE, handOn, isTerminal } from './ctx'
import { sendComments } from './remarks'
import {
  backToSections,
  finishSection,
  goTo,
  guideModel,
  listOf,
  markSection,
  openReview,
  pickRepo,
  setFullWindow,
  snapshotOf,
  writeGuide,
} from './review'
import type { FileView } from './section'
import { commentCard, commentField, fileList, filesOf, handOnToField } from './section'
import { changePane, getActive, getComments, getPane, getResets, getReviews } from './state'
import { basename, plural, splitPath } from './text'

type PaneInput = RenderInput<'Pane'>

/** From this many cells across, the whole window has room for a second column. */
const TWO_COLUMNS = 90

/** Cells the left column takes. */
const LEFT_CELLS = 38

export async function renderPane($: EngineInterface, e: PaneInput): Promise<RenderElement> {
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

function rule($: EngineInterface, ctx: Ctx): RenderElement {
  const { Box, Text } = $.ui.resolve(ctx.e)

  return isTerminal(ctx) ? (
    <Text color="promptBorder">{'─'.repeat(ctx.e.props.bodyColumns)}</Text>
  ) : (
    <Box height={HAIRLINE} backgroundColor="promptBorder" />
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

/** The control the terminal's keyboard goes to on a section, or on the finish. */
function homeKey(ctx: Ctx, step: number, unsent = ctx.comments.length): string {
  if (step < (ctx.review.guide?.sections.length ?? 0)) return 'reviewed'

  return unsent > 0 ? 'send' : 'back'
}

/** Sends the comments, and moves the terminal's keyboard on once Send has gone. */
async function send($: EngineInterface, ctx: Ctx): Promise<void> {
  const { root, guide, step } = ctx.review

  await sendComments($, root)
  if ((await getComments($, root)).length > 0) return
  await handOn($, ctx, guide ? homeKey(ctx, step, 0) : 'comment:open')
}

// ---- how far the review is --------------------------------------------------------

function progress($: EngineInterface, ctx: Ctx, canFold: boolean): RenderElement {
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

// ---- the section on screen -----------------------------------------------------------

function body($: EngineInterface, ctx: Ctx): RenderElement {
  const { guide, step } = ctx.review
  const { Box } = $.ui.resolve(ctx.e)

  if (!guide) return fileList($, ctx, filesOf(ctx, null, 0))

  const section = guide.sections[step]

  if (!section) return finish($, ctx)

  return (
    <Box key={`step:${step}`} flexDirection="column" gap={1}>
      {sectionHead($, ctx, section)}
      {fileList($, ctx, filesOf(ctx, section, step))}
      {!isTerminal(ctx) && sectionEnd($, ctx, guide.sections)}
    </Box>
  )
}

function sectionHead($: EngineInterface, ctx: Ctx, section: GuideSection): RenderElement {
  const { Box, Text } = $.ui.resolve(ctx.e)
  const { review } = ctx

  return (
    <Box flexDirection="column" gap={isTerminal(ctx) ? 0 : 'xs'}>
      <Box justifyContent="space-between" gap="md">
        <Text size="heading" weight="semibold">
          {section.title}
        </Text>
        {!isTerminal(ctx) && stepButtons($, ctx)}
      </Box>
      <Text>{section.summary}</Text>
      {review.step === 0 && review.notes.map(note => <Text dimColor>{note}</Text>)}
    </Box>
  )
}

function stepButtons($: EngineInterface, ctx: Ctx): RenderElement {
  const { Box, Button } = $.ui.resolve(ctx.e)
  const { root, step, guide } = ctx.review
  const last = (guide?.sections.length ?? 0) - 1

  return (
    <Box gap="sm" flexShrink={0}>
      {step > 0 && (
        <Button
          key="previous"
          label="Previous"
          onPress={async () => {
            await goTo($, root, step - 1)
            await handOn($, ctx, step > 1 ? 'previous' : 'next')
          }}
        />
      )}
      <Button
        key="next"
        label="Next"
        onPress={async () => {
          await goTo($, root, step + 1)
          await handOn($, ctx, step < last ? 'next' : homeKey(ctx, step + 1))
        }}
      />
    </Box>
  )
}

function sectionEnd(
  $: EngineInterface,
  ctx: Ctx,
  sections: readonly GuideSection[],
): RenderElement {
  const { Box, Text } = $.ui.resolve(ctx.e)
  const next = sections[ctx.review.step + 1]

  return (
    <Box gap="md" alignItems="center">
      {reviewedButton($, ctx, sections)}
      {next && <Text dimColor>{next.title}</Text>}
    </Box>
  )
}

function reviewedButton(
  $: EngineInterface,
  ctx: Ctx,
  sections: readonly GuideSection[],
): RenderElement {
  const { Button } = $.ui.resolve(ctx.e)
  const isLast = ctx.review.step >= sections.length - 1

  return (
    <Button
      key="reviewed"
      variant="primary"
      label={isLast ? 'Reviewed, finish' : 'Reviewed, go to next'}
      onPress={async () => {
        await finishSection($, ctx.review)
        await handOn($, ctx, homeKey(ctx, ctx.review.step + 1))
      }}
    />
  )
}

// ---- the finish --------------------------------------------------------------------------

function finish($: EngineInterface, ctx: Ctx): RenderElement {
  const { Box, Text } = $.ui.resolve(ctx.e)
  const { review, comments } = ctx
  const total = review.guide?.sections.length ?? 0
  const reviewed = review.done.filter(Boolean).length
  const count = reviewed === total ? `All ${total}` : `${reviewed} of ${total}`

  return (
    <Box key="finish" flexDirection="column" gap={1}>
      <Box flexDirection="column">
        <Text size="heading" weight="semibold">
          {reviewed === total && total === 1 ? 'Section reviewed' : `${count} sections reviewed`}
        </Text>
        <Text>{finishText(comments.length, review.sent)}</Text>
      </Box>
      {comments.map(comment => commentCard($, ctx, comment, true))}
      {!isTerminal(ctx) && finishButtons($, ctx)}
    </Box>
  )
}

function finishText(count: number, sent: number): string {
  if (count > 0) return 'Your comments go to Claude as one message, each with its file and lines.'
  if (sent > 0) return `Claude has your ${sent === 1 ? 'comment' : `${sent} comments`}.`

  return 'You left no comments, so there is nothing to send.'
}

function finishButtons($: EngineInterface, ctx: Ctx): RenderElement {
  const { Box, Button } = $.ui.resolve(ctx.e)
  const { review, comments } = ctx

  return (
    <Box gap="sm">
      {comments.length > 0 && (
        <Button
          key="send"
          variant="primary"
          label={`Send ${plural(comments.length, 'comment')} to Claude`}
          onPress={() => send($, ctx)}
        />
      )}
      <Button
        key="back"
        label="Back to the sections"
        onPress={async () => {
          await backToSections($, review)
          await handOn($, ctx, 'reviewed')
        }}
      />
    </Box>
  )
}

// ---- the terminal's last rows ---------------------------------------------------------------

function terminalFoot($: EngineInterface, ctx: Ctx): RenderElement {
  const { Box, Button, Text } = $.ui.resolve(ctx.e)
  const { review, comments, pane } = ctx
  const sections = review.guide?.sections ?? []
  const section = sections[review.step]

  if (review.guide && !section) return finishButtons($, ctx)

  const files = filesOf(ctx, section ?? null, review.step).filter(view => view.hunks.length > 0)

  if (pane.commentOn !== null) return terminalComment($, ctx, files, pane.commentOn)

  const [only, ...others] = files
  const label =
    only && others.length === 0
      ? `Comment on ${splitPath(only.file.path).name}`
      : 'Comment on a file'

  return (
    <Box flexDirection="column">
      <Box gap="sm" flexWrap="wrap">
        {section && reviewedButton($, ctx, sections)}
        {section && stepButtons($, ctx)}
        {only && (
          <Button
            key="comment:open"
            label={label}
            onPress={async () => {
              await changePane($, () => ({ commentOn: only.file.path }))
              await handOnToField($, ctx, only.file.path)
            }}
          />
        )}
        {comments.length > 0 && (
          <Button
            key="send"
            label={`Send ${plural(comments.length, 'comment')}`}
            onPress={() => send($, ctx)}
          />
        )}
      </Box>
      <Text dimColor>Tab moves between controls. Up and Down scroll the diff.</Text>
    </Box>
  )
}

/** The terminal's comment field: under the diff, which scrolls, so both stay on screen. */
function terminalComment(
  $: EngineInterface,
  ctx: Ctx,
  files: readonly FileView[],
  path: string,
): RenderElement {
  const { Box, Button, Select } = $.ui.resolve(ctx.e)
  const view = files.find(one => one.file.path === path) ?? files[0]

  return (
    <Box flexDirection="column">
      {files.length > 1 && (
        <Select
          key="comment:file"
          label="File"
          value={view?.file.path ?? path}
          options={files.map(one => ({ value: one.file.path }))}
          onSelect={picked => void changePane($, () => ({ commentOn: picked, missed: null }))}
        />
      )}
      {view && commentField($, ctx, view.file.path, view.hunks)}
      <Button
        key="comment:cancel"
        plain
        dimColor
        label="Close"
        onPress={async () => {
          await changePane($, () => ({ commentOn: null, missed: null }))
          await handOn($, ctx, 'comment:open')
        }}
      />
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
