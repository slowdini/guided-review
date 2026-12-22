import { expect, test } from 'claude-code/testing'

import { findTickets, noteTicketText, TICKET_CHARS, unreadNote } from './tickets'

const ids = (...texts: string[]) => findTickets(texts).map(t => [t.id, t.isLinked])

test('tickets are found by their links', () => {
  expect(
    ids(
      'Do https://linear.app/acme/issue/APP-1328/fix-the-thing please',
      'and https://acme.atlassian.net/browse/OPS-7, then https://github.com/o/r/issues/12.',
    ),
  ).toEqual([
    ['APP-1328', true],
    ['OPS-7', true],
    ['o/r#12', true],
  ])
})

test('a bare key is a ticket too, and the same one once it is also linked', () => {
  expect(ids('Fix APP-1328')).toEqual([['APP-1328', false]])
  expect(ids('Fix APP-1328', 'https://linear.app/acme/issue/APP-1328')).toEqual([
    ['APP-1328', true],
  ])
})

test('ordinary words are no ticket', () => {
  expect(ids('fix the utf-8 bug in https://github.com/o/r/pull/3 and /issues/12')).toEqual([])
})

const LINKED = [{ id: 'APP-1', isLinked: true, text: null }]

test("a ticket's text is kept when a connected tool reads it", () => {
  const read = noteTicketText(
    LINKED,
    'mcp__linear__get_issue',
    { id: 'APP-1' },
    'APP-1: Fix the parser',
  )

  expect(read).toEqual([{ id: 'APP-1', isLinked: true, text: 'APP-1: Fix the parser' }])
})

test('a list that mentions the ticket does not replace the ticket itself', () => {
  const read = noteTicketText(LINKED, 'mcp__linear__get_issue', { id: 'APP-1' }, 'the ticket')
  const later = noteTicketText(read, 'mcp__linear__list_issues', { team: 'FED' }, 'APP-1, APP-2')

  expect(later[0]?.text).toBe('the ticket')
  // With nothing better, the mention is kept.
  expect(noteTicketText(LINKED, 'mcp__linear__list', {}, 'APP-1 Fix it')[0]?.text).toBe(
    'APP-1 Fix it',
  )
})

test("other tools, and other tickets, don't count", () => {
  expect(noteTicketText(LINKED, 'Bash', { command: 'echo APP-1' }, 'APP-1')).toBe(LINKED)
  expect(noteTicketText(LINKED, 'mcp__linear__get_issue', { id: 'APP-12' }, 'APP-12')).toBe(LINKED)
})

test('a long ticket is cut', () => {
  const read = noteTicketText(LINKED, 'mcp__x__y', { id: 'APP-1' }, 'x'.repeat(50_000))

  expect(read[0]?.text?.length).toBe(TICKET_CHARS)
})

test('linked tickets nobody read are named', () => {
  const ticket = (id: string, isLinked: boolean, text: string | null) => ({ id, isLinked, text })

  expect(unreadNote([ticket('A-1', true, 'read'), ticket('B-2', false, null)])).toBeNull()
  expect(unreadNote([ticket('A-1', true, null)])).toBe(
    "A-1 wasn't read in this session, so the guide doesn't use it.",
  )
  expect(unreadNote([ticket('A-1', true, null), ticket('B-2', true, null)])).toBe(
    "A-1 and B-2 weren't read in this session, so the guide doesn't use them.",
  )
})
