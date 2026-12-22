import { expect, test } from 'claude-code/testing'

import type { Guide, ReviewFile, Snapshot } from '../types'
import { parseDiff } from './diff'
import {
  buildPrompt,
  carryMarks,
  changedFiles,
  modelName,
  PROMPT_CHARS,
  readGuide,
  SCHEMA,
} from './guide'

const change = (path: string, lines: string[]) => `diff --git a/${path} b/${path}
--- a/${path}
+++ b/${path}
@@ -0,0 +1,${lines.length} @@
${lines.map(line => `+${line}`).join('\n')}
`
const LOGO = 'diff --git a/logo.png b/logo.png\nBinary files a/logo.png and b/logo.png differ\n'

function snapshotOf(patch: string): Snapshot {
  const files: ReviewFile[] = parseDiff(patch)

  return {
    ...{ root: '/w/app', name: 'app', base: 'dev', files, added: 0, removed: 0, hash: 'x' },
    subjects: ['Add the parser'],
    notes: [],
  }
}

const SMALL = snapshotOf(change('src/a.ts', ['a']) + change('src/b.ts', ['b']) + LOGO)
const reply = (sections: unknown[]) =>
  JSON.stringify({ title: 'Add a parser', overview: 'It parses.', sections })
const section = (title: string, hunks: string[], kind = 'core') => ({
  title,
  summary: `About ${title}.`,
  kind,
  hunks,
})

test('the prompt holds the request, the tickets, the commits and every numbered hunk', () => {
  const { prompt } = buildPrompt(
    SMALL,
    ['Add a parser', 'Make it fast'],
    [
      { id: 'APP-1', isLinked: true, text: 'Parse the thing' },
      { id: 'APP-2', isLinked: true, text: null },
    ],
  )

  expect(prompt).toContain('<request>\nAdd a parser\n\nMake it fast\n</request>')
  expect(prompt).toContain('<ticket id="APP-1">\nParse the thing\n</ticket>')
  expect(prompt).not.toContain('APP-2')
  expect(prompt).toContain('<commits>\nAdd the parser\n</commits>')
  expect(prompt).toContain('<file path="src/a.ts" status="modified" added="1" removed="0">')
  expect(prompt).toContain('<hunk id="h2">\n@@ -0,0 +1,1 @@\n+b\n</hunk>')
  expect(prompt).toContain('Assign every hunk id, h1 to h2, to exactly one section.')
})

test('a file without a diff is named, and has no hunk to place', () => {
  const { prompt } = buildPrompt(SMALL, [], [])

  expect(prompt).toContain('<also-changed>\nlogo.png\n</also-changed>')
  expect(prompt).toContain("<request>\nThe developer's request isn't known.\n</request>")
  expect(prompt).not.toContain('<tickets>')
})

test('a change too long to send has its largest files cut first, and names them', () => {
  const long = Array.from({ length: 20_000 }, (_, i) => `const line${i} = ${i}`)
  const { prompt, cut } = buildPrompt(
    snapshotOf(change('src/big.ts', long) + change('src/a.ts', ['kept whole'])),
    [],
    [],
  )

  expect(prompt.length <= PROMPT_CHARS).toBe(true)
  expect(cut).toEqual(['src/big.ts'])
  expect(prompt).toContain('+const line0 = 0')
  expect(prompt).toContain('(19800 more lines not shown)')
  expect(prompt).toContain('+kept whole')
})

test('however many files there are, the prompt keeps to its limit and names every hunk', () => {
  const lines = Array.from({ length: 300 }, (_, i) => `const line${i} = 'some text to fill it'`)
  const patch = Array.from({ length: 120 }, (_, i) => change(`src/f${i}.ts`, lines)).join('')
  const { prompt } = buildPrompt(snapshotOf(patch), [], [])

  expect(prompt.length <= PROMPT_CHARS).toBe(true)
  for (let i = 1; i <= 120; i++) expect(prompt.includes(`<hunk id="h${i}">`)).toBe(true)
})

test('a guide is read as the model wrote it', () => {
  const read = readGuide(
    reply([section('Parser', ['h1']), section('Tests', ['h2'], 'tests')]),
    snapshotOf(change('src/a.ts', ['a']) + change('src/b.ts', ['b'])),
  )

  expect(read).toEqual({
    title: 'Add a parser',
    overview: 'It parses.',
    sections: [
      { title: 'Parser', summary: 'About Parser.', kind: 'core', hunks: ['h1'], files: [] },
      { title: 'Tests', summary: 'About Tests.', kind: 'tests', hunks: ['h2'], files: [] },
    ],
  })
})

test('a hunk the model missed gets a section of its own', () => {
  const read = readGuide(reply([section('Parser', ['h2'])]), SMALL)
  const missed = read?.sections.find(one => one.kind === 'missed')

  expect(missed?.title).toBe('Not covered by the guide')
  expect(missed?.hunks).toEqual(['h1'])
})

test('files with no diff to show are listed last', () => {
  const read = readGuide(reply([section('Parser', ['h1', 'h2'])]), SMALL)

  expect(read?.sections.map(one => one.kind)).toEqual(['core', 'other'])
  expect(read?.sections.at(-1)?.files).toEqual(['logo.png'])
})

test('a hunk placed twice stays where it was first, and made-up hunks go', () => {
  const read = readGuide(
    reply([section('One', ['h2', 'h1', 'h99']), section('Two', ['h2']), section('Three', [])]),
    snapshotOf(change('src/a.ts', ['a']) + change('src/b.ts', ['b'])),
  )

  expect(read?.sections.map(one => [one.title, one.hunks])).toEqual([['One', ['h1', 'h2']]])
})

test('a reply in a code fence is read, and backticks are taken out of the words', () => {
  const text = `\`\`\`json\n${reply([{ ...section('Parser', ['h1', 'h2']), summary: 'Calls `run`.' }])}\n\`\`\``

  expect(readGuide(text, SMALL)?.sections[0]?.summary).toBe('Calls run.')
})

test('a reply that is no guide is none', () => {
  for (const text of [
    '',
    'Sure! Here is',
    '{}',
    '[]',
    '{"title":"x","overview":"y","sections":3}',
  ]) {
    expect(readGuide(text, SMALL)).toBeNull()
  }
})

test('the schema is one the API takes: every object closed and every field required', () => {
  const check = (node: Record<string, unknown>) => {
    if (node.type === 'object') {
      expect(node.additionalProperties).toBe(false)
      expect(node.required).toEqual(Object.keys(node.properties as object))
      for (const child of Object.values(node.properties as Record<string, never>)) check(child)
    }
    if (node.type === 'array') check(node.items as Record<string, unknown>)
  }

  check(SCHEMA)
})

test('a model is called by its family', () => {
  expect(modelName('claude-haiku-5-5')).toBe('Haiku')
  expect(modelName('sonnet')).toBe('Sonnet')
  expect(modelName('my-model')).toBe('Claude')
})

test('an updated guide keeps the reviewed mark on sections whose changes are all the same', () => {
  const before = snapshotOf(change('src/a.ts', ['a']) + change('src/b.ts', ['b']) + LOGO)
  const after = snapshotOf(
    change('src/new.ts', ['n']) + change('src/a.ts', ['a']) + change('src/b.ts', ['B']) + LOGO,
  )
  const guide = (sections: [string, string[]][]): Guide => ({
    ...{ title: 't', overview: 'o' },
    sections: [
      ...sections.map(([title, hunks]) => ({
        ...{ title, summary: '', kind: 'core' as const, hunks, files: [] },
      })),
      { title: 'Rest', summary: '', kind: 'other', hunks: [], files: ['logo.png'] },
    ],
  })
  const done = carryMarks(
    {
      guide: guide([
        ['One', ['h1']],
        ['Two', ['h2']],
      ]),
      done: [true, true, true],
      snapshot: before,
    },
    {
      guide: guide([
        ['New', ['h1', 'h2']],
        ['One', ['h2']],
        ['Two', ['h3']],
      ]),
      snapshot: after,
    },
  )

  // New holds a new hunk, One is unchanged, Two was edited, and so was nothing in the rest.
  expect(done).toEqual([false, true, false, true])
})

test('the files that changed since a snapshot are named', () => {
  const before = snapshotOf(change('src/a.ts', ['a']) + change('src/b.ts', ['b']))
  const after = snapshotOf(change('src/b.ts', ['B']) + change('src/c.ts', ['c']))

  expect(changedFiles(before, after)).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts'])
  expect(changedFiles(before, before)).toEqual([])
})
