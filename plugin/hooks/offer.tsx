// The row above the prompt. It offers a review of what a turn changed, and
// while the pane is closed it says how the review stands.

import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import type { Offer, Review } from '../types'
import { sendComments } from './remarks'
import { raisePane, startOffered, takeKeyboard } from './review'
import { getActive, getComments, getIsOpen, getOffers, getReview, setOffers, settle } from './state'
import { plural } from './text'

type RowInput = RenderInput<'AbovePrompt'>

/** The row as it stands; null when there is nothing to say. */
export async function renderRow($: EngineInterface, e: RowInput): Promise<RenderElement | null> {
  const offers = await getOffers($)

  if (offers.length > 0) return offerRow($, e, offers)
  // The open pane says the rest itself.
  if (await getIsOpen($)) return null

  const root = await getActive($)
  const review = await getReview($, root)

  if (review?.status === 'writing') return writingRow($, e)
  if (!review?.guide) return null

  const { length } = await getComments($, root)

  return length > 0 ? commentsRow($, e, review, length) : null
}

function writingRow($: EngineInterface, e: RowInput): RenderElement {
  const { Box, Button, Text } = $.ui.resolve(e)

  return (
    <Box gap="sm" justifyContent="space-between">
      <Text>Writing the review guide</Text>
      <Button
        key="row:open"
        label="Open review"
        onPress={async () => {
          await raisePane($)
          takeKeyboard($, e.surface)
        }}
      />
    </Box>
  )
}

function commentsRow(
  $: EngineInterface,
  e: RowInput,
  review: Review,
  count: number,
): RenderElement {
  const { Box, Button, Text } = $.ui.resolve(e)
  const reviewed = review.done.filter(Boolean).length

  return (
    <Box gap="sm" justifyContent="space-between">
      <Text>
        Guided review: {reviewed} of {review.done.length} reviewed, {plural(count, 'comment')} not
        sent
      </Text>
      <Box gap="sm">
        <Button
          key="row:open"
          plain
          dimColor
          label="Open review"
          onPress={async () => {
            await raisePane($)
            takeKeyboard($, e.surface)
          }}
        />
        <Button
          key="row:send"
          label="Send to Claude"
          onPress={() => sendComments($, review.root)}
        />
      </Box>
    </Box>
  )
}

function offerRow($: EngineInterface, e: RowInput, offers: Offer[]): RenderElement {
  const { Box, Button, Text } = $.ui.resolve(e)
  const sum = (count: (offer: Offer) => number) => offers.reduce((all, one) => all + count(one), 0)
  const files = plural(
    sum(offer => offer.files),
    'file',
  )

  return (
    <Box gap="sm" justifyContent="space-between">
      <Text>
        {files} changed{placeOf(offers)} <Text color="success">+{sum(offer => offer.added)}</Text>{' '}
        <Text color="error">−{sum(offer => offer.removed)}</Text>
      </Text>
      <Box gap="sm">
        <Button
          key="offer:dismiss"
          plain
          dimColor
          label="Not now"
          onPress={() => dismissOffers($)}
        />
        <Button
          key="offer:start"
          label="Start guided review"
          onPress={async () => {
            await startOffered($)
            takeKeyboard($, e.surface)
          }}
        />
      </Box>
    </Box>
  )
}

/** Which repository changed, when it isn't plain. */
function placeOf(offers: readonly Offer[]): string {
  const [first] = offers

  if (offers.length > 1) return ` in ${offers.length} repositories`

  return first && !first.isOwn ? ` in ${first.name}` : ''
}

async function dismissOffers($: EngineInterface) {
  const offers = await getOffers($)

  await settle(
    $,
    offers.map(offer => offer.hash),
  )
  await setOffers($, [])
}
