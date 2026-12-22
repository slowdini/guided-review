// A review and the code moving on: noticing it, updating the guide, and
// coming back to it in a resumed session.

import { expect, test } from 'claude-code/testing'

import type { FakeWorld, TestEngine } from './fake-machine'
import { added, change, command, DATA, NOW, pane, row, start, turn, words } from './fake-machine'

const A = change('src/a.ts', added(20, 'a'))
const B = change('src/b.ts', added(20, 'b'))
const B2 = change('src/b.ts', added(21, 'b'))

const guide = (first: string, second: string) =>
  JSON.stringify({
    title: 'Letters',
    overview: 'More letters.',
    sections: [
      { title: first, summary: 'One.', kind: 'core', hunks: ['h1'] },
      { title: second, summary: 'Two.', kind: 'core', hunks: ['h2'] },
    ],
  })

async function reviewing($: TestEngine, on: Parameters<typeof start>[1]) {
  const w: FakeWorld = {
    root: '/w/app',
    repos: { '/w/app': { diff: '' } },
    model: { reply: guide('First', 'Second') },
  }
  const fake = await start($, on, w)

  await turn($, fake, () => {
    w.repos['/w/app']!.diff = A + B
  })
  await (await row($)).press({ key: 'offer:start' })
  await fake.clock.settle()

  return { fake, w, ui: await pane($) }
}

const STALE = 'The code changed after this guide was written.'

test('a turn that changes the code says so in the pane, and the row offers nothing over it', async ($, on) => {
  const { fake, w, ui } = await reviewing($, on)

  expect(await words(ui)).not.toContain(STALE)
  await turn($, fake, () => {
    w.repos['/w/app']!.diff = A + B2
  })
  expect(await words(ui)).toContain(
    `${STALE} You're reading the earlier version of b.ts. Update guide`,
  )
  // Still what the guide was written for.
  await ui.press({ key: 'next' })
  expect((await ui.find({ type: 'Code' }))?.props.source).not.toContain('b 21')
  expect(await words(await row($))).toBe('')
})

test('an edit shows while the turn is still going', async ($, on) => {
  const { fake, w, ui } = await reviewing($, on)

  w.repos['/w/app']!.diff = A + B2
  await $.tool.call({
    tool: 'Edit',
    file_path: '/w/app/src/b.ts',
    old_string: 'x',
    new_string: 'y',
  })
  await fake.clock.advance(1500)
  expect(await words(ui)).toContain(STALE)
})

test('the notice goes when the code is back as it was', async ($, on) => {
  const { fake, w, ui } = await reviewing($, on)

  await turn($, fake, () => {
    w.repos['/w/app']!.diff = A + B2
  })
  await turn($, fake, () => {
    w.repos['/w/app']!.diff = A + B
  })
  expect(await words(ui)).not.toContain(STALE)
})

test('Update guide keeps the marks of sections that did not change, and opens the first that did', async ($, on) => {
  const { fake, w, ui } = await reviewing($, on)

  await ui.press({ key: 'reviewed' })
  await ui.press({ key: 'reviewed' })
  expect(await words(ui)).toContain('All 2 sections reviewed')
  await turn($, fake, () => {
    w.repos['/w/app']!.diff = A + B2
  })
  w.model = { reply: guide('First again', 'Second again') }
  await ui.press({ key: 'guide:update' })
  await fake.clock.settle()

  const said = await words(ui)

  expect(fake.models).toHaveLength(2)
  expect(said).toContain('Section 2 of 2, 1 reviewed')
  expect(said).toContain('Second again')
  expect(said).not.toContain(STALE)
})

test('Update guide with nothing left to review says so, and asks no model', async ($, on) => {
  const { fake, w, ui } = await reviewing($, on)

  await turn($, fake, () => {
    w.repos['/w/app']!.diff = ''
  })
  await ui.press({ key: 'guide:update' })
  await fake.clock.settle()
  expect(fake.models).toHaveLength(1)
  expect(await words(ui)).toContain(
    "The guide wasn't updated: app has no changes since dev. The one below is from before.",
  )
})

test('the old guide stays on screen while the new one is written', async ($, on) => {
  const { fake, w, ui } = await reviewing($, on)
  let open = () => {}
  const gate = new Promise<void>(resolve => {
    open = resolve
  })

  await turn($, fake, () => {
    w.repos['/w/app']!.diff = A + B2
  })
  w.model = { reply: guide('First again', 'Second again'), gate }
  await ui.press({ key: 'guide:update' })
  await fake.clock.settle()
  expect(await words(ui)).toContain('The guide below stays until the new one is ready.')
  expect(await words(ui)).toContain('First')
  open()
  await fake.clock.settle()
  expect(await words(ui)).toContain('First again')
})

test('a comment follows its lines into the updated guide', async ($, on) => {
  const { fake, w, ui } = await reviewing($, on)

  w.selection = 'a 3'
  await ui.press({ key: 'lines:src/a.ts' })
  const field = (await ui.find({ type: 'Input' }))?.key ?? ''
  await ui.input({ key: field, text: 'Why?' })
  await turn($, fake, () => {
    w.repos['/w/app']!.diff = change('src/a.ts', [...added(2, 'new'), ...added(20, 'a')]) + B
  })
  await ui.press({ key: 'guide:update' })
  await fake.clock.settle()
  expect(await words(ui)).toContain('Line 5 Edit Delete Why?')
})

test('a resumed session has the review back, comments and all', async ($, on) => {
  const { fake, ui } = await reviewing($, on)
  const field = (await ui.find({ type: 'Input' }))?.key ?? ''

  await ui.input({ key: field, text: 'Why?' })
  await $.session.start({ cwd: '/w/app', surface: 'desktop', isInteractive: true })
  await fake.clock.settle()

  const said = await words(ui)

  expect(said).toContain('First')
  expect(said).toContain('Why?')
  expect(await ui.find({ type: 'Code' })).toBeDefined()
})

test('code that changed between sessions is noticed at the start', async ($, on) => {
  const { fake, w, ui } = await reviewing($, on)

  w.repos['/w/app']!.diff = A + B2
  await $.session.start({ cwd: '/w/app', surface: 'desktop', isInteractive: true })
  await fake.clock.settle()
  expect(await words(ui)).toContain(STALE)
})

test('when the saved changes are gone, the pane offers a new guide', async ($, on) => {
  const { fake } = await reviewing($, on)

  for (const path of [...fake.files.keys()]) fake.files.delete(path)
  await $.session.start({ cwd: '/w/app', surface: 'desktop', isInteractive: true })
  await fake.clock.settle()

  // A pane drawn since the restart: the one before it still shows what it had.
  const ui = await pane($, 'terminal')

  expect(await words(ui)).toContain('are no longer saved. Write a new guide')
  await ui.press({ key: 'guide:update' })
  await fake.clock.settle()
  expect(await words(ui)).toContain('Section 1 of 2')
})

test('a guide cut off by a restart says so and can be tried again', async ($, on) => {
  const { fake, w, ui } = await reviewing($, on)

  w.model = { gate: new Promise<void>(() => undefined) }
  await turn($, fake, () => {
    w.repos['/w/app']!.diff = A + B2
  })
  await ui.press({ key: 'guide:update' })
  await fake.clock.settle()
  await $.session.start({ cwd: '/w/app', surface: 'desktop', isInteractive: true })
  await fake.clock.settle()
  expect(await words(ui)).toContain("The guide wasn't updated: Claude Code restarted")
})

test('saved changes older than a month are removed, and nothing else in the folder', async ($, on) => {
  const DAY = 86_400_000
  const old = `${DATA}/changes-old.json`
  const recent = `${DATA}/changes-recent.json`
  const other = `${DATA}/notes.json`
  const fake = await start($, on, {
    root: '/w/app',
    repos: { '/w/app': { diff: '' } },
    files: { [old]: '{}', [recent]: '{}', [other]: '{}' },
    writtenMs: { [old]: NOW - 31 * DAY, [recent]: NOW - 2 * DAY, [other]: NOW - 90 * DAY },
  })

  await fake.clock.settle()
  expect([...fake.files.keys()]).toEqual([recent, other])
})

test('/guided-review opens a guide that is still right without writing it again', async ($, on) => {
  const { fake, ui } = await reviewing($, on)

  await command($)
  await fake.clock.settle()
  expect(fake.models).toHaveLength(1)
  expect(await words(ui)).toContain('Section 1 of 2')
})
