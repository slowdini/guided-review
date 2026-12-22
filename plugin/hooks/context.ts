// Collects what the guide is written from besides the diff, as it comes by:
// the person's messages, and the text of the tickets they name. Compaction
// would lose both.

import type { EngineInterface } from 'claude-code'

import { changePrompts, changeTickets, getPrompts, getTickets } from './state'
import { findTickets, noteTicketText } from './tickets'

const MAX_MESSAGES = 20
const MESSAGE_CHARS = 4000

/** Keeps a message the person sent, and finds the tickets it names. */
export async function noteMessage($: EngineInterface, text: string): Promise<void> {
  const said = text.trim().slice(0, MESSAGE_CHARS)

  if (!said || said.startsWith('/guided-review')) return
  await changePrompts($, all => [...all, said].slice(-MAX_MESSAGES))

  const found = findTickets(await getPrompts($))

  if (found.length === 0) return
  await changeTickets($, all =>
    found.map(ticket => ({
      ...ticket,
      text: all.find(known => known.id === ticket.id)?.text ?? null,
    })),
  )
}

/** Keeps what a connected tool answered about a ticket the person named. */
export async function noteAnswer(
  $: EngineInterface,
  call: { tool: unknown },
  answer: string | undefined,
): Promise<void> {
  const tool = String(call.tool)

  if (!answer || !tool.startsWith('mcp__')) return

  const tickets = await getTickets($)

  if (noteTicketText(tickets, tool, call, answer) === tickets) return
  await changeTickets($, all => noteTicketText(all, tool, call, answer))
}
