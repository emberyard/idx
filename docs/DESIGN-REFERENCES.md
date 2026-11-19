# Design references

Look here before drawing a screen. Rules that override the 11 Nov art-direction file are in [DECISIONS.md](DECISIONS.md).

## Apps to copy

| App | What to take |
|---|---|
| Claude desktop | The bar. Resting screen: one type size in the sidebar, almost no edges, selectors as quiet text under the composer, summary first. |
| Codex | Collapsed work as one muted line. Composer and recent tasks. Few pills. |
| T3 Code | One model string. A short "worked for…" disclosure. One file card for the change. |
| Orca | The owner's 7–8/10 bar next to IDX. Same calm density. |
| Linear | Hierarchy from position and ink, not from colour and badges. |
| Raycast | One primary action, fast lists, no decoration on a row at rest. |

## Banned (AI-slop)

| Tell | Do this instead |
|---|---|
| Gradient text | One ink colour from the tokens |
| Glow blobs | No glow. Shadows only on floating layers |
| Sparkles | No sparkle icon as decoration |
| Centred hero and three cards | One column. The next action is the composer or one button |
| The same soft shadow on every card | In-flow objects cast no shadow |
| Hype words: unlock, seamless, supercharge, elevate, empower, harness | Plain verbs. Say what the control does |

## Art direction

Quiet. Warm neutral. Claude-desktop-like.

| Rule | Limit |
|---|---|
| Surfaces | Warm neutrals. Sidebar and window are one fill step apart, plus a 1 px line if the reference shows one. |
| Colour | Amber means it waits on you. Red means failed or destructive. Bypass is not red. CLI marks use brand colour. |
| Type | Inter for the interface. One size per region at rest. Sentence case. |
| Icons | Lucide outlines, one stroke, muted at rest. An icon alone only for a known control (close, send, stop, more). |
| Motion | Nothing moves at rest. One working mark while a chat runs. |
| Copy | Verbs on buttons. No help line that repeats the label. |
