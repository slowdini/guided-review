import { expect, test } from 'claude-code/testing'

import { linesOf, pagesOf, parseDiff, patchOf } from './diff'

const TWO_HUNKS = `diff --git a/src/app.ts b/src/app.ts
index 1111111..2222222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,3 +1,4 @@ import x
 one
+two
 three
 four
@@ -20,3 +21,2 @@ function run() {
 a
-b
 c
`

test('a file has its path, its counts and its hunks numbered in order', () => {
  const [file] = parseDiff(TWO_HUNKS)

  expect(file).toMatchObject({
    path: 'src/app.ts',
    from: null,
    status: 'modified',
    added: 1,
    removed: 1,
    hidden: null,
  })
  expect(file!.hunks.map(h => [h.id, h.header, h.added, h.removed])).toEqual([
    ['h1', '@@ -1,3 +1,4 @@ import x', 1, 0],
    ['h2', '@@ -20,3 +21,2 @@ function run() {', 0, 1],
  ])
  expect(file!.hunks[1]!.lines).toEqual([' a', '-b', ' c'])
})

test('hunks are numbered across files', () => {
  const files = parseDiff(TWO_HUNKS + TWO_HUNKS.replaceAll('app.ts', 'other.ts'))

  expect(files.map(f => f.path)).toEqual(['src/app.ts', 'src/other.ts'])
  expect(files.flatMap(f => f.hunks.map(h => h.id))).toEqual(['h1', 'h2', 'h3', 'h4'])
})

test('new and deleted files say so and keep their path', () => {
  const files = parseDiff(`diff --git a/new.ts b/new.ts
new file mode 100644
index 0000000..2222222
--- /dev/null
+++ b/new.ts
@@ -0,0 +1 @@
+hello
diff --git a/old.ts b/old.ts
deleted file mode 100644
index 1111111..0000000
--- a/old.ts
+++ /dev/null
@@ -1 +0,0 @@
-bye
`)

  expect(files.map(f => [f.path, f.status, f.added, f.removed])).toEqual([
    ['new.ts', 'added', 1, 0],
    ['old.ts', 'deleted', 0, 1],
  ])
})

test('a renamed file keeps where it came from, and has a diff only when it changed', () => {
  const files = parseDiff(`diff --git a/a.ts b/b.ts
similarity index 100%
rename from a.ts
rename to b.ts
diff --git a/c.ts b/d.ts
similarity index 90%
rename from c.ts
rename to d.ts
index 1111111..2222222 100644
--- a/c.ts
+++ b/d.ts
@@ -1 +1 @@
-x
+y
`)

  expect(files.map(f => [f.from, f.path, f.status, f.hidden])).toEqual([
    ['a.ts', 'b.ts', 'renamed', 'renamed'],
    ['c.ts', 'd.ts', 'renamed', null],
  ])
})

test('binary, generated and empty files are listed without a diff', () => {
  const lock = TWO_HUNKS.replaceAll('src/app.ts', 'web/package-lock.json')
  const files = parseDiff(`${lock}diff --git a/logo.png b/logo.png
index 1111111..2222222 100644
Binary files a/logo.png and b/logo.png differ
diff --git a/empty.ts b/empty.ts
new file mode 100644
index 0000000..e69de29
diff --git a/run.sh b/run.sh
old mode 100644
new mode 100755
`)

  expect(files.map(f => [f.path, f.hidden, f.hunks.length])).toEqual([
    ['web/package-lock.json', 'generated', 0],
    ['logo.png', 'binary', 0],
    ['empty.ts', 'empty', 0],
    ['run.sh', 'empty', 0],
  ])
  expect(files[0]).toMatchObject({ added: 1, removed: 1 })
})

test('lines that look like diff headers stay lines', () => {
  const [file, ...rest] = parseDiff(`diff --git a/notes.md b/notes.md
index 1111111..2222222 100644
--- a/notes.md
+++ b/notes.md
@@ -1,2 +1,2 @@
--- a/fake
-@@ -1 +1 @@
+++ b/fake
+diff --git a/x b/x
`)

  expect(rest).toHaveLength(0)
  expect(file).toMatchObject({ path: 'notes.md', added: 2, removed: 2 })
})

test('a missing newline at the end of a file is not a line', () => {
  const [file] = parseDiff(`diff --git a/a.ts b/a.ts
index 1111111..2222222 100644
--- a/a.ts
+++ b/a.ts
@@ -1 +1 @@
-x
\\ No newline at end of file
+y
\\ No newline at end of file
`)

  expect(file!.hunks[0]!.lines).toEqual(['-x', '+y'])
})

test('a path git quotes is read back', () => {
  const [file] =
    parseDiff(`diff --git "a/tab\\there \\"q\\" \\303\\251.ts" "b/tab\\there \\"q\\" \\303\\251.ts"
index 1111111..2222222 100644
--- "a/tab\\there \\"q\\" \\303\\251.ts"
+++ "b/tab\\there \\"q\\" \\303\\251.ts"
@@ -1 +1 @@
-x
+y
`)

  expect(file!.path).toBe('tab\there "q" é.ts')
})

test('a path that is not UTF-8 is still read', () => {
  const [file] = parseDiff(`diff --git "a/\\377.ts" "b/\\377.ts"
--- "a/\\377.ts"
+++ "b/\\377.ts"
@@ -1 +1 @@
-x
+y
`)

  expect(file).toMatchObject({ path: '\\377.ts', added: 1 })
})

test('a hunk keeps its hash when its lines move, and not when they change', () => {
  const hash = (patch: string) => parseDiff(patch)[0]!.hunks[0]!.hash
  const moved = TWO_HUNKS.replace('@@ -1,3 +1,4 @@ import x', '@@ -9,3 +12,4 @@ other')

  expect(hash(moved)).toBe(hash(TWO_HUNKS))
  expect(hash(TWO_HUNKS.replace('+two', '+2'))).not.toBe(hash(TWO_HUNKS))
  expect(hash(TWO_HUNKS.replaceAll('app.ts', 'b.ts'))).not.toBe(hash(TWO_HUNKS))
})

test('control characters a pane refuses are shown as marks', () => {
  const [file] = parseDiff(TWO_HUNKS.replace('+two', '+t\u001bwo\r'))

  expect(file!.hunks[0]!.lines[1]).toBe('+t\uFFFDwo')
})

test('patchOf gives back the hunks as a diff', () => {
  expect(patchOf(parseDiff(TWO_HUNKS)[0]!.hunks)).toBe(
    TWO_HUNKS.slice(TWO_HUNKS.indexOf('@@')).trimEnd(),
  )
})

test('linesOf numbers each side', () => {
  const lines = linesOf(parseDiff(TWO_HUNKS)[0]!.hunks)

  expect(lines.map(l => [l.kind, l.old, l.new, l.text])).toEqual([
    ['same', 1, 1, 'one'],
    ['add', null, 2, 'two'],
    ['same', 2, 3, 'three'],
    ['same', 3, 4, 'four'],
    ['same', 20, 21, 'a'],
    ['del', 21, null, 'b'],
    ['same', 22, 22, 'c'],
  ])
})

test('pagesOf leaves a short diff whole', () => {
  const { hunks } = parseDiff(TWO_HUNKS)[0]!

  expect(pagesOf(hunks, 10_000)).toEqual([patchOf(hunks)])
})

test('pagesOf cuts a long hunk into parts that carry on its numbers', () => {
  const lines = Array.from({ length: 100 }, (_, i) => `+line ${i + 1}`)
  const [file] = parseDiff(`diff --git a/a.ts b/a.ts
new file mode 100644
--- /dev/null
+++ b/a.ts
@@ -0,0 +1,100 @@
${lines.join('\n')}
`)
  const pages = pagesOf(file!.hunks, 400)

  expect(pages.length).toBeGreaterThan(1)
  for (const page of pages) expect(page.length <= 400).toBe(true)
  // Each part reads as a diff of its own, and together they hold every line.
  const read = pages.flatMap(
    page => parseDiff(`diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n${page}\n`)[0]!.hunks,
  )

  expect(linesOf(read).map(l => [l.new, l.text])).toEqual(
    lines.map((line, i) => [i + 1, line.slice(1)]),
  )
})

test('pagesOf cuts a line too long to draw', () => {
  const [file] = parseDiff(`diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1 +1 @@
-x
+${'y'.repeat(5000)}
`)

  expect(pagesOf(file!.hunks, 10_000)[0]!.length < 2100).toBe(true)
})
