# Status and risk colour

The table lives in `packages/tokens/src/statusColour.ts` (`STATUS_RULE`, `RISK_RULE`). Desktop, phone web and iOS read those roles. Light and dark use the same treatment. A retryable host error (overloaded, rate limit, network) is Stopped (ink). A real failed result is Failed (red).

## Status

| State | Word | Icon | Colour |
| --- | --- | --- | --- |
| Running | Running | loader | ink |
| Waiting on you | Needs you | triangle | amber |
| Stopped | Stopped | ring | ink |
| Failed | Failed | cross | red |
| Done | Done | check | green (ok) |

A paused chat is Stopped. It is not red.

Header pill, sidebar mark, inbox and phone use this set. A list may hide Running and Done when the live line already says them. The colour, when drawn, is still this row.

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

Red is not a mode, not Bypass, not a stopped or paused chat, and not Hold to allow.

## Amber

Amber is only "needs you", and the medium-risk word. It is not a stripe on a card and not a mode.

## Hold to allow

The strong neutral primary button, with a fill that runs while the pointer is held. The risk word stays on the chip.

## Cards

One treatment in light and dark: card fill and a hairline. No theme-only border, no coloured rail. Risk is the chip.
