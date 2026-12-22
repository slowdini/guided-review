// The review itself: writing the guide, stepping through it, and what the pane
// says at each point.

import { expect, test } from 'claude-code/testing'

import type { FakeWorld } from './fake-machine'
import { added, CLOSER, change, command, pane, row, say, start, turn, words } from './fake-machine'

const A = change(
  'src/parse/a.ts',
  ['-const old = 1', '+const fresh = 2', ' return'],
  'function a() {',
)
const B = change('src/b.ts', added(20))
const T = change('src/a.test.ts', added(8, 'check'))

export const GUIDE = {
  title: 'Add a parser',
  sections: [
    { title: 'The parser', summary: 'Reads the input.', kind: 'core', hunks: ['h1'] },
    { title: 'Its callers', summary: 'They call it.', kind: 'supporting', hunks: ['h2'] },
    { title: 'Tests', summary: 'They check it.', kind: 'tests', hunks: ['h3'] },
  ],
}

const world = (): FakeWorld => ({
  root: '/w/app',
  repos: { '/w/app': { diff: '', subjects: ['Add a parser'] } },
  model: { reply: JSON.stringify(GUIDE) },
})

const write = (w: FakeWorld, diff: string) => () => {
  w.repos['/w/app']!.diff = diff
}

/** A held promise and what lets it go. */
function gate() {
  let open = () => {}
  const held = new Promise<void>(resolve => {
    open = resolve
  })

  return { held, open }
}

test('Start guided review opens the pane in front and asks Haiku for a guide', async ($, on) => {
  const w = world()
  const fake = await start($, on, w)

  await say($, 'Add a parser for the thing')
  await turn($, fake, write(w, A + B + T))
  await (await row($)).press({ key: 'offer:start' })
  await fake.clock.settle()

  expect(fake.opened).toEqual([{ id: 'guided-review', focus: true }])
  expect(fake.models).toHaveLength(1)
  expect(fake.models[0]).toMatchObject({ model: 'claude-haiku-5-5', effort: 'medium' })
  expect(fake.models[0]?.prompt).toContain('Add a parser for the thing')
  expect(fake.models[0]?.prompt).toContain('<hunk id="h3">')
})

test(
  'the model and its effort are options',
  {
    options: { guideModel: 'claude-sonnet-5-6', guideEffort: 'low' },
  },
  async ($, on) => {
    const w = world()
    const fake = await start($, on, w)

    await turn($, fake, write(w, A + B))
    await (await row($)).press({ key: 'offer:start' })
    await fake.clock.settle()
    expect(fake.models[0]).toMatchObject({ model: 'claude-sonnet-5-6', effort: 'low' })
  },
)

test(
  'while the guide is written, the pane lists the files and the row opens the pane',
  { plugins: [CLOSER] },
  async ($, on) => {
    const { held, open } = gate()
    const w = world()
    w.model = { ...w.model, gate: held }
    const fake = await start($, on, w)
    const above = await row($)

    await turn($, fake, write(w, A + B + T))
    void above.press({ key: 'offer:start' })
    await fake.clock.settle()

    const ui = await pane($)
    const said = await words(ui)

    expect(said).toContain('Haiku is grouping 3 files into sections')
    expect(said).toContain('a.ts src/parse/')
    expect(said).toContain('a.test.ts src/')
    // Every file is folded, so nothing is long while there is nothing to read by.
    expect(await ui.findAll({ type: 'Code' })).toHaveLength(0)

    // The pane says it already; once it's closed the row does.
    expect(await words(above)).toBe('')
    await command($, 'close-pane')
    expect(await words(above)).toContain('Writing the review guide Open review')

    open()
    await fake.clock.settle()
    expect(await words(ui)).toContain('Add a parser')
  },
)

async function reviewing(
  $: Parameters<typeof start>[0],
  on: Parameters<typeof start>[1],
  w = world(),
  diff = A + B + T,
) {
  const fake = await start($, on, w)

  await turn($, fake, write(w, diff))
  await (await row($)).press({ key: 'offer:start' })
  await fake.clock.settle()

  return { fake, w, ui: await pane($) }
}

test('the pane opens on the first section, with its files and their diffs', async ($, on) => {
  const { ui } = await reviewing($, on)
  const said = await words(ui)

  expect(said).toContain('Add a parser')
  expect(said).toContain('3 files changed in app since dev +29 −1')
  expect(said).toContain('Section 1 of 3, 0 reviewed')
  expect(said).toContain('The parser')
  expect(said).toContain('Reads the input.')
  expect(said).not.toContain('Its callers Previous')

  const [code, ...others] = await ui.findAll({ type: 'Code' })

  expect(others).toHaveLength(0)
  expect(code?.props).toMatchObject({ format: 'diff', path: 'src/parse/a.ts' })
  expect(code?.props.source).toBe(
    '@@ -1,2 +1,2 @@ function a() {\n-const old = 1\n+const fresh = 2\n return',
  )
})

test('Reviewed marks the section and goes on, to a finish that counts them', async ($, on) => {
  const { ui } = await reviewing($, on)

  expect(await words(ui)).toContain('Reviewed, go to next Its callers')
  await ui.press({ key: 'reviewed' })
  expect(await words(ui)).toContain('Section 2 of 3, 1 reviewed')
  await ui.press({ key: 'next' })
  expect(await words(ui)).toContain('Section 3 of 3, 1 reviewed')
  expect(await words(ui)).toContain('Reviewed, finish')
  await ui.press({ key: 'reviewed' })
  expect(await words(ui)).toContain('2 of 3 sections reviewed')
  expect(await words(ui)).toContain('You left no comments, so there is nothing to send.')
  await ui.press({ key: 'back' })
  // The one that was skipped.
  expect(await words(ui)).toContain('Section 2 of 3, 2 reviewed')
})

test('a section shows its tests after the code they are for', async ($, on) => {
  const w = world()
  const code = change('src/z.ts', added(20))

  w.model = {
    reply: JSON.stringify({
      ...{ title: 'One' },
      sections: [{ title: 'All', summary: 'All.', kind: 'core', hunks: ['h1', 'h2'] }],
    }),
  }

  const { ui } = await reviewing($, on, w, T + code)

  expect(await words(ui)).toMatch(/z\.ts src\/.*a\.test\.ts src\//)
})

test('Previous goes back, and is not offered on the first section', async ($, on) => {
  const { ui } = await reviewing($, on)

  expect(await ui.find({ key: 'previous' })).toBeUndefined()
  await ui.press({ key: 'next' })
  await ui.press({ key: 'previous' })
  expect(await words(ui)).toContain('Section 1 of 3')
})

test('the list of sections opens, goes to one, and marks one', async ($, on) => {
  const { ui } = await reviewing($, on)

  expect(await ui.find({ key: 'go:2' })).toBeUndefined()
  await ui.press({ key: 'sections' })
  await ui.press({ key: 'mark:1' })
  expect(await words(ui)).toContain('Section 1 of 3, 1 reviewed')
  await ui.press({ key: 'mark:1' })
  expect(await words(ui)).toContain('Section 1 of 3, 0 reviewed')
  await ui.press({ key: 'go:2' })
  expect(await words(ui)).toContain('Section 3 of 3')
  // Going somewhere closes the list, so the section is on screen.
  expect(await ui.find({ key: 'go:2' })).toBeUndefined()
})

test('test files start folded, and a press on the name opens or folds a file', async ($, on) => {
  const { ui } = await reviewing($, on)

  await ui.press({ key: 'fold:src/parse/a.ts' })
  expect(await ui.findAll({ type: 'Code' })).toHaveLength(0)
  await ui.press({ key: 'next' })
  await ui.press({ key: 'next' })
  expect(await ui.findAll({ type: 'Code' })).toHaveLength(0)
  await ui.press({ key: 'fold:src/a.test.ts' })
  expect(await ui.findAll({ type: 'Code' })).toHaveLength(1)
})

test('a file longer than one drawing holds is read in parts', async ($, on) => {
  const w = world()
  w.model = {}
  const long = change('src/long.ts', added(12_000, 'const something = something'))
  const fake = await start($, on, w)

  await turn($, fake, write(w, long))
  await (await row($)).press({ key: 'offer:start' })
  await fake.clock.settle()

  const ui = await pane($)
  const source = async () => String((await ui.find({ type: 'Code' }))?.props.source)
  const first = await source()

  expect(first.length < 90_000).toBe(true)
  expect(await words(ui)).toMatch(/Part 1 of \d+ Next part/)
  await ui.press({ key: 'part:next:src/long.ts' })
  expect(await source()).not.toBe(first)
  expect(await words(ui)).toMatch(/Part 2 of \d+ Previous part Next part/)
})

test('a section of many long files stays within what one drawing holds', async ($, on) => {
  const w = world()
  w.model = {}
  const many = Array.from({ length: 40 }, (_, i) => change(`src/f${i}.ts`, added(900, 'const x =')))
  const fake = await start($, on, w)

  await turn($, fake, write(w, many.join('')))
  await (await row($)).press({ key: 'offer:start' })
  await fake.clock.settle()

  const ui = await pane($)

  // Drawn at all: past the limit the engine refuses the whole tree.
  expect(await words(ui)).toContain('f39.ts src/')
  expect((await ui.findAll({ type: 'Code' })).length > 1).toBe(true)
})

test('when the guide fails, the pane says why, keeps the files, and tries again', async ($, on) => {
  const w = world()
  w.model = { result: { isAnswered: false, reason: 'aborted', usage: undefined } as never }
  const { fake, ui } = await reviewing($, on, w)

  expect(await words(ui)).toContain(
    "The guide wasn't written: Haiku didn't answer within 2 minutes.",
  )
  await ui.press({ key: 'fold:src/b.ts' })
  expect(await ui.findAll({ type: 'Code' })).toHaveLength(1)

  w.model = { reply: JSON.stringify(GUIDE) }
  await ui.press({ key: 'guide:retry' })
  await fake.clock.settle()
  expect(await words(ui)).toContain('Section 1 of 3')
})

test('a reply that is no guide, and a model that refuses the call, are failures too', async ($, on) => {
  const w = world()
  w.model = { reply: 'Sure!' }
  const { fake, ui } = await reviewing($, on, w)

  expect(await words(ui)).toContain("The guide wasn't written: Haiku's answer wasn't a guide.")
  w.model = { rejects: 'claude-haiku-5-5 is not on the allowlist' }
  await ui.press({ key: 'guide:retry' })
  await fake.clock.settle()
  expect(await words(ui)).toContain('claude-haiku-5-5 is not on the allowlist')
})

test('/guided-review reviews what is there, whoever wrote it', async ($, on) => {
  const w = world()
  w.repos['/w/app']!.diff = A + B + T
  const fake = await start($, on, w)

  await command($)
  await fake.clock.settle()
  expect(fake.models).toHaveLength(1)

  // Open again: the guide for these changes is already written.
  const ui = await pane($)
  await ui.press({ key: 'next' })
  await command($)
  await fake.clock.settle()
  expect(fake.models).toHaveLength(1)
  expect(await words(ui)).toContain('Section 2 of 3')
})

test('/guided-review with nothing changed says so and opens nothing', async ($, on) => {
  const fake = await start($, on, world())
  const { text } = await command($)

  expect(text).toBe('Nothing to review: app has no changes since dev.')
  expect(fake.opened).toEqual([])
})

test("/guided-review says what git says when it can't read the changes", async ($, on) => {
  const w = world()
  w.repos['/w/app']!.fails = 'fatal: bad object baseoid'
  await start($, on, w)
  const { text } = await command($)

  expect(text).toBe("Couldn't read the changes in app: bad object baseoid.")
})

test('changes in two repositories are picked between, each with its own guide', async ($, on) => {
  const w: FakeWorld = { root: '/w', repos: { '/w/web': { diff: '' }, '/w/api': { diff: '' } } }
  const fake = await start($, on, w)

  await turn($, fake, () => {
    w.repos['/w/web']!.diff = B
    w.repos['/w/api']!.diff = change('main.go', added(50))
  })
  await (await row($)).press({ key: 'offer:start' })
  await fake.clock.settle()

  const ui = await pane($)

  // The larger change first, and only it has cost anything.
  expect((await ui.find({ key: 'repo' }))?.props.value).toBe('/w/api')
  expect(await words(ui)).toContain('main.go')
  expect(fake.models).toHaveLength(1)

  await ui.select({ key: 'repo', value: '/w/web' })
  expect(await words(ui)).toContain('1 file changed since dev +20')
  expect(fake.models).toHaveLength(1)
  await ui.press({ key: 'guide:write' })
  await fake.clock.settle()
  expect(fake.models).toHaveLength(2)
  expect(await words(ui)).toContain('Section 1 of 1')
})

test('/guided-review while the guide is written opens the pane and asks no second time', async ($, on) => {
  const { held, open } = gate()
  const w = { ...world(), model: { reply: JSON.stringify(GUIDE), gate: held } }
  const fake = await start($, on, w)

  write(w, A + B + T)()
  await command($)
  await fake.clock.settle()
  await command($)
  await fake.clock.settle()
  open()
  await fake.clock.settle()
  expect(fake.models).toHaveLength(1)
  expect(await words(await pane($))).toContain('Section 1 of 3')
})

test('a change with no diff to show needs no model', async ($, on) => {
  const w = world()
  const fake = await start($, on, w)

  write(w, change('package-lock.json', added(40)))()
  await command($)
  await fake.clock.settle()
  expect(fake.models).toHaveLength(0)
  expect(await words(await pane($))).toContain('Files without a diff')
})

test('whatever goes wrong while the guide is written, the pane says so and tries again', async ($, on) => {
  const w = world()
  const huge = { ...GUIDE, title: 'x'.repeat(150_000) }
  const fake = await start($, on, w)

  w.model = { reply: JSON.stringify(huge) }
  write(w, A + B + T)()
  await command($)
  await fake.clock.settle()

  const ui = await pane($)

  expect(await words(ui)).toContain("✗ The guide wasn't written")
  w.model = { reply: JSON.stringify(GUIDE) }
  await ui.press({ key: 'guide:retry' })
  await fake.clock.settle()
  expect(await words(ui)).toContain('Section 1 of 3')
})
