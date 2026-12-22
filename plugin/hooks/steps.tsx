// What the pane reads out: the section on screen or the finish, and the
// buttons that go from one to the next.

import type { EngineInterface, RenderElement } from 'claude-code'

import type { GuideSection } from '../types'
import type { Ctx } from './ctx'
import { handOn, isTerminal } from './ctx'
import { sendComments } from './remarks'
import { backToSections, finishSection, goTo } from './review'
import type { FileView } from './section'
import { commentCard, commentField, fileList, filesOf, handOnToField } from './section'
import { changePane, getComments } from './state'
import { plural, splitPath } from './text'

export function body($: EngineInterface, ctx: Ctx): RenderElement {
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

/** The control the terminal's keyboard goes to on a section, or on the finish. */
export function homeKey(ctx: Ctx, step: number, unsent = ctx.comments.length): string {
  if (step < (ctx.review.guide?.sections.length ?? 0)) return 'reviewed'

  return unsent > 0 ? 'send' : 'back'
}

/** Sends the comments, and moves the terminal's keyboard on once Send has gone. */
export async function send($: EngineInterface, ctx: Ctx): Promise<void> {
  const { root, guide, step } = ctx.review

  await sendComments($, root)
  if ((await getComments($, root)).length > 0) return
  await handOn($, ctx, guide ? homeKey(ctx, step, 0) : 'comment:open')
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

export function terminalFoot($: EngineInterface, ctx: Ctx): RenderElement {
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
      <Text dimColor>Tab and Shift+Tab move between controls. Up and Down scroll the diff.</Text>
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
