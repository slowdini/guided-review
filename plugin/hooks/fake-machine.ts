// Test support: a machine in memory that answers what the mod asks of `$`,
// and the steps the tests share: a session, a turn of Claude's, a mounted pane.

import type {
  ModelCompleteInput,
  ModelCompleteResult,
  On,
  RenderSurface,
  TurnCompleteReason,
} from 'claude-code'
import type { MockClock, Plugin, TestBody } from 'claude-code/testing'
import { mock } from 'claude-code/testing'

/** A repository as git would show it. A test edits it in place to change the code. */
export type FakeRepo = {
  /** What `git diff <base>` prints. */
  diff: string
  branch?: string
  /** The remote's default branch; none when null. */
  base?: string | null
  subjects?: string[]
  /** When set, `git diff` fails with this on stderr. */
  fails?: string
}

export type FakeWorld = {
  root: string
  repos: Record<string, FakeRepo>
  model?: {
    /** The reply's text; a guide with every hunk in one section when not given. */
    reply?: string
    /** An unanswered result, in place of a reply. */
    result?: Extract<ModelCompleteResult, { isAnswered: false }>
    /** When set, the call rejects with this. */
    rejects?: string
    /** When set, every call waits for it: a test looks at the pane while the model writes. */
    gate?: Promise<void>
  }
  /** What `gh issue view` prints, by `owner/repo#number`; gh is missing when not given. */
  issues?: Record<string, { title: string; body: string }>
  /** The text the person has selected. */
  selection?: string
  /** When set, a prompt the mod submits is refused with this. */
  drops?: string
  /** What is on disk, by path. */
  files?: Record<string, string>
  /** When a file was last written, by path; just now when not given. */
  writtenMs?: Record<string, number>
  /** What a tool answers, by the tool's name. */
  tools?: Record<string, string>
}

export type Machine = {
  /** Every `$.ui.open` the mod made, in order. */
  opened: { id: string; placement?: string; focus?: boolean }[]
  /** Every pane the mod closed, by id. */
  closed: string[]
  /** Every message the mod sent Claude, in order. */
  sent: { text: string; consent?: string }[]
  /** Every call to the model, in order. */
  models: ModelCompleteInput[]
  /** Every argv the mod ran, in order. */
  commands: string[][]
  files: Map<string, string>
  toasts: string[]
  /** Every control the mod moved the keyboard to, by key. */
  focused: string[]
  clock: MockClock
}

export const PLUGIN = 'guided-review'
export const DATA = '/data'

/** The time every test starts at. */
export const NOW = Date.UTC(2026, 0, 31)

const ok = (stdout: string) => ({
  exitCode: 0,
  stdout,
  stderr: '',
  isStdoutTruncated: false,
  isStderrTruncated: false,
})
const fail = (stderr: string) => ({ ...ok(''), exitCode: 128, stderr })

function answerGit(world: FakeWorld, argv: readonly string[]) {
  const path = argv[argv.indexOf('-C') + 1] ?? ''
  const has = (word: string) => argv.includes(word)

  if (has('--show-toplevel')) {
    const root = Object.keys(world.repos)
      .filter(repo => path === repo || path.startsWith(`${repo}/`))
      .sort((a, b) => b.length - a.length)[0]

    return root ? ok(`${root}\n`) : fail('fatal: not a git repository')
  }

  const repo = world.repos[path]
  const base = repo?.base === undefined ? 'dev' : repo.base

  if (!repo) return fail('fatal: not a git repository')
  if (has('rev-parse')) return ok('headoid\n')
  if (has('symbolic-ref')) return ok(`${repo.branch ?? 'feat'}\n`)
  if (has('for-each-ref')) {
    return ok(base ? `refs/remotes/origin/HEAD\0refs/remotes/origin/${base}\n` : '')
  }
  if (has('merge-base')) return ok('baseoid\n')
  if (has('ls-files')) return ok('')
  if (has('log')) return ok((repo.subjects ?? []).map(line => `${line}\n`).join(''))
  if (has('diff')) return repo.fails ? fail(repo.fails) : ok(repo.diff)

  return fail(`unexpected git command: ${argv.join(' ')}`)
}

function answerGh(world: FakeWorld, argv: readonly string[]) {
  if (!world.issues) throw new Error('spawn gh ENOENT')

  const issue = world.issues[`${argv[argv.indexOf('--repo') + 1]}#${argv[3]}`]

  return issue ? ok(JSON.stringify(issue)) : { ...fail('not found'), exitCode: 1 }
}

/** A guide with every hunk of the prompt in one section. */
function plainGuide(prompt: string): string {
  const hunks = [...prompt.matchAll(/<hunk id="(h\d+)">/g)].map(match => match[1])

  return JSON.stringify({
    title: 'All of it',
    sections: [{ title: 'Everything', summary: 'All changes.', kind: 'core', hunks }],
  })
}

const NO_USAGE = {
  input_tokens: 0,
  output_tokens: 0,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
}

export function machine(on: On, world: FakeWorld): Machine {
  const fake: Machine = {
    opened: [],
    closed: [],
    sent: [],
    models: [],
    commands: [],
    files: new Map(Object.entries(world.files ?? {})),
    toasts: [],
    focused: [],
    clock: mock.clock(on, { now: NOW }),
  }

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: world.root }))
  on('session.id', () => ({ value: 'session-1' }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: DATA } }))
  on('process.run', (_, e) => {
    fake.commands.push([...e.argv])

    return { value: e.argv[0] === 'gh' ? answerGh(world, e.argv) : answerGit(world, e.argv) }
  })
  on('fs.read', (_, e) => {
    const text = fake.files.get(e.path)

    if (text === undefined) throw new Error(`ENOENT: ${e.path}`)

    return { value: text }
  })
  on('fs.write', (_, e) => {
    fake.files.set(e.path, e.text)

    return { value: undefined }
  })
  on('fs.remove', (_, e) => {
    fake.files.delete(e.path)

    return { value: undefined }
  })
  on('fs.exists', (_, e) => ({
    value: e.path.endsWith('/.git') ? e.path.slice(0, -5) in world.repos : fake.files.has(e.path),
  }))
  on('fs.list', (_, e) => {
    const prefix = `${e.path}/`
    const entry = (name: string, kind: 'file' | 'dir') => ({
      ...{ name, kind, isLink: false, size: 0 },
      mtimeMs: world.writtenMs?.[prefix + name] ?? NOW,
    })
    const dirs = Object.keys(world.repos).filter(path => path.startsWith(prefix))
    const files = [...fake.files.keys()].filter(path => path.startsWith(prefix))

    return {
      value: [
        ...dirs.map(path => entry(path.slice(prefix.length), 'dir')),
        ...files.map(path => entry(path.slice(prefix.length), 'file')),
      ],
    }
  })
  const open = new Set<string>()
  on('ui.panes', () => ({
    value: [...open].map(id => ({
      ...{ id, title: id, isShown: true, isFocused: false, isPlaced: true },
    })),
  }))
  on('ui.open', (_, e) => {
    open.add(e.id)
    fake.opened.push({
      id: e.id,
      ...(e.placement ? { placement: e.placement } : {}),
      ...(e.focus ? { focus: true } : {}),
    })

    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    open.delete(e.id)
    if (e.origin.kind === 'plugin') fake.closed.push(e.id)

    return { value: undefined }
  })
  on('ui.focus', { plugin: '*' }, (_, e) => {
    if (e.element) fake.focused.push(e.element)

    return {}
  })
  on('ui.toast', (_, e) => {
    fake.toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.selection', () => ({
    value: world.selection === undefined ? undefined : { text: world.selection },
  }))
  on('model.complete', async (_, e) => {
    fake.models.push(e)
    // Read now: a test changes the model's next answer while this one waits.
    const model = { ...world.model }
    await model.gate

    if (model.rejects) return { deny: model.rejects }

    return {
      value: model.result ?? {
        isAnswered: true,
        text: model.reply ?? plainGuide(e.prompt),
        usage: NO_USAGE,
      },
    }
  })
  on('prompt.submit', (_, e) => {
    if (e.origin.kind !== 'plugin') return { text: e.text }
    if (world.drops) return { drop: world.drops }
    fake.sent.push({ text: e.text })

    return { text: e.text }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', (_, e) => ({ result: {}, text: world.tools?.[String(e.tool)] ?? '' }))

  return fake
}

export type TestEngine = Parameters<TestBody>[0]

export async function start($: TestEngine, on: On, world: FakeWorld): Promise<Machine> {
  const fake = machine(on, world)

  await $.session.start({ cwd: world.root, surface: 'desktop', isInteractive: true })
  await fake.clock.settle()

  return fake
}

/** The person sends a message. */
export function say($: TestEngine, text: string) {
  return $.prompt.submit({ text, wait: true, origin: { kind: 'composer' } })
}

let turns = 0

/** A turn of Claude's, with what it does to the code in the middle. */
export async function turn(
  $: TestEngine,
  fake: Machine,
  work: () => unknown = () => undefined,
  { reason = 'answer' }: { reason?: Exclude<TurnCompleteReason, 'refusal'> } = {},
) {
  const turnId = `turn-${++turns}`

  await $.turn.start({ text: '', turnId })
  await fake.clock.settle()
  await work()
  await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId, reason })
  await fake.clock.advance(1000)
}

/** Claude edits a file. */
export function edit($: TestEngine, path: string) {
  // The type of every tool's call at once is more than TypeScript works out here.
  return $.tool.call({
    tool: 'Edit',
    file_path: path,
    old_string: 'x',
    new_string: 'y',
  } as never)
}

/** Closes the pane from outside the mod, as the person does: a plugin a test loads beside it. */
export const CLOSER: Plugin = {
  name: 'closer',
  // It is loaded from its source, so nothing here can name a value of this file.
  register: on => {
    on('command.run', { command: 'close-pane' }, async $ => {
      await $.ui.close({ id: 'guided-review' })

      return { text: 'closed' }
    })
  },
}

/** The person types /guided-review, or another command. */
export function command($: TestEngine, name = PLUGIN) {
  return $.command.run({
    command: name,
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 160 },
  })
}

export function row($: TestEngine, surface: RenderSurface = 'desktop') {
  return $.ui.mount({
    plugin: PLUGIN,
    component: 'AbovePrompt',
    surface,
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: false,
      maxRows: 10,
      bodyColumns: 100,
      scroll: { offset: 0, bodyRows: 10 },
      view: {},
    },
  })
}

type PaneSize = {
  placement?: 'dock' | 'inline' | 'widget' | 'full'
  bodyColumns?: number
  bodyRows?: number
}

export function pane(
  $: TestEngine,
  surface: RenderSurface = 'desktop',
  { placement = 'dock', bodyColumns = 92, bodyRows = 50 }: PaneSize = {},
) {
  return $.ui.mount({
    plugin: PLUGIN,
    component: 'Pane',
    requestId: PLUGIN,
    surface,
    props: {
      ...{ title: 'Guided review', isFocused: false, bodyColumns, placement, view: {} },
      scroll: { offset: 0, bodyRows },
    },
  })
}

type Ui = Awaited<ReturnType<typeof pane>> | Awaited<ReturnType<typeof row>>

/** Everything a drawing says, in order; `''` when it draws nothing. */
export async function words(ui: Ui): Promise<string> {
  const text = (node: unknown): string => {
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(text).join('')
    if (typeof node !== 'object' || node === null) return ''

    const { type, props, children } = node as {
      type?: string
      props?: Record<string, unknown>
      children?: unknown[]
    }
    // A Button given children has their text as its label too.
    const label = !children?.length && typeof props?.label === 'string' ? props.label : ''
    const field = type === 'Input' ? `[${String(props?.placeholder ?? '')}]` : ''
    // What a Box holds stands apart; what a Text holds runs on.
    const held = (children ?? []).map(text).join(type === 'Box' ? ' ' : '')
    const inner = `${label}${field}${held}`

    return type === 'Text' ? inner : ` ${inner} `
  }

  return text(await ui.drawn())
    .replace(/\s+/g, ' ')
    .trim()
}

/** A file's diff with `lines` as its one hunk, signs included. */
export function change(path: string, lines: readonly string[], context = ''): string {
  const olds = lines.filter(line => !line.startsWith('+')).length
  const news = lines.filter(line => !line.startsWith('-')).length

  return `diff --git a/${path} b/${path}
--- a/${path}
+++ b/${path}
@@ -1,${olds} +1,${news} @@${context && ` ${context}`}
${lines.join('\n')}
`
}

/** `count` added lines. */
export const added = (count: number, word = 'line') =>
  Array.from({ length: count }, (_, i) => `+${word} ${i + 1}`)
