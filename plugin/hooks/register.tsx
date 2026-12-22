import type { Register } from 'claude-code'

import { noteAnswer, noteMessage } from './context'
import { PANE } from './ctx'
import { renderRow } from './offer'
import { checkAllFresh, checkSoon, configureGuide, openReview, restoreReviews } from './review'
import { loadDrafts, setIsOpen, setOffers } from './state'
import { configureOffer, isEditor, noteEdit, noteTurnStart, offerChanges } from './track'
import { renderFailure, renderPane } from './view'

/** Where a message the person wrote themself comes from. */
const PERSON = new Set(['composer', 'bridge', 'sdk'])

export const register: Register = (on, options) => {
  configureOffer(options)
  configureGuide(options)

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'guided-review',
      description: 'Review the changes that are not merged yet, section by section',
    })
    await loadDrafts($)
    await restoreReviews($)

    return next(e)
  })

  on('command.run', { command: 'guided-review' }, async $ => ({ text: await openReview($) }))

  on('prompt.submit', async ($, e, next) => {
    if (PERSON.has(e.origin.kind)) {
      await setOffers($, [])
      await noteMessage($, e.text)
    }

    return next(e)
  }).catch((_, e, next) => next(e))

  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) noteTurnStart($)

    return next(e)
  }).catch((_, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    await noteEdit($, e)

    const result = await next(e)

    if (isEditor(e.tool)) checkSoon($)
    if (!result.isError) await noteAnswer($, e, result.text)

    return result
  }).catch((_, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)

    if (e.agentId === undefined) {
      $.clock.after(0, () => {
        void checkAllFresh($)
        if (e.reason === 'answer') void offerChanges($)
      })
    }

    return result
  }).catch((_, e, next) => next(e))

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE) await setIsOpen($, false)

    return next(e)
  }).catch((_, e, next) => next(e))

  on(
    'ui.render',
    { component: 'AbovePrompt' },
    async ($, e, next) => (e.props.hasSurvey ? null : await renderRow($, e)) ?? next(e),
  ).catch((_, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => renderPane($, e)).catch(
    ($, e) => renderFailure($, e),
  )
}
