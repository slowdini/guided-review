/** One hunk of a file's diff. */
export type ReviewHunk = {
  /** `h1`, `h2`, …, unique in its snapshot: how the guide names it. */
  id: string
  /** The `@@ -a,b +c,d @@ context` line. */
  header: string
  /** The lines under it, each with its sign. */
  lines: string[]
  added: number
  removed: number
  /** The same for the same change in the same file, wherever its lines have moved to. */
  hash: string
}

/** One changed file. */
export type ReviewFile = {
  path: string
  /** Where a renamed file came from. */
  from: string | null
  status: 'added' | 'deleted' | 'modified' | 'renamed'
  added: number
  removed: number
  hunks: ReviewHunk[]
  /** Why its diff isn't shown; null when it is. */
  hidden: 'generated' | 'binary' | 'renamed' | 'empty' | null
}

/** Everything under review, as it was when it was read. */
export type Snapshot = {
  /** The repository's top level. */
  root: string
  /** Its folder's name. */
  name: string
  /** What the changes are compared with, as the person knows it: `dev`, `the last commit`. */
  base: string
  files: ReviewFile[]
  added: number
  removed: number
  /** Changes when any line under review does. */
  hash: string
  /** Subjects of the commits under review, newest first. */
  subjects: string[]
  /** What was left out of the review for its size, as sentences for the person. */
  notes: string[]
}

/** One section of the guide: an idea in the change, and the hunks that carry it out. */
export type GuideSection = {
  title: string
  summary: string
  /** `missed` holds hunks the model placed nowhere, `other` the files with no diff to show. */
  kind: 'core' | 'supporting' | 'tests' | 'docs' | 'missed' | 'other'
  /** Hunk ids, in the diff's order. */
  hunks: string[]
  /** Paths of the files with no diff to show; only in an `other` section. */
  files: string[]
}

export type Guide = { title: string; overview: string; sections: GuideSection[] }

/** A ticket the person's messages name, and its text once Claude or `gh` has read it. */
export type Ticket = {
  /** `APP-1328`, or `owner/repo#12` on GitHub. */
  id: string
  /** Named by a link, not only by its key. */
  isLinked: boolean
  text: string | null
}

/** The lines a comment is about, by the numbers the diff shows. */
export type LineRange = {
  from: number
  to: number
  /** Set when every line of it was removed, so the numbers are the old file's. */
  isRemoved: boolean
  /** The lines as the diff has them, signs included. */
  quote: string[]
}

export type ReviewComment = {
  id: string
  path: string
  /** Null for a comment on the whole file. */
  lines: LineRange | null
  text: string
}
