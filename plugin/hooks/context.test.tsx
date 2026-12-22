// What the guide is written from besides the diff: the person's messages and
// the tickets they name.

import { expect, test } from 'claude-code/testing'

import type { FakeWorld, Machine, TestEngine } from './fake-machine'
import { added, change, command, pane, row, say, start, turn, words } from './fake-machine'

const world = (more: Partial<FakeWorld> = {}): FakeWorld => ({
  root: '/w/app',
  repos: { '/w/app': { diff: '' } },
  ...more,
})

/** Has Claude change a file and starts the review; what the model was asked. */
async function review($: TestEngine, fake: Machine, w: FakeWorld) {
  await turn($, fake, () => {
    w.repos['/w/app']!.diff = change('src/a.ts', added(40))
  })
  await (await row($)).press({ key: 'offer:start' })
  await fake.clock.settle()

  return fake.models[0]?.prompt ?? ''
}

test('the guide gets every message the person sent, and not what the mod or a schedule sent', async ($, on) => {
  const w = world()
  const fake = await start($, on, w)

  await say($, 'Add a parser')
  await say($, 'Make it handle tabs')
  await $.prompt.submit({ text: 'Tick', wait: true, origin: { kind: 'scheduled-trigger' } })

  const prompt = await review($, fake, w)

  expect(prompt).toContain('Add a parser')
  expect(prompt).toContain('Make it handle tabs')
  expect(prompt).not.toContain('Tick')
})

test('running the review command is not a request about the code', async ($, on) => {
  const w = world()
  const fake = await start($, on, w)

  await say($, 'Add a parser')
  await say($, '/guided-review')
  w.repos['/w/app']!.diff = change('src/a.ts', added(40))
  await command($)
  await fake.clock.settle()
  expect(fake.models[0]?.prompt).toContain('Add a parser')
  expect(fake.models[0]?.prompt).not.toContain('/guided-review')
})

test('a ticket Claude read with a connected tool is in the prompt', async ($, on) => {
  const w = world({ tools: { mcp__linear__get_issue: 'APP-12: Tabs break the parser' } })
  const fake = await start($, on, w)

  await say($, 'Fix https://linear.app/acme/issue/APP-12/tabs')
  await $.tool.call({ tool: 'mcp__linear__get_issue', id: 'APP-12' } as never)

  expect(await review($, fake, w)).toContain('APP-12: Tabs break the parser')
  expect(await words(await pane($))).not.toContain("wasn't read")
})

test('a GitHub issue nobody read is read with gh', async ($, on) => {
  const w = world({ issues: { 'acme/app#7': { title: 'Tabs', body: 'They break.' } } })
  const fake = await start($, on, w)

  await say($, 'Fix https://github.com/acme/app/issues/7')
  expect(await review($, fake, w)).toContain('Tabs\n\nThey break.')
  expect(await words(await pane($))).not.toContain("wasn't read")
})

test('a linked ticket nothing could read is named in the pane', async ($, on) => {
  const w = world()
  const fake = await start($, on, w)

  await say($, 'Fix https://linear.app/acme/issue/APP-12/tabs')
  await review($, fake, w)
  expect(await words(await pane($))).toContain(
    "APP-12 wasn't read in this session, so the guide doesn't use it.",
  )
})

test('the text of many tickets is shortened to keep them all', async ($, on) => {
  const w = world({ tools: { mcp__linear__get_issue: 'x'.repeat(8000) } })
  const fake = await start($, on, w)
  const ids = Array.from({ length: 24 }, (_, i) => `APP-${i + 1}`)

  await say($, ids.map(id => `https://linear.app/acme/issue/${id}/x`).join(' '))
  for (const id of ids) await $.tool.call({ tool: 'mcp__linear__get_issue', id } as never)
  await review($, fake, w)
  expect(await words(await pane($))).not.toContain('read in this session')
})
