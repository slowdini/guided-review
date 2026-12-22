// One section of the guide: its files, each with its diff, its comments and a
// field for the next one.

import type { EngineInterface, RenderElement } from 'claude-code'

import type { GuideSection, ReviewComment, ReviewFile, ReviewHunk } from '../types'
import { whereText } from './comments'
import type { Ctx } from './ctx'
import { isTerminal } from './ctx'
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
import { changePane, getDraft, setDraft } from './state'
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
  let left = DIFF_CHARS
  let open = 0

  return ctx.snapshot.files.flatMap((file): FileView[] => {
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

const sum = (hunks: readonly ReviewHunk[], side: 'added' | 'removed') =>
  hunks.reduce((all, hunk) => all + hunk[side], 0)

export function fileList($: EngineInterface, ctx: Ctx, files: readonly FileView[]): RenderElement {
  const { Box } = $.ui.resolve(ctx.e)
  const open = files.filter(view => view.isOpen).length
  const room = Math.max(LEAST_CHARS, Math.min(FILE_CHARS, Math.floor(DIFF_CHARS / (open || 1))))

  return (
    <Box flexDirection="column" gap={1}>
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

/** Goes to the first section that has a file, with the file unfolded. */
async function goToFile($: EngineInterface, ctx: Ctx, path: string): Promise<void> {
  const sections = ctx.review.guide?.sections ?? []
  const step = sections.findIndex((section, i) =>
    filesOf(ctx, section, i).some(view => view.file.path === path),
  )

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

  return (
    <Box
      key={`comment-card:${id}`}
      flexDirection="column"
      borderStyle="round"
      borderColor="promptBorder"
      paddingX={1}
    >
      <Box justifyContent="space-between" gap="md">
        {isOnFinish ? (
          <Button
            key={`place:${id}`}
            plain
            label={`${splitPath(path).name}, ${where.toLowerCase()}`}
            onPress={() => goToFile($, ctx, path)}
          />
        ) : (
          <Text dimColor>{where}</Text>
        )}
        <Box gap="md" flexShrink={0}>
          <Button
            key={`edit:${id}`}
            plain
            dimColor
            label="Edit"
            onPress={async () => {
              if (isOnFinish) await goToFile($, ctx, path)
              await editComment($, root, comment)
            }}
          />
          <Button
            key={`delete:${id}`}
            plain
            dimColor
            label="Delete"
            onPress={() => dropComment($, root, id)}
          />
        </Box>
      </Box>
      <Text>{text}</Text>
    </Box>
  )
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
        key={`comment:${path}#${ctx.resets[field] ?? 0}`}
        rows={2}
        placeholder={lines ? 'Comment on these lines' : `Comment on ${splitPath(path).name}`}
        submitLabel="Add comment"
        value={getDraft(field)}
        onInput={text => void setDraft($, field, text)}
        onSubmit={text => void addComment($, root, path, text)}
      />
      <Box gap="md">
        {lines && <Text color="suggestion">{whereText(lines)}</Text>}
        {lines ? (
          <Button
            key={`whole:${path}`}
            plain
            dimColor
            label="Whole file instead"
            onPress={() => useWholeFile($, path)}
          />
        ) : (
          <Button
            key={`lines:${path}`}
            plain
            dimColor
            label="Use selected lines"
            onPress={() => useSelection($, path, hunks)}
          />
        )}
        {ctx.pane.missed === path && (
          <Text color="warning">Select lines in this file's diff first.</Text>
        )}
      </Box>
    </Box>
  )
}
