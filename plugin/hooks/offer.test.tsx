// The row above the prompt: when it offers a review, and when it stays away.

import { expect, test } from 'claude-code/testing'

import type { FakeWorld } from './fake-machine'
import { added, change, row, say, start, turn, words } from './fake-machine'

const world = (diff = ''): FakeWorld => ({ root: '/w/app', repos: { '/w/app': { diff } } })
const BIG = change('src/a.ts', [...added(30), '-old']) + change('src/b.ts', added(5))

test('after a turn that changed files, the row offers a review and says how much changed', async ($, on) => {
  const w = world()
  const fake = await start($, on, w)
  const ui = await row($)

  expect(await words(ui)).toBe('')
  await turn($, fake, () => {
    w.repos['/w/app']!.diff = BIG
  })
  expect(await words(ui)).toBe('2 files changed +35 −1 Not now Start guided review')
  // The offer itself spends nothing.
  expect(fake.models).toEqual([])
})

test('a turn that changed nothing offers nothing, whatever was there before', async ($, on) => {
  const fake = await start($, on, world(BIG))

  await turn($, fake)
  expect(await words(await row($))).toBe('')
})

test('a change of a few lines is not worth a guide', async ($, on) => {
  const w = world()
  const fake = await start($, on, w)

  await turn($, fake, () => {
    w.repos['/w/app']!.diff = change('src/a.ts', added(19))
  })
  expect(await words(await row($))).toBe('')
})

test(
  'how many lines are worth it is an option',
  { options: { offerMinLines: 5 } },
  async ($, on) => {
    const w = world()
    const fake = await start($, on, w)

    await turn($, fake, () => {
      w.repos['/w/app']!.diff = change('src/a.ts', added(5))
    })
    expect(await words(await row($))).toContain('1 file changed +5')
  },
)

test('a turn the person stopped offers nothing', async ($, on) => {
  const w = world()
  const fake = await start($, on, w)

  await turn(
    $,
    fake,
    () => {
      w.repos['/w/app']!.diff = BIG
    },
    { reason: 'aborted' },
  )
  expect(await words(await row($))).toBe('')
})

test('the offer can be turned off', { options: { offer: false } }, async ($, on) => {
  const w = world()
  const fake = await start($, on, w)

  await turn($, fake, () => {
    w.repos['/w/app']!.diff = BIG
  })
  expect(await words(await row($))).toBe('')
})

test('Not now clears the row until the code changes again', async ($, on) => {
  const w = world()
  const fake = await start($, on, w)
  const ui = await row($)
  const write = (diff: string) => () => {
    w.repos['/w/app']!.diff = diff
  }

  await turn($, fake, write(BIG))
  await ui.press({ key: 'offer:dismiss' })
  expect(await words(ui)).toBe('')

  // Undone and redone: the same changes the person turned down.
  await turn($, fake, write(''))
  await turn($, fake, write(BIG))
  expect(await words(ui)).toBe('')

  await turn($, fake, write(BIG + change('src/c.ts', added(1))))
  expect(await words(ui)).toContain('3 files changed')
})

test("the person's next message clears the row", async ($, on) => {
  const w = world()
  const fake = await start($, on, w)
  const ui = await row($)

  await turn($, fake, () => {
    w.repos['/w/app']!.diff = BIG
  })
  await say($, 'Now the docs')
  expect(await words(ui)).toBe('')
})

test('a repository inside the workspace is offered by name', async ($, on) => {
  const w: FakeWorld = {
    root: '/w',
    repos: { '/w': { diff: '' }, '/w/web': { diff: '' }, '/w/api': { diff: BIG } },
  }
  const fake = await start($, on, w)
  const ui = await row($)

  await turn($, fake, () => {
    w.repos['/w/web']!.diff = BIG
  })
  // api had its changes before the turn.
  expect(await words(ui)).toBe('2 files changed in web +35 −1 Not now Start guided review')
})

test('changes in several repositories are one offer', async ($, on) => {
  const w: FakeWorld = { root: '/w', repos: { '/w/web': { diff: '' }, '/w/api': { diff: '' } } }
  const fake = await start($, on, w)

  await turn($, fake, () => {
    w.repos['/w/web']!.diff = BIG
    w.repos['/w/api']!.diff = change('a.go', added(40))
  })
  expect(await words(await row($))).toBe(
    '3 files changed in 2 repositories +75 −1 Not now Start guided review',
  )
})

test('a repository outside the workspace is offered once Claude edits a file in it', async ($, on) => {
  const w: FakeWorld = {
    root: '/w/app',
    repos: { '/w/app': { diff: '' }, '/x/lib': { diff: BIG } },
  }
  const fake = await start($, on, w)

  await turn($, fake, async () => {
    await $.tool.call({
      tool: 'Edit',
      file_path: '/x/lib/src/a.ts',
      old_string: 'a',
      new_string: 'b',
    })
  })
  expect(await words(await row($))).toContain('2 files changed in lib')
})
