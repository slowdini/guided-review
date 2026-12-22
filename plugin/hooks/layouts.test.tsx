// The same review in the pane's other shapes: the whole window, the terminal
// and the small widget.

import type { RenderSurface } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import type { FakeWorld, TestEngine } from './fake-machine'
import { added, change, pane, row, start, turn, words } from './fake-machine'

const DIFF =
  change('src/a.ts', added(20, 'a')) +
  change('src/b.ts', added(20, 'b')) +
  change('src/c.ts', added(20, 'c'))

const GUIDE = JSON.stringify({
  title: 'Letters',
  sections: [
    { title: 'First', summary: 'One.', kind: 'core', hunks: ['h1'] },
    { title: 'Second', summary: 'Two.', kind: 'core', hunks: ['h2', 'h3'] },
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

  return fake
}

test('Full window asks for it from the side, and Back to side panel puts it back', async ($, on) => {
  const fake = await reviewing($, on)

  await (await pane($)).press({ key: 'size' })
  // Twice: the app ignores a second full request in a row without the plain one between.
  expect(fake.opened.slice(1)).toEqual([
    { id: 'guided-review' },
    { id: 'guided-review', placement: 'full' },
  ])
})

test('with the whole window, the sections stand beside the one on screen', async ($, on) => {
  const fake = await reviewing($, on)
  const ui = await pane($, 'desktop', { placement: 'full', bodyColumns: 160 })
  const said = await words(ui)

  expect(said).toContain('Back to side panel')
  // The list needs no opening here, and nothing opens or closes it.
  expect(said).toContain('First +20 −0 ☐ Second +40 −0')
  expect(await ui.find({ key: 'sections' })).toBeUndefined()
  await ui.press({ key: 'go:1' })
  expect(await words(ui)).toContain('Two.')
  await ui.press({ key: 'size' })
  expect(fake.opened.slice(1)).toEqual([{ id: 'guided-review' }])
})

test('a full window too narrow for two columns keeps one', async ($, on) => {
  await reviewing($, on)

  const ui = await pane($, 'desktop', { placement: 'full', bodyColumns: 70 })

  expect(await ui.find({ key: 'sections' })).toBeDefined()
})

test('only the whole window on desktop brings room around its edge', async ($, on) => {
  await reviewing($, on)

  const edge = async (...[surface, size]: [RenderSurface, Parameters<typeof pane>[2]]) => {
    const ui = await pane($, surface, size)
    const { props } = (await ui.drawn()) as { props?: { paddingX?: number; paddingY?: number } }

    await ui.unmount()

    return [props?.paddingX, props?.paddingY]
  }

  expect(await edge('desktop', { placement: 'full', bodyColumns: 160 })).toEqual([2, 1])
  expect(await edge('desktop', { placement: 'full', bodyColumns: 70 })).toEqual([2, 1])
  expect(await edge('desktop', { placement: 'dock' })).toEqual([undefined, undefined])
  expect(await edge('terminal', { placement: 'full' })).toEqual([undefined, undefined])
})

test('the terminal scrolls the section between a header and buttons that stay', async ($, on) => {
  await reviewing($, on)

  const ui = await pane($, 'terminal', { bodyColumns: 80, bodyRows: 40 })
  const said = await words(ui)

  expect(await ui.findAll({ type: 'Box' })).toBeDefined()
  expect(said).toContain('▸ Section 1 of 2, 0 reviewed No comments')
  expect(said).toMatch(/Reviewed, go to next Next Comment on a\.ts/)
  // The app has no window to fill here.
  expect(await ui.find({ key: 'size' })).toBeUndefined()
  // A field in the scrolled part would scroll away with it.
  expect(await ui.find({ type: 'Input' })).toBeUndefined()
})

test("the terminal's bar is as wide as the pane", async ($, on) => {
  await reviewing($, on)

  const ui = await pane($, 'terminal', { bodyColumns: 80, bodyRows: 40 })
  const bar = await ui.find({ type: 'Text', text: /^[━ ]+$/ })

  expect(bar?.text).toHaveLength(80)
  // A third of the lines, then two thirds.
  expect(bar?.text.indexOf(' ')).toBe(26)
})

test('on the terminal a comment is written under the diff, on the file picked', async ($, on) => {
  const fake = await reviewing($, on)
  const ui = await pane($, 'terminal', { bodyColumns: 80, bodyRows: 40 })

  await ui.press({ key: 'next' })
  await ui.press({ key: 'comment:open' })
  await ui.select({ key: 'comment:file', value: 'src/c.ts' })

  const field = await ui.find({ type: 'Input' })

  expect(field?.props.placeholder).toBe('Comment on c.ts')
  await ui.input({ key: field?.key ?? '', text: 'Why?' })
  expect(await ui.find({ type: 'Input' })).toBeUndefined()
  expect(await words(ui)).toContain('Whole file Edit Delete Why?')
  await ui.press({ key: 'send' })
  expect(fake.sent[0]?.text).toContain('src/c.ts\nWhy?')
})

test("on the terminal, Edit opens the comment's field again", async ($, on) => {
  await reviewing($, on)

  const ui = await pane($, 'terminal', { bodyColumns: 80, bodyRows: 40 })

  await ui.press({ key: 'comment:open' })
  await ui.input({ key: (await ui.find({ type: 'Input' }))?.key ?? '', text: 'Why?' })
  await ui.press({ key: (await ui.find({ type: 'Button', text: 'Edit' }))?.key ?? '' })
  expect((await ui.find({ type: 'Input' }))?.props.value).toBe('Why?')
})

test('on the terminal, the keyboard stays on the control pressed, or goes to what follows it', async ($, on) => {
  const fake = await reviewing($, on)
  const ui = await pane($, 'terminal', { bodyColumns: 80, bodyRows: 40 })
  const field = async () => (await ui.find({ type: 'Input' }))?.key ?? 'no field'
  /** Where the keyboard went in one step. */
  const moved = async (act: () => Promise<unknown>) => {
    fake.focused.length = 0
    await act()
    await fake.clock.advance(100)
    // Once at the press and once after the redraw, which can move it along.
    expect(fake.focused).toHaveLength(2)

    return [...new Set(fake.focused)]
  }

  expect(await moved(() => ui.press({ key: 'comment:open' }))).toEqual([await field()])
  expect(await moved(() => ui.press({ key: 'comment:cancel' }))).toEqual(['comment:open'])
  await moved(() => ui.press({ key: 'comment:open' }))
  const key = await field()
  expect(await moved(() => ui.input({ key, text: 'Why?' }))).toEqual(['comment:open'])
  expect(await moved(() => ui.press({ key: 'next' }))).toEqual(['next'])
  expect(await moved(() => ui.press({ key: 'previous' }))).toEqual(['next'])
  expect(await moved(() => ui.press({ key: 'reviewed' }))).toEqual(['reviewed'])
  expect(await moved(() => ui.press({ key: 'reviewed' }))).toEqual(['send'])
  expect(await moved(() => ui.press({ key: 'send' }))).toEqual(['back'])
  expect(await moved(() => ui.press({ key: 'back' }))).toEqual(['reviewed'])
  await ui.press({ key: 'sections' })
  expect(await moved(() => ui.press({ key: 'go:1' }))).toEqual(['sections'])
})

test("starting from the terminal's row asks for the keyboard again once the row is gone", async ($, on) => {
  const w: FakeWorld = { root: '/w/app', repos: { '/w/app': { diff: '' } } }
  const fake = await start($, on, w)

  await turn($, fake, () => {
    w.repos['/w/app']!.diff = DIFF
  })
  await (await row($, 'terminal')).press({ key: 'offer:start' })
  // The first is refused while the row's own button holds the keyboard.
  await fake.clock.advance(200)
  expect(fake.opened).toEqual([
    { id: 'guided-review', focus: true },
    { id: 'guided-review', focus: true },
  ])
})

test('on desktop the keyboard stays where the person has it', async ($, on) => {
  const fake = await reviewing($, on)
  const ui = await pane($)

  await ui.press({ key: 'reviewed' })
  await ui.press({ key: 'reviewed' })
  await ui.press({ key: 'back' })
  expect(fake.focused).toEqual([])
})

test('the widget says where the review is, with nothing to press', async ($, on) => {
  await reviewing($, on)

  const ui = await pane($, 'desktop', { placement: 'widget', bodyColumns: 30, bodyRows: 4 })

  expect(await words(ui)).toBe('Section 1 of 2 No comments')
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
})
