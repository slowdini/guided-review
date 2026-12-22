// Draws the design's boards from a real change (git-pane PR 43) and the guide
// Haiku wrote for it. Run `node design/build.mjs`; the boards go in design/boards/.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const HERE = new URL('.', import.meta.url).pathname
const OUT = `${HERE}boards`
mkdirSync(OUT, { recursive: true })

const json = path => JSON.parse(readFileSync(path, 'utf8'))
const FILES = json(`${HERE}sample/files.json`)
const HAIKU = json(`${HERE}sample/guide.json`)

// ---- data -----------------------------------------------------------------

/** Which characters of a changed line differ from the line it replaced. */
function markWords(rows) {
  const cut = s => s.match(/\s+|[\w$]+|[^\s\w$]/g) ?? []
  const marks = (list, kept) => {
    const out = []
    let at = 0
    list.forEach((w, i) => {
      const last = out.at(-1)
      if (!kept.has(i)) last && last[1] === at ? (last[1] = at + w.length) : out.push([at, at + w.length])
      at += w.length
    })
    const text = list.join('')
    return out.filter(([a, b]) => text.slice(a, b).trim() !== '')
  }
  for (let i = 0; i < rows.length; ) {
    let d = i
    while (rows[d]?.[0] === 'd') d++
    let a = d
    while (rows[a]?.[0] === 'a') a++
    for (let k = 0; i + k < d && d + k < a; k++) {
      const [x, y] = [cut(rows[i + k][2]), cut(rows[d + k][2])]
      const len = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0))
      for (let p = x.length - 1; p >= 0; p--) for (let q = y.length - 1; q >= 0; q--) len[p][q] = x[p] === y[q] ? len[p + 1][q + 1] + 1 : Math.max(len[p + 1][q], len[p][q + 1])
      const [kx, ky] = [new Set(), new Set()]
      for (let p = 0, q = 0; p < x.length && q < y.length; ) {
        if (x[p] === y[q]) { kx.add(p++); ky.add(q++) } else if (len[p + 1][q] >= len[p][q + 1]) p++
        else q++
      }
      const words = list => list.filter(w => w.trim() !== '')
      const same = words(x.filter((_, p) => kx.has(p))).length
      if (same < 0.5 * Math.max(words(x).length, words(y).length)) continue
      rows[i + k][3] = marks(x, kx)
      rows[d + k][3] = marks(y, ky)
    }
    i = Math.max(a, i + 1)
  }
}

const hunkFile = {}
const parsed = {}
for (const f of FILES) {
  for (const h of f.hunks) {
    hunkFile[h.id] = f.path
    const lines = h.text.split('\n')
    const [, o0, n0, ctx] = lines[0].match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/)
    let o = +o0
    let n = +n0
    const rows = [['h', 0, lines[0].slice(0, 160)]]
    for (const line of lines.slice(1)) {
      if (line.startsWith('\\')) continue
      const k = line[0] === '+' ? 'a' : line[0] === '-' ? 'd' : 'c'
      const text = line.slice(1)
      rows.push([k, k === 'd' ? o : n, text.length > 260 ? `${text.slice(0, 260)}…` : text])
      if (k !== 'a') o++
      if (k !== 'd') n++
    }
    markWords(rows)
    parsed[h.id] = rows
  }
}

const split = path => {
  const at = path.lastIndexOf('/')
  return { name: path.slice(at + 1), dir: at < 0 ? '' : path.slice(0, at + 1) }
}
const count = (rows, k) => rows.filter(r => r[0] === k).length

function fileOf(path, ids) {
  const rows = ids.flatMap(id => parsed[id])
  const isNew = FILES.find(f => f.path === path).status === 'added'
  return {
    p: path,
    ...split(path),
    add: count(rows, 'a'),
    del: count(rows, 'd'),
    isNew,
    rows: rows.map((r, i) => (r[0] === 'h' ? ['h', i, r[2]] : r)),
  }
}

function sectionsOf(guide) {
  return guide.sections.map(s => {
    const by = new Map()
    for (const id of s.hunks) by.set(hunkFile[id], [...(by.get(hunkFile[id]) ?? []), id])
    const files = [...by].map(([path, ids]) => fileOf(path, ids))
    return {
      title: s.title,
      summary: s.summary.replaceAll('`', ''),
      kind: s.kind,
      add: files.reduce((a, f) => a + f.add, 0),
      del: files.reduce((a, f) => a + f.del, 0),
      files,
    }
  })
}

const SECTIONS = sectionsOf(HAIKU)
const ALL = FILES.map(f => fileOf(f.path, f.hunks.map(h => h.id)))

// ---- themes ---------------------------------------------------------------

const UI = "system-ui, -apple-system, 'Segoe UI', sans-serif"
const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace"
const DARK = {
  id: 'dark', bg: '#181818', field: '#242424', control: '#3a3a3a', line: '#464646', text: '#efefef', dim: '#9b9b9b',
  inverse: '#181818', accent: '#709eea', ok: '#68ba54', warn: '#d39629', bad: '#e57e77',
  add: '#1d2f20', del: '#3a2224', addWord: '#2c5232', delWord: '#6a3236', kw: '#c58af0', fn: '#6fb3f7', ty: '#eeb26c', str: '#a6d67c', num: '#7fd3cd', app: '#0f0f0f',
}
const LIGHT = {
  id: 'light', bg: '#ffffff', field: '#f6f6f6', control: '#e7e7e7', line: '#d0d0d0', text: '#1c1c1c', dim: '#666666',
  inverse: '#ffffff', accent: '#2a62bf', ok: '#2f7a1f', warn: '#8a5a00', bad: '#b3372f',
  add: '#e6f5e3', del: '#fce9e8', addWord: '#bfe5b7', delWord: '#f6c5c2', kw: '#8430b0', fn: '#1f62c2', ty: '#955700', str: '#3a761b', num: '#0c7872', app: '#eeeeee',
}

const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

// ---- parts ----------------------------------------------------------------

const plain = (t, on, label, more = '') =>
  `<button type="button" onClick="{{ ${on} }}" style="padding: 0; border: 0; background: none; color: ${t.dim}; font: inherit; text-align: left; cursor: pointer; ${more}">${label}</button>`
const filled = (t, on, label, primary = false) =>
  `<button type="button" onClick="{{ ${on} }}" style="flex-shrink: 0; padding: 4px 11px; border: 0; border-radius: 6px; background: ${primary ? t.text : t.control}; color: ${primary ? t.inverse : t.text}; font: inherit; white-space: nowrap; cursor: pointer;">${label}</button>`
const meta = (t, inner, more = '') => `<span style="font-size: 12px; line-height: 16px; color: ${t.dim}; ${more}">${inner}</span>`
const delta = (t, add, del) =>
  `<span style="flex-shrink: 0; font-size: 12px; line-height: 16px; white-space: nowrap;"><span style="color: ${t.ok};">+${add}</span> <span style="color: ${t.bad};">−${del}</span></span>`

/** The change as a bar: one segment per section, as wide as its share of the lines. */
const map = t => `<div role="img" aria-label="{{ mapLabel }}" style="display: flex; gap: 3px; height: 6px;">
<sc-for list="{{ segments }}" as="g" hint-placeholder-count="6"><div style="width: {{ g.w }}; height: 6px; border-radius: 1px; background: {{ g.fill }};"></div></sc-for>
</div>`

const COPY = c => `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="${c}" stroke-width="1.3" style="position: absolute; top: 9px; right: 12px;"><rect x="2" y="2" width="8.5" height="8.5" rx="1.5"/><path d="M6 13.8h6.3a1.5 1.5 0 0 0 1.5-1.5V6"/></svg>`

const commentCard = t => `<div style="padding: 8px 12px; border: 1px solid ${t.line}; border-radius: 8px; display: flex; justify-content: space-between; align-items: baseline; gap: 16px;">
<span style="min-width: 0; white-space: pre-wrap; text-wrap: pretty;"><span style="color: ${t.dim};">{{ c.linesText }}</span>{{ c.text }}</span>
<span style="flex-shrink: 0; display: flex; gap: 12px;">${plain(t, 'c.edit', 'Edit')}${plain(t, 'c.drop', 'Delete')}</span>
</div>`

const commentField = t => `<div style="display: flex; flex-direction: column; gap: 6px;">
<div style="display: flex; align-items: flex-start; gap: 8px;">
<textarea aria-label="{{ f.fieldLabel }}" rows="2" placeholder="{{ f.fieldLabel }}" value="{{ f.draft }}" onChange="{{ f.type }}" style="flex: 1; min-width: 0; box-sizing: border-box; padding: 6px 10px; border: 1px solid ${t.line}; border-radius: 6px; background: ${t.field}; color: ${t.text}; font: inherit; resize: none;"></textarea>
${filled(t, 'f.addNote', 'Add comment')}
</div>
<div style="display: flex; align-items: baseline; gap: 12px; min-height: 20px;"><sc-if value="{{ f.hasLines }}" hint-placeholder-val="{{ false }}"><span style="color: ${t.accent};">{{ f.lines }}</span></sc-if>${plain(t, 'f.useLines', '{{ f.linesLabel }}')}</div>
</div>`

const fileList = t => `<div style="display: flex; flex-direction: column; gap: 14px;">
<sc-for list="{{ files }}" as="f" hint-placeholder-count="2">
<div style="display: flex; flex-direction: column; gap: 6px;">
<div style="display: flex; justify-content: space-between; align-items: baseline; gap: 16px;">
<button type="button" aria-expanded="{{ f.isOpen }}" onClick="{{ f.toggle }}" style="min-width: 0; padding: 0; border: 0; background: none; color: ${t.text}; font: inherit; text-align: left; overflow-wrap: anywhere; cursor: pointer;"><span aria-hidden="true" style="display: inline-block; width: 16px; color: ${t.dim};">{{ f.mark }}</span>{{ f.name }} <span style="color: ${t.dim};">{{ f.dir }}</span></button>
<span style="flex-shrink: 0; display: flex; gap: 10px; align-items: baseline;"><sc-if value="{{ f.isNew }}" hint-placeholder-val="{{ false }}">${meta(t, 'New file')}</sc-if><span style="font-size: 12px; line-height: 16px; white-space: nowrap;"><span style="color: ${t.ok};">+{{ f.add }}</span> <span style="color: ${t.bad};">−{{ f.del }}</span></span></span>
</div>
<sc-if value="{{ f.isOpen }}" hint-placeholder-val="{{ true }}">
<div style="display: flex; flex-direction: column; gap: 8px;">
<div style="position: relative; border: 1px solid ${t.line}; border-radius: 10px; overflow: hidden; font: 13px/22px ${MONO};">
<sc-for list="{{ f.rows }}" as="r" hint-placeholder-count="12"><div>
<sc-if value="{{ r.isHunk }}" hint-placeholder-val="{{ false }}"><div style="margin-top: {{ r.gap }}; border-top: {{ r.edge }}; padding: 6px 40px 6px 12px; min-height: 22px; color: ${t.dim}; white-space: pre-wrap; overflow-wrap: anywhere;">{{ r.text }}</div></sc-if>
<sc-if value="{{ r.isLine }}" hint-placeholder-val="{{ true }}"><div style="display: flex; background: {{ r.fill }};"><span aria-hidden="true" style="flex: 0 0 5px; background: {{ r.bar }};"></span><span style="flex: 0 0 36px; color: {{ r.noColor }}; text-align: right;">{{ r.no }}</span><span aria-hidden="true" style="flex: 0 0 26px; text-align: center; color: {{ r.noColor }};">{{ r.sign }}</span><code style="flex: 1; min-width: 0; padding-right: 36px; font: inherit; white-space: pre-wrap; overflow-wrap: anywhere;"><sc-for list="{{ r.tokens }}" as="k" hint-placeholder-count="1"><span style="color: {{ k.c }}; background: {{ k.b }}; border-radius: 3px;">{{ k.t }}</span></sc-for></code></div></sc-if>
</div></sc-for>
${COPY(t.dim)}
</div>
<sc-for list="{{ f.cards }}" as="c" hint-placeholder-count="0">${commentCard(t)}</sc-for>
${commentField(t)}
</div>
</sc-if>
</div>
</sc-for>
</div>`

/** Where the comments stand. One line tall whatever it says, so nothing moves. */
const commentLine = t => `<div style="display: flex; gap: 12px; align-items: baseline; min-height: 20px; white-space: nowrap;">
<span style="color: {{ noteColor }};">{{ noteText }}</span>
<sc-if value="{{ canSendHere }}" hint-placeholder-val="{{ false }}">${plain(t, 'send', 'Send to Claude', `color: ${t.text}; text-decoration: underline; text-underline-offset: 3px;`)}</sc-if>
</div>`

const notice = t => `<sc-if value="{{ isStale }}" hint-placeholder-val="{{ false }}"><div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 12px; border: 1px solid ${t.warn}; border-radius: 8px;">
<span style="text-wrap: pretty;"><span style="color: ${t.warn};">The code changed after this guide was written.</span> You're reading the earlier version of view.tsx and ops.ts.</span>
${filled(t, 'update', 'Update guide')}
</div></sc-if>
<sc-if value="{{ isFailed }}" hint-placeholder-val="{{ false }}"><div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 12px; border: 1px solid ${t.bad}; border-radius: 8px;">
<span style="text-wrap: pretty;"><span style="color: ${t.bad};">✗ The guide wasn't written: Haiku didn't answer within 2 minutes.</span> You can still review the files one by one.</span>
${filled(t, 'retry', 'Try again', true)}
</div></sc-if>
<sc-if value="{{ isWriting }}" hint-placeholder-val="{{ false }}"><div style="display: flex; flex-direction: column; gap: 4px;">
<span><span class="spin" aria-hidden="true" style="display: inline-block; width: 16px; color: ${t.accent};"></span>Haiku is grouping 18 files into sections</span>
${meta(t, 'This usually takes 15 to 25 seconds. The files are below if you want to start now.', 'padding-left: 16px;')}
</div></sc-if>`

const titleRow = t => `<div style="display: flex; justify-content: space-between; align-items: baseline; gap: 16px;">
<h1 style="margin: 0; font-size: 14px; line-height: 20px; font-weight: 600;">{{ title }}</h1>
${plain(t, 'noop', '{{ sizeLabel }}', 'white-space: nowrap;')}
</div>`
const statRow = t => `<div style="display: flex; justify-content: space-between; align-items: baseline; gap: 16px;">
<span style="font-size: 12px; line-height: 16px; color: ${t.dim};">18 files changed since dev <span style="color: ${t.ok};">+736</span> <span style="color: ${t.bad};">−70</span></span>
</div>`

const outlineRows = (t, withSummary) => `<div style="display: flex; flex-direction: column; gap: ${withSummary ? 14 : 8}px;">
<sc-for list="{{ sections }}" as="s" hint-placeholder-count="6"><div style="display: flex; gap: 8px; align-items: flex-start;">
<button type="button" aria-label="{{ s.checkLabel }}" onClick="{{ s.check }}" style="flex: 0 0 18px; padding: 0; border: 0; background: none; color: {{ s.checkColor }}; font: inherit; text-align: left; cursor: pointer;">{{ s.box }}</button>
<div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px;">
<div style="display: flex; justify-content: space-between; align-items: baseline; gap: 12px;">
<button type="button" onClick="{{ s.go }}" style="min-width: 0; padding: 0; border: 0; background: none; color: ${t.text}; font: inherit; font-weight: {{ s.weight }}; text-align: left; cursor: pointer;">{{ s.title }}</button>
<span style="flex-shrink: 0; font-size: 12px; line-height: 16px; white-space: nowrap;"><span style="color: ${t.ok};">+{{ s.add }}</span> <span style="color: ${t.bad};">−{{ s.del }}</span></span>
</div>
${withSummary ? `<span style="color: ${t.dim}; text-wrap: pretty;">{{ s.summary }}</span>` : ''}
</div>
</div></sc-for>
</div>`

const sectionHead = t => `<div style="display: flex; flex-direction: column; gap: 6px;">
<div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 16px;">
<h2 style="margin: 0; padding-top: 2px; font-size: 17px; line-height: 24px; font-weight: 600;">{{ current.title }}</h2>
<div style="flex-shrink: 0; display: flex; gap: 8px;">${filled(t, 'prev', 'Previous')}${filled(t, 'next', 'Next')}</div>
</div>
<p style="margin: 0; max-width: 640px; text-wrap: pretty;">{{ current.summary }}</p>
</div>`

const sectionEnd = t => `<div style="display: flex; align-items: center; gap: 12px; padding: 4px 0 12px;">
${filled(t, 'reviewed', '{{ endLabel }}', true)}
<span style="color: ${t.dim}; min-width: 0;">{{ endHint }}</span>
</div>`

const finish = t => `<div style="display: flex; flex-direction: column; gap: 14px;">
<div style="display: flex; flex-direction: column; gap: 4px;">
<h2 style="margin: 0; font-size: 17px; line-height: 24px; font-weight: 600;">{{ finishTitle }}</h2>
<p style="margin: 0; text-wrap: pretty;">{{ finishText }}</p>
</div>
<div style="display: flex; flex-direction: column; gap: 12px;">
<sc-for list="{{ allNotes }}" as="c" hint-placeholder-count="2"><div style="display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border: 1px solid ${t.line}; border-radius: 8px;">
<div style="display: flex; justify-content: space-between; gap: 16px;">${plain(t, 'c.go', '{{ c.where }}', `color: ${t.text};`)}<span style="display: flex; gap: 12px;">${plain(t, 'c.edit', 'Edit')}${plain(t, 'c.drop', 'Delete')}</span></div>
<span style="white-space: pre-wrap; text-wrap: pretty;">{{ c.text }}</span>
</div></sc-for>
</div>
<div style="display: flex; gap: 8px;"><sc-if value="{{ canSend }}" hint-placeholder-val="{{ true }}">${filled(t, 'send', '{{ sendLabel }}', true)}</sc-if>${filled(t, 'again', 'Back to the sections')}</div>
</div>`

const rule = t => `<div aria-hidden="true" style="flex-shrink: 0; height: 1px; background: ${t.line};"></div>`

function layout(t, kind, full) {
  const section = `<sc-if value="{{ isSection }}" hint-placeholder-val="{{ true }}">`
  const filesOnly = `<sc-if value="{{ isFiles }}" hint-placeholder-val="{{ false }}">${fileList(t)}</sc-if>`
  const done = `<sc-if value="{{ isDone }}" hint-placeholder-val="{{ false }}">${finish(t)}</sc-if>`

  if (kind === 'step' && !full) {
    return `<div style="display: flex; flex-direction: column; gap: 4px;">${titleRow(t)}${statRow(t)}</div>
${notice(t)}
<sc-if value="{{ hasGuide }}" hint-placeholder-val="{{ true }}"><div style="display: flex; flex-direction: column; gap: 10px;">${map(t)}
<div style="display: flex; justify-content: space-between; align-items: baseline; gap: 16px;">${plain(t, 'toggleAll', '{{ allLabel }}')}${commentLine(t)}</div>
<sc-if value="{{ isAll }}" hint-placeholder-val="{{ false }}">${outlineRows(t, false)}</sc-if>
</div>${''}</sc-if>
${rule(t)}
${section}<div style="display: flex; flex-direction: column; gap: 14px;">${sectionHead(t)}${fileList(t)}${sectionEnd(t)}</div></sc-if>
${filesOnly}${done}`
  }
  if (kind === 'step') {
    return `<div style="display: flex; gap: 32px; align-items: flex-start;">
<div style="flex: 0 0 300px; display: flex; flex-direction: column; gap: 14px;">
<div style="display: flex; flex-direction: column; gap: 4px;">${titleRow(t)}${statRow(t)}</div>
${map(t)}
${outlineRows(t, false)}
${rule(t)}
${commentLine(t)}
</div>
<div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 14px;">
${notice(t)}
${section}<div style="display: flex; flex-direction: column; gap: 14px;">${sectionHead(t)}${fileList(t)}${sectionEnd(t)}</div></sc-if>
${filesOnly}${done}
</div>
</div>`
  }
  if (!full) {
    return `<div style="display: flex; flex-direction: column; gap: 4px;">${titleRow(t)}${statRow(t)}</div>
<p style="margin: 0; text-wrap: pretty;">{{ overview }}</p>
<div style="display: flex; flex-direction: column; gap: 10px;">${map(t)}
<div style="display: flex; justify-content: space-between; align-items: baseline; gap: 16px;"><span style="color: ${t.dim};">{{ reviewedText }}</span>${commentLine(t)}</div></div>
<div style="display: flex; flex-direction: column;">
<sc-for list="{{ sections }}" as="s" hint-placeholder-count="6"><div style="display: flex; flex-direction: column; gap: 12px; padding: 14px 0; border-top: 1px solid ${t.line};">
<div style="display: flex; gap: 8px; align-items: flex-start;">
<button type="button" aria-label="{{ s.checkLabel }}" onClick="{{ s.check }}" style="flex: 0 0 18px; padding: 0; border: 0; background: none; color: {{ s.checkColor }}; font: inherit; text-align: left; cursor: pointer;">{{ s.box }}</button>
<div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px;">
<div style="display: flex; justify-content: space-between; align-items: baseline; gap: 12px;">
<button type="button" aria-expanded="{{ s.isOpen }}" onClick="{{ s.fold }}" style="min-width: 0; padding: 0; border: 0; background: none; color: ${t.text}; font: inherit; font-weight: 600; text-align: left; cursor: pointer;">{{ s.title }}</button>
<span style="flex-shrink: 0; display: flex; gap: 10px; align-items: baseline; white-space: nowrap;">${meta(t, '{{ s.fileCount }}')}<span style="font-size: 12px; line-height: 16px;"><span style="color: ${t.ok};">+{{ s.add }}</span> <span style="color: ${t.bad};">−{{ s.del }}</span></span></span>
</div>
<p style="margin: 0; text-wrap: pretty;">{{ s.summary }}</p>
</div>
</div>
<sc-if value="{{ s.isOpen }}" hint-placeholder-val="{{ false }}"><div style="display: flex; flex-direction: column; gap: 14px;">${fileList(t)}${sectionEnd(t)}</div></sc-if>
</div></sc-for>
</div>
${done}`
  }
  return `<div style="display: flex; gap: 32px; align-items: flex-start;">
<div style="flex: 0 0 420px; display: flex; flex-direction: column; gap: 14px;">
<div style="display: flex; flex-direction: column; gap: 4px;">${titleRow(t)}${statRow(t)}</div>
<p style="margin: 0; text-wrap: pretty;">{{ overview }}</p>
${map(t)}
<div style="display: flex; justify-content: space-between; align-items: baseline; gap: 16px;"><span style="color: ${t.dim};">{{ reviewedText }}</span>${commentLine(t)}</div>
${rule(t)}
${outlineRows(t, true)}
</div>
<div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 14px;">
${section}<div style="display: flex; flex-direction: column; gap: 14px;"><h2 style="margin: 0; font-size: 17px; line-height: 24px; font-weight: 600;">{{ current.title }}</h2>${fileList(t)}${sectionEnd(t)}</div></sc-if>
${done}
</div>
</div>`
}

// ---- the board's logic ----------------------------------------------------

const logic = (t, kind, full, start) => `
const D = ${JSON.stringify({ title: HAIKU.title, overview: HAIKU.overview, sections: SECTIONS, all: start.mode ? ALL.map(f => f) : [] }).replaceAll('</', '<\\/')};
const T = ${JSON.stringify({ text: t.text, dim: t.dim, ok: t.ok, bad: t.bad, line: t.line, add: t.add, del: t.del, addWord: t.addWord, delWord: t.delWord, kw: t.kw, fn: t.fn, ty: t.ty, str: t.str, num: t.num })};
const OUTLINE = ${kind === 'outline'};
const FULL = ${full};
const WORDS = new Set(('import from export const let function return type interface async await if else for of in new null undefined true false typeof as readonly extends throw try catch').split(' '));
class Component extends DCLogic {
  constructor(props) {
    super(props);
    this.state = Object.assign({ i: 0, done: {}, shut: {}, drafts: {}, picked: {}, notes: [], sent: 0, all: false, open: true, mode: '', stale: false }, ${JSON.stringify(start)});
    this.root = (el) => { this.el = el; };
  }
  componentDidMount() { if (this.el && this.state.scroll) this.el.scrollTop = this.el.scrollHeight; }
  top() { if (this.el) this.el.scrollTop = 0; }
  go(i) { this.setState({ i, all: false, open: true }); if (!OUTLINE || FULL) this.top(); }
  tokens(text, path, marks, wordFill) {
    const out = [];
    const flags = new Uint8Array(text.length);
    for (const [a, b] of marks || []) flags.fill(1, a, b);
    let at = 0;
    const push = (s, c) => {
      for (const ch of s) {
        const b = flags[at] ? wordFill : 'transparent';
        const last = out[out.length - 1];
        if (last && last.c === c && last.b === b) last.t += ch; else out.push({ t: ch, c, b });
        at += ch.length;
      }
    };
    if (text === '') return [{ t: ' ', c: T.text, b: 'transparent' }];
    if (!/\\.(ts|tsx|json)$/.test(path)) { push(text, T.text); return out; }
    if (/^\\s*(\\/\\/|\\/?\\*)/.test(text)) { push(text, T.dim); return out; }
    const re = /(\\/\\/.*$|'(?:[^'\\\\]|\\\\.)*'|"(?:[^"\\\\]|\\\\.)*"|\`[^\`]*\`)|([A-Za-z_$][\\w$]*)|(\\d[\\d_]*)|([^A-Za-z_$'"\`\\d]+|.)/g;
    let m;
    while ((m = re.exec(text))) {
      const word = m[2];
      if (m[1]) push(m[1], m[1][0] === '/' ? T.dim : T.str);
      else if (word) push(word, WORDS.has(word) ? T.kw : text[re.lastIndex] === '(' ? T.fn : /^[A-Z][a-z]/.test(word) ? T.ty : T.text);
      else push(m[0], m[3] ? T.num : T.text);
    }
    return out;
  }
  files(list, prefix) {
    const s = this.state;
    return list.map((f) => {
      const key = prefix + f.p;
      const isOpen = s.shut[key] === undefined ? !(s.mode || prefix === 'tests:') : !s.shut[key];
      const rows = !isOpen ? [] : f.rows.map(([k, no, text, marks]) => k === 'h'
        ? { isHunk: true, isLine: false, text, tokens: [], gap: no ? '6px' : '0', edge: no ? '1px dashed ' + T.line : '0' }
        : {
          isHunk: false, isLine: true, no, sign: k === 'a' ? '+' : k === 'd' ? '−' : '',
          noColor: k === 'c' ? T.dim : T.text,
          bar: k === 'a' ? T.ok : k === 'd' ? 'repeating-linear-gradient(135deg, ' + T.bad + ' 0 2px, transparent 2px 4px)' : 'transparent',
          fill: k === 'a' ? T.add : k === 'd' ? T.del : 'transparent',
          tokens: this.tokens(text, f.p, marks, k === 'a' ? T.addWord : T.delWord),
        });
      const draft = s.drafts[f.p] || '';
      return {
        ...f, rows, isOpen, mark: isOpen ? '▾' : '▸', toggle: () => this.setState((q) => ({ shut: { ...q.shut, [key]: isOpen } })),
        cards: s.notes.filter((n) => n.p === f.p).map((n) => this.card(n)),
        fieldLabel: s.picked[f.p] ? 'Comment on these lines' : 'Comment on ' + f.name, draft,
        hasLines: Boolean(s.picked[f.p]), lines: s.picked[f.p] || '', linesLabel: s.picked[f.p] ? 'Whole file instead' : 'Use selected lines',
        useLines: () => { const at = s.picked[f.p] ? '' : this.selected(f); this.setState((q) => ({ picked: { ...q.picked, [f.p]: at } })); },
        type: (e) => { const v = e.target.value; this.setState((q) => ({ drafts: { ...q.drafts, [f.p]: v } })); },
        addNote: () => { if (draft.trim()) this.setState((q) => ({ notes: [...q.notes, { p: f.p, name: f.name, i: s.i, text: draft.trim(), lines: s.picked[f.p] || '' }], drafts: { ...q.drafts, [f.p]: '' }, picked: { ...q.picked, [f.p]: '' }, sent: 0 })); },
      };
    });
  }
  selected(f) {
    const flat = (x) => x.replace(/\\s+/g, ' ').trim();
    const want = String(getSelection()).split('\\n').map((x) => flat(x.replace(/^\\s*\\d+\\s*[+−]?/, ''))).filter((x) => x.length > 2);
    const hit = f.rows.filter((r) => r[0] !== 'h' && want.some((w) => flat(r[2]).includes(w)));
    if (!hit.length) return '';
    const [a, b] = [hit[0][1], hit[hit.length - 1][1]];
    return a === b ? 'Line ' + a : 'Lines ' + a + ' to ' + b;
  }
  card(n) {
    return {
      where: n.name + (n.lines ? ', ' + n.lines.toLowerCase() : ''), text: n.text, linesText: n.lines ? n.lines + '  ' : '',
      go: () => this.go(n.i),
      drop: () => this.setState((q) => ({ notes: q.notes.filter((x) => x !== n) })),
      edit: () => this.setState((q) => ({ i: n.i, open: true, notes: q.notes.filter((x) => x !== n), drafts: { ...q.drafts, [n.p]: n.text }, picked: { ...q.picked, [n.p]: n.lines || '' } })),
    };
  }
  renderVals() {
    const s = this.state;
    const total = D.sections.length;
    const lines = D.sections.map((x) => x.add + x.del);
    const sum = lines.reduce((a, b) => a + b, 0);
    const isDone = !s.mode && s.i >= total;
    const cur = D.sections[Math.min(s.i, total - 1)];
    const reviewedCount = Object.values(s.done).filter(Boolean).length;
    const n = s.notes.length;
    const many = (c, w) => c + ' ' + w + (c === 1 ? '' : 's');
    const nextUp = D.sections[s.i + 1];
    return {
      root: this.root, title: s.mode ? 'Guided review' : D.title, overview: D.overview, sizeLabel: FULL ? 'Back to side panel' : 'Full window',
      hasGuide: !s.mode, isWriting: s.mode === 'writing', isFailed: s.mode === 'failed', isStale: s.stale, isFiles: Boolean(s.mode),
      isSection: !s.mode && !isDone, isDone, isAll: s.all,
      segments: D.sections.map((x, i) => ({ w: Math.max(2, (100 * lines[i]) / sum) + '%', fill: s.done[i] ? T.ok : i === s.i ? T.text : T.line })),
      mapLabel: reviewedCount + ' of ' + total + ' sections reviewed',
      place: 'Section ' + Math.min(s.i + 1, total) + ' of ' + total + (s.done[s.i] ? ', reviewed' : ''),
      reviewedText: reviewedCount + ' of ' + total + ' reviewed',
      allLabel: (s.all ? '▾ ' : '▸ ') + (isDone ? 'Sections' : 'Section ' + (s.i + 1) + ' of ' + total) + ', ' + reviewedCount + ' reviewed',
      toggleAll: () => this.setState({ all: !s.all }),
      sections: D.sections.map((x, i) => ({
        ...x, box: s.done[i] ? '☑' : '☐', checkColor: s.done[i] ? T.ok : T.dim, checkLabel: (s.done[i] ? 'Unmark ' : 'Mark reviewed: ') + x.title,
        check: () => this.setState((q) => ({ done: { ...q.done, [i]: !q.done[i] } })),
        weight: i === s.i ? 600 : 400, isOpen: OUTLINE && !FULL && i === s.i && s.open, fileCount: many(x.files.length, 'file'),
        go: () => this.go(i), fold: () => (i === s.i && s.open ? this.setState({ open: false }) : this.go(i)),
      })),
      current: cur,
      files: s.mode ? this.files(D.all, 'all:') : this.files(cur.files, cur.kind === 'tests' ? 'tests:' : ''),
      prev: () => this.go(Math.max(0, s.i - 1)), next: () => this.go(Math.min(total, s.i + 1)),
      reviewed: () => { this.setState((q) => ({ done: { ...q.done, [q.i]: true } })); this.go(Math.min(total, s.i + 1)); },
      endLabel: nextUp ? 'Reviewed, go to next' : 'Reviewed, finish', endHint: nextUp ? nextUp.title : '',
      allNotes: s.notes.map((x) => this.card(x)),
      noteText: s.sent ? '✓ Sent ' + many(s.sent, 'comment') : n ? many(n, 'comment') + ' not sent' : 'No comments', noteColor: s.sent ? T.ok : n ? T.text : T.dim,
      canSend: n > 0, canSendHere: n > 0 && !isDone, sendLabel: 'Send ' + many(n, 'comment') + ' to Claude',
      send: () => this.setState({ sent: n, notes: [] }),
      finishTitle: (reviewedCount === total ? 'All ' + total : reviewedCount + ' of ' + total) + ' sections reviewed',
      finishText: s.sent ? 'Claude has your ' + many(s.sent, 'comment') + ' and is working on them.' : n ? 'Your comments go to Claude as one message, each with its file and lines.' : 'You left no comments, so there is nothing to send.',
      again: () => this.go(0),
      update: () => this.setState({ stale: false }), retry: () => this.setState({ mode: 'writing' }), noop: () => {},
    };
  }
}
`

function page({ title, w, h, body, script, css = '' }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0}
a{color:#709eea}a:hover{color:#9bbcf2}
button:focus-visible,textarea:focus-visible{outline:2px solid #709eea;outline-offset:2px}
${css}</style>
</helmet>
${body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${w},"height":${h}}}'>
${script}
</script>
</body>
</html>
`
}
const EMPTY = `class Component extends DCLogic {
  renderVals() { return {}; }
}`
const SPIN = `.spin::before{content:"⠹"}
@media (prefers-reduced-motion: no-preference){.spin::before{animation:spin .8s step-end infinite}}
@keyframes spin{0%{content:"⠋"}12%{content:"⠙"}25%{content:"⠹"}37%{content:"⠸"}50%{content:"⠼"}62%{content:"⠴"}75%{content:"⠦"}87%{content:"⠧"}}
`

const boards = []
function board(file, entry, html) {
  writeFileSync(`${OUT}/${file}`, html)
  boards.push([file, entry])
}

function pane(file, title, at, { t, kind, full, w, h, start = {} }) {
  const body = `<div ref="{{ root }}" style="width: ${w}px; height: ${h}px; box-sizing: border-box; overflow-y: auto; padding: 16px ${full ? 24 : 16}px; background: ${t.bg}; color: ${t.text}; font-family: ${UI}; font-size: 14px; line-height: 20px;">
<div style="display: flex; flex-direction: column; gap: 14px;">
${layout(t, kind, full)}
</div>
</div>`
  board(file, { ...at, w, h, title, is_interactive: true }, page({ title, w, h, body, script: logic(t, kind, full, start), css: start.mode === 'writing' ? SPIN : '' }))
}

// ---- comments used in the states ------------------------------------------

function noteOn(sectionIndex, name, text, lines = '') {
  const f = SECTIONS[sectionIndex].files.find(x => x.name === name)
  return { p: f.p, name, i: sectionIndex, text, lines }
}
const N1 = noteOn(0, 'generate.ts', 'Two minutes is a long wait for one line of text. Make it 30 seconds.', 'Line 20')
const N2 = noteOn(1, 'view.tsx', 'What happens at 28 columns? Does Generate still fit beside the staged count?', 'Lines 326 to 331')
const N3 = noteOn(1, 'view.tsx', 'Why does filling the field need a new key? Say so in the comment above it.')

// ---- page 1: layouts ------------------------------------------------------

const DOCK = { w: 760, h: 960 }
const WIDE = { w: 1360, h: 960 }
const start1 = { i: 1, done: { 0: true } }

const FULLX = 0
pane('Main.dc.html', 'Docked', { x: 0, y: 0 }, { t: DARK, kind: 'step', full: false, ...DOCK, start: start1 })
pane('StepDockedLight.dc.html', 'Docked, light', { x: 840, y: 0 }, { t: LIGHT, kind: 'step', full: false, ...DOCK, start: start1 })
pane('StepFullDark.dc.html', 'Full window', { x: 1680, y: 0 }, { t: DARK, kind: 'step', full: true, ...WIDE, start: start1 })
pane('StepFullLight.dc.html', 'Full window, light', { x: 3120, y: 0 }, { t: LIGHT, kind: 'step', full: true, ...WIDE, start: start1 })

// ---- page 2: states -------------------------------------------------------

const t = DARK
const chat = (said, row, w = 760) => `<div style="display: flex; flex-direction: column; gap: 14px; width: ${w}px;">
<p style="margin: 0; padding: 0 4px; font-size: 12px; line-height: 16px; color: ${t.dim};">${said}</p>
<div style="display: flex; flex-direction: column; gap: 8px;">
<div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 28px; padding: 0 4px;">${row}</div>
<div style="padding: 14px; border: 1px solid ${t.line}; border-radius: 12px; background: ${t.field}; color: ${t.dim}; min-height: 44px; box-sizing: border-box;">Reply to Claude</div>
</div>
</div>`
const sBtn = (label, primary = false) => `<button type="button" style="flex-shrink: 0; padding: 4px 11px; border: 0; border-radius: 6px; background: ${primary ? t.text : t.control}; color: ${primary ? t.inverse : t.text}; font: inherit; white-space: nowrap;">${label}</button>`
const sPlain = label => `<button type="button" style="padding: 0; border: 0; background: none; color: ${t.dim}; font: inherit;">${label}</button>`
const OFFER_H = 480
board(
  'OfferRow.dc.html',
  { x: 0, y: 0, w: 840, h: OFFER_H, title: 'The row above the prompt', page: 'states' },
  page({
    title: 'The row above the prompt', w: 840, h: OFFER_H, script: EMPTY, css: SPIN,
    body: `<div style="width: 840px; height: ${OFFER_H}px; box-sizing: border-box; padding: 28px 40px; display: flex; flex-direction: column; gap: 40px; background: ${t.bg}; color: ${t.text}; font-family: ${UI}; font-size: 14px; line-height: 20px;">
${chat('After Claude finishes a turn that changed files', `<span>18 files changed <span style="color: ${t.ok};">+736</span> <span style="color: ${t.bad};">−70</span></span><span style="display: flex; align-items: center; gap: 12px;">${sPlain('Not now')}${sBtn('Start guided review')}</span>`)}
${chat('While the guide is being written', `<span><span class="spin" aria-hidden="true" style="display: inline-block; width: 16px; color: ${t.accent};"></span>Writing the review guide</span>${sBtn('Open review')}`)}
${chat('While you have comments that are not sent', `<span>Guided review: 2 of 6 reviewed, 2 comments not sent</span><span style="display: flex; align-items: center; gap: 12px;">${sPlain('Open review')}${sBtn('Send to Claude')}</span>`)}
</div>`,
  }),
)

const GLANCE = [
  ['Writing the guide', `<span><span class="spin" aria-hidden="true" style="display: inline-block; width: 16px; color: ${t.accent};"></span>Writing the guide</span>`, `<span style="font-size: 12px; line-height: 16px; color: ${t.dim};">18 files changed</span>`],
  ['Reviewing', 'Section 3 of 6', `<div style="display: flex; gap: 3px; height: 6px;">${SECTIONS.map((s, i) => `<div style="width: ${Math.max(2, (100 * (s.add + s.del)) / 806)}%; background: ${i < 2 ? t.ok : i === 2 ? t.text : t.line};"></div>`).join('')}</div><span style="font-size: 12px; line-height: 16px; color: ${t.dim};">2 comments not sent</span>`],
  ['Finished', `<span style="color: ${t.ok};">✓ All 6 sections reviewed</span>`, `<span style="font-size: 12px; line-height: 16px; color: ${t.dim};">No comments</span>`],
]
board(
  'Widget.dc.html',
  { x: 0, y: 600, w: 840, h: 200, title: 'Minimized', page: 'states' },
  page({
    title: 'Minimized', w: 840, h: 200, script: EMPTY, css: SPIN,
    body: `<div style="width: 840px; height: 200px; box-sizing: border-box; padding: 40px; display: flex; gap: 20px; align-items: flex-start; background: ${t.app}; color: ${t.text}; font-family: ${UI}; font-size: 14px; line-height: 20px;">
${GLANCE.map(([, line, more]) => `<div style="flex: 1 1 0; min-width: 0; min-height: 84px; box-sizing: border-box; padding: 14px; border: 1px solid ${t.line}; border-radius: 10px; background: ${t.bg}; display: flex; flex-direction: column; gap: 8px;">${line.startsWith('<') ? line : `<span>${line}</span>`}${more}</div>`).join('\n')}
</div>`,
  }),
)

const ST = { t: DARK, kind: 'step', full: false, w: 760, h: 860 }
const S = (col, row) => ({ x: 920 + col * 840, y: row * 980, page: 'states' })
pane('StateWriting.dc.html', 'Guide being written', S(0, 0), { ...ST, start: { mode: 'writing' } })
pane('StateComment.dc.html', 'Writing a comment on a file', S(1, 0), {
  ...ST, start: { i: 1, done: { 0: true }, notes: [N1, N3], drafts: { [N2.p]: N2.text }, picked: { [N2.p]: N2.lines }, scroll: true },
})
pane('StateReviewed.dc.html', 'Two sections reviewed, list open', S(2, 0), { ...ST, start: { i: 2, done: { 0: true, 1: true }, all: true, notes: [N1, N2] } })
pane('StateReady.dc.html', 'Finished, comments ready to send', S(0, 1), { ...ST, start: { i: 6, done: { 0: true, 1: true, 2: true, 3: true, 4: true, 5: true }, notes: [N1, N2] } })
pane('StateChanged.dc.html', 'Code changed since the guide', S(1, 1), { ...ST, start: { i: 1, done: { 0: true }, stale: true } })
pane('StateFailed.dc.html', 'Guide failed', S(2, 1), { ...ST, start: { mode: 'failed' } })

// ---- page 3: terminal -----------------------------------------------------

const TD = { bg: '#262626', text: '#ffffff', dim: '#999999', subtle: '#505050', accent: '#b1b9f9', ok: '#4eba65', bad: '#ff6b80', add: '#225c2b', del: '#7a2936', addWord: '#38a660', delWord: '#b3596b', map: '#505050' }
const TL = { bg: '#ffffff', text: '#000000', dim: '#666666', subtle: '#afafaf', accent: '#5769f7', ok: '#2c7a39', bad: '#ab2b3f', add: '#c7e1cb', del: '#fdd2d8', addWord: '#7fc98f', delWord: '#f59aa6', map: '#afafaf' }
const COLS = 92
const pad = (s, n) => s + ' '.repeat(Math.max(0, n - [...s].length))
function terminal(file, title, at, c) {
  const span = (s, color, more = '') => `<span style="color: ${color}; ${more}">${esc(s)}</span>`
  const both = (left, right, lp, rp) => `${left}${' '.repeat(Math.max(1, COLS - lp - rp))}${right}`
  const rowOf = (inner, bg) => `<div style="min-height: 17px;${bg ? ` background: ${bg};` : ''}">${inner || ' '}</div>`
  const wrap = (s, n) => {
    const out = ['']
    for (const w of s.split(' ')) {
      const last = out[out.length - 1]
      if (last && [...last].length + 1 + w.length > n) out.push(w)
      else out[out.length - 1] = last ? `${last} ${w}` : w
    }
    return out
  }
  const s = SECTIONS[1]
  const f = s.files[0]
  const cells = SECTIONS.map(x => Math.max(2, Math.round(((x.add + x.del) / 806) * (COLS - 5))))
  cells[cells.indexOf(Math.max(...cells))] -= cells.reduce((a, b) => a + b, 0) - (COLS - 5)
  const bar = cells.map((n, i) => span('━'.repeat(n), i === 0 ? c.ok : i === 1 ? c.text : c.map)).join(' ')
  const rows = []
  rows.push(rowOf(both(span(HAIKU.title, c.text, 'font-weight: 700;'), `${span('18 files', c.dim)} ${span('+736', c.ok)} ${span('−70', c.bad)}`, 36, 18)))
  rows.push(rowOf(bar))
  rows.push(rowOf(both(span('Section 2 of 6, 1 reviewed', c.dim), span('1 comment not sent', c.text), 26, 18)))
  rows.push(rowOf(span('─'.repeat(COLS), c.subtle)))
  rows.push(rowOf(span(s.title, c.text, 'font-weight: 700;')))
  for (const line of wrap(s.summary, COLS)) rows.push(rowOf(span(line, c.text)))
  rows.push(rowOf(''))
  rows.push(rowOf(both(`${span('▾ ', c.dim)}${span(f.name, c.text)} ${span(f.dir, c.dim)}`, `${span(`+${f.add}`, c.ok)} ${span(`−${f.del}`, c.bad)}`, 3 + f.name.length + f.dir.length, 7)))
  const from = f.rows.findIndex(r => r[1] === 252 && r[0] === 'c')
  for (const [k, no, text, marks] of f.rows.slice(from, from + 30)) {
    if (k === 'h') {
      rows.push(rowOf(span(text.slice(0, COLS), c.dim)))
      continue
    }
    const sign = k === 'a' ? '+' : k === 'd' ? '-' : ' '
    const room = COLS - 7
    const parts = text === '' ? [''] : (text.match(new RegExp(`.{1,${room}}`, 'gu')) ?? [''])
    const wordFill = k === 'a' ? c.addWord : c.delWord
    let at = 0
    const marked = part => {
      const out = []
      for (const ch of part) {
        const on = (marks ?? []).some(([a, b]) => at >= a && at < b)
        const last = out.at(-1)
        last && last.on === on ? (last.t += ch) : out.push({ on, t: ch })
        at += ch.length
      }
      return out.map(o => span(o.t, c.text, o.on ? `background: ${wordFill};` : '')).join('')
    }
    parts.forEach((part, i) => {
      rows.push(rowOf(`${span(pad(i ? '' : String(no).padStart(4), 4), k === 'c' ? c.dim : c.text)} ${span(i ? ' ' : sign, c.text)} ${marked(part)}`, k === 'a' ? c.add : k === 'd' ? c.del : ''))
    })
  }
  const shown = rows.slice(0, 41)
  const foot = [
    rowOf(span('─'.repeat(COLS), c.subtle)),
    rowOf(`${span('[ Reviewed, go to next ]', c.accent, 'font-weight: 700;')}  ${span('[ Previous ]', c.text)} ${span('[ Next ]', c.text)}  ${span('[ Comment on view.tsx ]', c.text)}  ${span('[ Send 1 comment ]', c.text)}`),
    rowOf(span('Tab moves between controls. Up and Down scroll the diff.', c.dim)),
  ]
  const w = 762
  const h = 32 + (41 + 3) * 17
  board(file, { ...at, w, h, title, page: 'terminal' }, page({
    title, w, h, script: EMPTY,
    body: `<div style="width: ${w}px; height: ${h}px; box-sizing: border-box; padding: 16px 20px; overflow: hidden; background: ${c.bg}; color: ${c.text}; font: 13px/17px ${MONO}; white-space: pre;"><div style="width: 92ch;">${shown.join('')}${foot.join('')}</div></div>`,
  }))
}
terminal('TerminalDark.dc.html', 'Terminal, dark', { x: 0, y: 0 }, TD)
terminal('TerminalLight.dc.html', 'Terminal, light', { x: 840, y: 0 }, TL)

// ---- index ----------------------------------------------------------------

const index = {
  v: 3,
  createdOnFiles: { v: 1, at: new Date().toISOString().replace(/\.\d+Z/, 'Z') },
  title: 'Guided review design',
  launch: { view: 'canvas', page: 'layouts' },
  pages: [
    { id: 'layouts', name: 'Layouts' },
    { id: 'states', name: 'States' },
    { id: 'terminal', name: 'Terminal' },
  ],
  boards: Object.fromEntries(boards.map(([f, e]) => [f, { page: 'layouts', ...e }])),
  order: boards.map(([f]) => f),
  notes: {
    stepTitle: { x: 0, y: -260, text: 'One section at a time', kind: 'title1', maxW: 4480, page: 'layouts' },
  },
  designSystems: [],
}
writeFileSync(`${OUT}/canvas.json`, JSON.stringify(index, null, 1))
console.log(boards.map(([f]) => f).join('\n'))
console.log('sum', SECTIONS.map(s => `${s.title}: +${s.add} -${s.del}`).join(' | '))
