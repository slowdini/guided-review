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
  /** Its lines changed since it was written, so the numbers are from before. */
  isOld: boolean
}

/** One repository's review, as the pane shows it. */
export type Review = {
  root: string
  name: string
  /** What the changes are compared with: the snapshot's `base`. */
  base: string
  /** The snapshot the pane shows: its hash. */
  hash: string
  files: number
  added: number
  removed: number
  /** `new` until a guide is asked for. A guide stays while the next one is written. */
  status: 'new' | 'writing' | 'ready' | 'failed'
  guide: Guide | null
  /** Why the last guide wasn't written, when `status` is `failed`. */
  problem: string | null
  /** What the guide was written without, as sentences. */
  notes: string[]
  /** The section on screen; one past the last is the finish screen. */
  step: number
  /** One for each section: whether the person marked it reviewed. */
  done: boolean[]
  /** Files that have changed since the snapshot; empty while it is current. */
  changed: string[]
  /** How many comments went to Claude last, until the next one is written. */
  sent: number
}

/** A repository whose changes the row above the prompt offers to review. */
export type Offer = {
  root: string
  name: string
  /** It is the session's own repository, so its name goes without saying. */
  isOwn: boolean
  files: number
  added: number
  removed: number
  hash: string
}

/** What is open or picked in the pane, by file path. */
export type PaneState = {
  isListOpen: boolean
  /** Files folded or unfolded by hand, by section and path. */
  folds: Record<string, boolean>
  /** Which part of a long file is on screen, by section and path. */
  parts: Record<string, number>
  /** The lines the next comment on a file is about. */
  picked: Record<string, LineRange>
  /** The file whose last selection wasn't in its diff. */
  missed: string | null
  /** The file the terminal's comment field is for; null while it is closed. */
  commentOn: string | null
}

declare module 'claude-code' {
  interface PluginState {
    'guided-review': {
      reviews: Shaped<Record<string, Review>>
      comments: Shaped<Record<string, ReviewComment[]>>
      active: string
      offers: Shaped<Offer[]>
      settled: string[]
      pane: Shaped<PaneState>
      drafts: Record<string, string>
      resets: Record<string, number>
      prompts: string[]
      tickets: Shaped<Ticket[]>
      isOpen: boolean
    }
  }
}
