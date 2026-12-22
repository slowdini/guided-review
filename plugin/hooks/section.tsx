// One section of the guide: its files, each with its diff, its comments and a
// field for the next one.

import type { EngineInterface, RenderElement } from 'claude-code'

import type { GuideSection, ReviewComment, ReviewFile, ReviewHunk } from '../types'
import { whereText } from './comments'
import type { Ctx } from './ctx'
import { handOn, isTerminal } from './ctx'
import { pagesOf } from './diff'
import {
  addComment,
  dropComment,
  editComment,
  fieldOf,
  useSelection,
  useWholeFile,
} from './remarks'
import { goTo } from './review'
import { changePane, getDraft, getPane, getResets, setDraft } from './state'
import { plural, splitPath } from './text'

/**
 * How many characters of diff one drawing holds: the engine refuses a tree
 * past 100,000, and the rest of the pane is in it too.
 */
const DIFF_CHARS = 80_000

/** The most one file draws at a time, so a long one scrolls well. */
const FILE_CHARS = 40_000

/** The least a file's part holds, however many files are open. */
const LEAST_CHARS = 1500

/** Files past this many in a section start folded, whatever their size. */
const OPEN_FILES = 20

export type FileView = {
  file: ReviewFile
  hunks: ReviewHunk[]
  added: number
  removed: number
  id: string
  isOpen: boolean
}

/** What folding a file is kept under: it can be in two sections. -1 is the list of every file. */
const foldId = (step: number, path: string) => `${step}:${path}`

/** A section's files, or with no section every file, and which of them are open. */
export function filesOf(ctx: Ctx, section: GuideSection | null, step: number): FileView[] {
  const ids = new Set(section?.hunks)
  const isFolded = section === null || section.kind === 'tests'
  const files = section ? testsLast(ctx.snapshot.files) : ctx.snapshot.files
  let left = DIFF_CHARS
  let open = 0

  return files.flatMap((file): FileView[] => {
    const hunks = section ? file.hunks.filter(hunk => ids.has(hunk.id)) : file.hunks

    if (section && hunks.length === 0 && !section.files.includes(file.path)) return []

    const size = Math.min(
      hunks.reduce((sum, hunk) => sum + hunk.lines.join('\n').length + hunk.header.length + 2, 0),
      FILE_CHARS,
    )
    const isRoom = size <= left && open < OPEN_FILES
    const id = foldId(section ? step : -1, file.path)
    const isOpen = hunks.length > 0 && (ctx.pane.folds[id] ?? (!isFolded && isRoom))

    if (isOpen) {
      left -= size
      open++
    }

    return [
      {
        ...{ file, hunks, id, isOpen },
        added: section?.kind === 'other' ? file.added : sum(hunks, 'added'),
        removed: section?.kind === 'other' ? file.removed : sum(hunks, 'removed'),
      },
    ]
  })
}

const TEST = /(^|\/)(tests?|__tests__|specs?)\/|[._-](test|spec)\.[^/]+$/

/** A diff goes by name, which puts `git.test.ts` ahead of `git.ts`. */
function testsLast(files: readonly ReviewFile[]): ReviewFile[] {
  return [
    ...files.filter(file => !TEST.test(file.path)),
    ...files.filter(file => TEST.test(file.path)),
  ]
}

const sum = (hunks: readonly ReviewHunk[], side: 'added' | 'removed') =>
  hunks.reduce((all, hunk) => all + hunk[side], 0)

export function fileList($: EngineInterface, ctx: Ctx, files: readonly FileView[]): RenderElement {
  const { Box } = $.ui.resolve(ctx.e)
  const open = files.filter(view => view.isOpen).length
  const room = Math.max(LEAST_CHARS, Math.min(FILE_CHARS, Math.floor(DIFF_CHARS / (open || 1))))

  return (
    // A terminal row between folded files would only push half of them out of sight.
    <Box flexDirection="column" gap={isTerminal(ctx) && open === 0 ? 0 : 1}>
      {files.map(view => fileBlock($, ctx, view, room))}
    </Box>
  )
}

function fileBlock($: EngineInterface, ctx: Ctx, view: FileView, room: number): RenderElement {
  const { Box } = $.ui.resolve(ctx.e)

  return (
    <Box key={`file:${view.id}`} flexDirection="column" gap={isTerminal(ctx) ? 0 : 'sm'}>
      {fileRow($, ctx, view)}
      {view.isOpen && diffPart($, ctx, view, room)}
      {view.isOpen &&
        ctx.comments
          .filter(comment => comment.path === view.file.path)
          .map(comment => commentCard($, ctx, comment))}
      {view.isOpen && !isTerminal(ctx) && commentField($, ctx, view.file.path, view.hunks)}
    </Box>
  )
}

/** The file's name, which folds its diff, and what changed in it. */
function fileRow($: EngineInterface, ctx: Ctx, view: FileView): RenderElement {
  const { Box, Button, Text } = $.ui.resolve(ctx.e)
  const { file, hunks, isOpen } = view
  const { name, dir } = splitPath(file.path)
  const held = ctx.comments.filter(comment => comment.path === file.path).length
  const said = !isOpen && held > 0 ? plural(held, 'comment') : fileState(file)

  return (
    <Box justifyContent="space-between" gap="md">
      {hunks.length > 0 ? (
        <Button
          key={`fold:${file.path}`}
          plain
          onPress={() => changePane($, now => ({ folds: { ...now.folds, [view.id]: !isOpen } }))}
        >
          {isOpen ? '▾' : '▸'} {name} <Text dimColor>{dir}</Text>
        </Button>
      ) : (
        <Text>
          {name} <Text dimColor>{dir}</Text>
        </Text>
      )}
      <Box gap="sm" flexShrink={0}>
        {said && (
          <Text dimColor size="footnote">
            {said}
          </Text>
        )}
        {(view.added > 0 || view.removed > 0) && (
          <Text size="footnote">
            <Text color="success">+{view.added}</Text> <Text color="error">−{view.removed}</Text>
          </Text>
        )}
      </Box>
    </Box>
  )
}

/** What happened to a file besides its lines. */
function fileState(file: ReviewFile): string {
  if (file.hidden === 'binary') return 'Binary file'
  if (file.status === 'added') return 'New file'
  if (file.status === 'deleted') return 'Deleted'
  if (file.status === 'renamed') return `Renamed from ${file.from ?? 'another path'}`

  return file.hidden === 'generated' ? 'Generated' : ''
}

/** The diff, or the part of it on screen when it is too long for one drawing. */
function diffPart($: EngineInterface, ctx: Ctx, view: FileView, room: number): RenderElement {
  const { Box, Button, Code, Text } = $.ui.resolve(ctx.e)
  const { path } = view.file
  const parts = pagesOf(view.hunks, room)
  const at = Math.min(ctx.pane.parts[view.id] ?? 0, parts.length - 1)
  const go = (part: number) => changePane($, now => ({ parts: { ...now.parts, [view.id]: part } }))
  const code = <Code format="diff" path={path} source={parts[at] ?? ''} />

  if (parts.length === 1) return code

  return (
    <Box flexDirection="column" gap={isTerminal(ctx) ? 0 : 'sm'}>
      {code}
      <Box gap="md">
        <Text dimColor>
          Part {at + 1} of {parts.length}
        </Text>
        {at > 0 && (
          <Button key={`part:previous:${path}`} label="Previous part" onPress={() => go(at - 1)} />
        )}
        {at < parts.length - 1 && (
          <Button key={`part:next:${path}`} label="Next part" onPress={() => go(at + 1)} />
        )}
      </Box>
    </Box>
  )
}

/** The first section that shows a file's diff; -1 when the changes no longer hold it. */
function stepOf(ctx: Ctx, path: string): number {
  const sections = ctx.review.guide?.sections ?? []

  return sections.findIndex((section, i) =>
    filesOf(ctx, section, i).some(view => view.file.path === path && view.hunks.length > 0),
  )
}

/** Goes to a section, with one of its files unfolded. */
async function goToFile($: EngineInterface, ctx: Ctx, step: number, path: string): Promise<void> {
  await changePane($, now => ({ folds: { ...now.folds, [foldId(step, path)]: true } }))
  await goTo($, ctx.review.root, step)
}

/** A comment not sent yet. On the finish, which has no files, it names its own and goes there. */
export function commentCard(
  $: EngineInterface,
  ctx: Ctx,
  comment: ReviewComment,
  isOnFinish = false,
): RenderElement {
  const { Box, Button, Text } = $.ui.resolve(ctx.e)
  const { root } = ctx.review
  const { id, path, lines, text, isOld } = comment
  const where = `${whereText(lines)}${isOld ? ', before the code changed' : ''}`
  const place = `${splitPath(path).name}, ${where.toLowerCase()}`
  const step = isOnFinish ? stepOf(ctx, path) : ctx.review.step
  // Without its file there is no field to put it back in, so Edit would lose it.
  const isPlaced = step >= 0

  return (
    <Box
      key={`comment-card:${id}`}
      flexDirection="column"
      borderStyle="round"
      borderColor="promptBorder"
      paddingX={1}
    >
      <Box justifyContent="space-between" gap="md">
        {isOnFinish && isPlaced ? (
          <Button
            key={`place:${id}`}
            plain
            label={place}
            onPress={async () => {
              await goToFile($, ctx, step, path)
              await handOn($, ctx, 'reviewed')
            }}
          />
        ) : (
          <Text dimColor>{isOnFinish ? place : where}</Text>
        )}
        <Box gap="md" flexShrink={0}>
          {isPlaced && (
            <Button
              key={`edit:${id}`}
              plain
              dimColor
              label="Edit"
              onPress={async () => {
                if (isOnFinish) await goToFile($, ctx, step, path)
                await editComment($, root, comment)
                await handOnToField($, ctx, path)
              }}
            />
          )}
          <Button
            key={`delete:${id}`}
            plain
            dimColor
            label="Delete"
            onPress={async () => {
              await dropComment($, root, id)
              await handOn($, ctx, isOnFinish ? 'back' : 'comment:open')
            }}
          />
        </Box>
      </Box>
      <Text>{text}</Text>
    </Box>
  )
}

/** An Input's key. A field filled or emptied by the pane is a new one, or it keeps what was typed. */
const fieldKey = (path: string, resets = 0) => `comment:${path}#${resets}`

/** Moves the terminal's keyboard to a file's comment field. */
export async function handOnToField($: EngineInterface, ctx: Ctx, path: string): Promise<void> {
  const resets = (await getResets($))[fieldOf(ctx.review.root, path)]

  await handOn($, ctx, fieldKey(path, resets))
}

/** The field for the next comment on a file, and the lines it will be about. */
export function commentField(
  $: EngineInterface,
  ctx: Ctx,
  path: string,
  hunks: readonly ReviewHunk[],
): RenderElement {
  const { Box, Button, Input, Text } = $.ui.resolve(ctx.e)
  const { root } = ctx.review
  const field = fieldOf(root, path)
  const lines = ctx.pane.picked[path] ?? null

  return (
    <Box flexDirection="column" gap={isTerminal(ctx) ? 0 : 'xs'}>
      <Input
        key={fieldKey(path, ctx.resets[field])}
        rows={2}
        placeholder={lines ? 'Comment on these lines' : `Comment on ${splitPath(path).name}`}
        submitLabel="Add comment"
        value={getDraft(field)}
        onInput={text => void setDraft($, field, text)}
        onSubmit={async text => {
          await addComment($, root, path, text)
          await handOn($, ctx, 'comment:open')
        }}
      />
      <Box gap="md">
        {lines && <Text color="suggestion">{whereText(lines)}</Text>}
        {lines ? (
          <Button
            key={`whole:${path}`}
            plain
            dimColor
            label="Whole file instead"
            onPress={async () => {
              await useWholeFile($, path)
              await handOnToField($, ctx, path)
            }}
          />
        ) : (
          <Button
            key={`lines:${path}`}
            plain
            dimColor
            label="Use selected lines"
            onPress={async () => {
              await useSelection($, path, hunks)
              if ((await getPane($)).missed === null) await handOnToField($, ctx, path)
            }}
          />
        )}
        {ctx.pane.missed === path && (
          <Text color="warning">Select lines in this file's diff first.</Text>
        )}
      </Box>
    </Box>
  )
}
