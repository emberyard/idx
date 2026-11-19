# IDX-1207 PR review, batch 1: #1014, #1066, #1064, #1065, #1063

Reviewer: independent (did not write these). Date 2026-11-20. Bar: REVIEWER-BRIEF.md.
Evidence tags: **M** measured (picture or computed style I produced), **D** derived from the diff, **U** unverified.
Pictures: **none of the 5 PR bodies link a single picture** (1014 says "before and after captures at 390x844 and 430x932" but links nothing). I produced them, one worktree at a time (all removed):
`~/Library/Caches/rahul-reset/idx/research/ui-overhaul-library/elite-m0-2026-11-20/review/pr-shots/<pr>/lab/*.png` (full 51-52 story set, dark+light, 1440), `…/review/pr-shots/<pr>/extra/*.png` (hover, 1280, 2560), `…/review/pr-shots/1014/phone/*.png` (320/360/390, dark/light).
Baseline: `…/elite-m0-2026-11-20/lab/`, `phone/`, `real-app/`. Note: the m0 lab baseline is an older dev; desktop diffs were also cross-checked PR vs PR (all four desktop branches sit on the same dev tip).

## 0. Verdicts

| PR | Title | Verdict | One-line reason |
|---|---|---|---|
| #1014 | Phone web: quiet Bypass chip, desktop chat look | **FIX-AND-REREVIEW** | Fixes the two phone Criticals (P1, P2: field 278 px at 320, M) but keeps **permanent red "Bypass" text** in the composer (owner ruling) and the new notice bleeds off the left screen edge. |
| #1066 | Desktop rows and lab pictures on the measured scale | **FIX-AND-REREVIEW** | Breaks the sidebar's single left edge (nav labels x40, list labels x48, M), the nested-row class pads **every button inside the row** (⋯ gets 32 px start padding, M), and the lab "fix" hides a real Select bug instead of fixing it. Conflicts with #1065 and #1063. |
| #1064 | Composer slab and empty-thread grouping | **FIX-AND-REREVIEW** | Clean code, no conflicts, but it makes the robotic "Write below. This chat is empty." a 28 px hero (D16 asked to drop it) and adds a ~30 px dead band inside every resting composer. Stop square untouched. |
| #1065 | Settings, menus, tooltips, toasts match Claude | **FIX-AND-REREVIEW** | Hover-only hints make each row grow 45 → 63 px on hover and shove every row below (M) — a popping hint, banned. Model menu at 200 px wraps its only item to 3 lines (M). Attention toast loses its icon. Conflicts with #1066. |
| #1063 | Quiet the chat frame | **FIX-AND-REREVIEW** | Forces the header CLI mark **mono** even when "Company colours: Colour" is on (owner ruling: coloured brand icons, M). Flattens the chat tree so chats look like siblings of their project (M), directly contradicting #1066. Test plan: all 5 boxes unchecked. |

## 1. Ranked issues per PR

### #1014 (phone web)

| id | picture / file | size / theme | problem | why it matters | exact fix | sev |
|---|---|---|---|---|---|---|
| R14-01 | `pr-shots/1014/phone/preview-mode-chip-dark-360.png`; computed color `oklch(0.8 0.11 20)` dark, `oklch(0.49 0.19 24)` light (M) | 360 both | Composer mode chip shows **"Bypass" in red text, permanently**, for as long as the chat is in Bypass. PR title claims "quiet". | Owner ruling: no permanent red text for Bypass. Same defect as desktop D03; phone now repeats it. | In `Chat.tsx` drop `word-danger` on the composer chip span; keep red only inside the transient mode sheet and the confirm sheet. Add a test: chip text colour == muted-foreground when mode is bypass. | Critical |
| R14-02 | same picture (M) | 360 dark | The Bypass notice card spans x=0 → right edge; its left rounded corner is cut by the screen, while the composer below has a 16 px gutter. | Visibly broken alignment on the one safety notice. | `.bypass-once { margin: 0 var(--pad-x-right) 0 var(--pad-x-left); }` or render it inside `.composer` so it shares the gutter. | High |
| R14-03 | `ship-failing-dark-320.png` (M) | 320 dark | "Send failure to agent" still spills out of its pill ("Send / ailur / to / agen"), "Re-run failed checks" wraps to 3 lines. P3/P27 untouched although this PR edits the same styles.css. | Primary action of a failure state is broken at 320. | Below 400 px stack: primary full width, two secondaries 50/50 underneath; label "Ask agent to fix". | High |
| R14-04 | `parts/ui.tsx` `phoneTheme()` + `v2.ts applyTheme` (D) | system theme | `phoneTheme()` reads `data-theme`; theme "System" **removes** that attribute, so the 3:1 check always tests against the dark window, even on a light phone. It is also read once per render, so a theme switch keeps stale colours. | Low-contrast vendor marks on light phones; wrong by design. | Resolve via `matchMedia('(prefers-color-scheme: dark)')` when no attribute, subscribe to theme changes (store), re-render marks. Test for system+light. | Medium |
| R14-05 | `parts/ui.tsx` `BYPASS_NOTICE_KEY` (D) | all | One global "dismissed" flag: closing the notice once hides it for every project and every future Bypass chat on that phone. | The sentence that explains the risk never shows again for a new project. | Key the dismissal per project (`idx.phone.bypassNoticeDismissed.<projectId>`). | Medium |
| R14-06 | `preview-mode-chip-dark-360.png` (M) | all | The notice has no title; it starts "Runs everything without asking…" with no subject. | Non-native / 60+ personas cannot tell what "runs". | Prefix "Bypass is on." | Medium |
| R14-07 | `queued-dark-320.png` (M) | 320 dark | Stop is still an unlabeled square in a light disc (P7); queued bubble still above the live step (P8). Composer is now two rows (~100 px) under the thread. | Owner 18-Nov defect (#10) still present on phone. | Out of scope here but this PR reshapes the composer: give Stop a visible "Stop" label in the new tools row. | High |
| R14-08 | `preview-newchat-bypass-dark-360.png` (M) | 360 dark | Confirm sheet "Turn on Bypass" button has a red outline and wraps to two lines; PR body says "red outlines are gone". | Body overclaims; button label wraps. | Neutral destructive style or ink fill; shorten to "Turn on". | Medium |
| R14-09 | PR body vs diff (D) | n/a | Body claims "ink buttons on approval cards"; no approval-card file is in the diff. `preview.ts` collapses the `tools` scene into `chat` (the separate tools fixture is deleted). | Overclaim; lost capture coverage for the tools scene. | Correct the body; keep a distinct tools scene. | Low |
| R14-10 | tests (D) | n/a | Only one test changed (brand icon). No test for the composer tools row width at 320/360, BypassOnce show/dismiss, per-theme colour. | P1/P2 can regress silently. | Add vitest: textarea width ≥ 180 px at 320 (layout via jsdom is weak, so add a capture-sweep assertion in the phone sweep). | Medium |

Fixes from m0: **P1 fixed (M: textarea 278 px at 320, was ~30)**, **P2 fixed (M: 318 px at 360)**. Not fixed although files touched: P3, P7, P8, P10, P16 (Courier still), P37 ("Default model" still), P38.

### #1066 (desktop rows, lab)

| id | picture / file | size / theme | problem | why it matters | exact fix | sev |
|---|---|---|---|---|---|---|
| R66-01 | `pr-shots/1066/lab/screens--sidebar--dark.png`; label x: New chat/Inbox/Projects/Activity **40**, Waiting/This project/Library **48** (M) | 1440 both | List padding 8 → 16 moved every list label 8 px right of the nav block. The sidebar now has two text columns (and footer at 12, popover at 17/25). | The ticket-1176 rule "one label column" is broken on every screen; it reads as misaligned. | Keep the scroll list at `px-2` and get the 16 px selected-fill inset from the Row (`mx-2` on the fill) instead, or move nav to `px-4` too. Add a test: nav label x == list label x. | High |
| R66-02 | `extra/sidebar-hover-nested-dark.png`; computed `padding-inline-start: 32px` on "Chat actions" (32 px wide) (M) | 1440 dark | `ROW_NESTED = '[&_button]:ps-… [&_a]:ps-…'` is applied to the Row **root**, so it hits every descendant button: the hover ⋯, smart-tag chips, subagent rows. The ⋯ glyph is pushed off-centre to the fill edge. | Every chat under "This project" is nested; every hover shows it. | Pass the indent through `controlProps.className` (the main control only), not the root. Test the ⋯ button has no extra padding. | High |
| R66-03 | `lab/kit--field-error--dark.png` vs m0 `lab/kit--field-error--dark.png` (M) | 1440 dark | Baseline showed a real bug: an invalid `Select` stretches to the full canvas and loses its chevron. The PR removes `invalid` from the story (and `aria-invalid` from Input/Textarea) instead of fixing Select. | The lab now hides a broken kit component; invalid states of 3 primitives lost coverage. | Restore the invalid props; fix `Select` invalid width/chevron; keep the "only the field with the sentence" story as an extra story. | High |
| R66-04 | `lab/kit--button-default--*.png` (M) | 1440 | Default button story now omits IconButton (`mode === 'default' ? null`). | A component disappears from its own default picture to make a diff pass. | Put IconButton back; if the hover picture equals default, fix hover (D18), not the story. | Medium |
| R66-05 | `lab/kit.stories.tsx` ToastDemo (D, M) | 1440 | Toast position forced with an injected `<style>` using `!important`. | Picture no longer shows where the product puts a toast. | Render ToastViewport inside a frame that mimics the top bar, no overrides. | Medium |
| R66-06 | `extra/sidebar-hover-nested-dark.png` (M) | 1440 dark | The tree guide hairline (x 32) now runs **inside** the selected fill (fill starts x16). Hover fill (Building) and selected fill (Composer) are near-identical. | Selection and hover read the same; line through the pill looks like a glitch. | Start the fill after the guide, or drop the guide when a row is selected; keep hover ≥ 1.10 and selected ≥ 1.14 apart (as tokens test claims). | Medium |
| R66-07 | `lab/screens--settings--dark.png` (M) | 1440 dark | Page title "General" moved to x460 (card text) while section headings stay at x443: the H1 is indented deeper than its H2s. Help rows at 48 px with `py-0` put help text ~4 px from the hairline. | Inverted hierarchy; cramped rows. | Align title and section headings on one edge (both 443 or both 460); keep `py-1.5` on two-line rows. | Medium |
| R66-08 | styles.css `::placeholder { opacity: 1 }`; measured placeholder opacity on #1064 build without this rule = **1** (M) | n/a | Chromium/Electron has no placeholder fade; the rule and its test are a no-op. | Dead code with a misleading test name. | Drop it or scope it to Firefox; fix the comment. | Low |
| R66-09 | `lab/screens--sidebar--*.png` (M) | 1440 | "Waiting" (needs_you) appears only in Needs you, not in its project list; Library's chat hidden. D13 still present in the new story. | Story covers states but shows the D13 bug unflagged. | Keep the waiting chat in its project list too, highlighted when open. | Medium |
| R66-10 | merge (M: `git merge-tree`) | n/a | Conflicts with #1065 (`kit.stories.tsx`, `settings/row/rows.tsx`) and #1063 (`sidebar/geometry.ts`, opposite design: #1063 removes nesting, #1066 keeps it). | Two PRs of the same programme disagree on the sidebar tree. | Owner decides nesting once; one PR owns geometry.ts. | High |

Fixes from m0: D50 fixed (toast visible, M), D55 fixed (sidebar story now has 5 states, M), D17 fixed in the story (focus ring visible, M), D18 part (checked-choice hover changes 6 px, M), D49 part (popover opens; "88%" wording unchanged, M).

### #1064 (composer slab, empty thread)

| id | picture / file | size / theme | problem | why it matters | exact fix | sev |
|---|---|---|---|---|---|---|
| R64-01 | `pr-shots/1064/lab/screens--new-chat--dark.png`, `extra/new-chat-dark-2560.png` (M) | 1440, 2560 dark | "Write below. This chat is empty." is now a 28 px hero. D16 asked to **drop** the instruction sentence and add project/agent context or recent tasks. The PR-OVERLAP map says the sentence was removed; it was not (test asserts it). | The most robotic line in the app becomes the biggest text on screen. | Replace with "What should Claude do in Repo?" (agent + project name) or nothing; add 3 recent tasks. Correct PR-OVERLAP D16. | High |
| R64-02 | `lab/screens--turn-empty--dark.png`, `extra/answer-dark-1280x720.png` (slab 104 px, M) | all | 104 px resting slab = one text line + ~30 px empty band + attach row. At 1280×720 the composer plus selectors take 156 px (22% of height). | Wastes height at 1280; Claude's slab grows with content. | `min-height` only on the empty-chat placement; resting in-thread slab = content height (≥ 72). | Medium |
| R64-03 | `lab/screens--turn-empty--dark.png` (M) | 1440 | Stop square still ~12 px grey, unlabeled (D02) while this PR rebuilt the slab around it. | Owner defect #10. | 28 px round Stop with visible label/tooltip, `aria-label="Stop"`. | High |
| R64-04 | `extra/answer-dark-1280x720.png` (M) | all | Send arrow still grey on grey (D31); model/mode still bare text under the box (D30). | Body says these were left deliberately; the owner asked to copy Claude/Codex, which put them inside the slab. | Next PR, but state it in the body as open. | Medium |
| R64-05 | `extra/new-chat-dark-2560.png` (M) | 2560 dark | Empty chat at the owner's size: 680 px group in a 2280 px canvas (D09). | Owner screen size. | Scale column with `clamp(720px, 52vw, 1100px)`. | Medium |
| R64-06 | `chat/EmptyThreadTitle.tsx` (D) | n/a | Renders an `<h1>` inside the transcript while the page already has a title in the top bar; `role="status"` on a container that also holds an h1. | Two h1s; status region announces a heading. | Use `<p class="hero-title">` for the status variant. | Low |
| R64-07 | tests (D) | n/a | Tests assert class strings and slices of styles.css; nothing checks the rendered 104 px or the grouping position. | Refactors break nothing in tests and everything on screen. | Add a lab picture assertion (lab-shots diff) for new-chat and turn-empty. | Low |

Fixes from m0: D16 **part** only (grouping/centring done, copy and context not), D26 not visible here.

### #1065 (settings, menus, tooltip, toast)

| id | picture / file | size / theme | problem | why it matters | exact fix | sev |
|---|---|---|---|---|---|---|
| R65-01 | `pr-shots/1065/extra/settings-rest-dark.png` vs `settings-hover-row-dark.png`; row height 45 → **63** on hover (M) | 1440 dark | Help text is hidden at rest and inserted on hover, so the hovered row grows 18 px and every row below jumps. | Owner ruling "no popping hint boxes"; layout shift under the pointer; touch and screen-magnifier users never see help. | Keep help visible (one muted line), or show it in a fixed-height area; never change row height on hover. | Critical |
| R65-02 | `extra/model-menu-dark.png` (M) | 1440 dark | Model menu at 200 px: "Claude Code picks (now Claude Opus)" wraps to 3 lines; the tick sits against the text; still one item (D30). | Narrower than its content; claimed "measured Claude value" does not fit our strings. | `min-w-model-menu` 200, `max-w` 320, `w-max`; shorten description. | High |
| R65-03 | `ui/Toast.tsx` (D) | all | Removes icons for success, warning and **attn** (Needs you) toasts; only error keeps one. | The 60+ lead loses the one glyph that says "something waits on you". | Keep the attn StatusGlyph; drop only neutral/success icons. | High |
| R65-04 | `lab/kit--toast-default--dark.png` (M) | 1440 dark | Toast width 320 → 480; one-line "Saved" is top-aligned while the × is centred. | 480 px card for one word; misaligned. | `items-center` for single-line toasts; max 400. | Medium |
| R65-05 | `lab/screens--appearance--dark.png` (M) | 1440 dark | D45 recommended keeping thumbnails; PR keeps the segmented control instead (acceptable) but leaves "Colour scheme" heading over a single row named "Theme": two names for one setting. Single-row sections have no hairline; multi-row ones do. | Copy duplication; inconsistent dividers. | Drop the section heading or rename row; one divider rule. | Medium |
| R65-06 | `extra/settings-rest-dark.png` (M) | 1440 dark | Help copy, when it shows, is still jargon: "The CLI a new chat starts on" (D46). | Owner plain-words ruling. | "Which assistant a new chat uses." | Medium |
| R65-07 | `lab/kit.stories.tsx` (D) | n/a | Toasts are pushed from a `useState` initializer (side effect in render; double-fires under StrictMode, guarded by title check). Conflicts with #1066's ToastDemo `useEffect`. | Fragile story; merge conflict (M). | One ToastDemo with `useEffect`, both tones. | Low |
| R65-08 | merge (M) | n/a | Conflicts with #1066 in `rows.tsx` (both rewrite SettingRow classes: #1066 `py-0 min-h-control`, #1065 `error ? min-h-12 : min-h-9`) and its own test asserts `min-h-9`. Section spacing comment says 32 apart; #1066 makes it 16 + 24 heading. | After either merges, the other's tests fail or silently lose intent. | Rebase on #1066 and agree one settings row spec. | High |
| R65-09 | `lab/kit--tooltip-open--dark.png` (M) | 1440 dark | Focus ring is the only blue on a warm palette (D53) and is drawn in the new tooltip story. | Off-palette accent. | Ring from palette accent. | Low |

Fixes from m0: D45 fixed (duplicate control gone, M). D44, D46 not fixed.

### #1063 (chat frame)

| id | picture / file | size / theme | problem | why it matters | exact fix | sev |
|---|---|---|---|---|---|---|
| R63-01 | `pr-shots/1063/lab/screens--chat-with-answer--dark.png` (header Claude mark grey) vs m0 (orange) (M) | 1440 both | `coloured={false}` forces the header CLI mark mono while Settings › Company colours = "Colour" (on by default). | Owner ruling: coloured brand CLI icons. The setting now lies. | Remove the override; header follows the preference like the sidebar. | Critical |
| R63-02 | same picture; "Composer" label x40 = "Repo" x40 (M) | 1440 both | `ROW_NESTED = ''`, `ROW_PAD_NESTED = ROW_PAD`: chats sit on the same column as their project. The tree guide line now crosses the selected fill. | Hierarchy gone: a chat reads as a sibling project. Contradicts #1066 (conflict, M). | Keep the indent (Claude/Codex/T3 all indent threads under a project). | High |
| R63-03 | `lab/screens--usage-popover--dark.png` footer "Personal Pro ◯ 88%" (M) | 1440 dark | Window name ("Weekly") removed; "88%" is now of nothing. D49 asked for "88% of weekly limit used". | Ambiguity got worse. | "Personal · 88% of weekly used" (tooltip for the rest); ring label same words. | High |
| R63-04 | `shell/TopBar.tsx` (D, M picture) | 1440 | The one-project crumb (project name, and its click that opened the project switcher) is removed. Project is no longer named anywhere in the header; switching needs ⌘P or the ⋯ menu. D08 (title = first user message at 2560) not addressed. | Owner with 5 projects and many windows loses "which project am I in" in the header. | Keep project name as muted prefix "Repo / Composer" or show it in the title tooltip; fix D08 in the same PR since it touches the same slot. | Medium |
| R63-05 | tokens `overlay-selected` 0.12 → 0.10; sidebar fill RGB 57 → 53 on 32 (M) | dark | Selected row is fainter; combined with #1066 hover/selected are hard to tell apart. | Position loss (D13 family). | Keep 0.12 or raise hover/selected separation test. | Medium |
| R63-06 | PR body test plan (M) | n/a | All 5 manual checks unchecked; no pictures. | No proof it was looked at. | Run and attach pictures. | Medium |
| R63-07 | `SessionHeader.tsx` `[&:not(:has(*))]:hidden` (D) | n/a | Fine, but no test at real width shows the 32 px pitch (D14 icons still disappear between chats). | D14 untouched. | Fixed header slots. | Low |

Fixes from m0: none fully. D14 not fixed (icons still removed per chat), D08 not fixed.

## 2. CI and tests

| PR | mergeable | required checks | appearance | renderer tests | own failure? |
|---|---|---|---|---|---|
| 1014 | MERGEABLE, 5 behind dev | gate, guards, light, ticket-key green | SKIPPED (not red) | not run (phone-only); phone vitest claimed 293 pass (U) | none |
| 1066 | MERGEABLE, 0 behind | green | SKIPPED | renderer-test-light 1-4 green; full renderer-test SKIPPED | none |
| 1064 | MERGEABLE | green | SKIPPED | light 1-4 green | none |
| 1065 | MERGEABLE | green | SKIPPED | light 1-4 green | none |
| 1063 | MERGEABLE | green | SKIPPED | light 1-4 green | none |

The shared red `appearance` check does not apply to this batch: it was skipped on all five. Green CI proves little here: the tests check class strings, and no picture test ran. Every PR needs lab or phone picture diffs attached.

Pairwise merge (M, `git merge-tree`): 1066×1065 **conflict** (kit.stories.tsx, rows.tsx); 1066×1063 **conflict** (geometry.ts); all other pairs clean.

## 3. Owner rulings check

| ruling | 1014 | 1066 | 1064 | 1065 | 1063 |
|---|---|---|---|---|---|
| No permanent red Bypass | **broken** (red chip text) | n/a | n/a | n/a | n/a |
| Coloured brand CLI icons | ok (now colour) | n/a | n/a | n/a | **broken** (header mono) |
| No raw browser inputs | ok | ok | ok | ok | ok |
| No popping hint boxes | ok | ok | ok | **broken** (hover-reveal help) | ok |
| Plain words | notice has no subject | ok | robotic hero enlarged | jargon help kept | "88%" of nothing |
| Kit components only | ok (Notice, IconButton) | ok | ok | ok | ok (Meter) |

## 4. Owner 18-Nov defects in these pictures

| defect | status |
|---|---|
| Queued line overlaps last step | not visible (no running+queued desktop scene in any PR) |
| Task text twice | not visible |
| Working block nested scroll | not visible |
| Token jargon | not visible |
| Red shield on sidebar chats | not visible in lab (no Bypass chats in sidebar story) |
| Header title = last user message | not touched (#1063 removed the crumb, not this) |
| Empty right panel | **present** (`1064/lab/screens--turn-empty--*.png`) |
| Red Bypass | **present** on phone (#1014); desktop untouched |
| Unlabeled stop square | **present** desktop (#1064 pictures) and phone (#1014 `queued-dark-320.png`) |

## 5. Recommended merge order (after fixes)

1. **#1014**: isolated (phone only, no conflicts); lands the two phone Criticals once R14-01 and R14-02 are fixed (≈30 min).
2. **#1064**: no conflicts; fix R64-01 copy first.
3. **#1066**: after the owner picks "chats indented under project: yes/no" (recommend yes); fix R66-01/02/03.
4. **#1065**: rebase on #1066, resolve rows.tsx with one row spec, fix R65-01 to R65-03.
5. **#1063**: last; drop its geometry.ts change (or rebase on #1066's), remove the mono override.

## 6. Unknowns

| unknown | how to settle |
|---|---|
| Real-app (Electron) pictures at 1280/2560/3840 for these branches | run the real-app capture rig on each branch; lab is 1440 only |
| Phone vitest results for #1014 | `pnpm --filter @idx/phone exec vitest run` on the branch (not run here) |
| Whether phone is exempt from the no-red-Bypass ruling (PR-OVERLAP note) | owner decision; this review assumes not exempt |

## 7. Corrections to earlier review files

- PR-OVERLAP.md D16 says #1064 removed "Write below. This chat is empty." It did not: the sentence is kept and enlarged (test asserts it). D16 = part at most.
- PR-OVERLAP.md says the `appearance` check is red on many PRs: on these five it is SKIPPED.
