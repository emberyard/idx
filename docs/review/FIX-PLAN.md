# IDX fix plan from m0 review (IDX-1207) — 20 Nov 2026

Inputs: the desktop review (56 issues: 7 Critical, 19 High) and the phone review (44: 6 Critical, 15 High) in the local research folder, owner 18-Nov defects, IA.md (20 IA problems). Those scored reviews are not copied here.
Scores m0: desktop 2–5 / 10 per screen, phone 3.5 / 10 overall. Verdict both: FIX-AND-REREVIEW.
Before fixing: PR-OVERLAP.md (which of the 60 open PRs already fix or collide).

## Wave A — broken or owner-flagged (fix directly, small, one PR each)
| # | Fix | Issues | Notes |
|---|---|---|---|
| A1 IDX-1208 | Running-chat capture scene (12+ steps, queued message, status line) at all widths; then fix queued line overlap, task text shown twice, nested scroll; remove token jargon from the status line | D01 D24 D25, 18-Nov #1–4 | Scene first, so the bug is proven before and after |
| A2 IDX-1209 | Stop button: visible label/tooltip, readable contrast (desktop + phone) | D02 P7, 18-Nov #10 | |
| A3 IDX-1210 | No red for Bypass or per-chat shields; check the Bypass notice shows in dark | D03 D04, 18-Nov #6 #9 | D04 may be capture timing: verify in the running app |
| A4 IDX-1211 | Phone composer and buttons at 320/360 (chips wrap below the field, buttons wrap text); add 320/360 screenshot check to CI | P1 P2 P3 | |
| A5 IDX-1212 | Approval card: correct risk/description from the real command, one wording ("Allow"/"Deny"), no doubled "Session stopped", custom disclosure; phone: more context, space between Allow/Deny and the composer | D06 D07 D10 P17 P18 | |
| A6 IDX-1213 | Error state: one plain sentence, raw detail behind "Show details", one Retry, run status after an error | D11 D12 P10 P11 P12 | |
| A7 IDX-1214 | Phone: failed answer state ("didn't reach your Mac · Try again"), Usage empty state, "Needs you" counts failing checks/unread/failed sends | P4 P5 P6 | |
| A8 IDX-1215 | Header title = chat name at every width; open chat always highlighted in the sidebar; header icons fixed in place; one diff count source | D08 D13 D14 D15 | |

## Wave B — root causes (design first, then code)
| # | Fix | Issues |
|---|---|---|
| B1 IDX-1216 | Glossary + UX-WRITING.md: one word per concept, applied to all strings (needs owner names, see below) | IA problems 1, 4, 10; D11 D21 |
| B2 IDX-1217 | Component kit is mandatory: lint bans raw `<input type=radio/checkbox/date>`, `<details>`, ad-hoc buttons/cards; custom date-time, choice, dialog | D05 D17 D19 |
| B3 IDX-1218 | Status and risk colour rules as tokens (red only for destructive/failed; Bypass neutral) | D03 D28 D32 D39 D52 |
| B4 IDX-1219 | Wide-screen and tablet layout: column and type scale with width at 2560/3840, empty states centred with the composer, tablet list + detail | D09 D16 D22 P19 P20 |
| B5 IDX-1220 | Lab stories show real hover/focus/open states; CI fails when a state picture equals default | D17 D18 D19 |
| B6 IDX-1221 | Navigation consolidation: one landing place, one "Needs you", one "all chats" list, one way to put a chat away | IA problems 1–9 |

## Owner decisions needed (B1/B6 wait on these)
1. Landing place name: Inbox or Home?
2. "Bypass" or "Run without asking" (IDX-1023 proposal)?
3. One word for taking a chat out of view: Archive (proposed) replacing Park / Put away / Snooze-as-hide?
4. Empty-chat headline: "What should we work on?" (proposed 14 Nov)?

## Process
Each row = one Jira ticket under IDX-1197, branch `fix/IDX-<n>-…`, one PR, before/after pictures at the m0 matrix, fresh reviewer → SHIP before merge. After Wave A: milestone m1 (full re-capture + full re-review).
