# T3 Code design language: spec reverse-engineered from source

Paths: `css` = `t3code/apps/web/src/index.css`, `ui/` = `apps/web/src/components/ui/`, `c/` = `apps/web/src/components/`. Tailwind palette values were checked against tailwindcss 4.2.1 `theme.css`. Hex values are converted from oklch.

## 0. IDX colour system (IDX-11, rebuilt by IDX-1170 / IDX-850: one meaning per colour)
Source of truth: `packages/tokens/src/tokens.ts` (OKLCH values) and `packages/tokens/src/meaning.ts` (the map below, as data). Every lane that touches colour or type is held to this section. Enforced by `packages/tokens/test/meaning.test.ts`, `surfaces.test.ts` and `contrast.test.ts` (193 declared pairs, 8-bit paint, both looks), and in the renderer by `lib/tokenGuard.test.ts` (class guard) and `lib/tokenContrast.test.ts` (every text-on-surface pair on one element, plus text at reduced opacity). The new look is ON for every desktop window, so every number below is the live look (`colorsV2`).

**Rule.** One colour per meaning, one meaning per colour. Four status hues (red, amber, green, steel blue), everything else is ink. Colour never works alone: each meaning has a fixed shape and a fixed word. Red is "stop and read", amber is "this waits on you", green is "done", blue is "you are here".

### Meaning map
| Meaning | Tokens | Dark (OKLCH L C H) | Light | Shape (always) | Word (always) | May appear | Must never appear |
|---|---|---|---|---|---|---|---|
| **Stop: danger or failure** | `danger`, `danger-text`, `danger-surface`, `danger-solid`, `on-danger` | `.7 .16 22`; text `.8 .11 20` | `.55 .2 24`; text `.49 .19 24` | octagon, shield-alert, x, circle-alert | Bypass, High risk, Failed, Error | mode chip, header pill, sidebar glyph, card rail and border, toast, banner, destructive button, meter at 100% | diff deletions outside a code well, brand marks, project colours, hover states, decoration |
| **Waits on you** | `attn`, `attn-text`, `attn-surface`, `attn-border`, `on-attn` | `.8 .14 68`; text `.86 .1 72` | `.575 .145 57`; text `.48 .12 55` | triangle, square, diamond, gauge | Needs you, Question, Plan, Limit, Medium risk, Near limit | sidebar glyph and word, header pill, Inbox column, card rail, waiting count badge, near-limit meter | modes, warnings that need no action, errors, metered accounts, working, time charts, CSV values, Undo toasts |
| **Done or success** | `ok`, `ok-text`, `ok-surface` | `.75 .1 152`; text `.82 .11 152` | `.54 .11 152`; text `.46 .12 152` | check | Done, Allowed, Saved | done glyph, done pill, success toast | meters (fine is ink), diff additions outside a code well, links |
| **You are here** | `focus`, `focus-text`, `accent-solid`, `accent-on`, `accent-surface`, `accent-text`, `accent-strong` | `.735 .073 240` | `.46 .072 240` | ring, underline | none needed | focus ring, text selection, keyboard-highlighted row edge, links on the phone, a checked tick, the primary action button, the selected sidebar row, the active tab | any status, info, working, questions, meters |
| **Hover, pressed, selected** | `overlay-hover`, `overlay-pressed`, `overlay-selected` | warm white 6 / 8.5 / 11% | warm ink 6.5 / 9 / 11% | fill | none needed | any row, tab, menu item or button, on any surface | as a status |
| **Working or running** | ink | ink | ink | loader | Working | sidebar, header pill, Inbox Working rows, meters at normal (ink) | any hue |
| **Idle, stopped, queued, new reply** | ink | ink | ink | dot, hollow ring, clock, ink dot | none needed | lists (ink tiers) | any hue |
| **Info, or a warning that needs no action** | ink | ink | ink | info circle, triangle-alert outline | Note, Warning | inline notes, toasts, notices (ink + icon) | amber, blue |
| **Low risk (waiting)** | ink | ink | ink | shield-check | Low risk | risk chip, ink on the amber card | green, an amber chip |
| **Medium risk (waiting)** | ink | ink | ink | shield-alert outline | Medium risk | risk chip on a waiting card, in `attn-text` | after the answer (log rows are ink) |
| **High risk** | ink | ink | ink | filled octagon | High risk | chip, rail, 2 px border, Review and Hold, in `danger` | anywhere but a High-risk request |
| **Permission mode scale** | ink | ink | ink | exposure bars, mode icon | mode name | ink for steps 0-3, `danger` for step 4 (Bypass): chip, menu row, settings row, sidebar badge, header mode chip | amber |
| **Limits and meters** | ink | ink | ink | bar (a plan limit fills with what is left; the context meter with what is used) | Running low, Limit reached | ink above 20% left, `attn` at 20% left or less, `danger` with nothing left (empty track, red outline) | green or teal for "fine" |
| **Brand accent** | ink | ink | ink | none needed | none needed | none (ink primary) | a chromatic accent |
| **CLI marks** | ink | ink | ink | mark | CLI name | monochrome by default; vendor colour only when switched on | inside an `attn` or `danger` surface; in light unless it reaches 3:1 |
| **Content palette (code well only)** | ink | ink | ink | + / - sign | none needed | diff add and delete, syntax, ANSI, project colours (opt-in), inside wells | outside wells without a sign |

Why red is shared by Bypass, High risk and Failed: they give one instruction (stop and read). A second red fails the colour-blind rule (two reds differ by hue alone) and no warm hue is free (orange is Claude's mark, gold is banned at hue 80-100). Shape and word tell them apart: shield-alert and "Bypass", octagon and "High risk", X and "Failed".

Distances (tested, OKLab, every theme): any two status colours >= 0.10 apart; the focus blue >= 0.12 from each; no pair is told apart by hue alone (lightness gap >= 0.05, or a different shape and word). Every variant of a status colour (text, tint, solid) stays within 10 degrees of its hue. No other chrome role carries a hue.

### Permission modes, safest to most exposed (same on desktop, phone web and native)
Plan only (0) · Ask first and Don't ask (1) · Accept edits (2) · Auto (3, ink, exposure bars, tag "Approves on its own") · **Bypass (4, `danger`, "Bypass · never asks")**. Amber never marks a mode. A Bypass chat shows red in four places at once (composer chip, header chip, sidebar row, the line above the message box).

### Surfaces and state fills
- **Dark ladder (L).** sidebar .15 < window .1965 < card .2228 < well (code, command output) = popover = message box .2357 < message .2775. A well is lighter than the page and carries no edge there; on a card or a dialog, where the greys are close, it carries the `well-border` hairline. Hue 85, chroma .005. Hairlines are 12% warm white (1.38:1 on the window, 1.41 on a card).
- **Light.** Sidebar .946, window .972 (ivory), card = popover = white, message .90, well = white. A light popover is the same white as a card: it is told apart only by its border (>= 1.2:1) and the `menu` shadow, so every floating surface carries both (guarded).
- **State fills** are translucent and read on every surface: `overlay-hover` (6% / 6.5%), `overlay-pressed` (11% dark / 9% light), `overlay-selected` (16% / 13%), warm white in dark and warm ink in light. Measured against the surface (sidebar, window, card, popover): dark hover >= 1.10, pressed >= 1.16, selected >= 1.45; light hover >= 1.06, selected >= 1.25; always in that order. `selected` is the one fill for the current chat row, a highlighted menu row, a pressed segmented or sort button and the tab in front (the old opaque greys measured 1.000 in light).

### Type scale (desktop; phone web and native keep the iOS steps, same roles)
| Role | Size / line | Weight | Numerals | Old key |
|---|---|---|---|---|
| `title-page` | 28 / 34 | 600 (500 on New chat) | proportional | `xl` (22/30) |
| `title-section` | 20 / 28 | 600 | proportional | `lg` (18/26) |
| `title-card` | 17 / 24 | 600 | proportional | `base` (16/24) |
| `read` (answers, bubble, message box) | 16 / 24 | 400 | proportional | `prose`, `prompt` |
| `md-h1` / `md-h2` / `md-h3` / h4 (headings in an answer; they grow with the text size) | 22 / 30, 19 / 26, 17 / 24, 16 / 24 | 600 | proportional | none |
| `ui` (buttons, menus, row titles, table cells) | 14 / 20 | 400, 500 on buttons | tabular | `sm` |
| `meta` (second lines, headers, descriptions) | 13 / 18 | 400, 500 on headers | tabular | `xs` |
| `caption` (times, counts, key hints, badges, risk chip) | 12 / 16 | 500 | tabular | `2xs`, `3xs` |
| `code` / `code-inline` | 13 / 20 and 13 / 18 | 400 | tabular | `code`, `code-inline` |
| `stat` (big number) | 22 / 28 | 600 | tabular | none |

Ages and times are `caption` or `meta` in the interface font with tabular figures; mono is for code, paths and ids only. Nothing is under 12 px. Weights are 400, 500, 600 only on desktop. The old keys keep their values until lane Y moves the last use. Desktop families: Inter 4.1 and JetBrains Mono 2.304 (bundled). Phone web and native: the platform face (SF, Menlo).

### Old names are aliases
`error`, `error-foreground`, `error-surface`, `error-contrast`, `status-error`, `attn-error*` point at `danger-solid`, `danger-text`, `danger-surface`, `on-danger`, `danger`, `danger`, `danger-text`. `warning*`, `status-approval`, `attn-needs*` point at `attn`, `attn-text`, `attn-surface`, `attn-border`. `success*`, `status-done` point at `ok`, `ok-text`, `ok-surface`, `ok`. `ring` points at `focus`; `hover`, `tab-active`, `sidebar-row-hover`, `sidebar-row-active` at the overlays. An alias has exactly its target's value (tested). IDX-1172 (lane S) deleted the hues that were not aliases: `status-input`, `status-plan`, `info*`, `attn-new` and the Working blue. `status-working` survives only as an alias of `muted-foreground` (ink) for lane M's chat-settings meter. A component may not gain any old name (class guard); a lane removes the alias when its last file is clean.

### Other colour rules (unchanged)
- **Temperature.** Warm neutrals, hue 85 at chroma ≈ .005–.012 (charcoal and paper, never blue-black). Dark is primary.
- **Accent (IDX-54, calm palette — supersedes the indigo accent).** No chromatic brand accent: primary actions are ink, matching the app icon (graphite tile, warm-white bubble). Dark: `primary` warm off-white `oklch(.92 .01 85)` with charcoal text `oklch(.20 .0075 85)`, hover dims to .85. Light: `primary` graphite `oklch(.27 .0075 85)` with warm-white text, hover lifts to .36. `on-danger` (warm white) is the text on the solid red `danger-solid` (destructive button, hold to allow). Links stay foreground ink with a muted underline.
- **No purple, ever.** No colour role may sit at OKLCH hue 270–320 with chroma > .05, in either theme (resolved through tints; tested in `packages/tokens/test/tokens.test.ts`, "no purple"). The one exemption is ANSI `magenta` / `brightMagenta`, the terminal standard, which only paints terminal output and is never a UI colour. Purple reads as "AI startup"; IDX is ink on paper.
- **Text tiers.** foreground → muted-foreground (≥4.5:1 on every surface incl. a highlighted menu row) → `subtle-foreground` / `sidebar-subtle-foreground` (times, step counts, language names, hints). Three real levels in both themes, and the third also reaches 4.5:1 on every surface it is painted on: dark `oklch(.676 .0131 80)` is 6.2:1 on the page against 7.4:1 for muted; light `n(.47)` is 6.3:1 against 7.6:1. On a selected row and on your own message the third level is drawn as the second.
- **Code, diff, terminal.** One palette per theme's well (light: the same hues at ink weight, L ≈ .5) (keyword sea-teal h 195 — not violet — between string green 150 and function blue 240): syntax ≥6:1 (comment ≥5.6), diff rows at 15% tints (≥1.23:1 off the well, text ≥9.6:1), `well-raised` for empty split cells. Terminal ANSI 16 from `--idx-ansi-*` (hex, per theme), all ≥4.5:1 on their well except brightBlack (≥3).
- **Glass.** Floating surfaces are opaque in light (`glass-opacity` 100%) and 90% in dark, so a code well under the palette or composer leaves no seam (<1.05:1, tested).
- **Elevation.** Warm, short shadows (Proposal A); the dialog backdrop dims (`n(.13)` at 55% dark, warm ink 16% light) so the palette lifts ≥1.39:1.
- **Minimums.** Body text 4.5, secondary/large 3, UI glyphs + focus 3, adjacent layers 1.08, borders 1.2.

## Transcript rhythm (IDX-27)
- **Rows.** One gap between every transcript row, `transcript` 24px (`gap-transcript`) (turns, "Worked for" folds, cards), and the log opens 24px under the session header. Inside an answer, paragraphs use `prose-gap` (12px) and code blocks/cards (`data-block`) use `block-gap` 16px above and below.
- **User bubble.** Right-aligned, `max-w-bubble-max` 78% of the column, radius xl (16px), padding 10/16, `type-read` (16/24) like the answer, on its own `message` fill (1.24:1 on the page in dark and light), never the hover fill. A queued message is the same shape with muted text and no border. Images are a chip row with a 44px (`attachment`) square thumbnail and the name capped at 160px. A chip opens a preview (`lightbox-w` 90vw × `lightbox-h` 80vh) over `idx-file://`. The full-size image is never shown inline.
- **One column.** Text, small tables, code, your message and the message box share one left and one right edge: 45 em of the reading text (720 px at 16 px). A table or a code block grows to the right only when its content needs it, and stops before the At a glance card. New chat uses the same column, so nothing moves sideways on the first send.
- **Answer.** Flush-left prose at the reading measure with no bubble. Headings have 24px above (20 from h3 down) and 8px below; list items are 4px apart; a quote is a 2px bar beside normal ink. Figures in a table are right-aligned, tabular and in the interface font. Copy/Retry/Fork are 28px (`control-sm`) ghost-muted buttons, nudged −6px so the glyphs line up with the prose edge. The latest answer keeps them in flow. Older answers lay them over the row gap, opacity 0 until hover or focus, so hidden rows take no height. Only a reply that is still streaming fades in (`stream-in`, 600ms). Rows that mount finished render at opacity 1.
- **Work and code.** "Worked for …" is a 28px `ui` muted fold, subordinate to the prose. Code blocks are a well one step lighter than the page in dark (1.10:1) and white in light, radius md 8, with a 28px header that has no rule and no fill of its own (`caption` language name when there is one, and Copy) and 12px padding.
- **Cards.** Changed files and permission requests share `transcript-card` (radius lg 12, hairline border, clipped) and carry no margin of their own (the row gap spaces them). Colours: card/border for files, `attn-surface`/`attn-border` for permissions (a High-risk request is `danger`).
- **Shared parts: one scale each (ticket 1175, polish P0).** Radius: xs 4 (inline code, key hints), sm 6 (chips), md 8 (controls, rows, menu items, code blocks), lg 12 (cards, menus, toasts), xl 16 (dialogs, palette, your message, the message box), full (pills, round buttons); inner radius = outer minus padding. Spacing: 2, 4, 6 (icon to label), 8, 12, 16, 20, 24, 32, 48 (Tailwind 0.5 to 12, plus 5 for gutters); controls 28 or 32, fields equal controls, key hints 16 inside a control and 20 elsewhere. States on every shared control: rest, hover `overlay-hover`, pressed `overlay-pressed` (primary: `primary-hover`, `primary-pressed`; never an opacity change), keyboard focus (the `focus-ring` utility: 2 px `focus`, 2 px outside, or `focus-ring-inset` 2 px inside rows that clip), selected `overlay-selected` with strong text, disabled at 64% with no hover (a disabled primary is a quiet fill, not the ink button), loading (a 12 px Loader in place of the icon, same width). Floating layers (menu, tooltip, toast, dialog, composer pop-ups) are `popover` + hairline + `shadow-menu` / `shadow-dialog` in both themes; a tooltip is a popover, not an inverted label. Code: no global rule paints `pre` / `code`; the well is a class (`bg-well`) on code blocks and tool output, inline code is `overlay-hover` at radius xs. Icons draw a 1.5 px stroke at every size. Checks: `scripts/lint/spacing-radius.mjs`, `scripts/lint/icons.mjs`, `scripts/live/hover-shift.mjs`.

- **New chat.** The greeting starts at the box's left edge and Chat | Terminal ends at its right edge, on the same line, so the switch stands still whatever is typed or picked. Under the box: one 32px line of plain words, the project and the branch (the machine only when it is not this Mac), no fill and no context figure before the first message.
- **At a glance.** No title row and no rules: the first row carries the hide button, parts stand 8px apart. A toast (320px) takes the chat's bottom right corner when there is room beside the box, below this card.
- **Steps and the working line.** An open turn is a flat list with no guide line, muted ink that turns full on hover, red only for a failed step. The running and the finished line are one voice: `ui` 14/20, muted, tabular figures, no accent and no mono.
- **Message box.** One box everywhere (a chat, New chat, the terminal and Antigravity start cards): radius xl (16px), 86px tall with one line, text 16/26 with padding 16 top and 22 sides, Send 36px, the 6% `separator` rim, no shadow in dark.

## 1. Colour system
The palette is shadcn-style semantic roles on Tailwind zinc/neutral (`components.json`: `baseColor: zinc`, style `base-mira`, Base UI primitives). There is one chromatic accent.

| Role | Light | Dark | Source |
|---|---|---|---|
| background | zinc-25 `oklch(99.2% 0 0)` #fcfcfc | neutral-950 #0a0a0a | css:1084/1155, 215 |
| foreground | zinc-800 #27272a | neutral-100 #f5f5f5 | css:1093/1157 |
| card / popover | white | bg 97% + white 3% (≈#111) | css:1094-96/1158-60 |
| primary | `oklch(.488 .217 264)` #1b4ed8 | `oklch(.571 .21 264)` #346bf1 | css:1098/1162 |
| secondary, muted | zinc-50 #fafafa | white/3% | css:1100-02/1163-65 |
| accent (hover fill) | zinc-100 #f4f4f5 | white/4% | css:1112/1167 |
| muted-fg | zinc-500 #71717b | neutral-500 mixed 90% with white (≈#818181) | css:1103/1166 |
| border | zinc-200 #e4e4e7 | white/6% | css:1119/1173 |
| input | zinc-300 #d4d4d8 | white/8% | css:1120/1174 |
| ring | = primary | = primary | css:1121 |
| error | red-500 / fg red-700 | red-500 mixed 90% with white / fg red-400 | css:1114-17/1169-72 |
| success · info · warning | emerald-500/700 · blue-500/700 · amber-500/700 | fg uses the -400 shades | css:1123-29/1175-77 |
| sidebar | zinc-50; row hover zinc-25; active/selected white | **#000**; hover fg 8%, active fg 11%, selected fg 7% | css:1195-1236 |
| sidebar dark overrides | — | fg #f1f3f7, accent #191a1d, muted-fg #a3a3a3, border white/8% | css:1217-26 |
| surface tints | error/warning-surface = colour 8% (dark 16%), update 12/18% | | css:1117,1129,1132 |

**Temperature.** Pure achromatic. Zinc has hue 286 at chroma ≤0.016 (a cool hair), neutral has chroma 0. Dark mode is **#0a0a0a with alpha-white layers**: no greys of its own and "no milky gray fills" (css:1153-54). Light mode is near-white zinc-25 with white raised surfaces.

**Contrast engine.** Every `-foreground` is re-derived as `--contrast-*` via `color-mix` toward black or white with a user boost (css:1521-1633). Text never uses the raw tokens.

**Accent rules.** Primary appears only on act-now controls: the CTA button, send, switch, slider, focus ring and update pills (css:1261-64). Everything else is ink at an opacity: `text-foreground/80`, `text-muted-foreground/60`, `/70`. Status hues live only in 3–9px glyphs (`c/Sidebar.logic.ts:1165-1236`): amber=Pending Approval, indigo=Awaiting Input, sky=Working (pulses), violet=Plan Ready, emerald=Completed. Light uses -600 and dark uses -300/90.

## 2. Typography
- **Families.** (T3 reference; IDX differs.) T3 ships the system stack with no webfont. IDX desktop bundles Inter 4.1 and JetBrains Mono 2.304 (`packages/tokens/src/look.ts` `FONT_FILES`, SIL OFL, never loaded from the network); phone web and native keep the platform face (SF, Menlo). The system stack is only the first-paint fallback.
- **Sizes.** Root defaults to 16px and the user can set 12–20 (`packages/contracts/src/settings.ts:127-133`). Prompt is 14px and code 13px (:141,:149). Desktop chrome is mostly **text-sm 14/20** and **text-xs 12/16**. Dense steps are added for metadata: 2xs 11px (lh 16), 3xs 10px (lh 14), 4xs 8px, 5xs 7px (css:178-185).
- **Chat prose** is `text-sm leading-relaxed` (14/22.75) (`c/ChatMarkdown.tsx:3417`). Headings are 600 weight, h1 20 / h2 18 / h3 16 / h4-6 14, lh 1.3 (css:1783-1815). Block rhythm is 0.65rem (css:1772-81).
- **Weights.** 400 body, 500 for titles, buttons and labels, 600 for headings only. There is no bold chrome.
- **Mono is used only for code**: code blocks, inline code (12px, css:1952), file paths in change trees (`text-2xs font-mono`, `c/chat/ChangedFilesTree.tsx:196`) and PR numbers. Chrome stays sans and timestamps use `tabular-nums`.

## 3. Spacing and density
Tailwind's 4px grid. Named insets: sidebar content 8px, row content 10px, command shell 8px / content 16px, floating 12px (css:101-112). The chat lane is max 46rem, with 72rem "wide" and 100% "full" options (css:128, 2078-84). The gutter is 12px, or 20px at ≥sm (css:134-140). Controls are h-8 (32px) by default on desktop (`ui/button.tsx:21`), h-7 small and h-6 xs. Menu items are min-h-7 (`ui/menu.tsx:88`).

## 4. Radii
`--radius: .625rem` gives sm 6, md 8, lg 10, xl 14, 2xl 18, 3xl 22 (css:277-282, 1083). Controls use `--control-radius` 8px (css:101). Other radii: dialog 2xl, menus/popovers lg, tooltip md, badge sm, composer **3xl (22px)**, user bubble 2xl, code block 12px.

## 5. Borders vs shadows, elevation
Separation comes from **1px hairlines in alpha**, not shadows. Dark borders are white 6–8%. Shadows are long, soft and pulled in with negative spread:
- composer `0 12px 28px -18px rgb(0 0 0/40%)`; it has no shadow in dark (css:193-194; `c/chat/ComposerSurface.tsx` Host)
- menu `0 16px 40px -18px /55%`, dark `/80%` (`ui/menu.tsx:51`)
- dialog `0 24px 64px -24px /65%`, dark `inset 0 1px white/4%` + `0 24px 72px -20px /90%` (css:400-406)
- buttons get a 1px top inset highlight `white/16%` and a pressed `black/8%` (css:188-189; `ui/button.tsx:43`)

**Glass.** Floating layers use `color-mix(bg 80%)` + `blur(12px)` (16px dark) + `saturate(1.14)` (css:116-118, 334-437). The backdrop is bg 60% + blur 4px.

**Grain.** An SVG fractal-noise tile at 3.5% opacity, 256px, is baked into body and sidebar (css:1677-1694; `ui/sidebar.tsx:222`).

## 6. Iconography
**lucide-react** (`components.json`, package.json `^0.564.0`) with the default 2px stroke. `MorphIcon`/`morphicons` handles animated chevron swaps. Desktop sizes are 16px in buttons (`size-4`) and 14px in compact controls. Status glyphs are 12px, sidebar meta icons 16px and chevrons 12–14px. Default icon colour is `--control-icon-color`, which is muted-fg inside ghost/outline buttons (`ui/button.tsx:49,62`). The sidebar icon colour is muted mixed 60% with sidebar (css:104-108).

**Company marks (ticket 813).** Wherever the app names a CLI, account, provider or model, it shows that company's mark from one registry in `packages/protocol` (`brand-icons.ts`), shared by the desktop, the phone site and the native phone. Marks are bundled (never loaded from the web). A mark that can be one colour uses `currentColor`, so light, dark and the optional CLI tint all follow the text; sizes are the 12, 14, 16 and 20 px icon tokens. The accessible name is the CLI's name. An API key, a subscription, an MCP server, a terminal and the browser use a plain geometric mark, because those are not a company's logo. The drawings are CC0 (simple-icons) or MIT (LobeHub); the names stay trademarks and are used only to say which tool a chat runs on.

## 7. Motion
### 7.0 IDX motion system (IDX-61, supersedes the reference numbers below)
Source of truth: `packages/tokens/src/tokens.ts` `movement`, used by the Mac and the iPhone (ticket 2016). The Mac reads it as `motion` + `ease` (CSS `--idx-motion-*`, `--ease-*`), the iPhone as `MOTION` + `EASE` (`apps/mobile/src/theme.ts`). Calm and quick, never bouncy (a test fails any curve whose y control points leave 0..1).

| Time | Value | Use |
|---|---|---|
| `quick` (`fast`, `exit`) | 120ms | hover and press, tooltips, chevrons, anything small leaving |
| `base` (`list`, `stream-fade`) | 160ms | something small arrives or a list closes up: menu, dialog, toast, row, message, card |
| `slow` (`panel`) | 220ms | a large surface travels: panel, sidebar, drawer, iPhone sheet (and the words beside it slide with it) |

Arriving starts fast and stops softly (`arrive`, `cubic-bezier(0.2,0.8,0.2,1)`), leaving speeds up (`leave`, `cubic-bezier(0.4,0,1,1)`), a thing already on screen changes place with `move` (`cubic-bezier(0.4,0,0.2,1)`). `rise` (4) is how far something arriving travels.

Measured in the owner's recordings (25 Dec 2026): Claude desktop's short fades reach 90% in about 70 to 135 ms; Claude iPhone's bottom sheet reaches 90% in about 135 ms and settles in about 250 ms.

Rules:
- **Only opacity and transform animate.** Width, height, flex and position snap once (one layout); the content then eases in. (The composer dock no longer animates `flex-grow`; Polish A moves it with a transform.) Two exceptions: a short fold opens by its grid row (`ui/Disclosure.tsx`), and the iPhone's lists and sheet detents use the system layout animation.
- **Enters fill `backwards` only**, so a finished animation holds no transform: a panel never stays a containing block or stacking context.
- **The words beside something that arrives glide** (`lib/flip`): a sidebar, panel or Details column, the header title when the project name steps aside, and the thread under a card or a taller box. A column of text is moved by its left edge; what hangs from the right (your own bubbles, the box's trailing controls, `data-flip-own`) by its own. A window resize never glides: it snaps with the window.
- **Exits** play through `usePresence` (`ui/presence.ts`): the layer stays mounted for `--idx-motion-exit`, marked `data-closing`, input off; 0ms (unmount at once) under reduced motion.
- **Nothing animates at launch or restore.** Panel, drawer and sidebar get their enter class only when they appear after `RENDERER.motionSettleMs`; transcript rows and permission cards only when they arrive live (rows present at load, and older pages prepended later, are just there). The class is fixed at mount, so re-renders never restart or cut an animation.
- **Reduced motion:** nothing travels or scales; short fades stay. A scroll started in code asks too (`scrollGlide` in `lib/flip.ts`; the CSS rule does not reach it). On the iPhone, pages and the New chat sheet cross-fade, a sheet fades in, and a swiped row is simply back.
- **Working holds still in a list.** No breathing rail: the ring, the bar's colour and the word say it.
- Repeating indicators are smooth (IDX-651): skeleton 2.4s and status pulse 2s ease in and out; the one loader (`ui/Loader.tsx`, a faint track with a short arc) turns linearly in `--idx-motion-loader-period`, and breathes in `--idx-motion-loader-breathe` when still (list rows) or under reduced motion. Stepped timing was dropped: a jump-then-hold read as stuck (`pnpm live:loaders` measures it).

### 7.1 Reference (T3 Code)
- Mostly **150–200ms** transitions of colour/opacity/scale only. Sidebar reorder is 150ms ease-out (`c/Sidebar.motion.ts:1`). Dialogs are 200ms ease-in-out scale+opacity (`ui/dialog-styles.ts:2,8`). Toggles are 200ms.
- Press feedback: `active:scale-[0.97]` (`ui/button.tsx:11`). Popups enter from `scale-98` (tooltip).
- Drawer curve `cubic-bezier(.32,.72,0,1)` (css:190). Panel animation is **0ms by default** and the user can set up to 400 (`settings.ts:110-121`).
- **Duty-cycled indicators.** Skeleton is 2.4s and status pulse 2s, both stepped with `steps(n)` so they repaint rarely (css:216-331). The "live tool shine" is a 2.2s text sweep (css:521-548).
- Streaming blocks fade in over 600ms via `@starting-style` (css:2012-2021). IDX applies this only to a reply that is still streaming (see Transcript rhythm).
- Everything is gated on `prefers-reduced-motion`, and transitions are killed during theme swaps (css:1073-1079).

## 8. Component anatomy
- **Vocabulary (IDX-61, reworded by IDX-457).** One name per idea, from `GLOSSARY` in `packages/protocol/src/config.ts`; a lint (`apps/renderer/src/glossary.test.ts`) fails the build when an old term returns. UI copy (menus, ⌘K, tooltips, empty states, settings, toasts, native menu) says **chat** for a conversation, **project** for a folder, **Projects** for the launch page (⌘0), **Archive** for hidden things, **Run without asking** for the mode that never asks (full glossary: `docs/UX-WRITING.md`, lint `apps/renderer/src/uxWriting.test.ts`), and **No project** / "Chats with no project" for a chat that lives in no folder (never "quick chat"). Accounts use **Sign-in**, **Plan**, **Usage**, **Folder**, **Route** and **Share my setup** (IDX-292; the button that starts a sign-in still says "Sign in"). Never "Log in", "config directory" or "share your setup". A sandbox is a project whose folder IDX keeps (label "Sandbox"); "Move to a project…" gives a chat a folder of yours and "Discard sandbox" sends it to the Archive (delete only in Settings ▸ Archive). Never "session" on screen (an internal name, `session.*` RPCs).
- **Shell (macOS).** Window uses `hiddenInset` with traffic lights at **x 16, y = 44/2 − 7 = 15** (IDX-1160: the bar was 52 px, y 19) (`apps/desktop/src/window/DesktopWindow.ts:38-39, 267-271`). Topbar is 44px now (was 52px, css:120), titlebar controls 28px with 12px gap (css:125-126). The sidebar defaults to **256px**, min 208px, and main content stays ≥640px (`c/threadSidebarWidth.ts`). The scroll fade under the topbar is 24px (css:127, 439-476).
- **Sidebar thread card.** Fixed height **78px** (`h-[4.875rem]`), radius md, padding 10/8 (`c/Sidebar.tsx:1988`). Three lines:
  - favicon 16px + project in `text-xs text-secondary-label`, with time/status right-aligned
  - title in `text-sm font-medium text-foreground/90`
  - branch/PR meta
  Hover actions fade in with opacity only. Slim rows are 36px (`:1814`).
- **Group header.** h-8, `text-xs font-medium`, muted/60, followed by a hairline that fills the row and a 12px chevron. "Settled (143)" uses this (`ui/collapsible-section-header.tsx:29`).
- **Transcript.**
  - The **user** message is a right-aligned bubble: `max-w-[80%] rounded-2xl bg-message p-3`, where message = accent (`c/chat/MessagesTimeline.tsx:2398`).
  - The **assistant** has no bubble, no avatar and no name; it is flush prose (the heading is `sr-only`, :2195).
  - **"Worked for 3m 43s ›"** is a muted text-sm link with a chevron, a right timestamp and a `border-b border-border/60` rule (:2699-2721).
  - **Tool rows** are icon 16px plus a `text-sm` heading at `text-foreground/80` (:5629).
  - **Changed-files card**: `rounded-lg bg-secondary` (dark `input/20`), sticky header `text-xs font-medium` with +N in success and −N in destructive, and "Open diff" as outline xs (`c/chat/ChangedFilesTree.tsx:47-107`).
- **Composer.** A floating glass slab with `rounded-3xl`, a 1px outline at `black/8%` (dark `white/5%`), an inset highlight and the shadow-composer (`ComposerSurface.tsx`). A context strip tucks under it −1rem with a 22px drawer inset. The send button is round, in primary.
- **Buttons.** Variants are default (primary), outline (popover bg + input border), ghost, ghost-muted, secondary, destructive and glass (`ui/button.tsx:41-67`). Disabled is opacity .64.
- **Inputs.** `rounded-lg border-input bg-background shadow-xs/5`, h-7.5 desktop, focus ring `ring/24` (`ui/input.tsx:25,68`).
- **Menus / command palette.** `dropdown-glass` + lg radius + p-1. Items are min-h-7, `text-sm`, rounded-sm and highlighted with accent (`ui/menu.tsx:51-88`). The palette is a glass dialog in 2xl with a search icon inset and borderless input (`ui/command.tsx:105-155`).
- **Floating layers never leave the window (IDX-82).** `ui/floating.ts` is the one placement rule: menus, tooltips and popovers cap to the viewport width (less `layout.viewportMargin` each side) and stay below the top bar (`layout.floatTopInset` = `topbar`: the macOS window buttons and the drag strip live there). Menus are at most `menu-max` wide and wrap long descriptions. Dialogs cap to the window below the top bar and scroll inside. All floating layers are `app-no-drag`. The composer's `/` and `@` menu is opaque (`bg-popover`), not glass: it sits inside the composer's own backdrop blur, so glass there shows text through.
- **Hover-revealed controls and the z-order (IDX-1339).** A link in running text never draws anything beside it: on hover (`CHAT_LINKS.barShowMs`, 150 ms) or keyboard focus a small bar floats under its end in the shared layer (`ui/HoverLayer`: the full address or path cut in the middle, the other way, Copy), joined to the link by a transparent bridge, flipping above near the bottom, hiding `reveal-leave` after the pointer leaves. A code block has a slim header strip (language left, actions right) so nothing sits on its code. Popups tied to a box (the composer's `/` `@` menus, history search, Allow all safe) render through `ui/AnchoredLayer` in the shared layer. Any other control that appears on hover (row actions, copy, a tab's ×, an answer's bar) is the kit reveal, `ui/Reveal.tsx` + the `[data-reveal*]` rules in `styles.css`, never hand-written `group-hover:opacity-100`: it sits INSIDE the element that reveals it (no gap to cross), shows on hover, on focus inside and while its menu is open, has a 24 px+ hit area, keeps its box (opacity only), never covers text (a kit Row's title narrows to make room), shows at once and hides after `reveal-leave` (120 ms) plus `fast`. Words that swap on hover (an age for a state mark) use `data-reveal-in` / `data-reveal-out`. Every z-index is a step of `layer` (`packages/tokens`): behind −1, base 0, raised 1, raised-top 2, sticky 10, float 20, popup 30, overlay 40, dialog 50, menu 60, toast 70, tooltip 80, veil 90 (`layer-*` utilities). A tooltip, menu or popover whose trigger scrolls away or is removed closes. `ui/revealGuard.test.ts` fails a hand-written reveal or a z-index literal; `pnpm live:hover-reach` walks the pointer to each control in the real app.
- **Nothing is clipped, squeezed or pushed out of its box (IDX-1345).** A line of text that does not fit ends in "…" (`Truncate`) or, for a file name, path or branch, is cut in the middle so its end stays (`MiddleText`, `TruncatePath`: folders go first, then the name's middle). A flex child that holds text has `min-width: 0`. A kit `Row`'s title keeps a floor (6rem, or half a narrow row) before its `meta` takes room, and `meta` then cuts with "…". A segmented control's segments shrink and cut their labels; a one-line bar never scrolls sideways out of sight behind a hidden scrollbar. A pane tab's floor and cap never exceed its tab list, so it cuts its name rather than run under the "All tabs" chip; a narrow pane header drops its name's word (container query) for its tabs. The Files breadcrumb folds its folders into "…" by the bar's own width; a folder step never shrinks to a sliver. `pnpm live:clip` seeds long names and measures every screen at 2560, 1728, 1440 and 1100 wide, panel open and closed: it fails on text cut with no ellipsis, a path cut at its end, a label squeezed under 64 px, text under a neighbouring control, a wrapped button label, a control off its row or the window, a pop-up outside the window, a scroll area whose end cannot be reached, and a number chip with proportional digits.
- **Nothing, waiting and failed look one way (IDX-1350).** Every empty list, pane, page and search with no match is the kit `EmptyState` (`page` for a whole pane, `compact` for a list inside a card; a first-run page adds `benefits`, the old `EmptyShowcase`): a short sentence-case title with no full stop, an optional one-sentence description, and the one action that fills it. Nothing-yet is never drawn in the error or warning colour. A list that loads shows a skeleton shaped like its rows (`SkeletonList`), never a bare spinner or a pane with no words. A failure says what failed and offers the one action that helps (Try again as a button); raw error text (a stack, an error code, JSON, an internal call name, a path inside the app) never reaches the screen: `lib/plainError` (`errorMessage`, `plainText`, `plainStop`, and the toast and `EmptyState` error guards) turn it into the plain next step, and the raw text stays behind a Details toggle where one exists. A line that says nothing ("usage not reported" under every account) is left out, and the row keeps its height. `pnpm live:states` visits every page, Settings page, side panel tab and menu fresh, empty, loading, failed, offline and with a search that matches nothing, at 2560 and 1440 wide, and fails on raw error text, a wordless pane or bare spinner, an error with no next step, filler, alarm colour on nothing-yet, an empty state outside the kit or out of voice, and a heading that jumps when a list loads.
- **One of a few choices (IDX-82).** `ui/Segmented` (a radiogroup), never plain browser radios: the picked segment is the raised `popover` surface with full-strength text.
- **Tabs / toggle groups.** Segmented `bg-input/40 p-0.5 rounded-lg` (`ui/toggle-group.tsx:33`).
- **Toasts.** Glass, a 16px tinted leading icon, title `font-medium` and an xs action button (`ui/toast.tsx:337-395`). The `alert-glass` utility tints at 4% (css:344).
- **Badges.** 18px tall, rounded-sm, tinted backgrounds at 8% light / 16% dark (`ui/badge.tsx:20-36`).
- **Kbd.** h-5, `bg-muted text-xs`, sans (`ui/kbd.tsx:9`).
- **Scrollbars.** 6px with a 3px radius; the thumb is zinc rgb(217) in light and white/8% in dark (css:90-95, 1745-60). ScrollArea thumbs appear only on hover or scroll after a 300ms delay (`ui/scroll-area.tsx:92`).
- **Focus.** `ring-2 ring-ring ring-offset-1 ring-offset-background` (primary). Global outline is `ring/50` (css:684-686).
- **Empty states.** An icon tile of size 9 on a card with border + shadow-sm/5, flanked by two smaller tiles rotated ±10° at scale .84. Title `text-xl font-semibold` (`ui/empty.tsx:51-94`).

## 9. Why it feels calm and premium
1. **No chroma in chrome.** Everything is zinc/neutral, and blue appears only where you act (css:1098, 1261-64).
2. **Hierarchy through opacity, not new colours.** `foreground/90`, `/80` and `muted/60` set the levels (`Sidebar.tsx:943`, `MessagesTimeline.tsx:5622`).
3. **Black-on-black depth.** Dark layers are white alpha 3–11% over #0a0a0a or #000 (css:1153-1236).
4. **Hairlines instead of boxes.** Borders are 6–8% white, and fold rows separate with a single rule (css:1173; `MessagesTimeline.tsx:2703`).
5. **Asymmetric transcript.** Only the user gets a bubble, so the assistant reads as a document (:2398).
6. **Work folds away.** Tool noise collapses into "Worked for…" (`MessagesTimeline.logic.ts:1132`).
7. **Native type, few sizes.** SF Pro at 14/12, weight 500 at most in chrome (css:166).
8. **Soft, pulled-in shadows plus glass** appear only on floating layers (css:193, 334, 400).
9. **Quiet motion.** Short durations, stepped pulses, panel animation off by default and opacity-only hover reveals (css:216-331; `settings.ts:121`).
10. **A grain tile at 3.5%** removes the flat digital look (css:1677).
