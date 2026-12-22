// Comments: written under a file, kept as drafts, and sent to Claude together.

import { expect, test } from 'claude-code/testing'

import type { FakeWorld, TestEngine } from './fake-machine'
import { added, CLOSER, change, command, pane, row, start, turn, words } from './fake-machine'

const DIFF =
  change('src/a.ts', [' const one = 1', '-const two = 2', '+const two = 22', '+const three = 3']) +
  change('src/b.ts', added(20))

const GUIDE = JSON.stringify({
  title: 'Count higher',
  sections: [
    { title: 'Numbers', summary: 'New ones.', kind: 'core', hunks: ['h1'] },
    { title: 'Lines', summary: 'More.', kind: 'supporting', hunks: ['h2'] },
  ],
})

async function reviewing($: TestEngine, on: Parameters<typeof start>[1]) {
  const w: FakeWorld = {
    root: '/w/app',
    repos: { '/w/app': { diff: '' } },
    model: { reply: GUIDE },
  }
  const fake = await start($, on, w)

  await turn($, fake, () => {
    w.repos['/w/app']!.diff = DIFF
  })
  await (await row($)).press({ key: 'offer:start' })
  await fake.clock.settle()

  const ui = await pane($)
  /** Types in a file's field and presses Add comment. */
  const comment = async (path: string, text: string) => {
    const field = (await ui.findAll({ type: 'Input' })).find(input =>
      input.key?.startsWith(`comment:${path}#`),
    )

    await ui.input({ key: field?.key ?? 'no field', text, kind: 'change' })
    await ui.input({ key: field?.key ?? 'no field', text })
  }

  return { fake, w, ui, comment }
}

test('a comment on a file shows under it, and the field is empty again', async ($, on) => {
  const { ui, comment } = await reviewing($, on)

  expect(await words(ui)).toContain('No comments')
  expect((await ui.find({ type: 'Input' }))?.props).toMatchObject({
    placeholder: 'Comment on a.ts',
    submitLabel: 'Add comment',
  })
  await comment('src/a.ts', '  Why three?  ')
  expect(await words(ui)).toContain('Whole file Edit Delete Why three? [Comment on a.ts]')
  expect(await words(ui)).toContain('1 comment not sent Send to Claude')
  expect((await ui.find({ type: 'Input' }))?.props.value).toBe('')
})

test('an empty comment is not one', async ($, on) => {
  const { ui, comment } = await reviewing($, on)

  await comment('src/a.ts', '   ')
  expect(await words(ui)).toContain('No comments')
})

test('a comment can be about the lines selected in the diff', async ($, on) => {
  const { w, ui, comment } = await reviewing($, on)

  w.selection = 'two = 22\nconst three'
  await ui.press({ key: 'lines:src/a.ts' })
  expect(await words(ui)).toContain('[Comment on these lines] Lines 2 to 3 Whole file instead')
  await comment('src/a.ts', 'Name these')
  expect(await words(ui)).toContain('Lines 2 to 3 Edit Delete Name these [Comment on a.ts]')
})

test('Whole file instead lets the lines go', async ($, on) => {
  const { w, ui, comment } = await reviewing($, on)

  w.selection = 'const three = 3'
  await ui.press({ key: 'lines:src/a.ts' })
  await ui.press({ key: 'whole:src/a.ts' })
  await comment('src/a.ts', 'All of it')
  expect(await words(ui)).toContain('Whole file Edit Delete All of it')
})

test('a selection from somewhere else, or none, says what to select', async ($, on) => {
  const { w, ui } = await reviewing($, on)
  const HINT = "Select lines in this file's diff first."

  await ui.press({ key: 'lines:src/a.ts' })
  expect(await words(ui)).toContain(HINT)
  w.selection = 'line 4'
  await ui.press({ key: 'lines:src/a.ts' })
  expect(await words(ui)).toContain(HINT)
  w.selection = 'const three = 3'
  await ui.press({ key: 'lines:src/a.ts' })
  expect(await words(ui)).not.toContain(HINT)
})

test('Edit takes a comment back into the field, before what was being typed', async ($, on) => {
  const { w, ui, comment } = await reviewing($, on)

  w.selection = 'const three = 3'
  await ui.press({ key: 'lines:src/a.ts' })
  await comment('src/a.ts', 'First')
  const field = (await ui.find({ type: 'Input' }))?.key ?? ''
  await ui.input({ key: field, text: 'Second', kind: 'change' })
  const edit = (await ui.findAll({ type: 'Button', text: 'Edit' }))[0]
  await ui.press({ key: edit?.key ?? '' })

  expect(await words(ui)).toContain('No comments')
  expect(await words(ui)).toContain('Line 3 Whole file instead')
  expect((await ui.find({ type: 'Input' }))?.props.value).toBe('First\n\nSecond')
})

test('Delete drops a comment', async ($, on) => {
  const { ui, comment } = await reviewing($, on)

  await comment('src/a.ts', 'One')
  await comment('src/a.ts', 'Two')
  const drop = (await ui.findAll({ type: 'Button', text: 'Delete' }))[0]
  await ui.press({ key: drop?.key ?? '' })
  expect(await words(ui)).not.toContain('One')
  expect(await words(ui)).toContain('Two')
})

test('what is typed stays while other sections are read', async ($, on) => {
  const { ui } = await reviewing($, on)
  const field = (await ui.find({ type: 'Input' }))?.key ?? ''

  await ui.input({ key: field, text: 'Half a tho', kind: 'change' })
  await ui.press({ key: 'next' })
  await ui.press({ key: 'previous' })
  expect((await ui.find({ type: 'Input' }))?.props.value).toBe('Half a tho')
})

test('Send gives Claude every comment in one message, and the pane says they went', async ($, on) => {
  const { fake, w, ui, comment } = await reviewing($, on)

  w.selection = 'const three = 3'
  await ui.press({ key: 'lines:src/a.ts' })
  await comment('src/a.ts', 'Why three?')
  await ui.press({ key: 'next' })
  await comment('src/b.ts', 'Too long')
  await ui.press({ key: 'send' })

  expect(fake.sent).toHaveLength(1)
  expect(fake.sent[0]?.text).toContain('left 2 comments')
  expect(fake.sent[0]?.text).toContain(
    '1. src/a.ts:3\n```diff\n+const three = 3\n```\nWhy three?\n\n2. src/b.ts\nToo long',
  )
  expect(await words(ui)).toContain('✓ Sent 2 comments')
  expect(await words(ui)).not.toContain('Too long')

  await comment('src/b.ts', 'One more')
  expect(await words(ui)).toContain('1 comment not sent')
})

test('when Claude Code turns the message down, the comments stay', async ($, on) => {
  const { fake, w, ui, comment } = await reviewing($, on)

  w.drops = 'Prompts are paused.'
  await comment('src/a.ts', 'Why three?')
  await ui.press({ key: 'send' })
  expect(await words(ui)).toContain('1 comment not sent')
  expect(fake.toasts).toEqual(["Your comments weren't sent: Prompts are paused."])
})

test('the finish lists every comment, and a press on one goes to its file', async ($, on) => {
  const { fake, ui, comment } = await reviewing($, on)

  await comment('src/a.ts', 'Why three?')
  await ui.press({ key: 'reviewed' })
  await ui.press({ key: 'reviewed' })

  const said = await words(ui)

  expect(said).toContain('All 2 sections reviewed')
  expect(said).toContain('Your comments go to Claude as one message, each with its file and lines.')
  expect(said).toContain('a.ts, whole file Edit Delete Why three?')
  expect(said).toContain('Send 1 comment to Claude Back to the sections')

  const place = (await ui.findAll({ type: 'Button', text: 'a.ts, whole file' }))[0]
  await ui.press({ key: place?.key ?? '' })
  expect(await words(ui)).toContain('Section 1 of 2')
  await ui.press({ key: 'next' })
  await ui.press({ key: 'next' })
  await ui.press({ key: 'send' })
  expect(fake.sent).toHaveLength(1)
  expect(await words(ui)).toContain('Claude has your comment.')
})

test('Edit on the finish goes to the file, unfolded, with the comment in its field', async ($, on) => {
  const { ui, comment } = await reviewing($, on)

  await comment('src/a.ts', 'Why three?')
  await ui.press({ key: 'fold:src/a.ts' })
  await ui.press({ key: 'next' })
  await ui.press({ key: 'next' })
  await ui.press({ key: (await ui.find({ type: 'Button', text: 'Edit' }))?.key ?? '' })
  expect(await words(ui)).toContain('Section 1 of 2')
  expect((await ui.find({ type: 'Input' }))?.props.value).toBe('Why three?')
})

test('a folded file says how many comments it holds', async ($, on) => {
  const { ui, comment } = await reviewing($, on)

  await comment('src/a.ts', 'Why three?')
  expect(await words(ui)).toContain('▾ a.ts src/ +2 −1')
  await ui.press({ key: 'fold:src/a.ts' })
  expect(await words(ui)).toContain('▸ a.ts src/ 1 comment +2 −1')
})

test(
  'once the pane is closed, the row says what is left and sends it',
  { plugins: [CLOSER] },
  async ($, on) => {
    const { fake, ui, comment } = await reviewing($, on)
    const above = await row($, 'terminal')

    await comment('src/a.ts', 'Why three?')
    await ui.press({ key: 'reviewed' })
    expect(await words(above)).toBe('')
    await command($, 'close-pane')
    expect(await words(above)).toBe(
      'Guided review: 1 of 2 reviewed, 1 comment not sent Open review Send to Claude',
    )
    await above.press({ key: 'row:send' })
    expect(fake.sent).toHaveLength(1)
    expect(await words(above)).toBe('')
  },
)

test('pressing Send twice sends the comments once', async ($, on) => {
  const { fake, ui, comment } = await reviewing($, on)

  await comment('src/a.ts', 'Why three?')
  await Promise.all([ui.press({ key: 'send' }), ui.press({ key: 'send' })])
  expect(fake.sent).toHaveLength(1)
  expect(await words(ui)).toContain('✓ Sent 1 comment')
})

test('a comment on a file the updated guide no longer has can only be read, sent or deleted', async ($, on) => {
  const { fake, w, ui, comment } = await reviewing($, on)

  await comment('src/a.ts', 'Why three?')
  await turn($, fake, () => {
    w.repos['/w/app']!.diff = change('src/b.ts', added(20))
  })
  w.model = {}
  await ui.press({ key: 'guide:update' })
  await fake.clock.settle()
  await ui.press({ key: 'reviewed' })

  expect(await words(ui)).toContain('a.ts, whole file Delete Why three?')
  await ui.press({ key: 'send' })
  expect(fake.sent[0]?.text).toContain('Why three?')
})
