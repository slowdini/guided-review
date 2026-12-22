import { expect, test } from 'claude-code/testing'

import type { ReviewComment } from '../types'
import { commentsMessage, findLines, whereText } from './comments'
import { parseDiff } from './diff'

const [FILE] = parseDiff(`diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,4 +1,5 @@ function top() {
 const one = 1
-const two = 2
-const gone = 0
+const two = 22
+const three = 3
+
 return one
@@ -30,2 +31,2 @@
-const last = 9
+const last = 10
 }
`)
const HUNKS = FILE!.hunks

test('selected text finds its lines, whole or in part', () => {
  expect(findLines(HUNKS, 'three = 3')).toEqual({
    ...{ from: 3, to: 3, isRemoved: false },
    quote: ['+const three = 3'],
  })
  // As a drag gives it: the first line from the middle, the last to the middle.
  expect(findLines(HUNKS, 'two = 22\nconst three = 3\n\nreturn')).toEqual({
    ...{ from: 2, to: 5, isRemoved: false },
    quote: ['+const two = 22', '+const three = 3', '+', ' return one'],
  })
})

test('a selection copied with its numbers and signs is found too', () => {
  expect(findLines(HUNKS, '2 + const two = 22\n3 + const three = 3')).toMatchObject({
    from: 2,
    to: 3,
  })
})

test('removed lines keep the old numbers, and say so', () => {
  expect(findLines(HUNKS, 'const two = 2\nconst gone = 0')).toEqual({
    ...{ from: 2, to: 3, isRemoved: true },
    quote: ['-const two = 2', '-const gone = 0'],
  })
})

test('a selection over removed and new lines takes the new numbers', () => {
  expect(findLines(HUNKS, 'const gone = 0\nconst two = 22')).toMatchObject({
    ...{ from: 2, to: 2, isRemoved: false },
    quote: ['-const gone = 0', '+const two = 22'],
  })
})

test('text from elsewhere finds nothing', () => {
  for (const text of ['', '  \n ', 'nothing like it', 'const one = 1\nnothing']) {
    expect(findLines(HUNKS, text)).toBeNull()
  }
})

const comment = (over: Partial<ReviewComment>): ReviewComment => ({
  ...{ id: '1', path: 'src/a.ts', lines: null, text: 'Why?' },
  ...over,
})
const LINES = { from: 2, to: 3, isRemoved: false, quote: ['+const two = 22', '+const three = 3'] }

test('where a comment is, in words', () => {
  expect(whereText(null)).toBe('Whole file')
  expect(whereText(LINES)).toBe('Lines 2 to 3')
  expect(whereText({ ...LINES, to: 2 })).toBe('Line 2')
  expect(whereText({ ...LINES, isRemoved: true })).toBe('Removed lines 2 to 3')
  expect(whereText({ ...LINES, to: 2, isRemoved: true })).toBe('Removed line 2')
})

test('the message gives each comment its file, its lines and the code', () => {
  expect(
    commentsMessage(
      [
        comment({ lines: LINES, text: 'Use a map.\nIt is faster.' }),
        comment({ id: '2', path: 'src/b.ts', text: 'Why this file?' }),
        comment({ id: '3', lines: { ...LINES, to: 2, isRemoved: true, quote: ['-x'] } }),
      ],
      { name: 'app', base: 'dev', isStale: false },
    ),
  ).toBe(`I reviewed your changes in app since dev and have 3 comments. Answer my questions without changing code, and make the changes I ask for.

1. src/a.ts:2-3
\`\`\`diff
+const two = 22
+const three = 3
\`\`\`
Use a map.
It is faster.

2. src/b.ts
Why this file?

3. src/a.ts, removed line 2
\`\`\`diff
-x
\`\`\`
Why?`)
})

test('one comment reads as one, and a stale review says its lines may have moved', () => {
  const text = commentsMessage([comment({})], { name: 'app', base: 'dev', isStale: true })

  expect(text).toContain('have 1 comment.')
  expect(text).toContain('The code has changed since the version I read, so lines may have moved.')
})

test('code that holds a fence is quoted whole', () => {
  const lines = { ...LINES, quote: ['+```ts', '+x', '+```'] }

  expect(commentsMessage([comment({ lines })], { name: 'a', base: 'b', isStale: false })).toContain(
    '````diff\n+```ts\n+x\n+```\n````',
  )
})
