# UI consistency audit — 1 Nov 2026 (IDX-755)

Capture: hidden scratch `IDX Dev` 0.1.59, `node scripts/live/consistency-audit.mjs /tmp/idx-755-consistency3`, widths 1440 and 3840. Dumps are `*.txt` and `*.jpg` in that folder. This PR does not change the UI. Weekly-limit arithmetic is IDX-754; it is only noted here.

One term per fact. Keep the place named in **Keep**.

## 1. Same fact in two or more places

| Fact | Where | Shot | Source | Keep |
|---|---|---|---|---|
| A chat is waiting | Rail "Needs your OK to continue", Home row "Approve", chat header "Needs you", line "Waiting for your answer" twice, Open projects "1 needs you" | `chat-approval-1440.jpg`, `home-1440.jpg` | `packages/protocol/src/config.ts:1532` (`railApproval`), `:1811` (`approve`), `:3041` (`count`); `apps/renderer/src/chat` live line | Header "Needs you" only |
| Plan percent | Sidebar footer "5-hour 96%", composer "Personal: 5-hour at 96%…", toolbar chip "5-hour 96%" | `chat-working-1440.jpg` | usage strip + `UsageWarning` + plan chip | Sidebar footer only |
| Account windows | Usage page "Current session 96%" and "This week 93%", same percents as the chip | `settings-usage-1440.jpg` | `apps/renderer/src/settings/UsagePage.tsx:30` | Usage page only; chip links there |
| Running work | Sidebar "3 sub-agents · 3 running", list "Background work / 3 running", live line "2 jobs in the background", Details "Sub-agents" | `chat-working-1440.jpg`, `details-1440.jpg` | `SubagentTree.tsx:37`, `config.ts:3332`, `config.ts:3462` | One "Background work" list |
| Same three jobs | Agent card "Read the sidebar copy" and the Background work rows (Tail the log, Dev server, Read the sidebar copy) | `chat-working-1440.jpg` | `apps/renderer/src/chat/jobs.ts` `runningWork` plus `subagents/rows.ts:43` | Background work list |
| Phone is paired | "Pair a phone" (QR still offered) and "Paired phones / Audit phone" | `settings-phone-1440.jpg` | `apps/renderer/src/settings/PhoneSettings.tsx` | Paired list; hide pair until none |
| Time ledger | Diagnostics card "Where did my time go" and the Time page (same 8m 40s wait) | `settings-diagnostics-1440.jpg`, `settings-time-1440.jpg` | Diagnostics + `TimeView` | Time page; Diagnostics keeps one link |
| Live line twice | "Dev server · … · 2 jobs in the background" then the same line without the clock (screen-reader copy is in the visible text dump) | `chat-working-1440.txt` lines 82–83 | `apps/renderer/src/chat/LiveStatusLine.tsx` | One visible line |

## 2. Same fact, different value or wording

| Fact | Values on one screen | Shot | Source | Keep |
|---|---|---|---|---|
| How long this chat worked | Header "Worked 3h 1m"; closed row "Worked for 3h 3m"; live row "Working for 2m 5s · 2 steps"; live line "1m 27s". Finished chat header "Worked 4m 37s" for a 6m `worked` part | `chat-working-1440.jpg`, `chat-done-1440.jpg` | Header sums CLI `usage.durationMs` (`packages/protocol/src/measured.ts:45`). Row uses `worked.durationMs` (`WorkRow.tsx:63`). Live row uses wall clock (`WorkRow.tsx:61`) | One clock: IDX wall time, on the header. Rows say steps only |
| How many jobs | List "3 running"; live line "2 jobs"; sidebar "3 sub-agents" (the count includes jobs) | `chat-working-1440.jpg`, `sidebar` fold on `details-1440.jpg` | `liveStatus.ts` drops `local_agent`; `SubagentTree.tsx:37` labels every row "sub-agents" | "3 running" everywhere |
| Step count | "Worked · 1 step" on the previous run and "Working for … · 2 steps" on the live run | `chat-working-1440.jpg` | `WorkRow.tsx:58` | Steps on the open turn only |
| Week vs session | 96% (5-hour) beside 93% (week), both read as "the limit" | `settings-usage-1440.jpg` | Usage page + strip. **IDX-754** owns the numbers | One labeled window. Do not fix the math here |
| Reset phrase | "resets 5:28 (in in 2 h 59 min)"; "resets Tue 2:28 (in Tue 2:28)" | `settings-usage-1440.txt` | `UsagePage.tsx:32` prepends a relative clause that already contains "in" | "resets 5:28 (in 3 h)" |
| Stopped work | Owner: "Background task stopped" above a list that still shows the job. This run: stopped chat says "Interrupted by restart" after the harness relaunch (scratch restart, not a user stop) | `chat-stopped-1440.jpg` | `BACKGROUND_WORK` vs restart copy | One state word: Stopped, and drop it from the running list |
| Home vs seeded status | DB status `working` still sits under "Pick up" and "Working / 0 / No chat is working" | `home-1440.jpg` | `apps/renderer/src/home/homeSections.ts` | If the host says working, the Working section says so |

## 3. Unclear or inconsistent terms

| Terms on screen | Shot | Source | One term |
|---|---|---|---|
| Worked / Working for / Working / Agents worked / Busy (sidebar help "the agent is busy") | chat header, `WorkRow.tsx:61`, Home "Working", Time "Agents worked" | `config.ts:1787` | Working (live), Worked (finished). Drop Busy and "Agents worked" |
| Sub-agent / background job / background task / Background work | sidebar, list, live line | `config.ts:3332`, `:3462`, `:7254`, `:7259` | Background work. A person-shaped worker is a "worker" inside that list |
| Needs you / Needs your OK to continue / Approve / Waiting for your answer | rail, Home, header, composer | `config.ts:1532`, `:1811`, `:10603` | Needs you |
| Bypass / Autonomous / Accept edits / Ask first | row badge, composer, Trust tabs, Autonomous dialog on `sidebar-1440.jpg` | Trust settings + mode chip | Ask first, Accept edits, Bypass. Autonomous is Bypass; do not add a fourth name |
| Open projects "0" while "This project" shows Audit project | `sidebar-1440.jpg` | sidebar section title | "Other projects" when the count is the rest |
| Accounts & CLIs / Accounts / Personal / Claude | settings nav vs usage cards | `SIMPLER.sections` | Accounts |

## 4. Redundant badges for one state

| State | Badges | Shot | Keep |
|---|---|---|---|
| Waiting | Amber rail, "1" on Needs you, "Approve" pill, header "Needs you", red/amber dot, "1 needs you" | `home-1440.jpg`, `chat-approval-1440.jpg` | Header word + one amber count in the sidebar |
| Bypass | Red "Bypass" on the chat row and red "Bypass" on the composer | `chat-working-1440.jpg` | Composer chip only |
| Usage warning | Percent in the footer, the hint sentence, and the toolbar chip, plus "Estimated" under both usage windows | `settings-usage-1440.jpg` | Footer percent; Usage page keeps Estimated once per window |
| Running | "3 running", "Working" on the agent card, "Background" tag, live "Working for" | `details-1440.jpg` | "Working" on the row; the list header holds the count |

## 5. Visual inconsistencies

| What | Shot | Source | Fix |
|---|---|---|---|
| Sidebar groups are capitals (NEEDS YOU, CHATS, OPEN PROJECTS); Home sections are sentence case | `home-1440.jpg` vs `sidebar-1440.jpg` | sidebar headers vs `HomePage.tsx` | Sentence case |
| "Projects1" count glued to the word | `home-1440.jpg` | project-tab badge | Space or a separate badge |
| "OPEN PROJECTS 1 , 1 needs you" has a space before the comma | `home-1440.txt` | open-projects header | "1 open · 1 needs you" |
| Usage reset line double "in" and a date repeated inside the parentheses | `settings-usage-1440.jpg` | `UsagePage.tsx:32` | One relative time |
| Settings dumps also recorded every in-page tab (Chat width, Trust levels). 1440 and 3840 text match; no layout break showed up in the text | `settings-appearance-shortcuts-1440.jpg` | `scripts/live/consistency-audit.mjs` | No UI change |

## Counts

| Type | Findings |
|---|---|
| 1 same fact, 2+ places | 8 |
| 2 different value or wording | 7 |
| 3 terms | 6 |
| 4 redundant badges | 4 |
| 5 visual | 4 |
| **Total** | **29** |

## Top 10

1. Three clocks for one chat (3h 1m / 3h 3m / 2m 5s / 1m 27s).
2. Three job counts (3 sub-agents, 3 running, 2 jobs).
3. Waiting said five ways (Needs you, Needs your OK, Approve, Waiting for your answer ×2).
4. 96% and 93% both presented as the limit (IDX-754), each in three places.
5. Bypass in red on the row and on the composer, plus an Autonomous dialog.
6. Background work lists the same workers the transcript already shows.
7. Sidebar says "sub-agents" for jobs.
8. Usage reset copy: "in in" and "(in Tue 2:28)".
9. Paired phone still offers Pair a phone.
10. Home says nothing is working while a chat's status is working.

Fix groups: `docs/design/consistency-fixes.json`.
