# IDX-737 simplicity review

Date: 2026-11-01. App: v0.1.61 (`818e5177`). Document only. No product code.

## Already covered

| Item | State | What it already did |
| --- | --- | --- |
| IDX-737 S0 | Merged [PR #490](https://github.com/emberyard/idx/pull/490) | One Put away. No Watch list. No Your turn filter. One line under a chat. Recap holds the end-of-turn summary and the re-read size. Chat menu capped at 15 (live: 13). Settings in 10 sections. Labs `ui.simpler` ships On. |
| Way back | Still on v0.1.61 | Settings ▸ General offers "Use the old layout" for 7 days. Live check 6 passed: Off brings the clock and the old controls back. |
| IDX-764 removal | Open [PR #599](https://github.com/emberyard/idx/pull/599) | Simpler layout becomes the only layout. Finished Labs rows go away and those features stay on. Spend alerts stay. Usage strip goes. This review does not redo that list. |
| This document | Not on main | `docs/design/simplicity-review-2026-11-01.md` did not exist. |

Sources that are not files in the tree: `docs/` has no `roadmap.md` (IDX-706). DEVELOPING.md cites "IDX-706 roadmap §2" (Labs switch for anything that writes outside the database, starts a process, or acts alone). The register (IDX-717) is a Jira ticket, not a file. Jira open set: 106 issues, 2026-11-01, via the local Jira client. Plans read: `docs/design/orchestration/plan.md`, `phone-v2/compat-plan.md`, `usage-limits/plan.md`, `context-layer/plan.md`, `remote-workers/plan.md`, `product-groups/research.md`.

Live pictures (hidden windows, fake CLI, scratch data): `pnpm live:home`, `pnpm live:simpler --shots`, `pnpm live:costbar`, `pnpm live:labsrollback`. Home 20/20, simpler 11/11, cost bar 4/4, labs rollback 18/18.

## 1. Labs (44 rows in `LABS.features`)

`chats.reopen-cost` is `retired: true`. PR #599 makes every finished row always-on and drops the switch. Verdicts below are what is left after that.

| Id | Ships | Verdict | Reason | User-visible effect |
| --- | --- | --- | --- | --- |
| phone.v2 | on | MERGE | One phone, not four switches. | Inbox tabs stay. The other phone rows do not each have a switch. |
| supervisor | on | HIDE | Read-only. Thresholds already live in Diagnostics. | No Labs row. Notes in Needs you stay. |
| defaults.layered | on | KEEP | He edits rules per project. | Working rules stay editable, with reset. |
| usage.timeline | on | HIDE | A map of his clicks is not a daily tool. | How I use leaves the Diagnostics front door. Counts stop. |
| usage.cost-bar | on | MERGE | Same dollars as the usage page. | One cost line, on the usage page, not above an empty composer. |
| usage.bar | on | MERGE | Same windows as the usage page. | Bottom edge stays empty. Open Usage for the windows. |
| usage.page | on | KEEP | The one usage place. | Settings ▸ Accounts keeps one card per account. |
| usage.readings | off | KEEP | Starts Claude on a timer. Leave it off. | Re-check stays manual. |
| chats.auto-park | off | HIDE | Put away is a choice he makes. | Nothing leaves the list by itself. |
| chats.close-helpers | on | HIDE | Small and already on. | Helper tabs still close. No switch. |
| chats.reopen-cost | off, retired | MERGE | Already inside the recap (S0). | No separate hint. |
| chats next-step chips | on | HIDE | Extra model call after every turn. | No chips above the box. Tab does nothing. |
| chats.scheduled-work | on | KEEP | He must see a job a chat scheduled. | The list and Cancel stay. |
| chats.limit-card | on | KEEP | The way out when a CLI hits a limit. | Wait / Switch / Continue stay. Nothing switches by itself. |
| chats.workflow-rows | on | HIDE | Display of what Claude already reports. | One collapsed row stays. No switch. |
| chats.gemini-terminal | off | CUT | IDX running Gemini's shell is a second terminal. | Gemini keeps its own terminal. |
| phone.usage | on | MERGE | Part of the one usage place, read-only on the phone. | Phone shows the same windows. No extra alert type. |
| usage.spend-alerts | on | KEEP | Guards money. Do not fold this away. | Daily and monthly lines stay. A running chat is never cut. |
| chats.correct-course | on | KEEP | He types while a turn runs and it must land. | The button stays. It never stops a tool by itself. |
| lessons.ledger | on | HIDE | Search when he asks. | Palette entry stays. Nothing is added to a chat. |
| approvals.away-answer | off | CUT | It answers a question while he is away. | Questions wait. The held list for money and secrets is untouched. |
| chats.try-n-ways | on | HIDE | Four copies of one task is a rare move. | Not on the new-chat screen. Command palette only. |
| agents.background | on | MERGE | Same list as background work. | One Background list. |
| projects.found-folders | on | HIDE | A scan of the home folder. | Projects page has no Found tab unless he opens it from the palette. |
| jobs.survive-restart | on | KEEP | A job he started must still be there after quit. | Watching restarts. IDX still never kills a job for restarting. |
| nav.frecency | on | HIDE | Sort only. | ⌘K order stays. No screen. No switch. |
| chats.started-elsewhere | on | KEEP | Chats he started in a terminal are how work goes missing. | The list stays. Nothing is imported by itself. |
| chats.context-changes | on | MERGE | One memory, not three context cards. | Details shows one "what changed" block. |
| chats.context-review | on | CUT | A card above Send on every compaction. | No approve card. He edits the fork text in the box. |
| chats.context-intel | on | CUT | Git plus memory plus "Not connected" for Confluence. | No Layers tab. |
| chats.memory-record | on | KEEP | The one brain. Rules only. | Details ▸ What IDX knows stays. Pin, edit, delete stay. |
| files.turn-snapshots | on | KEEP | Guards files. Do not fold this away. | Restore-before-this-turn stays. `.env` stays skipped. |
| integrations.jira-pr | on | KEEP | He said Jira is how he tracks work. | Ticket chip and PR state stay. Still no write to Jira. |
| orchestration | on | HIDE | Cap stays 4. Not a composer button. | Board opens from the chat menu only. |
| ui.simpler | on | MERGE | PR #599 makes this the only layout. | The switch and "Use the old layout" go away. |
| annotate | on | KEEP | The browser picker he asked for (IDX-39). | Annotate stays in the Browser panel. |
| diagnostics.sync-check | on | HIDE | Easy to nag. Must not edit tickets. | Diagnostics only. Check now only. |
| phone chat v2 | on | MERGE | Same phone as phone.v2. | One phone UI. |
| diagnostics.health | on | HIDE | Log grouping. | Diagnostics only. |
| windows.project-tiles | on | CUT | Six projects at once fights "one thing in front". | No tile grid. Tabs stay. |
| look.new | on | MERGE | Shipped. Stop the phase list. | The look stays. The switch goes (with #599). |
| phone.new-screens | on | MERGE | Third phone switch for the same app. | Screens stay. The switch goes. |
| setup.first-run | on | HIDE | Once per machine. | Card still shows on a new data folder. No switch. |
| chats.follow-mode | on | HIDE | Scroll behaviour. | Follow stays. No switch. |

## 1b. Design plans

| Plan | Verdict | Reason | User-visible effect |
| --- | --- | --- | --- |
| docs/design/orchestration/plan.md (IDX-704) | HIDE | Built, capped. The MCP delegate tool is a second way to start a chat. | No delegate button. |
| docs/design/phone-v2/compat-plan.md (IDX-746) | KEEP | A version skew blanks the inbox. That is daily friction. | Old phone shows "Needs a newer Mac" instead of an empty inbox. |
| docs/design/usage-limits/plan.md (IDX-747) | MERGE | The pages shipped. Spend alerts stay a guard. | One usage place. |
| docs/design/context-layer/plan.md (IDX-757) | MERGE | Changes, review, and intel are three doors on one fact. | One memory block. Review card and Layers go. |
| docs/design/remote-workers/plan.md (IDX-761) | CUT | A VM per job, and a second copy of CLI logins. | No remote worker. |
| docs/design/product-groups/research.md (IDX-765) | CUT | A group of repos is a new object on top of projects. | Projects stay a flat list. |

## 1c. Open Jira (106)

Priority is the Jira priority. Verdict is for the next build, not a status change.

| Key | Pri | Status | Ask | Verdict | Reason | User-visible effect |
| --- | --- | --- | --- | --- | --- | --- |
| IDX-1 | P3 | In Progress | Epic: v1 cockpit | KEEP | The shell he uses every day. | No change. |
| IDX-14 | P3 | Backlog | Google sign-in for metrics and later sync | CUT | Cloud sign-in is not daily friction. | No Google account in the app. |
| IDX-24 | P3 | Backlog | Dark-theme variations lab | CUT | New look already shipped. | No sixth palette. |
| IDX-39 | P3 | Backlog | Browser element picker | MERGE | Annotate does this. | Picker stays in Annotate. |
| IDX-40 | P3 | Backlog | Laptop and Windows support | CUT | He is on one Mac. | No Windows work. |
| IDX-42 | P3 | Backlog | Yantra estate cleanup | HIDE | Not the cockpit. | No screen. |
| IDX-43 | P3 | Backlog | Cloud guardrails | KEEP | Stops junk cloud spend. | No new screen. Budgets stay. |
| IDX-44 | P3 | Backlog | Mobile companion idea | CUT | The phone app exists. | No second companion. |
| IDX-57 | P3 | Backlog | Headless scratch launches | KEEP | How checks take pictures. | Hidden windows for checks only. |
| IDX-178 | P3 | Backlog | Mode readback and bypass prompt | HIDE | Edge follow-ups. | No new composer control. |
| IDX-193 | P3 | In Progress | Public website | HIDE | Site, not the app. | No in-app page. |
| IDX-203 | P3 | Backlog | Connections overview | MERGE | Accounts & CLIs is that screen. | No new section. |
| IDX-205 | P3 | Backlog | In-app guide | CUT | Another page on top of 10 sections. | No guide. |
| IDX-206 | P3 | Backlog | Smart approvals tuning | KEEP | Fewer prompts. Held list stays. | Money, secrets, publish still ask. |
| IDX-207 | P3 | Backlog | Monitoring dashboard | CUT | Usage and Health exist. | No third dashboard. |
| IDX-214 | P3 | Backlog | Automation permission check | HIDE | macOS edge. | No new row. |
| IDX-216 | P3 | Backlog | Visual asset kit | CUT | Marketing. | No gallery. |
| IDX-236 | P3 | In Progress | Background agent sessions | MERGE | Labs row is on. | One list. |
| IDX-237 | P3 | In Progress | Workflow rows | MERGE | Labs row is on. | One collapsed row. |
| IDX-238 | P3 | In Progress | Gemini ACP depth | HIDE | The Labs switch ships Off. | No new terminal. |
| IDX-240 | P3 | Backlog | agy flag follow-ups | HIDE | Version gates. | No new controls. |
| IDX-276 | P3 | In Progress | Account folders | HIDE | Under Accounts. | No new section. |
| IDX-280 | P3 | Backlog | Symlink spike | CUT | A spike. | No surface. |
| IDX-289 | P3 | Backlog | Diagnose view per account | HIDE | Fold into the account card. | No new page. |
| IDX-291 | P3 | Backlog | Account-kind harness | KEEP | Tests only. | No screen. |
| IDX-292 | P3 | Backlog | Account words | MERGE | Words live in config. | No docs screen. |
| IDX-302 | P3 | Backlog | agy business chat view | CUT | Personal agy stays in the terminal. | That view stays hidden. |
| IDX-318 | P3 | Backlog | Jump to previous prompt | CUT | CLIs emit no prompt marks. | No jump buttons. |
| IDX-359 | P3 | Backlog | Vim in the message box | CUT | A second editor. | Box stays plain. |
| IDX-366 | P3 | Backlog | Access-request flow | CUT | A public-product wall. | No sign-in. |
| IDX-429 | P3 | Backlog | Auto-continue Gemini | HIDE | Auto-continue is already Advanced. | No extra path. |
| IDX-439 | P3 | Backlog | PLATFORM module | CUT | For other operating systems. | No new module. |
| IDX-440 | P3 | Backlog | Linux/Windows chrome | CUT | Other OS. | Mac chrome stays. |
| IDX-441 | P3 | Backlog | Linux/Windows menus | CUT | Other OS. | Mac menus stay. |
| IDX-442 | P3 | Backlog | Cross-platform processes | CUT | Other OS. | Mac process layer stays. |
| IDX-443 | P3 | Backlog | Terminal on Linux/Windows | CUT | Other OS. | Mac terminal stays. |
| IDX-444 | P3 | Backlog | CLI discovery on Linux/Windows | CUT | Other OS. | Mac paths stay. |
| IDX-445 | P3 | Backlog | Attention on Linux/Windows | CUT | Other OS. | Mac notifications stay. |
| IDX-446 | P3 | Backlog | Secrets and uninstall per OS | KEEP | Guards data on this Mac. | Data removal unchanged. |
| IDX-447 | P3 | Backlog | Packaging matrix | CUT | Other OS. | Mac release stays. |
| IDX-448 | P3 | Backlog | Updater for Linux/Windows | CUT | Other OS. | Mac updater stays. |
| IDX-449 | P3 | Backlog | Windows code signing | CUT | No Windows build. | Nothing to sign. |
| IDX-450 | P3 | Backlog | Linux/Windows test infra | CUT | Other OS. | Mac harness stays. |
| IDX-452 | P3 | Backlog | Site screenshot capture | HIDE | Site tooling. | Not a cockpit feature. |
| IDX-460 | P3 | In Progress | Shared context ledger | MERGE | Memory record is that ledger. | One memory. |
| IDX-490 | P3 | Backlog | Landing page follow-ups | HIDE | Marketing site. | Not the app. |
| IDX-493 | P3 | Backlog | Docker inventory | HIDE | Not IDX. | No Docker screen. |
| IDX-494 | P3 | Backlog | Real-chat feel tests | KEEP | His send, approval, Stop. | A checklist, no feature. |
| IDX-500 | P3 | In Progress | Site trial | HIDE | Site. | Not the app. |
| IDX-501 | P3 | In Progress | Orca study | CUT | Already used by the plans. | No screen. |
| IDX-506 | P3 | Backlog | Supervisor design | MERGE | Labs Supervisor is on. | Thresholds stay in Diagnostics. |
| IDX-508 | P3 | In Progress | HTML report kit | HIDE | A side path. | Not on the composer. |
| IDX-519 | P3 | In Progress | Project tiles | HIDE | Labs extra. | One project in front. |
| IDX-520 | P3 | In Progress | Sync check | HIDE | Must not edit tickets. | Diagnostics, Check now only. |
| IDX-522 | P3 | In Progress | Lessons ledger | HIDE | Search when asked. | Never injected into a chat. |
| IDX-523 | P3 | In Progress | Right panel audit | KEEP | Files and browser pile up there. | Fewer tabs. |
| IDX-526 | P3 | Backlog | One file viewer | MERGE | Same as 523. | One viewer. |
| IDX-533 | P3 | Backlog | Vision note | CUT | Not a feature. | No build. |
| IDX-545 | P3 | Backlog | Release-speed caches | HIDE | CI. | No control. |
| IDX-558 | P3 | Backlog | Kimi as a sixth CLI | CUT | Five CLIs. | No sixth. |
| IDX-566 | P3 | In Progress | Background work survives restart | MERGE | Labs row is on. | No new screen. |
| IDX-570 | P3 | Backlog | Usability parking plan | CUT | This review replaces it. | No build. |
| IDX-584 | P3 | Backlog | Parked questions | CUT | No build. | Nothing new. |
| IDX-595 | P3 | Backlog | Funding research | CUT | Not the product. | No build. |
| IDX-596 | P3 | Backlog | Standing peer study | CUT | Not the product. | No build. |
| IDX-618 | P3 | Backlog | Movable panels | CUT | A second layout system. | Sidebar and right panel stay fixed. |
| IDX-625 | P3 | In Progress | Worktree per task | KEEP | How he runs parallel work. | Branch badge stays. Safe delete stays guarded. |
| IDX-680 | P3 | Backlog | Bypass secret exception | KEEP | Guard. | Still ask before a secret leaves the Mac. |
| IDX-681 | P3 | Backlog | Orca hooks in Claude settings | KEEP | Those hooks run in every Claude chat. | Remove once. No new setting. |
| IDX-719 | P3 | Backlog | Window model | HIDE | Good enough. | No re-attach project. |
| IDX-624 | P2 | In Progress | Phone inbox | KEEP | Answer from the phone. | Inbox only. |
| IDX-664 | P2 | Backlog | Calling agent | CUT | The app placing a call. | No call. |
| IDX-676 | P2 | Backlog | Spoken alerts | CUT | Sound he did not ask to hear. | Notifications stay quiet by default. |
| IDX-677 | P2 | Backlog | Play closed test | CUT | Store listing. | No product work. |
| IDX-678 | P2 | Backlog | Unsigned Windows disclaimer | CUT | No Windows build. | No download. |
| IDX-684 | P2 | Backlog | Per-turn snapshots | MERGE | Labs row is on. Guards files. | Undo stays. |
| IDX-685 | P2 | Backlog | Phone live view of the Mac | CUT | A second screen of the desktop. | Phone keeps its own UI. |
| IDX-701 | P2 | In Progress | Remote machines | CUT | A box that works while the Mac sleeps. | Work stays on this Mac. |
| IDX-702 | P2 | In Progress | Auto-label chats | MERGE | The row line and Home already label a chat. | No model call to name a chat. |
| IDX-740 | P2 | Backlog | Voice-to-text | CUT | A recorder. | No audio store. |
| IDX-669 | P1 | In Progress | Every platform | CUT | Mac plus the phone he has. | No Linux or Windows app. |
| IDX-670 | P1 | In Progress | Visual overhaul | MERGE | New look is on. | No more themes. |
| IDX-671 | P1 | In Progress | Public name | HIDE | A decision. | No in-app rename. |
| IDX-672 | P1 | Backlog | Voice calls | CUT | Voice. | Text stays. |
| IDX-673 | P1 | In Progress | Cloud accounts and database | CUT | Moves data off the Mac. | Data stays local. |
| IDX-674 | P1 | In Progress | Native phone | KEEP | The away path. | Inbox. No new screens. |
| IDX-675 | P1 | Backlog | App-to-app voice | CUT | Same as 672. | No call button. |
| IDX-682 | P1 | Backlog | Going public | HIDE | A decision. | No build. |
| IDX-704 | P1 | In Progress | Orchestration plan | HIDE | Built and capped. | No composer button. |
| IDX-706 | P1 | In Progress | Organisation and focus | KEEP | His words: find the project and the ticket. | Cards and the Jira chip stay. |
| IDX-717 | P1 | In Progress | Feature register | KEEP | This file is that pass. | No in-app register. |
| IDX-732 | P1 | In Progress | Time tracking | MERGE | Time view exists. | One page under About. No sidebar clock. |
| IDX-736 | P1 | In Progress | One brain for every CLI | MERGE | Memory record. | One table. Fork carries it. |
| IDX-737 | P1 | In Progress | This review | KEEP | This document. | No product code. |
| IDX-738 | P1 | In Progress | Remote machines end to end | CUT | Terraform and remote logins. | No cloud workers. |
| IDX-739 | P1 | In Progress | How agents work | KEEP | A typed message must land during a turn. | Correct course stays. Nothing auto-sends. |
| IDX-746 | P1 | In Progress | Phone v2 | MERGE | Three Labs rows, one phone. | One switch, then none after #599. |
| IDX-747 | P1 | In Progress | Usage and limits | MERGE | Page, bar, cost, limit card. | One usage place. Spend alerts stay. |
| IDX-748 | P1 | Backlog | Other CLIs as quota workers | CUT | Starts work he did not start. | He opens a chat himself. |
| IDX-752 | P1 | Backlog | Release email | HIDE | Not the app. | No template in the app. |
| IDX-755 | P1 | In Progress | Consistency audit | MERGE | Audit exists. | Fix duplicated numbers only. |
| IDX-761 | P1 | Backlog | Remote workers | CUT | Same as 738. | No VM per job. |
| IDX-764 | P1 | Backlog | Remove redundant options | KEEP | PR #599 is the build. | Old layout and finished switches leave. |
| IDX-765 | P1 | Backlog | Product groups | CUT | A new object over projects. | Flat project list. |
| IDX-766 | P1 | Backlog | Work ledger report | MERGE | Time page plus PRs. | No new app. |
| IDX-767 | P1 | Backlog | Work ledger duplicate | CUT | Duplicate of 766. | Close it. |

## 2. Settings sprawl

Simpler layout, v0.1.61. Live count is rows with `data-settings-row` outside Advanced. Source count is `<Row>` / `<PrefRow>` in that section's files.

| Section | On screen before Advanced | In Advanced or other tabs | Fold |
| --- | --- | --- | --- |
| General | 10 (live) | 16: scrollback, copy-on-select, model order, hint style, phone-access default, file open, browser (4), tuning, progress lines, sandbox tidy, empty-chat tidy, auto-continue | Way-back row goes with #599. Fold "Notify when a chat finishes" and the sound into the one notify row. |
| Chats | 11 (live) | Recap minutes, end-of-turn (3), stuck/failing thresholds, sidebar section switches | Keep Put-away line, recap, Stop key. Move shell allow-list fully under Advanced. |
| Appearance | 4 chat-layout rows, then Display size (2), CLI mark, 3 schemes | Shortcuts is a second tab (the full shortcut table) | Drop Chat columns and project tabs from the first screen. Shortcuts stay a tab. |
| Accounts & CLIs | 6 CLI path rows plus one card per account | Connections is the next tab | Paths under Advanced. The account card stays. |
| Phone | 9 | — | Keep pair, alerts, and "open on the Mac". Fold the rest. |
| Rules & memory | Working rules plus layered items | Shared context is the next tab | One list. Reset stays. |
| Trust | Trust level, mode memory, default mode, approval rows, held list, always-allowed, quiet files, OS permissions | — | Do not fold the held list, always-allowed, or OS permissions. Those guard money, publish, and secrets. |
| Data | 4 privacy rows | Archive is the next tab | Keep locations, backup, remove-all. |
| Labs | 44 feature rows, each Off / Limited / On | — | After #599, only rows that still change behaviour: readings, auto-park if it survives, Gemini terminal, away-answer, spend alerts, snapshots, Jira, orchestration cap. |
| About | Version and rollback | Diagnostics is the next tab (29 rows: supervisor, health, sync, time, how-I-use, running processes) | Time and Health stay. How-I-use folds away. |

Visible budget in config is 40 rows before anything is opened. General + Chats are 21. Labs alone is 44.

## 3. Density

Pictures from the hidden harness at 1440 wide, v0.1.61, Simpler on, New look on.

| # | Screen | Picture | What to remove |
| --- | --- | --- | --- |
| 1 | Home | [01-home-1440.jpg](shots/01-home-1440.jpg) | Six cards plus the same chats in the sidebar (Needs you, the approval row, Ready for review). Keep Needs you and Pick up. Drop Working when it is empty. Drop My tickets when the chip is already on the chat. |
| 2 | New chat, row menu open | [02-composer-and-chat-menu-1440.png](shots/02-composer-and-chat-menu-1440.png) | Composer shows CLI, Auto, Effort, Accept edits, and Settings, then a Bypass card on top. Menu is 13 rows (Rename, Pin, Put away, two Forks, Pop out, Copy, four move rows, More, Stop, Archive). Keep CLI, mode, Send. Move Effort into the model menu. Bypass offer once, in Trust, not on an empty chat. Menu keeps Put away, Stop, Archive. Move rows go under More. |
| 3 | Chat with a cost line | [03-chat-header-cost-1440.jpg](shots/03-chat-header-cost-1440.jpg) | Cost sentence sits on the composer ("This chat $1.25… Today $1.25… Turns 2… 1 turn reported no cost") over an empty transcript. Bottom bar repeats "Usage not read yet". Remove the composer sentence. Keep the figure on the usage page. Keep the limit card for when a limit is real. |
| 4 | Settings ▸ General | [04-settings-general-1440.png](shots/04-settings-general-1440.png) | Way-back banner, three notify rows, and a long keep-awake paragraph before Open files. Remove the banner with #599. One notify switch. |
| 5 | Settings ▸ Labs | [05-settings-labs-1440.png](shots/05-settings-labs-1440.png) | First screen is Phone, Supervisor, Layered defaults, Usage timeline, Cost bar, Usage bar, Usage page, each with three states and a paragraph. That is the busiest screen. Hide finished rows (#599). Leave spend alerts and snapshots visible. |

## 4. Roadmap (12)

Order is his day: find the chat, answer it, do not lose files or money. Items 13 onward in the tables above are cut or hidden.

| # | Item | Why this is next |
| --- | --- | --- |
| 1 | Land PR #599 | Removes the old layout and the finished switches. Labs shrinks. |
| 2 | Quiet the composer | CLI, mode, Send. Cost line leaves the box. Bypass offer leaves the empty chat. |
| 3 | Quiet Home | Needs you, then Pick up. Empty Working and the ticket card go. |
| 4 | Chat menu | Put away, Stop, Archive on the top. Move rows under More. |
| 5 | Jira chip and project card | Finding the ticket and the folder is the job he described. |
| 6 | Phone inbox, and a version handshake | So an old phone does not show an empty inbox. No new phone screens. |
| 7 | One usage place | Account cards. Spend alerts and the limit card stay. Bar and cost line leave the window chrome. |
| 8 | One memory | Memory record. Context review card and Layers go. Fork still copies the record. |
| 9 | Correct course | A message typed during a turn is delivered. Nothing is sent for him. |
| 10 | Turn snapshots and the secret hold | File restore and "ask before a secret leaves" stay as they are. |
| 11 | Right panel | One file viewer. Files and Browser stop stacking tabs. |
| 12 | Chats started in a terminal | Listed, opened only when he says so. |

Left off this list on purpose: remote workers, product groups, voice, Windows/Linux, tiles, a sixth CLI, cloud sign-in, auto-park, away-answer.
