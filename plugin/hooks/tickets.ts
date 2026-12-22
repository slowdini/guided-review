// The tickets the person's messages name. A model call can't open a link, so
// a ticket's text is kept as Claude reads it with a connected tool.

import type { Ticket } from '../types'

/** The most of one ticket the guide is given. */
export const TICKET_CHARS = 6000

/** The most of all of them together: the engine keeps no value past 100,000 characters. */
const ALL_CHARS = 80_000

const LINKS: readonly [RegExp, (match: RegExpMatchArray) => string][] = [
  [/https:\/\/linear\.app\/[\w-]+\/issue\/([A-Z][A-Z0-9]*-\d+)/gi, m => (m[1] ?? '').toUpperCase()],
  [/https:\/\/[\w.-]+\/browse\/([A-Z][A-Z0-9]*-\d+)/g, m => m[1] ?? ''],
  [/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)/g, m => `${m[1]}#${m[2]}`],
]
const KEY = /(?<![\w/-])[A-Z][A-Z0-9]{1,9}-\d{1,6}(?![\w-])/g

/** The tickets named in some messages, in the order they first appear. */
export function findTickets(texts: readonly string[]): Ticket[] {
  const found = new Map<string, Ticket>()
  const add = (id: string, isLinked: boolean) =>
    found.set(id, { id, isLinked: isLinked || (found.get(id)?.isLinked ?? false), text: null })

  for (const text of texts) {
    const hits = [
      ...LINKS.flatMap(([link, name]) =>
        [...text.matchAll(link)].map(match => ({
          at: match.index,
          id: name(match),
          isLinked: true,
        })),
      ),
      ...[...text.matchAll(KEY)].map(match => ({ at: match.index, id: match[0], isLinked: false })),
    ]

    for (const hit of hits.sort((a, b) => a.at - b.at)) add(hit.id, hit.isLinked)
  }

  return [...found.values()]
}

/** `owner/repo` and the number of a GitHub issue; null for a ticket elsewhere. */
export function githubIssue(ticket: Ticket): { repo: string; number: string } | null {
  const [repo, number] = ticket.id.split('#')

  return repo && number ? { repo, number } : null
}

/**
 * Keeps the text of a tool's answer for each ticket it is about. An answer to
 * a call that named the ticket is the ticket; one that only mentions it, such
 * as a list, stands in until then. The same list comes back when nothing changed.
 */
export function noteTicketText(
  tickets: Ticket[],
  tool: string,
  input: unknown,
  answer: string,
): Ticket[] {
  if (!tool.startsWith('mcp__') || !answer.trim()) return tickets

  const asked = JSON.stringify(input ?? {})
  let isChanged = false
  const noted = tickets.map(ticket => {
    const isAsked = names(asked, ticket.id)

    if (!isAsked && (ticket.text !== null || !names(answer, ticket.id))) return ticket
    isChanged = true

    return { ...ticket, text: answer.slice(0, TICKET_CHARS) }
  })

  return isChanged ? noted : tickets
}

/** The tickets with their texts short enough to keep them all. */
export function fitTickets(tickets: Ticket[]): Ticket[] {
  const most = Math.min(TICKET_CHARS, Math.floor(ALL_CHARS / tickets.length))

  return tickets.map(ticket => ({ ...ticket, text: ticket.text?.slice(0, most) ?? null }))
}

/** Whether a text names a ticket: `APP-1`, and not `APP-12`. */
function names(text: string, id: string): boolean {
  const at = text.toUpperCase().indexOf(id.toUpperCase())

  if (at < 0) return false
  if (/\d/.test(text[at + id.length] ?? '')) return names(text.slice(at + id.length), id)

  return true
}

/** Says which linked tickets the guide was written without; null when none. */
export function unreadNote(tickets: readonly Ticket[]): string | null {
  const ids = tickets.filter(ticket => ticket.isLinked && ticket.text === null).map(t => t.id)

  if (ids.length === 0) return null
  if (ids.length === 1) {
    return `${ids[0]} wasn't read in this session, so the guide doesn't use it.`
  }

  return `${ids.slice(0, -1).join(', ')} and ${ids.at(-1)} weren't read in this session, so the guide doesn't use them.`
}
