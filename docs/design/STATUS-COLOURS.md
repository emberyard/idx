# Status and risk colour

The table lives in `packages/tokens/src/statusColour.ts` (`STATUS_RULE`, `RISK_RULE`). Desktop, phone web and iOS read those roles. Light and dark use the same treatment. A retryable host error (overloaded, rate limit, network) is Stopped (ink). A real failed result is Failed (red).

## Status

| State | Word | Icon | Colour |
| --- | --- | --- | --- |
| Running | Working | loader | ink |
| Waiting on you | Needs you | triangle | amber |
| Stopped | Stopped | ring | ink |
| Failed | Failed | cross | red |
| Done | Done | check | green (ok) |

A paused chat is Stopped. It is not red.

Header pill, sidebar mark, inbox and phone use this set. A list may hide Working and Done when the live line already says them. The colour, when drawn, is still this row.

## Risk

Shown as a word plus an icon. Colour is intensity only.

| Level | Word | Colour |
| --- | --- | --- |
| Low | Low | ink |
| Medium | Medium | amber text |
| High | High | red text |

High is the destructive command. The card around it stays the normal card.

## Red

Red is only:

- a destructive action (delete, the danger button, a high-risk word)
- a failed result
- a chat that runs without asking (the mode's words on the message box and in its menu; a chat shown as its terminal says it in the header, because it has no box)

Red is not any other mode, not a stopped or paused chat, and not Hold to allow.

## Amber

Amber is only "needs you", and the medium-risk word. It is not a mode, and not an offline or paused line: those wait by themselves, so they are ink.

## Hold to allow

The strong neutral primary button, with a fill that runs while the pointer is held. The risk word stays on the chip.

## Cards

One treatment in light and dark: card fill and a hairline, and a bar at the left edge that says what the card is (`CARD_RAIL`): low risk ink, medium risk, a question, a plan or an unsent message amber, high risk or a failure red, a wait that ends by itself ink.

## One mark per chat state

`STATE_MARK` holds the shape, the bar, the word's ink and the header pill of each state, read by the Mac and the iPhone. The words are `WORDS.state` in `packages/protocol/src/config.ts`.

| State | Word | Shape | Colour |
| --- | --- | --- | --- |
| Waits on you | Needs you | triangle | amber |
| Failed | Failed | cross | red |
| Runs without asking | Runs without asking | shield | red word, no bar on a row |
| Working | Working | loader | ink |
| New reply | New reply | dot | strong ink |
| Quiet | (none) | (none) | none on the Mac, a faint bar on the iPhone |
