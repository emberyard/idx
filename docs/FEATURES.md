# IDX features: what exists and what is needed

Ticket IDX-1207 (elite programme step 0). Basis: `origin/dev` 38d07fb53 read-only; 60 open PRs and 334 open Jira tickets read on 20 Nov 2026. A ✅ outside the New chat section means the named file was in that tree; it was not re-checked on screen. The New chat section was checked by mount point (see that section). Evidence paths are from the repo root. Companion: [IA.md](IA.md). Review: [docs/review](review/).

| Status | Meaning |
|---|---|
| ✅ done | Built and wired: production code renders it. A file that only a test imports is not done. |
| 🟡 partial | Exists but visibly rough, partly wired, off by default, not mounted, or has an open bug ticket |
| ⏳ in PR | Not on this tree; an open PR adds it |
| ⬜ not started | Asked for by an open ticket; nothing built |

Ticket keys: open keys come from Jira; keys of closed tickets are the ones cited in code comments next to the feature. Blank = no ticket found.

## Counts

| Status | Rows |
|---|---|
| ✅ done (file exists; only the 8 New chat rows checked for a production mount) | 611 |
| 🟡 partial | 121 |
| ⏳ in PR | 18 |
| ⬜ not started | 71 |
| **Total** | **821** |

| Area | ✅ | 🟡 | ⏳ | ⬜ | Total |
|---|---|---|---|---|---|
| App shell & navigation | 32 | 5 | 0 | 2 | 39 |
| Windows & pop-outs | 24 | 1 | 0 | 0 | 25 |
| Sidebar | 26 | 9 | 2 | 0 | 37 |
| Home / Inbox / Needs you | 12 | 5 | 1 | 0 | 18 |
| Projects | 21 | 3 | 0 | 0 | 24 |
| New chat | 2 | 5 | 0 | 1 | 8 |
| Chats/sessions | 44 | 6 | 2 | 7 | 59 |
| Chat header & status | 15 | 4 | 2 | 2 | 23 |
| Composer | 27 | 6 | 1 | 3 | 37 |
| Tool/step display | 22 | 2 | 0 | 1 | 25 |
| Approvals | 16 | 1 | 0 | 1 | 18 |
| Sub-agents & background work | 9 | 0 | 0 | 3 | 12 |
| Review/Changes | 14 | 4 | 0 | 2 | 20 |
| Files | 4 | 2 | 0 | 0 | 6 |
| Browser panel | 17 | 3 | 0 | 0 | 20 |
| Terminal | 13 | 2 | 0 | 1 | 16 |
| Right panel & Details | 13 | 1 | 0 | 2 | 16 |
| Command palette & search | 17 | 3 | 0 | 0 | 20 |
| Keyboard | 9 | 2 | 0 | 0 | 11 |
| Activity & usage | 16 | 7 | 0 | 2 | 25 |
| Accounts & CLIs | 25 | 12 | 0 | 6 | 43 |
| Trust & permissions | 14 | 0 | 0 | 1 | 15 |
| Settings | 30 | 5 | 0 | 1 | 36 |
| Notifications & dock | 9 | 2 | 0 | 2 | 13 |
| Memory & rules | 6 | 1 | 0 | 0 | 7 |
| Data & backups | 11 | 1 | 0 | 4 | 16 |
| Connections & integrations | 10 | 2 | 2 | 3 | 17 |
| Labs | 11 | 7 | 0 | 0 | 18 |
| Diagnostics | 15 | 0 | 0 | 5 | 20 |
| First run & recovery | 9 | 2 | 0 | 0 | 11 |
| Release & updates | 14 | 1 | 0 | 2 | 17 |
| Phone web | 37 | 6 | 2 | 9 | 54 |
| iOS | 25 | 7 | 3 | 9 | 44 |
| Remote / pairing | 11 | 4 | 3 | 1 | 19 |
| Headless host | 6 | 0 | 0 | 1 | 7 |
| Host & RPC | 25 | 0 | 0 | 0 | 25 |

## App shell & navigation

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Boot screen | Shows "Starting IDX…" until the host answers; keys pressed meanwhile are queued and replayed. | ✅ done | apps/renderer/src/app/App.tsx |  |
| Host unreachable screen | Says it cannot reach the host, with a Try again button. | ✅ done | apps/renderer/src/app/App.tsx |  |
| Reconnecting pill | A small "Reconnecting to the host…" pill while the socket is down; data re-syncs quietly after. | ✅ done | apps/renderer/src/app/useReconnectNotice.ts |  |
| Three-column layout | Sidebar, main page and right panel; sidebar and panel drag-resize and the sizes are remembered. | ✅ done | apps/renderer/src/shell/AppShell.tsx |  |
| Sidebar and panel resize by keyboard | Ctrl+Cmd arrows widen or narrow the sidebar; Ctrl+Cmd+Shift arrows do the panel. | ✅ done | packages/protocol/src/config.ts | IDX-1183 |
| Icon rail sidebar | Under a narrow width the sidebar becomes an icon rail with the Needs you count; the toggle opens it over the page. | ✅ done | apps/renderer/src/sidebar/SidebarRail.tsx | IDX-1183 |
| Panel replaces chat when narrow | Below the split width the open right panel takes the chat's place, with a Chat back button. | ✅ done | apps/renderer/src/shell/layout.ts | IDX-1183 |
| Top bar | One 44 px row: sidebar toggle, back/forward, project tabs or crumb, title, usage strip, count, More menu, panel toggle. | ✅ done | apps/renderer/src/shell/TopBar.tsx | IDX-1160 |
| Top bar page title | Settings, Inbox, Projects, Chats, Archive and Tiles name themselves in the bar; Activity has no entry. | 🟡 partial | packages/protocol/src/config.ts |  |
| Top bar More menu | Holds New chat (sidebar hidden), Search…, Open a project as a tab, tiles toggle, window rows, keep-awake note. | ✅ done | apps/renderer/src/shell/TopBar.tsx | IDX-1160 |
| Duplicate New chat controls | New chat sits in the sidebar nav, the More menu and the project row; reads as repeated. | 🟡 partial | apps/renderer/src/sidebar/Sidebar.tsx | IDX-1083 |
| Top bar Needs you count | A button like "3 need you" (or "N Failed") that opens the Inbox; shown only while the sidebar is hidden. | ✅ done | apps/renderer/src/shell/TopBar.tsx | IDX-1163 |
| Toggle sidebar | Cmd+B, a top-bar button and a palette command show or hide the sidebar. | ✅ done | packages/protocol/src/config.ts |  |
| Toggle and expand right panel | Cmd+J toggles the panel; Expand (the header button or Cmd+Shift+J) covers the chat; the same button (Restore), Esc or Cmd+Shift+J brings the split back. "Enlarge / Back to tiles" is gone (IDX-1518). | ✅ done | packages/protocol/src/config.ts |  |
| Back and forward through chats | Cmd+[ and Cmd+] (and a two-finger swipe) walk the chats and projects this window opened. | ✅ done | packages/protocol/src/config.ts | IDX-697 |
| Area walking | F6 and Shift+F6 move focus between sidebar, chat, message box and panel. | ✅ done | apps/renderer/src/app/regions.ts | IDX-1183 |
| Focus the view after a go-key | Going to Inbox, Projects or Activity by key puts focus in that page, not the sidebar row. | ✅ done | apps/renderer/src/app/regions.ts | IDX-1183 |
| Inbox is the landing page | A main window opens on the Inbox; the store view id is still `home`, and `cockpit` is rewritten to it. | ✅ done | apps/renderer/src/store/actions.ts | IDX-1163 |
| New chat page | An empty chat shows a centred composer headed "What should we work on…", with one-line CLI readiness cards. | ✅ done | apps/renderer/src/home/HomeHero.tsx (rendered from `app/ChatView.tsx` when there is no session) | IDX-1178 |
| Chat view with columns | One to three live chats of a project side by side on a wide window; one focused. | ✅ done | apps/renderer/src/app/ChatColumns.tsx | IDX-217 |
| New chat in a new column | Cmd+Opt+C, Shift+Enter in the palette, or dragging a sidebar chat onto the chat area opens a column. | ✅ done | apps/renderer/src/app/ChatColumns.tsx | IDX-217 |
| Move and focus columns | Cmd+Opt+Left/Right focus a column; add Shift to move it; drag the seam to resize, double-click equalises. | ✅ done | packages/protocol/src/config.ts | IDX-298 |
| Terminal drawer | Ctrl+` opens a short terminal under the chat in the project folder; height is dragged and saved. | ✅ done | apps/renderer/src/panel/TerminalDrawer.tsx | IDX-37 |
| Chat or Terminal switch | A header control shows a chat as its real CLI terminal ("Show as Claude") and back ("Back to chat"). | 🟡 partial | packages/protocol/src/config.ts | IDX-1130 |
| Close the focused thing | Cmd+W closes the focused tab, panel, drawer or chat only in its own area; never the window. | ✅ done | apps/renderer/src/store/closeFocused.ts | IDX-633 |
| New item follows focus | Cmd+T makes a terminal, Browser tab or chat depending on the focused area. | ✅ done | apps/renderer/src/store/newByFocus.ts | IDX-633 |
| Reopen closed tab or window | Cmd+Shift+T brings back the last closed chat, panel, tab, project tab or window. | ✅ done | packages/protocol/src/config.ts | IDX-60 |
| Drop a folder anywhere | A Finder folder dropped on the window (not the message box) becomes a project; files get a hint. | ✅ done | apps/renderer/src/shell/WindowDrop.tsx | IDX-390 |
| Window title and (N) | The native title names chat and project, with a Needs you count in brackets. | ✅ done | apps/renderer/src/app/App.tsx | IDX-636 |
| Mark finished replies seen | A finished reply stays unread until the chat has been in a focused window for a moment. | ✅ done | apps/renderer/src/app/useMarkSeen.ts | IDX-416 |
| Display size zoom | Cmd+plus, Cmd+minus and Cmd+Shift+0 set the window's page zoom from Settings. | ✅ done | packages/protocol/src/config.ts | IDX-211 |
| Panel error boundary | A crash in the right panel shows "This panel" failed in place, not a blank window. | ✅ done | apps/renderer/src/app/ErrorBoundary.tsx |  |
| Idle sandbox archive notice | A one-time toast says how many idle sandboxes the host archived at start; nothing is deleted. | ✅ done | apps/renderer/src/archive/useIdleArchiveNotice.ts | IDX-1016 |
| Project tiles board | A Tiles view lays a window's projects side by side; glance, compact or full per tile. | ✅ done | apps/renderer/src/shell/TilesView.tsx | IDX-519 |
| Tiles keyboard and menu commands | Move to screen, swap, maximise, restore, wider, narrower, taller, shorter from the Window menu and palette. | ✅ done | packages/protocol/src/config-tiles.ts | IDX-519 |
| Tiles reachable only from a menu | The only way into Tiles is the top-bar More menu, shown with two or more projects. | 🟡 partial | apps/renderer/src/shell/TopBar.tsx |  |
| Movable panels and docking | Drag panels to other places and dock them; today the right panel is fixed on the right. | ⬜ not started |  | IDX-618 |
| Split panes | Two views side by side in one area beyond chat columns. | ⬜ not started |  | IDX-1167 |
| Hand off a chat to another CLI | Fork to another CLI starts a new chat with a hand-off pack; one-click move is not there. | 🟡 partial | packages/protocol/src/config.ts | IDX-1167 |

## Windows & pop-outs

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| New window | Cmd+Shift+N, File menu, palette and Dock menu open another window. | ✅ done | packages/protocol/src/config.ts |  |
| One project, one window rule | A project lives in one window: default focuses it or adds a tab; Cmd+Enter moves it to a new window. | ✅ done | apps/desktop/src/main/windows/open-rule.ts | IDX-165 |
| Bring here | Opt+Enter or the menu row moves a project open elsewhere into this window. | ✅ done | apps/desktop/src/main/windows/open-rule.ts | IDX-165 |
| Move to window | A project menu row lists other windows and moves the project there; a locked window asks to unlock. | ✅ done | apps/renderer/src/shell/placeMenu.ts | IDX-165 |
| Drag a tab to another window | Dragging a project tab or sidebar row out of the window or onto another window moves it. | ✅ done | apps/desktop/src/main/windows/drag.ts |  |
| Re-attach | Window menu and project menu return a detached project to the main window. | ✅ done | packages/protocol/src/config.ts | IDX-719 |
| Lock window to its project | Window menu locks a window to its one project; a padlock shows while locked and unlocks on click. | ✅ done | apps/renderer/src/shell/WindowLock.tsx | IDX-165 |
| Windows restored after restart | Every open window, its place, display and projects return after a restart or crash. | ✅ done | apps/desktop/src/main/windows/restore-planner.ts | IDX-719 |
| Off-screen window recovery | A window saved on a display that is gone is moved onto a visible one. | ✅ done | apps/desktop/src/main/windows/bounds.ts | IDX-719 |
| Project's own window | A single-project window swaps New chat and Projects for a project switcher and New chat in that project. | ✅ done | apps/renderer/src/sidebar/Sidebar.tsx | IDX-76 |
| Pop out chat or panel view | Opens the chat, terminal, diff, file or Browser tab in its own slim window; Cmd+Opt+N. | ✅ done | apps/desktop/src/main/windows/view-controller.ts | IDX-7 |
| Dock back | The pop-out's header button or Cmd+Opt+B returns the view; closing the window docks it back too. | ✅ done | apps/renderer/src/views/ViewWindow.tsx | IDX-7 |
| Popped-out stub | The project window shows a stub where the view is popped out, so it is mounted in only one place. | ✅ done | apps/renderer/src/views/PoppedOutStub.tsx | IDX-7 |
| Pop-out window shortcuts | Some app shortcuts misbehave inside a pop-out window; a bug round is open. | 🟡 partial | apps/renderer/src/views/ViewWindow.tsx | IDX-1000 |
| Close window | Cmd+Shift+W closes a window; Cmd+W never closes a main window. | ✅ done | packages/protocol/src/config.ts | IDX-53 |
| Window menu extras | Reopen Closed Window, Re-attach, tile commands and Lock Window sit in the native Window menu. | ✅ done | apps/desktop/src/main/menu/app-menu.ts |  |
| Project tab strip | Open projects as tabs when two or more are open; Settings hides it; a preference turns it off. | ✅ done | apps/renderer/src/shell/ProjectStrip.tsx | IDX-383 |
| Tab marks | A tab carries one quiet mark: its Needs you count, or a dot for an unread reply. | ✅ done | apps/renderer/src/shell/ProjectStrip.tsx | IDX-636 |
| Tab slot numbers | Holding Cmd swaps the first nine tab icons for their number. | ✅ done | apps/renderer/src/shell/useCmdHeld.ts | IDX-638 |
| Tab reorder, overflow and rename | Drag to reorder, "N more" menu for tabs scrolled out, double-click or menu to rename inline. | ✅ done | apps/renderer/src/shell/ProjectStrip.tsx | IDX-90 |
| Tab menu | Right-click or the chevron opens the same project menu as the sidebar row. | ✅ done | apps/renderer/src/shell/placeMenu.ts |  |
| Switch project by number or recency | Cmd+1..9 pick tabs; Ctrl+Tab walks by recent use; Cmd+Shift+[ and ] go next or previous. | ✅ done | packages/protocol/src/config.ts | IDX-182 |
| Close project confirm | "Close project?" lists working or waiting chats; Keep open is the default; chats keep running. | ✅ done | apps/renderer/src/shell/closeProjectConfirm.tsx | IDX-415 |
| Tab strip warm-up | Resting on a tab pre-reads that project's chats so the switch is instant. | ✅ done | apps/renderer/src/store/tabWarm.ts |  |
| Open folder from Finder or Dock | A folder dropped on the Dock icon or opened with the app becomes a project through the open rule. | ✅ done | apps/desktop/src/main/windows/open-folders.ts | IDX-390 |

## Sidebar

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Nav rows | New chat, Search and Projects at the top; Inbox (with count) and Activity (with the limit dot) are the first two foot icons, then Memory, Settings and the phone, each tooltip with its key (IDX-1537). | ✅ done | apps/renderer/src/sidebar/Sidebar.tsx | IDX-1163 |
| Needs you group | A pinned group of every chat that waits on you across projects, oldest first, with state mark and age. | ✅ done | apps/renderer/src/sidebar/NeedsYouRail.tsx | IDX-1163 |
| Same chat in two sidebar places | A waiting chat can show in Needs you and under its project; the request is to list it once. | 🟡 partial | apps/renderer/src/sidebar/waitingOnce.ts | IDX-1048 |
| Answer keys on a waiting row | Opening a waiting chat from the group focuses its card so 1, 2, 3 answer at once. | ✅ done | apps/renderer/src/app/regions.ts | IDX-1183 |
| This project section | The project in front: header with menu, pinned chats, recent chats, New chat; header folds when two or more. | ✅ done | apps/renderer/src/sidebar/ThisProject.tsx | IDX-295 |
| Project row actions | A plus (new chat) and a three-dot menu on hover; same menu on right-click. | ✅ done | apps/renderer/src/sidebar/RowActions.tsx |  |
| Project menu | New chat, open in new window, move to window, pin, rename, terminal, Open in editor, settings, more, close, archive. | ✅ done | apps/renderer/src/shell/placeMenu.ts |  |
| Project settings submenu | Colour, new chats start with, open mode, Grok start, setup command and trust per project. | ✅ done | apps/renderer/src/shell/placeMenu.ts |  |
| Project More submenu | Move to a project, Open now…, background agents, put away finished, chats started elsewhere, project archive, move in list. | ✅ done | apps/renderer/src/shell/placeMenu.ts | IDX-598 |
| Chats under a project | Pinned first, then newest-created; "See N more" pages the rest; "View all N chats" opens the browser. | ✅ done | apps/renderer/src/sidebar/ChatListTail.tsx | IDX-563 |
| Parked and snoozed folds | "N parked" and "N snoozed" rows fold chats you put away; they return on reply or Needs you. | ✅ done | apps/renderer/src/sidebar/ChatListTail.tsx | IDX-698 |
| Chats started elsewhere row | A quiet "N started elsewhere" row lists chats from CLI terminals for this folder; opens a dialog. | ✅ done | apps/renderer/src/sidebar/StartedElsewhereRow.tsx | IDX-716 |
| Chat row | Status glyph, title, optional mode badge, CLI mark and second line, age; rows never move under the pointer. | ✅ done | apps/renderer/src/sidebar/SessionRow.tsx | IDX-382 |
| Chat title cut by mode chip | Titles truncate so a mode chip can sit on the row; "Ask first" repeats on most rows. | 🟡 partial | apps/renderer/src/sidebar/SessionRow.tsx | IDX-1046 |
| Repeated Ask first chip | The default mode badge shows on nearly every chat row and adds no information. | 🟡 partial | apps/renderer/src/sidebar/SessionRow.tsx | IDX-1047 |
| CLI mark and model on rows | Which CLI and model a chat ran on is off by default in the list, always in the hover text. | 🟡 partial | packages/protocol/src/config.ts | IDX-1131 |
| Chat row menu | Rename, pin, fork, fork to another CLI, retry, rewind, stop, archive, show terminal, pop out, copy id, summarise, put away. | ✅ done | packages/protocol/src/config.ts | IDX-529 |
| Put away and snooze | One verb pair: Put away (until it replies, 1 hour, this evening, tomorrow morning, pick a time) and Bring back. | ✅ done | apps/renderer/src/store/putAway.ts | IDX-737 |
| Drag and move rows | Drag chats and projects to reorder; Move up, down, to top from the menu; Opt+Cmd+Shift arrows by key. | ✅ done | apps/renderer/src/sidebar/reorder.ts | IDX-298 |
| Open projects section | One closed line per open project in tab order, with a chevron to expand its chats in place. | ✅ done | apps/renderer/src/sidebar/OtherProjects.tsx | IDX-415 |
| Other projects shows 0 | The section label counts projects and can read 0 beside a disclosure. | 🟡 partial | apps/renderer/src/sidebar/OtherProjects.tsx | IDX-1084 |
| Running in closed projects | Chats still working in a closed project are listed as one quiet line per project; click reopens it. | ✅ done | apps/renderer/src/sidebar/OtherProjects.tsx | IDX-415 |
| Project list options | Sort Opening order or Manual, Collapse all, Expand all, show project tabs, Park chats not used for… | ✅ done | packages/protocol/src/config.ts | IDX-383 |
| Park chats not used for N days | Bulk puts away old chats after a preview with count and names; toast offers Undo. | ✅ done | apps/renderer/src/sidebar/ParkOldChats.tsx | IDX-617 |
| No project chats section | Chats that belong to no folder, newest first, shown only when there are some. | ✅ done | apps/renderer/src/sidebar/ChatsList.tsx | IDX-879 |
| Section header menu | Right-click a header: Hide this, Move section up or down, Sidebar settings… | ✅ done | apps/renderer/src/sidebar/SectionMenu.tsx | IDX-617 |
| Sidebar visibility settings | Settings lists switches for each optional section and row detail, with Reset sidebar. | ✅ done | packages/protocol/src/config.ts | IDX-617 |
| Your turn filter | Optional row counting chats waiting, AI-working and flagged; filters the list; off by default. | 🟡 partial | apps/renderer/src/sidebar/TurnFilter.tsx | IDX-502 |
| Watch section | The Watch list is gone from the sidebar; the open ticket to remove it is stale. | ✅ done | apps/renderer/src/sidebar/Sidebar.tsx | IDX-1019 |
| Stuck and Failing alerts | The observer flags a chat with no progress or repeated failures and sends one local notification. | ✅ done | apps/renderer/src/sidebar/ObserverEngine.tsx | IDX-514 |
| Supervisor flags | In-app engine turns a host flag (loop, failing, stuck, budget) into one notification; ETAs and rules enforcement are not there. | 🟡 partial | apps/renderer/src/sidebar/SupervisorEngine.tsx | IDX-506 |
| Auto-park old chats | A Labs switch moves chats idle for 7 days to the parked fold; ships Off. | 🟡 partial | packages/protocol/src/config.ts | IDX-705 |
| Frecency ordering | Habits nudge palette and quick-switch ranking toward what you open often. | ✅ done | apps/renderer/src/sidebar/FrecencyEngine.tsx | IDX-539 |
| Sidebar footer | Memory, Settings and Phone (opens Settings > Phone) buttons and, when one is ready, the update button, in one 44 px row. There is no bell (IDX-1518). | ✅ done | apps/renderer/src/sidebar/Sidebar.tsx | IDX-1176 |
| Wide sidebar rows wrap | At wide widths rows wrap onto two lines; a very long project name is a full unwrapped row. | 🟡 partial | apps/renderer/src/sidebar/ProjectRow.tsx | IDX-1077 |
| Sidebar kit tooltips | Browser hover text replaced by the app tooltip on sidebar, inbox, projects and activity. | ⏳ in PR | PR #1050 | IDX-1191 |
| Sidebar separated from the window | Sidebar drawn as its own surface against the window frame. | ⏳ in PR | PR #1015 | IDX-1191 |

## Home / Inbox / Needs you

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Inbox page | Three groups in order: Needs you, Working, Done today; columns side by side on wide windows. | ✅ done | apps/renderer/src/inbox/InboxPage.tsx | IDX-1163 |
| Answer in place | A Needs you card shows the request with Allow, Deny, Deny with a note, Answer or Open plan. | ✅ done | apps/renderer/src/inbox/NeedsRow.tsx | IDX-1163 |
| Failed chats group | Failed chats appear as red rows with a word and a shape, counted apart from waits. | ✅ done | apps/renderer/src/inbox/NeedsRow.tsx | IDX-1163 |
| Answered row lingers | After an answer the row keeps its height and says Allowed or Denied, then leaves. | ✅ done | apps/renderer/src/inbox/InboxPage.tsx | IDX-1163 |
| Working rows | One line each: live step, elapsed time, "No output 6m" when quiet, Stop on hover. | ✅ done | apps/renderer/src/inbox/WorkingRow.tsx | IDX-1179 |
| Done today rows | Two lines: what ran and when, outcome and files changed; Review action at the end. | ✅ done | apps/renderer/src/inbox/DoneRow.tsx | IDX-1179 |
| Folds under Done today | Unsaved work and My tickets (from each chat's stored ticket label: its branch or a key typed in a title; never message text; Jira is not read). | ✅ done | apps/renderer/src/inbox/InboxFolds.tsx | IDX-1163 |
| Row menu | Copy command and Copy handoff (a paragraph another CLI can read); key H copies the handoff. | ✅ done | apps/renderer/src/inbox/handoff.ts | IDX-1163 |
| Inbox keys | J K move, Return opens, 1 allow, 3 deny, H handoff. | ✅ done | packages/protocol/src/config-home.ts | IDX-1163 |
| Calm empty state | "Nothing needs you" with one next step: start a chat or add a project; first install explains the three columns. | ✅ done | apps/renderer/src/inbox/InboxPage.tsx | IDX-1179 |
| Limit line in the Inbox | One line at the Inbox's right edge, only when an account's headline limit is Low or reached: "Running low · account · week 91% · resets Thu 09:00" or "Limit reached"; opens Activity. | ✅ done | apps/renderer/src/activity/InboxLimitsLine.tsx | IDX-1165 |
| Inbox row noise | Age says "now" on every row, project name repeats, "You asked" repeats, finished chats show no outcome. | 🟡 partial | apps/renderer/src/inbox/DoneRow.tsx | IDX-1090 |
| Waiting chat hidden in recent | The recent list can hide the chat that waits; Home says no project is open while a project chat needs you. | 🟡 partial | apps/renderer/src/inbox/InboxPage.tsx | IDX-1050 |
| One list of chats that need a person | One model feeds sidebar, count, palette, Inbox and Dock; the screens still show it in several places. | 🟡 partial | apps/renderer/src/store/attention.ts | IDX-1108 |
| Error red on Home and sidebar | Error shows as red text on the Inbox and a red cross in the sidebar. | 🟡 partial | apps/renderer/src/inbox/NeedsRow.tsx | IDX-1087 |
| Dark Inbox card weight | The dark theme reuses the heavy white-style card on the Inbox. | 🟡 partial | apps/renderer/src/inbox/InboxPage.tsx | IDX-1107 |
| Next Needs you | Cmd+Shift+U jumps to the next chat that needs you and focuses its card. | ✅ done | packages/protocol/src/config.ts | IDX-636 |
| Previous Needs you and chat number keys | Adds a key for the previous waiting chat and number keys for chats. | ⏳ in PR | PR #1038 | IDX-1194 |

## Projects

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Projects page | One place to manage every project and find old work, with three tabs and an Add project button. | ✅ done | apps/renderer/src/projects/ProjectsPage.tsx | IDX-1165 |
| Projects tab table | Virtual table of every project: name, path, chats, last activity, window, state; search and sort Recent, Name, Needs you. | ✅ done | apps/renderer/src/projects/ProjectsTable.tsx | IDX-1165 |
| No project row | A row "No project · N chats" opens the chats that belong to no folder. | ✅ done | apps/renderer/src/projects/ProjectsTable.tsx | IDX-1165 |
| All chats drill-down | "All chats…" opens one project's chat list inside the page, with Back to Projects. | ✅ done | apps/renderer/src/projects/ProjectsPage.tsx | IDX-1165 |
| Row actions menu | Open in new window, All chats…, Rename, Colour, Pin, Trust…, After a restart, Archive, Remove from list…, Reveal in Finder. | ✅ done | apps/renderer/src/browse/RowMenus.tsx | IDX-1165 |
| After a restart choice | Per project: follow the setting, continue where it stopped, or don't continue. | ✅ done | packages/protocol/src/config.ts | IDX-1165 |
| Past chats tab | Every chat the CLIs saved on this Mac, newest first, searchable; Resume imports or adds the folder. | ✅ done | apps/renderer/src/projects/PastChatsTab.tsx | IDX-1165 |
| Past chats from Codex | Codex chats are read-only here; there is no Resume. | 🟡 partial | apps/renderer/src/projects/PastChatsTab.tsx | IDX-1165 |
| Archived tab | Archived projects, sandboxes and chats as sortable rows; Restore, and Delete… for projects and sandboxes only. | ✅ done | apps/renderer/src/projects/ArchivedTab.tsx | IDX-455 |
| Archive rule line | Says "Archived after N idle days" with a Change link. | ✅ done | packages/protocol/src/config.ts | IDX-1165 |
| Add project dialog | Choose a folder…, drop a folder, or add one from "Found on this Mac"; nothing is added until you choose. | ✅ done | apps/renderer/src/projects/AddProjectDialog.tsx | IDX-1165 |
| Found folders | A background scan lists folders you worked in but never added, with Add as project, Ignore, Show in Finder. | ✅ done | apps/renderer/src/projects/FoundFolders.tsx | IDX-725 |
| New sandbox | A button and Ctrl+Cmd+N start a project in a folder the app keeps for you. | ✅ done | packages/protocol/src/config.ts | IDX-109 |
| First launch empty state | "Add your first project" with folder and sandbox choices. | ✅ done | packages/protocol/src/config.ts | IDX-1178 |
| Chats page | A separate "Chats" page lists every chat of a project or no-project, searchable, with Back; duplicates the drill-down. | 🟡 partial | apps/renderer/src/browse/Browser.tsx | IDX-76 |
| Chat list filters | All / Needs you / Working filter, archived toggle, sort, open, open in window, pin, rename, archive. | ✅ done | apps/renderer/src/browse/Browser.tsx |  |
| Open now | One list per project of its Browser tabs, terminals, dev servers and chats with idle age; close many at once. | ✅ done | apps/renderer/src/openNow/OpenNowDialog.tsx | IDX-598 |
| Close many | One confirm with the count, then one toast with Undo for the batch. | ✅ done | apps/renderer/src/openNow/closeMany.tsx | IDX-598 |
| Background agents dialog | Lists the Claude CLI's own background agents for a project and can stop one. | ✅ done | apps/renderer/src/bgagents/BgAgentsDialog.tsx | IDX-236 |
| Chats started elsewhere dialog | Preview, Open here or Hide chats the CLIs saved for this folder outside the app. | ✅ done | apps/renderer/src/shell/StartedElsewhere.tsx | IDX-716 |
| Import from Yantra | Temporary picker that adds Yantra projects in place; shown only when Yantra data exists. | 🟡 partial | apps/renderer/src/yantra-import/YantraPicker.tsx | IDX-114 |
| Project trust dialog | Per-project trust choices opened from the project menu. | ✅ done | apps/renderer/src/shell/placeMenu.ts |  |
| Try it N ways | Runs one prompt in several worktree copies and compares; command appears with a project in front. | ✅ done | packages/protocol/src/config-try-n-ways.ts | IDX-597 |
| Delegate and children board | Delegate… starts a child chat on a CLI and account; a board lists children by state. | ✅ done | apps/renderer/src/orchestration/DelegateDialog.tsx | IDX-729 |

## New chat

How verified (this section only, 20 Nov 2026, against `origin/dev`): a ✅ row was checked by searching for a production render (`<Name` or an import outside `*.test.*`). A component that appears only in its own test is not wired. Other sections in this file still use the 20 Nov file list and were not re-checked one by one.

| Feature | What it does | Status | Evidence | How verified | Ticket |
|---|---|---|---|---|---|
| New chat heading | One centred line over the message box. | ✅ done | apps/renderer/src/newchat/NewChatHeading.tsx | Rendered from `app/ChatView.tsx` and `app/NewChatHero.tsx`. | IDX-1178 |
| Where row (In: project) | Choose project or none for the new chat. | 🟡 partial | apps/renderer/src/newchat/InRow.tsx; apps/renderer/src/newchat/WhereRow.tsx | Component exists, not mounted. `InRow` is imported only by its test. `WhereRow` has no imports. Nothing on screen shows "In:". | IDX-456 |
| Chat suggestions | Up to 3 recent chats on the same work appear while you type; continue in one. | ✅ done | apps/renderer/src/newchat/ChatSuggestions.tsx | Rendered from `app/ChatView.tsx` on the centred empty composer. | IDX-705 |
| Start from a Jira ticket | A box with only a ticket key offers to load that ticket. | 🟡 partial | apps/renderer/src/newchat/TicketStart.tsx (Labs: integrations.jira-pr) | Rendered from `app/ChatView.tsx`; still behind a lab switch. | IDX-726 |
| Start chat on any CLI | Every new chat can start on any CLI from the picker. | 🟡 partial | apps/renderer/src/composer/Pickers.tsx | Picker file exists; not every CLI is offered on every empty chat. | IDX-1117 |
| Offer installed coding tool in New chat | Show an installed tool as a start option. | ⬜ not started | Jira IDX-1010 | No production render found for this offer. | IDX-1010 |
| Start new chats in Bypass | Starting in Bypass shown without floating under the composer. | 🟡 partial | Jira IDX-1079 | Open ticket; no dedicated mounted row. | IDX-1079 |
| Empty chat says Ask first and now | Empty chat repeats mode text. | 🟡 partial | Jira IDX-1085, IDX-1052 | Open copy bug; not a finished feature. | IDX-1085 |

## Chats/sessions

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Rename chat | Rename a chat from the header menu, sidebar row or palette. | ✅ done | packages/protocol/src/config.ts:2349 (CHAT_ACTIONS.rename) |  |
| Pin / Unpin chat | Keep a chat at the top of the list. | ✅ done | packages/protocol/src/config.ts:2350 |  |
| Fork chat | Copy the whole chat into a new one to try another direction. | ✅ done | apps/renderer/src/chat/chatActions.ts; packages/protocol/src/config.ts:2352 |  |
| Fork to another CLI (hand-off) | Pick another CLI and model; a new draft opens with a hand-off pack of record lines and last turns. | 🟡 partial | apps/renderer/src/chat/ForkToCli.tsx (behind Labs: Chat memory record) | IDX-460 |
| Fork links in Details | Shows the chat this one was forked from and chats forked from it, one click each way. | ✅ done | apps/renderer/src/details/MemoryView.tsx | IDX-460 |
| Retry last answer | Send the last prompt again as a new turn, from the chat menu or under an answer. | ✅ done | apps/renderer/src/chat/AnswerActions.tsx; packages/protocol/src/config.ts:2355 |  |
| Rewind… (panel) | Pick an earlier prompt; restore code, conversation, or both into a new chat. | ✅ done | apps/renderer/src/rewind/RewindPanel.tsx |  |
| Rewind via /rewind and Esc Esc | Slash command and double Esc open the rewind panel. | ✅ done | apps/renderer/src/composer/ComposerMenu.tsx; apps/renderer/src/rewind/RewindPanel.tsx | IDX-227 |
| Restore files from snapshot | Put files back to how they were before a prompt; names files changed later and skips them. | ✅ done | apps/renderer/src/rewind/SnapshotRestore.tsx |  |
| Rewind arrow beside a prompt | Hover arrow on a sent prompt that rewinds to that point. | ✅ done | apps/renderer/src/chat/TranscriptRow.tsx; packages/protocol/src/config.ts:9435 | IDX-230 |
| Edit and resend a prompt | Edit a sent prompt inside its bubble; Enter resends, Esc cancels. | ✅ done | apps/renderer/src/chat/EditPrompt.tsx |  |
| Copy answer / transcript / Markdown | Copy last answer, whole transcript, or session as Markdown from the header menu. | ✅ done | apps/renderer/src/chat/copySession.ts |  |
| Copy chat ID / resume command | Copy the chat id or the terminal command that resumes it. | ✅ done | packages/protocol/src/config.ts:2376 |  |
| Message copy / Save as lesson | Row under an answer: Copy, Retry, More menu with Save as lesson and Fork. | ✅ done | apps/renderer/src/chat/AnswerActions.tsx | IDX-1161 |
| Find in transcript | Cmd+F bar; Enter next, Shift+Enter previous, Esc closes; highlights matches without redrawing. | ✅ done | apps/renderer/src/chat/FindBar.tsx |  |
| Jump to prompt rail | One tick per prompt you sent along the thread edge; click jumps there. | ✅ done | apps/renderer/src/chat/PromptRail.tsx | IDX-802 |
| Back / Forward chat history | Small buttons at the header start that move through chats you viewed. | ✅ done | apps/renderer/src/chat/HistoryButtons.tsx | IDX-697 |
| Detail level | Choose Summary / Normal / Everything, plus Expand all and Collapse all, for tool steps. | ✅ done | apps/renderer/src/chat/DetailLevelMenu.tsx | IDX-247 |
| Chat width menu | Choose how wide the chat column is; remembered per project or window. | ✅ done | apps/renderer/src/chat/ChatWidthMenu.tsx | IDX-231 |
| Put away / Bring back | One verb pair to hide a chat until it replies or a time; replaces park, snooze, come back. | ✅ done | packages/protocol/src/config.ts:2387; apps/renderer/src/chat/SnoozePicker.tsx | IDX-737 |
| Snooze picker (pick a time) | Dialog to choose a future time for snoozing a chat. | ✅ done | apps/renderer/src/chat/SnoozePicker.tsx | IDX-698 |
| Snooze with date and time picker | Pick the snooze time in the kit date picker. | ⏳ in PR | PR #1062 | IDX-1194 |
| Done with this (park) / Mark as handled / Come back to this | Older lifecycle rows kept in the menu; flag a chat to return to with an optional reminder. | 🟡 partial | packages/protocol/src/config.ts:2378-2385 (superseded by Put away) | IDX-502 |
| Summarise this chat | One chat on demand gets a written summary. | ✅ done | packages/protocol/src/config.ts:2390 | IDX-1132 |
| Archive | Hide a chat from the sidebar; Undo toast brings it back. | ✅ done | packages/protocol/src/config.ts:2358 |  |
| Open in new column / Pop out / Dock back / Go to its window | Move a chat into its own column or window and back. | ✅ done | packages/protocol/src/config.ts:2362-2367 | IDX-217 |
| Show terminal / Show chat | Switch the same chat between the chat view and the real CLI terminal tab. | 🟡 partial | apps/renderer/src/chat/ChatTerminal.tsx; apps/renderer/src/chat/OpenInTerminalConfirm.tsx | IDX-63 |
| Open in terminal heads-up | One-time note that only one writer at a time can drive the chat. | ✅ done | apps/renderer/src/chat/OpenInTerminalConfirm.tsx | IDX-63 |
| Terminal chat restart note | Quiet line above a cut-off terminal chat with Continue and Dismiss. | ✅ done | apps/renderer/src/chat/ChatTerminal.tsx | IDX-422 |
| Interrupted by restart row | Calm row marking a turn cut off by an app restart. | ✅ done | apps/renderer/src/chat/RestartedRow.tsx | IDX-422 |
| Stopped by you row | Quiet row replacing the CLI's raw interrupt text after Stop. | ✅ done | apps/renderer/src/chat/StoppedRow.tsx | IDX-221 |
| Stop chat (with confirm) | Stop a running chat; inline "Stop this agent?" question under the control. | ✅ done | apps/renderer/src/ui/StopConfirm.tsx; apps/renderer/src/chat/stopChat.tsx | IDX-632 |
| Stopped-with-error card | Plain reason the chat stopped, using the CLI's own words, with an action. | 🟡 partial | apps/renderer/src/chat/StopErrorCard.tsx | IDX-926 |
| Retry a failed chat in the thread | A failed chat shows a retry button right in the thread. | ⬜ not started | Jira IDX-1092 | IDX-1092 |
| Chat identity everywhere | Show which CLI and model each chat used wherever chats appear. | ⬜ not started | Jira IDX-1131 | IDX-1131 |
| CLI toggle for every CLI chat | View and continue the same chat in the real terminal CLI, like Claude chat. | ⬜ not started | Jira IDX-1130 | IDX-1130 |
| Answer a delegated chat's approval from the main chat | Approve a child chat's request without opening it. | ⬜ not started | Jira IDX-918 | IDX-918 |
| Hand a chat to the phone | Send a chat to the paired phone from its menu. | ⬜ not started | Jira IDX-936 | IDX-936 |
| Chat links in transcript | Web links open in the Browser panel, file paths open in Files, with link chips. | ✅ done | apps/renderer/src/chat/ChatLinks.tsx; apps/renderer/src/chat/LinkChips.tsx | IDX-151 |
| Links and paths open inside the app | In answers and in your own messages, a web address and a path that exists are links (a path in backticks takes the link colour). A click opens inside: pages and local .html in the built-in browser, other files beside the chat, a folder of the project in the Files tab. ⌘-click, the hover button and the menu open outside. The default for web links is the built-in browser; a choice made in Settings is kept. | ✅ done | apps/renderer/src/chat/ChatLinks.tsx; apps/renderer/src/chat/LinkedText.tsx; apps/renderer/src/links/LinkParts.tsx; apps/renderer/src/theme/prefs.ts | IDX-1331 |
| Browser page follows its pane | The built-in browser's page stays exactly on its pane when the pane moves without changing size (a column beside it opens, a slide ends, the window's zoom lands), and a window too narrow for the chat, Details and a pane puts the panel away once instead of blanking the app. | ✅ done | apps/renderer/src/panel/NativeViewHost.tsx; apps/renderer/src/shell/AppShell.tsx; scripts/live/browser-fit-check.mjs | IDX-1331 |
| Jira ticket and PR chips by the chat name | Chip for the ticket a chat started from and its PR with check state. | 🟡 partial | apps/renderer/src/chat/LinkChips.tsx (Labs: integrations.jira-pr) | IDX-726 |
| Chat recap card | Where this chat stands: your first and last asks, reply lines, counts, ticket and PR. | ✅ done | apps/renderer/src/chat/RecapCard.tsx | IDX-705 |
| Turn summary card | Written summary row per turn. | ✅ done | apps/renderer/src/chat/TurnSummaryCard.tsx | IDX-737 |
| Turn-end card with changed files | List of files changed this turn with counts, open in panel, undo and ship row. | ✅ done | apps/renderer/src/chat/TurnEndCard.tsx | IDX-1166 |
| Turn footer (model, tokens, time) | One-line footer of a finished reply showing model, tokens and time. | 🟡 partial | apps/renderer/src/chat/TurnFooter.tsx (hidden by default) | IDX-187 |
| Cache warm chip | Shows "cache warm ~12m" or "cache cold" after a Claude turn. | ✅ done | apps/renderer/src/chat/CacheWarmChip.tsx | IDX-626 |
| Long reply fold | Long answers show in full; only very large ones fold. | ✅ done | apps/renderer/src/chat/LongReplyFoldView.tsx | IDX-940 |
| Markdown, code blocks, Mermaid diagrams | Rendered answers with highlighted code and diagrams drawn from mermaid fences. | ✅ done | apps/renderer/src/chat/CodeBlock.tsx; apps/renderer/src/chat/MermaidBlock.tsx | IDX-801 |
| Run / Paste on shell code blocks | Buttons on an answer's shell block to run it or paste it into a terminal. | ✅ done | apps/renderer/src/chat/RunShell.tsx | IDX-541 |
| Run last shell command | Menu and shortcut to run the last shell block of an answer. | ✅ done | packages/protocol/src/config.ts:2370 | IDX-541 |
| Shell run row | Live row for a command run from the chat: running time, exit code, output tail. | ✅ done | apps/renderer/src/chat/ShellRunRow.tsx |  |
| Sent files and pictures from the agent | Files the agent sent show as thumbnails or file cards that open in Details. | ✅ done | apps/renderer/src/chat/SentFiles.tsx | IDX-380 |
| Picture chips in your message | Attached images show as small chips that open a preview. | ✅ done | apps/renderer/src/chat/BubbleAttachments.tsx |  |
| Correction chip (Queued / Seen / Applied) | Delivery state beside a message sent to a running agent. | ✅ done | apps/renderer/src/chat/CorrectionChip.tsx | IDX-507 |
| Outgoing copy with Retry | Messages on their way show in the thread; one Retry sends unsent ones in order. | ✅ done | apps/renderer/src/chat/OutgoingRows.tsx | IDX-663 |
| Tool notes sent while idle are shown | Notes sent to an idle chat are no longer dropped silently. | ⬜ not started | Jira IDX-950 | IDX-950 |
| Away choice row (Change) | After the app answered a question or plan for you, shows what it chose and Change. | ✅ done | apps/renderer/src/chat/AwayChoiceRow.tsx | IDX-742 |
| Reply card (Go ahead / Not now) | Two buttons for a chat waiting on a plain-words reply. | ✅ done | apps/renderer/src/chat/ReplyCard.tsx | IDX-1183 |
| Short chats start at the top | Short threads sit at the top instead of the bottom. | ⬜ not started | Jira IDX-1140 | IDX-1140 |
| Chat races fixed (copy, status, shell output) | Fixes for copy, status and shell output glitches in chat. | ⏳ in PR | PR #1056 | IDX-1196 |

## Chat header & status

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Session header bar | Slim row with title, back/forward, mode chip, meter, links and the ⋯ menu. | ✅ done | apps/renderer/src/chat/SessionHeader.tsx |  |
| Chat menu (header ⋯, sidebar, right-click) | One list across surfaces: top rows, Copy, More, Stop, Rewind, Archive. | ✅ done | apps/renderer/src/chat/chatMenu.ts | IDX-632 |
| Status pill | Header pill shows only Needs you, Failed or Limit. | ✅ done | apps/renderer/src/chat/ChatStatusPill.tsx | IDX-1183 |
| Mode chip in header | Shows Auto or Bypass only; quiet modes stay in the message box. | ✅ done | apps/renderer/src/chat/ModeChip.tsx | IDX-1171 |
| Usage meter in header | Plan windows named "This week", "5-hour window" and "Fable this week", each as "N% left" from the one `limit-view` function (`limitWindowName`), plus context, in one still line; click opens usage panel. | ✅ done | apps/renderer/src/chat/ChatHeaderMeter.tsx | IDX-798 |
| Cost bar | Per-chat and per-day cost and turn counts from the usage ledger. | 🟡 partial | apps/renderer/src/chat/CostBar.tsx (Labs: Cost bar) | IDX-626 |
| Turn tag / come-back flag | Tag on a turn saying whose turn it is, with reminder. | ✅ done | apps/renderer/src/chat/TurnTag.tsx | IDX-502 |
| Label chips | Facts about the chat as chips beside the name. | ✅ done | apps/renderer/src/chat/LabelChips.tsx |  |
| Display size (text scale) | Per-window or global size choice, Auto from width. | ✅ done | apps/renderer/src/display/useDisplaySize.ts |  |
| Header controls below click target | Chat header and terminal button under 24 px. | 🟡 partial | Jira IDX-1150 | IDX-1150 |
| Header and sidebar name agree | One name for a chat in both places. | ⬜ not started | Jira IDX-1058 | IDX-1058 |
| Worked time out of waiting header | Remove worked time from a waiting chat header. | ⬜ not started | Jira IDX-1060 | IDX-1060 |
| Chat and CLI shown twice | Header control and composer choice overlap. | 🟡 partial | Jira IDX-1061 | IDX-1061 |
| Toasts with hold-on-hover | Toasts pause while hovered or focused; Undo actions. | ✅ done | apps/renderer/src/ui/Toast.tsx |  |
| Kit tooltip | Tooltip shows on keyboard focus but not after a mouse click. | ✅ done | apps/renderer/src/ui/Tooltip.tsx | IDX-204 |
| Dropdown menus and pickers | Menu with submenus, search, checks, one-line rows and descriptions as tooltips. | ✅ done | apps/renderer/src/ui/DropdownMenu.tsx; apps/renderer/src/ui/menuModel.ts |  |
| Listbox, Select, Segmented, Switch, Tabs | Kit controls for pickers and settings. | ✅ done | apps/renderer/src/ui/Listbox.tsx; apps/renderer/src/ui/Segmented.tsx |  |
| Tab overflow menu | Many tabs show the first N and a "N more" menu. | ✅ done | apps/renderer/src/ui/TabOverflow.tsx | IDX-76 |
| Date range calendar | Two-month range picker with typed dates. | 🟡 partial | apps/renderer/src/ui/DateRange.tsx | IDX-1194 |
| Kit date and time picker | Single date and time picker in the kit. | ⏳ in PR | PR #1044 | IDX-1194 |
| Notice banner | In-flow note with info, warning, error and action tones. | ✅ done | apps/renderer/src/ui/Notice.tsx | IDX-1164 |
| Inline rename field | One-line field, Enter saves, Esc cancels. | ✅ done | apps/renderer/src/ui/InlineEdit.tsx |  |
| Quiet chat frame toward Claude desktop | Frame, settings, menus and toasts matched to the measured desktop look. | ⏳ in PR | PR #1063, PR #1065 | IDX-1191 |

## Composer

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Send / Stop round button | One round slot that crossfades between Send and Stop. | ✅ done | apps/renderer/src/composer/Composer.tsx | IDX-1177 |
| Send now | Send a queued message at once; running step moves to background (Claude). | ✅ done | apps/renderer/src/composer/Composer.tsx; apps/renderer/src/chat/TranscriptRow.tsx | IDX-689 |
| Redirect | Stop the turn including the running tool and send this message. | ✅ done | packages/protocol/src/config.ts:971 (SENDING.names.redirect) |  |
| Queue messages while running | Messages typed mid-turn wait as Queued; reorder by buttons, keys or drag. | 🟡 partial | apps/renderer/src/composer/stopState.ts; apps/renderer/src/chat/queueOrder.ts | IDX-340 |
| Queued follow-up visible above composer | Show the queued message above the message box. | ⬜ not started | Jira IDX-1095 | IDX-1095 |
| Send choice when an approval waits | Typed while an approval waits: choose how to send; skip card dismisses it. | 🟡 partial | apps/renderer/src/composer/SendChoice.tsx | IDX-1105 |
| Instant "status?" answer | A queued "status?" gets an instant local live-status card. | ✅ done | packages/protocol/src/config.ts:971 (SENDING.statusCard) | IDX-689 |
| / slash command menu | Lists the chat's real CLI commands and skills; /rewind added by the app. | ✅ done | apps/renderer/src/composer/ComposerMenu.tsx | IDX-227 |
| @ file mentions | Type @ to rank and insert project paths by fuzzy match. | ✅ done | apps/renderer/src/composer/ComposerMenu.tsx |  |
| Attachments (files, folders, pictures, paste) | Chips with size and type; retry re-reads a file; paste and drop supported. | ✅ done | apps/renderer/src/composer/AttachmentStrip.tsx; apps/renderer/src/composer/attachments.ts | IDX-346 |
| Smart paste | Plain-text paste is turned into the right shape (long text, code, paths). | ✅ done | apps/renderer/src/composer/paste.ts |  |
| Shell mode with ! | Start a line with ! to run it as a command; asks once on first use. | ✅ done | apps/renderer/src/composer/shellMode.ts; apps/renderer/src/composer/ShellFirstUse.tsx | IDX-357 |
| Stash draft (Ctrl+S) | Put the draft aside and clear the box; restore later. | ✅ done | apps/renderer/src/composer/stash.ts; apps/renderer/src/composer/DraftNotes.tsx | IDX-358 |
| Vim mode | Optional modal editing in the message box. | ✅ done | apps/renderer/src/composer/vim.ts; apps/renderer/src/composer/vimSettings.ts | IDX-359 |
| History search (Ctrl+R) | Search earlier prompts in a list above the box. | ✅ done | apps/renderer/src/composer/HistorySearchList.tsx | IDX-352 |
| Up / Down prompt history | Walk earlier prompts with arrow keys. | ✅ done | apps/renderer/src/composer/historySearch.ts | IDX-352 |
| Drafts kept per chat | Unsent text is kept per chat and per new-chat draft. | ✅ done | apps/renderer/src/composer/DraftNotes.tsx |  |
| Drafts kept in native chat polish | Polish drafts kept, edits inline, helper and rewind cards. | ⬜ not started | Jira IDX-903 | IDX-903 |
| Resizable message box | Drag the top edge to set max height; grows with text. | ✅ done | apps/renderer/src/composer/ComposerResize.tsx |  |
| Next-step chips | CLI-predicted next messages above the box; click puts the text in. | 🟡 partial | apps/renderer/src/composer/NextStepChips.tsx (Labs: Next-step chips) | IDX-401 |
| Context ring | Small ring beside Send showing how full the context window is; fills with what is used, amber from 80% and red from 95% (the by-kind hues stay out of that band, `CONTEXT_HUES`); says "updating" after a compaction until the CLI reports a new reading (IDX-1510). | ✅ done | apps/renderer/src/composer/ContextRing.tsx |  |
| Model picker | One flat searchable list with sort, refresh status and Add custom model. | 🟡 partial | apps/renderer/src/composer/Pickers.tsx | IDX-1125 |
| Custom model dialog | Add or remove your own model ids with a billing line. | ✅ done | apps/renderer/src/composer/CustomModelDialog.tsx | IDX-97 |
| Billed-model confirm | Once-per-project question before a Cursor model that bills per token. | ✅ done | apps/renderer/src/composer/BilledModelConfirm.tsx | IDX-472 |
| Effort, fast mode, output style | Controls that show only where the model supports them. | ✅ done | apps/renderer/src/composer/ChatOptionsPickers.tsx |  |
| Permission mode picker | Ask first, Accept edits, Auto, Bypass (and Plan) for this chat. | ✅ done | apps/renderer/src/composer/Pickers.tsx |  |
| Shift+Tab cycle modes | Cycle permission modes with one key, skipping ones the CLI lacks. | ✅ done | apps/renderer/src/composer/modeCycle.ts | IDX-351 |
| Bypass confirm | Confirmation before switching a chat into Bypass. | ✅ done | apps/renderer/src/composer/BypassConfirm.tsx |  |
| CLI / account picker | Switch CLI and account; shows not-installed and not-set-up groups and project default. | 🟡 partial | apps/renderer/src/composer/Pickers.tsx | IDX-1078 |
| CLI switch note | One line saying what a CLI switch changed before a chat starts. | ✅ done | apps/renderer/src/composer/SwitchNote.tsx | IDX-471 |
| Chat settings chip | One chip holding CLI, model, effort, mode, fast mode and more. | ✅ done | apps/renderer/src/composer/ChatSettings.tsx | IDX-504 |
| Remember last-used settings per CLI | Apply last model, mode, effort and account to new chats of that CLI; reset per CLI. | 🟡 partial | apps/renderer/src/composer/cliMemory.ts | IDX-1126 |
| Dimmed capability chip | Greys a control the CLI cannot do, with the reason on hover. | ✅ done | apps/renderer/src/composer/DimmedChip.tsx |  |
| Toolbar shrink order | Chips shrink in a fixed order when the bar runs out of room. | ✅ done | apps/renderer/src/composer/toolbarFit.ts |  |
| Composer slab and empty-thread grouping | Quieter message box slab and empty-thread layout. | ⏳ in PR | PR #1064 | IDX-1191 |
| Context review card | Card above Send when a compaction summary or fork pack is about to be used; never blocks. | ✅ done | apps/renderer/src/chat/ContextReviewCard.tsx | IDX-757 |
| Header in "Bypass is a chat title" | Bypass shows as a state not a title. | ⬜ not started | Jira IDX-1093 | IDX-1093 |

## Tool/step display

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Tool step cards | One card per tool call with title, summary, status, elapsed time and output. | ✅ done | apps/renderer/src/chat/ToolStep.tsx; apps/renderer/src/chat/toolSteps.ts | IDX-62 |
| Step kinds: Bash, Read/Edit/Write, Grep/Glob, WebFetch/WebSearch | Each tool type has its own title and summary form. | ✅ done | apps/renderer/src/chat/toolSteps.ts:61-86 |  |
| Agent / Task step | A sub-agent call shows as one calm chip with name, status, steps, time and result. | ✅ done | apps/renderer/src/details/AgentChip.tsx | IDX-258 |
| Task and to-do lists | TodoWrite and TaskCreate/Update rows show items and progress. | ✅ done | apps/renderer/src/chat/toolSteps.ts |  |
| Skill and ToolSearch steps | Skill and tool-search calls get plain titles. | ✅ done | apps/renderer/src/chat/toolSteps.ts:85-86 |  |
| Past-chat tool lines | Steps that search past chats are named in words. | ✅ done | apps/renderer/src/chat/toolSteps.ts |  |
| Diffs in chat | Edit steps show a small diff with counts and open-in-panel. | ✅ done | apps/renderer/src/chat/ToolStep.tsx; apps/renderer/src/panel/DiffLines.tsx |  |
| Command steps | Approval command split into steps at ; && /  /  / with Show all and Copy. | ✅ done | apps/renderer/src/chat/CommandSteps.tsx | IDX-660 |
| Work fold and thinking rows | A turn's steps fold into a work row with thinking text. | ✅ done | apps/renderer/src/chat/WorkRow.tsx |  |
| Hook-blocked step | A step a user hook refused shows calm "Blocked", not failure. | ✅ done | apps/renderer/src/chat/hookBlock.ts | IDX-313 |
| Live status line | One line at the thread bottom while something is going on. | ✅ done | apps/renderer/src/chat/LiveStatusLine.tsx | IDX-347 |
| Working chat shows text still arriving | Show that streamed text is still coming in. | ⬜ not started | Jira IDX-1094 | IDX-1094 |
| Follow the live step | Auto-open and follow the running tool, with a pause on scroll. | ✅ done | apps/renderer/src/chat/follow.ts |  |
| Details panel: tool output | Full output with search, Wrap, Errors only, Copy and Save a copy. | ✅ done | apps/renderer/src/details/ItemViews.tsx | IDX-261 |
| Details panel: file preview | Markdown, image, SVG, PDF, HTML, CSV, JSON, notebook, text and code, with Source and Changes. | ✅ done | apps/renderer/src/details/FileView.tsx | IDX-263 |
| Details panel: Timeline | Event list in words (tool failed, approval asked, waited for you). | ✅ done | apps/renderer/src/details/TimelineView.tsx |  |
| Details stays put on a New chat draft | Changing the project on a New chat draft never opens, closes or flickers Details; switching between real chats works as before. | ✅ done | apps/renderer/src/panel/RightPanel.tsx | IDX-1544 |
| Details panel: Layers and Memory | Shows what fills context, layers for the project and chat memory. | ✅ done | apps/renderer/src/details/LayersView.tsx; apps/renderer/src/details/MemoryView.tsx | IDX-757 |
| Details panel: what the CLI loaded | Lists commands, skills and more the CLI loaded; Edit in terminal for Claude. | ✅ done | apps/renderer/src/details/CliLoadedView.tsx |  |
| Context map | Rows of what fills the context window, with tokens and share. | ✅ done | apps/renderer/src/chat/ContextMapView.tsx | IDX-537 |
| Since last turn section | What changed in context since the last turn. | ✅ done | apps/renderer/src/chat/ContextChangesSection.tsx | IDX-757 |
| Workflow run rows | The chat's workflow runs, newest first, one row per task. | 🟡 partial | apps/renderer/src/chat/WorkflowRows.tsx (Labs: Workflow rows) | IDX-237 |
| Elicitation card | An MCP server asks for input; form or URL, Submit / Decline / Cancel. | ✅ done | apps/renderer/src/chat/ElicitationCard.tsx | IDX-234 |
| Plan card (ExitPlanMode) | Plan shown as a card the person approves; same header, scrolling middle and footer as a question. | ✅ done | apps/renderer/src/chat/PermissionCard.tsx | IDX-64 |
| Questions card (AskUserQuestion) | Header, a middle that scrolls, and a footer with Skip and Submit always in view; the card never takes more than the larger of 55% of the thread and 300 px, and the thread scrolls so the end of the agent's text stays above it; an option's preview shows in a read-only box for the option you point at or focus. | ✅ done | apps/renderer/src/chat/PermissionCard.tsx | IDX-1543 |
| Scheduled work rows | Jobs a CLI waits to run (/loop, cron, wakeups) with next fire and Cancel. | 🟡 partial | apps/renderer/src/chat/ScheduledWork.tsx (Labs: Scheduled work) | IDX-235 |

## Approvals

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Approval card (Allow / Always allow / Deny) | One card for a tool request in the chat, one row form in Inbox. | ✅ done | apps/renderer/src/approval/ApprovalCard.tsx | IDX-1163 |
| Decision record row | Every question, plan, form and approval leaves one quiet row in the chat (answered, skipped, approved, kept planning, Allowed, Denied); the fold shows what was asked, every option with your choice marked, and who answered and when ("You, on this Mac · 14:52"); stored, so it survives a reload. | ✅ done | apps/renderer/src/chat/DecisionRow.tsx | IDX-1546 |
| Keys 1 / 2 / 3 | Allow once, Always allow, Deny by number key. | ✅ done | packages/protocol/src/config.ts:7813-7815 |  |
| Deny with a note | Deny and tell the agent why. | ✅ done | apps/renderer/src/chat/PermissionCard.tsx | IDX-64 |
| Approve and switch mode | Approve a plan and switch to Auto, Accept edits or Ask first. | ✅ done | packages/protocol/src/config.ts:2090-2092 |  |
| Hold to allow (serious requests) | Press and hold the red Allow; early release sends nothing. | ✅ done | apps/renderer/src/chat/HoldAllow.tsx |  |
| Risk chip and risk words | Request rated Low/High with a plain word, not colour alone. | ✅ done | apps/renderer/src/approval/riskWord.ts; apps/renderer/src/chat/risk.ts | IDX-1196 |
| Allow all safe | One button with a confirm listing requests, then one undo line. | ✅ done | apps/renderer/src/approval/AllowAllSafeButton.tsx |  |
| Undo a pressed Allow | Toast keeps Undo reachable after the card is gone. | ✅ done | apps/renderer/src/approval/PendingAllowWatch.tsx | IDX-1183 |
| Next waiting row | After answering, a row "Next: <chat>" for another chat that waits. | ✅ done | apps/renderer/src/approval/NextWaitingRow.tsx | IDX-1163 |
| High-risk arrival notice | Quiet notice when a high-risk request arrives while you type. | ✅ done | apps/renderer/src/approval/HighRiskArrivals.tsx | IDX-1183 |
| Bypass offer row | After allowing the same kind 3 times: "Stop asking for X in project?" | ✅ done | apps/renderer/src/chat/BypassOfferRow.tsx | IDX-739 |
| Approval row after Bypass allowed | One line saying who allowed, risk, why and the asked command. | ✅ done | apps/renderer/src/chat/ApprovalRow.tsx |  |
| Hold / auto-judge rules disclosure | Shows the chat's working rules handed to the CLI, read-only. | ✅ done | apps/renderer/src/chat/RulesDisclosure.tsx | IDX-632 |
| Terminal attention strip | In a terminal chat, shows what it asks of you (approve, answer, error). | ✅ done | apps/renderer/src/chat/TerminalAttention.tsx | IDX-416 |
| Polish approval card and Inbox | Dark card, title as warning essay, duplicate Deny, "session stopped" wording. | 🟡 partial | Jira IDX-1179, IDX-1098, IDX-1057, IDX-1056, IDX-1055 | IDX-1179 |
| Safe and quiet approvals | Fewer interruptions with safe ones handled quietly. | ⬜ not started | Jira IDX-856 | IDX-856 |
| Ship confirmations in the approval frame | Commit, push and PR confirms reuse the approval card frame. | ✅ done | apps/renderer/src/approval/CardFrame.tsx; apps/renderer/src/ship/ShipConfirm.tsx | IDX-1166 |

## Sub-agents & background work

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Sub-agent board | Per chat block of sub-agents and jobs with state, name, CLI mark and time. | ✅ done | apps/renderer/src/subagents/SubagentBoard.tsx | IDX-704 |
| Sub-agent tree under sidebar row | Quiet fold of a chat's children under its row. | ✅ done | apps/renderer/src/subagents/SubagentTree.tsx | IDX-704 |
| Sub-agent line | State glyph, name, role, state word, elapsed time and last line. | ✅ done | apps/renderer/src/subagents/SubagentLine.tsx | IDX-704 |
| Background jobs dialog | Read-only list of sub-agents and jobs of chats in this window, refreshed each minute. | ✅ done | apps/renderer/src/bgagents/BgAgentsDialog.tsx |  |
| Background work rows | Running shell job with its output tail polled while on screen. Under a reply one Background work block holds everything behind the chat, with one count shared by the sidebar row and Details (IDX-1517). | ✅ done | apps/renderer/src/chat/BackgroundWork.tsx | IDX-399 |
| Finished agents row | Idle or finished sub-agents in one quiet row; Open shows the chips. | ✅ done | apps/renderer/src/chat/FinishedAgents.tsx | IDX-802 |
| Stop a sub-agent | Stop sits beside its chip; asks first. | ✅ done | apps/renderer/src/details/AgentChip.tsx | IDX-258 |
| Child result row | A finished child chat leaves a summary card with files changed and Open child. | ✅ done | apps/renderer/src/chat/ChildResultRow.tsx | IDX-729 |
| Agent activity states | Working, done, failed, stopped, Blocked, Ended per task. | ✅ done | apps/renderer/src/chat/AgentActivity.tsx | IDX-62 |
| One list for chats that need a person | A single list of chats waiting on you. | ⬜ not started | Jira IDX-1108 | IDX-1108 |
| Own working copy per delegated chat | Each delegated chat gets its own copy and merges back safely. | ⬜ not started | Jira IDX-896 | IDX-896 |
| Orchestrate other CLIs as background workers | Run Grok, Gemini or Cursor as workers to save Claude quota. | ⬜ not started | Jira IDX-748 | IDX-748 |

## Review/Changes

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Changes view | Turn, chat and branch scopes with a file list and diff. | ✅ done | apps/renderer/src/review/ChangesView.tsx | IDX-1166 |
| File list | 28 px virtual list with arrow keys; click scrolls the diff to the file. | ✅ done | apps/renderer/src/review/FileList.tsx | IDX-1166 |
| Diff body with line comments | Click + in the gutter or drag a range to comment on lines. | ✅ done | apps/renderer/src/review/DiffBody.tsx; apps/renderer/src/review/CommentBox.tsx | IDX-1166 |
| Send comments to the agent | Pending line comments are sent as one message; the bubble reads "Review comments (3)". | ✅ done | apps/renderer/src/review/PendingComments.tsx; apps/renderer/src/review/ReviewBubbles.tsx | IDX-1166 |
| Revert per file | Revert a file from its header in the diff. | ✅ done | apps/renderer/src/review/DiffBody.tsx | IDX-1166 |
| Per-hunk accept and revert | Accept or revert single hunks. | 🟡 partial | apps/renderer/src/review/HunkHeader.tsx | IDX-1166 |
| Review a chat's changes line by line | Line comments sent back to the agent as a first-class flow. | ⬜ not started | Jira IDX-919 | IDX-919 |
| Review pictures show the real window | Review screenshots must show the real app window. | ⬜ not started | Jira IDX-1109 | IDX-1109 |
| Undo this turn | Put files back for a turn; per-file Put back / Leave as it is. | ✅ done | apps/renderer/src/ship/UndoTurn.tsx | IDX-1166 |
| Ship bar | Branch, ahead count, PR chip and one action: Commit, Push and open PR, Open PR, Send failure to agent. | ✅ done | apps/renderer/src/ship/ShipBar.tsx | IDX-1166 |
| Commit… sheet | Pick files, write a message, secret findings flagged, confirm before commit. | ✅ done | apps/renderer/src/ship/CommitSheet.tsx | IDX-1166 |
| Open pull request… sheet | Push and open a PR with confirmations by risk level. | ✅ done | apps/renderer/src/ship/ShipSheet.tsx | IDX-1166 |
| Commit / PR in chat menu | Commit… and Open pull request… rows that open the sheets. | ✅ done | apps/renderer/src/ship/shipMenu.ts | IDX-1166 |
| PR chip and check list | PR number with check glyph; Checks list shows failing first with Open. | ✅ done | apps/renderer/src/ship/PrChip.tsx; apps/renderer/src/ship/ChecksList.tsx | IDX-1166 |
| Send failed checks to the agent | Button that sends PR check failures back as a fix request. | ✅ done | apps/renderer/src/ship/FixRequest.tsx | IDX-1166 |
| PR mark on sidebar row | "#12" and check glyph beside the age. | ✅ done | apps/renderer/src/ship/PrMeta.tsx | IDX-1166 |
| Compare dialog | Side-by-side lanes of what each chat or run did, with "Not reported" instead of 0. | ✅ done | apps/renderer/src/compare/CompareDialog.tsx |  |
| Lessons: save and apply | Save a lesson from an answer with evidence from the chat. | 🟡 partial | apps/renderer/src/lessons/Lessons.tsx (Labs: Lessons) | IDX-522 |
| Lessons: evidence picker | Pick a message, file or command as evidence for a lesson. | 🟡 partial | apps/renderer/src/lessons/EvidencePicker.tsx (Labs: Lessons) | IDX-522 |
| Lessons: conflict compare | New lesson shown beside opposite saved ones; replace marks old Superseded. | 🟡 partial | apps/renderer/src/lessons/ConflictCompare.tsx (Labs: Lessons) | IDX-522 |

## Files

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Files tab | A tree of the project folder in the right panel; folders chunked with "Show N more", slow folders say so. | ✅ done | apps/renderer/src/panel/FileTree.tsx | IDX-65 |
| Open a file one way everywhere | Chat links, changed-file rows, terminal paths and the tree all open a file through one rule. | ✅ done | apps/renderer/src/files/openFile.ts | IDX-365 |
| File right-click menu | The same rows on any file element: open, open in editor, reveal, copy path. | ✅ done | apps/renderer/src/files/useFileMenu.tsx | IDX-365 |
| Where things open | Each kind opens in its home tab or the tab the person pinned. | ✅ done | apps/renderer/src/files/openPlace.ts | IDX-523 |
| Files panel and project folder are two browsers | The panel tree and the folder in Projects feel like two separate file browsers. | 🟡 partial | apps/renderer/src/panel/FilesView.tsx | IDX-1102 |
| Files refetch storm | Files refetches too often in some cases; a bug round is open. | 🟡 partial | apps/renderer/src/panel/filesRefresh.ts | IDX-1000 |

## Browser panel

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Browser tab per project | A testing browser inside the panel: tabs always on top like Chrome (no side list), with favicons, start page, history, address bar, zoom, find in page. | ✅ done | apps/renderer/src/panel/BrowserView.tsx | IDX-65 |
| Start page | A new tab lists running dev servers (with the chat that started each, Stop) and recent URLs. | ✅ done | apps/renderer/src/panel/BrowserViewStart.tsx | IDX-735 |
| Panel opens blank | The Browser tab can open with nothing useful on screen. | 🟡 partial | apps/renderer/src/panel/BrowserViewStart.tsx | IDX-1103 |
| Address bar | Cmd+L; URLs, hosts, localhost and paths navigate, anything else is searched; blocked schemes refused. | ✅ done | apps/renderer/src/panel/BrowserView.tsx | IDX-87 |
| Device toolbar | Preset, width by height, rotate, DPR and touch in one slim row; Cmd+Shift+M. | ✅ done | apps/renderer/src/panel/BrowserViewDevice.tsx | IDX-65 |
| Console drawer | Shows the tab's errors, warnings and logs with a badge; failed loads listed first. | ✅ done | apps/renderer/src/panel/BrowserViewConsole.tsx | IDX-65 |
| DevTools | Docked or in a window; Cmd+Opt+I. | ✅ done | apps/renderer/src/panel/BrowserView.tsx | IDX-65 |
| Network throttling and screenshots | Throttle the network; send a visible or full-page screenshot to the chat. | ✅ done | apps/renderer/src/panel/BrowserView.tsx | IDX-65 |
| Annotate | Pick an element or area; the bar says Ask, Request change (send to chat) or Comment (save on the page). | ✅ done | apps/renderer/src/panel/BrowserAnnotate.tsx | IDX-516 |
| Element picker | The pick carries a selector, tag, trimmed HTML and a cropped screenshot; the ticket is still open. | ✅ done | packages/protocol/src/annotate-page.ts | IDX-39 |
| Saved page comments | Comments are saved per page address, open ones first; resolved ones fold. | ✅ done | apps/renderer/src/panel/BrowserAnnotate.tsx | IDX-516 |
| Reports mode | A list beside the page of the project's HTML reports by title, grouped by folder, newest first, changed dot. | ✅ done | apps/renderer/src/panel/BrowserReports.tsx | IDX-658 |
| All tabs picker | Searchable list of every tab, files and sites apart; Cmd+Backspace closes; footer closes many with Undo. | ✅ done | apps/renderer/src/panel/BrowserTabPicker.tsx | IDX-657 |
| Load error page | A failed or empty page shows plain words with Try again, Open in default browser, Copy URL. | ✅ done | apps/renderer/src/panel/BrowserViewError.tsx |  |
| Sign-in page warning | Warns once per site about a page that looks like a login, unless already allowed here. | ✅ done | apps/renderer/src/links/loginWarning.ts | IDX-294 |
| Link chooser | "Ask each time" asks built-in browser or your own, with "Remember for site"; palette can open the last link the other way. | ✅ done | apps/renderer/src/links/LinkChooser.tsx | IDX-294 |
| Open web links in the Mac browser by default | Make the Mac browser the default link target. | 🟡 partial | apps/renderer/src/links/openLink.ts | IDX-1005 |
| Browser chat | A Labs switch lets a chat drive the built-in browser; ships Off. | 🟡 partial | packages/protocol/src/config-desktop-browser.ts |  |
| Browser panel keys | Find, zoom, reload, hard reload, back, forward and device mode have their own browser-scope keys. | ✅ done | packages/protocol/src/config.ts | IDX-65 |

## Terminal

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Terminal tab | Project shells as tabs in the panel; every tab stays mounted; restored tabs offer Run again or Resume, never auto-run. | ✅ done | apps/renderer/src/panel/TerminalPanel.tsx | IDX-69 |
| New terminal and Claude terminal | A button for a shell and another for the claude CLI as a chat of the project; Cmd+Opt+T. | 🟡 partial | apps/renderer/src/panel/TerminalPanel.tsx | IDX-1063 |
| Terminal empty state | An empty terminal is a second page beside a short chat. | 🟡 partial | apps/renderer/src/panel/TerminalPanel.tsx | IDX-1062 |
| Copy menu | A Copy… toolbar menu: whole scrollback, visible screen, last N lines, save as file; Cmd+Shift+O. | ✅ done | apps/renderer/src/terminal/TerminalToolbar.tsx | IDX-304 |
| Find in the terminal | Cmd+F searches the whole scrollback with match and regex toggles. | ✅ done | apps/renderer/src/terminal/TerminalFind.tsx | IDX-315 |
| Terminal text size | Ctrl+Cmd+= , minus and 0 change the terminal font on top of display size. | ✅ done | packages/protocol/src/config.ts | IDX-320 |
| Clear terminal | Cmd+Opt+K empties scrollback and screen. | ✅ done | packages/protocol/src/config.ts | IDX-321 |
| Scroll to bottom | A button appears only while scrolled up, noting new output below. | ✅ done | apps/renderer/src/terminal/ScrollToBottom.tsx | IDX-319 |
| Redraw recovery | Terminals repaint on focus, wake or display change; a palette command redraws by hand. | ✅ done | apps/renderer/src/terminal/recovery-triggers.ts | IDX-462 |
| Links in terminals | Web links and file paths in output open like chat links; right-click gives the link menu. | ✅ done | apps/renderer/src/links/TerminalLinks.tsx | IDX-317 |
| Drop files and paste images | Dropped files and pasted images become paths in the terminal. | ✅ done | apps/renderer/src/app/App.tsx | IDX-115 |
| Run a shell block from a chat | Cmd+Opt+R sends the last shell block to the project's idle shell or opens a new one; risky text asks. | ✅ done | apps/renderer/src/terminal/sendToTerminal.ts | IDX-541 |
| Open chat in the real CLI | A button pauses the driver and runs the CLI's resume in a terminal (one writer rule). | ✅ done | apps/renderer/src/terminal/OpenInTerminalButton.tsx | IDX-1130 |
| Antigravity chat in a terminal | A palette command opens Antigravity in a terminal you type into; the app automates nothing. | ✅ done | apps/renderer/src/palette/CommandPalette.tsx | IDX-275 |
| Chat start failure screen | A chat that did not start shows its account, surface and a Retry that reopens the same start. | ✅ done | apps/renderer/src/startfailure/StartFailure.tsx | IDX-531 |
| Jump to previous prompt in terminal | Jump between prompts needs OSC 133 marks the CLIs do not emit. | ⬜ not started |  | IDX-318 |

## Right panel & Details

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Right panel tabs | Files, Browser, Changes, Terminal, Details with an icon-only fallback; Ctrl+Cmd+1..5 pick a tab. | ✅ done | apps/renderer/src/panel/RightPanel.tsx | IDX-530 |
| Panel menu | One menu after the tabs: Pop out (for what the tab shows), Expand or Restore, Close. | ✅ done | packages/protocol/src/config.ts | IDX-565 |
| Changes tab | The old Diff tab is now Changes: scopes (turn, commit, chat), per-file and per-hunk accept or revert, line comments. | ✅ done | apps/renderer/src/review/ChangesView.tsx | IDX-1166 |
| Why did this line change | Pick a line to see the turn, prompt and time that last changed it, with a jump to the chat. | ✅ done | apps/renderer/src/panel/LineWhy.tsx | IDX-684 |
| Send review comments to the agent | Draft line comments collect in a bar; Send to agent is explicit. | ✅ done | apps/renderer/src/review/PendingComments.tsx | IDX-919 |
| Ship bar | Commit, branch, push and pull request from the chat, with risk, hold and undo rules. | ✅ done | apps/renderer/src/ship/ShipBar.tsx | IDX-1166 |
| Pull request and checks on the chat | A PR chip, checks list and fix request sit beside the chat; failures never count as Needs you. | 🟡 partial | apps/renderer/src/ship/PrChip.tsx | IDX-906 |
| Tickets inside the app | Open, update and write back to Jira tickets from IDX; today Jira is not read. | ⬜ not started |  | IDX-906 |
| Details tab | Shows what you opened from a chip: files, tool steps, sub-agents, plans, with back, forward, next, close keys. The column leads with this chat (status, limits of its account, context, Background work, outputs) and is not drawn on pages that are not a chat (IDX-1509, IDX-1517). | ✅ done | apps/renderer/src/details/DetailsView.tsx | IDX-1040 |
| Details timeline | One chat's timeline in words: tool failed, approval asked, waited for you. | ✅ done | apps/renderer/src/details/TimelineView.tsx | IDX-521 |
| What the CLI loaded | Read-only list of the CLI's loaded commands and files per chat; "Not reported by CLI" when absent. | ✅ done | apps/renderer/src/details/CliLoadedView.tsx | IDX-239 |
| Memory record | The chat's memory record grouped by kind, with source links; pin, edit or delete a line. | ✅ done | apps/renderer/src/details/MemoryView.tsx | IDX-460 |
| Layers | Context layers of the open project read on open. | ✅ done | apps/renderer/src/details/LayersView.tsx | IDX-757 |
| Sub-agent chip and board | A sub-agent is one chip that opens in Details; a board lists them; Follow keeps the live one. | ✅ done | apps/renderer/src/details/AgentChip.tsx | IDX-258 |
| Answer a delegated chat's approval from the main chat | Approve a child chat's request without opening the child. | ⬜ not started |  | IDX-918 |

## Command palette & search

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Command palette | Cmd+K opens one box searching Needs you, projects, chats, commands, messages, settings, archive; closing it clears the box and the filter. | ✅ done | apps/renderer/src/palette/CommandPalette.tsx | IDX-935 |
| Palette short start | An empty box shows Needs you, Recent chats (6), Projects (4, open tabs first) and top Commands (6), each with "Show N more"; everything else appears when you type. | ✅ done | apps/renderer/src/palette/CommandPalette.tsx | IDX-1538 |
| Palette kind filters | All, Chats, Projects, Commands (and Started elsewhere with its Labs switch on) under the box; Tab and Shift+Tab move through them; "Show N more" opens that kind; one Chats group with project, agent mark and age columns; a second line only for a message-text match; footer counts by kind. | ✅ done | apps/renderer/src/palette/CommandPalette.tsx | IDX-1538 |
| Quick switcher | Cmd+P lists projects then chats, front project first, other windows tagged. | ✅ done | apps/renderer/src/palette/CommandPalette.tsx | IDX-182 |
| Go to project | A scoped palette listing projects only, recent first, opened as a tab. | ✅ done | apps/renderer/src/palette/CommandPalette.tsx | IDX-415 |
| Open in window or column | Enter opens; Cmd+Enter new window; Opt+Enter brings here; Shift+Enter new column. | ✅ done | packages/protocol/src/config.ts | IDX-217 |
| Message full-text search | Typed words search message text across chats, with the matched words marked. | ✅ done | apps/renderer/src/palette/CommandPalette.tsx | IDX-76 |
| Search filters | in:project and cli: narrow messages; label: and ticket: narrow chats by ticket, branch, area, CLI, PR. | ✅ done | apps/renderer/src/palette/CommandPalette.tsx | IDX-702 |
| Past chats and terminal hits | Hits from CLI-saved chats open in a read-only reader; From terminal lists chats started elsewhere. | ✅ done | apps/renderer/src/recall/PastChatViewer.tsx | IDX-920 |
| Settings in the palette | A matching setting appears with its icon and where it lives; Enter opens that page and row. | ✅ done | apps/renderer/src/palette/CommandPalette.tsx | IDX-1165 |
| Archive hits | Archived chats and projects appear tagged Archive. | ✅ done | apps/renderer/src/palette/CommandPalette.tsx | IDX-174 |
| Old names still find pages | Typing board, home or cockpit finds the Inbox. | ✅ done | apps/renderer/src/palette/CommandPalette.tsx | IDX-1163 |
| Command list | New chat, sandbox, window, add folder, panels, terminal tools, chat actions, effort, widths, detail levels, themes. | ✅ done | apps/renderer/src/palette/CommandPalette.tsx | IDX-529 |
| Chat actions as palette rows | The chat in front's actions are listed; Snooze and Put away list one row per choice. | ✅ done | apps/renderer/src/palette/CommandPalette.tsx | IDX-698 |
| Project rows in the palette | The front project's menu rows (pin, terminal, archive, open now) run from the palette. | ✅ done | apps/renderer/src/shell/placeMenu.ts |  |
| Ship commands | "Commit" and "Open pull request" open the Changes view's ship sheet; nothing is sent. | ✅ done | apps/renderer/src/palette/CommandPalette.tsx | IDX-1166 |
| Palette footer and shortcut column | Footer counts what is listed by kind ("6 chats · 4 projects · 6 commands"); most rows have no key column. | 🟡 partial | apps/renderer/src/palette/CommandPalette.tsx | IDX-1073 |
| Search in two places | The window search and Settings search are separate boxes. | 🟡 partial | apps/renderer/src/settings/SettingsView.tsx | IDX-1096 |
| Search loses its word at 900 px | The Search control drops its label at narrow widths. | 🟡 partial | apps/renderer/src/shell/TopBar.tsx | IDX-1080 |
| Search all Browser tabs | Cmd+Shift+A lists every Browser tab of the project in one searchable list. | ✅ done | apps/renderer/src/panel/BrowserTabPicker.tsx | IDX-657 |

## Keyboard

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Shortcut table | One table (SHORTCUTS) feeds menus, tooltips, the guide, the palette and Settings; each key is checked for collisions. | ✅ done | packages/protocol/src/config.ts | IDX-167 |
| Focus ring for the keyboard only | The ring shows after Tab or a list key and never after a click or a scripted focus (page mark `data-focus-kbd`, `ui/focus.ts`): sidebar rows, request cards, thread fold rows. The item in front uses the selected fill, never an outline. | ✅ done | apps/renderer/src/ui/focus.ts | IDX-1542 |
| Keyboard shortcuts guide | Cmd+/ opens every key by area, searchable, listing the focused area first, with a "feels wrong" note. | ✅ done | apps/renderer/src/keys/ShortcutsGuide.tsx | IDX-167 |
| Shortcut hints that learn | A tip shows the key after mouse use, paced Normal or Relentless, muted per key, quiet when a chat waits. | ✅ done | apps/renderer/src/keys/hintEngine.ts | IDX-183 |
| Shortcuts settings page | Settings Keyboard lists all keys as a long list with no search of its own. | 🟡 partial | apps/renderer/src/settings/SettingsView.tsx | IDX-1100 |
| Guide | Help Guide: eight short topics, each with real keys and a link to its Settings page. | ✅ done | apps/renderer/src/guide/InAppGuide.tsx | IDX-205 |
| Esc behaviour | First Esc closes an open layer; then sends queued messages; stops only if single-Esc stop is on. | ✅ done | packages/protocol/src/config.ts | IDX-1183 |
| Roving Tab stops | The sidebar is one Tab stop with arrows inside; other tab strips lack the same. | 🟡 partial | apps/renderer/src/sidebar/roving.ts | IDX-1039 |
| Shortcuts held until the window is ready | Keys and menu commands pressed during "Starting…" are queued and run in order after boot. | ✅ done | apps/renderer/src/app/App.tsx | IDX-66 |
| Region and column keys | Cmd+Opt+Up/Down previous and next chat; Cmd+Opt+Left/Right columns; Cmd+0 or Cmd+Shift+H goes to Projects. | ✅ done | packages/protocol/src/config.ts | IDX-66 |
| Pin chat and open Archive keys | Cmd+Opt+P pins the chat; Ctrl+Cmd+A opens the Archive. | ✅ done | packages/protocol/src/config.ts | IDX-1183 |

## Activity & usage

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Activity page | One place for limits, cost, scheduled work and time, with a Today, 7 days, 30 days range. | ✅ done | apps/renderer/src/activity/ActivityPage.tsx | IDX-1165 |
| Limits region | A card per account with plan windows, an even-pace tick, reset time, Re-check, and metered spend. | ✅ done | apps/renderer/src/activity/LimitsRegion.tsx | IDX-1165 |
| Limit bar rule | One rule for every plan-limit bar on the desktop and both phone apps (`limitBar` in `limit-view.ts`, numbers in `config-limits.ts`): fill = what is used, words give both ("20% used · 80% left"); OK, Low (20% left or less), nothing left, Reached (only on a real refusal), Not reported (no bar); a bar on every window; one state word per row; the even-pace tick only on Activity; window names from `limitWindowName` on every surface. | ✅ done | packages/protocol/src/limit-view.ts | IDX-1534 |
| Limit refusal ends when it is over | A "Limit reached" ends at its reset time, on a newer reading that shows room, or on a later real reply from the chat (`chatReach`); text over 600 characters is never read as a refusal; a sub-agent's text is not the chat answering. | ✅ done | apps/renderer/src/accounts/limit.ts | IDX-1541 |
| Cost region | CLI-reported dollars, by CLI, daily stacked bars, and a breakdown by chat, project, CLI or model; "Not reported" shown. | ✅ done | apps/renderer/src/activity/CostRegion.tsx | IDX-1165 |
| Breakdown filters | A popover holds the filters; active filters show as chips under the headline. | 🟡 partial | apps/renderer/src/activity/FilterPopover.tsx | IDX-1072 |
| Time region | Your time, agents', waits and review as lanes per day; unmeasured stretches hatched, never zero. | ✅ done | apps/renderer/src/activity/TimeRegion.tsx | IDX-732 |
| Time by project, chat, CLI, ticket | Sortable tables under the time lanes with totals. | ✅ done | apps/renderer/src/activity/TimeRegion.tsx | IDX-732 |
| Worklog suggestions | One suggested worklog per ticket and day with Copy and Open ticket; nothing is posted. | ✅ done | apps/renderer/src/activity/WorklogCards.tsx | IDX-732 |
| How I use the app | A weekday-by-hour map and a list of used or never-opened features; local only. | ✅ done | apps/renderer/src/activity/HowIUse.tsx | IDX-540 |
| Diagnostics history | Turn timeline, background jobs, needs-you response times, releases from the time ledger. | ✅ done | apps/renderer/src/activity/DiagnosticsHistory.tsx | IDX-732 |
| Scheduled region | Lists /loop, CronCreate and ScheduleWakeup tasks waiting in running chats, with inline Cancel. | ✅ done | apps/renderer/src/activity/ScheduledRegion.tsx | IDX-1165 |
| Start chats on a schedule | Create a recurring chat from IDX itself, also from the phone; today only a chat's own tasks are listed. | ⬜ not started |  | IDX-898 |
| Usage strip | Always-visible account usage with weekly or 5-hour bar, percent, reset; popover lists every window. | ✅ done | apps/renderer/src/usage/UsageStrip.tsx | IDX-626 |
| Usage strip placement | Settings chooses sidebar footer, top bar or off. | ✅ done | apps/renderer/src/usage/UsageStrip.tsx | IDX-626 |
| Usage bar | A thin bar along the window bottom with Re-check all; replaces the strip while on. | ✅ done | apps/renderer/src/usage/UsageBar.tsx | IDX-747 |
| Pace meter | A meter with an even-pace tick shared by strip, Activity cards and account panels. | ✅ done | apps/renderer/src/usage/PaceMeter.tsx | IDX-1164 |
| Usage empty and error wording | "Not read yet" cards with no next step, "Usage not read yet" footer, Re-check all plus one per card. | 🟡 partial | apps/renderer/src/usage/UsageBar.tsx | IDX-1071 |
| Reported or estimated labels | Say reported, estimated or not reported on every usage figure. | 🟡 partial | apps/renderer/src/activity/CostRegion.tsx | IDX-1026 |
| Usage and cost per project | Breakdown can group cost by project and chat for every CLI that reports. | 🟡 partial | apps/renderer/src/activity/CostRegion.tsx | IDX-905 |
| Ledger of every token | A "Where did the tokens go" page across all tools; only reported dollars and turns today. | 🟡 partial | apps/renderer/src/activity/CostRegion.tsx | IDX-913 |
| Real bills from providers | Pull invoices from each provider into the usage page. | ⬜ not started |  | IDX-914 |
| One Activity page with approvals | Usage, time and approvals together; approvals history is not on the page. | 🟡 partial | apps/renderer/src/activity/ActivityPage.tsx | IDX-1021 |
| Usage timeline recorder | Notes which pages, panels and palette the person opens, to feed How I use. | ✅ done | apps/renderer/src/usage/UsageTimelineRecorder.tsx | IDX-540 |
| Usage privacy paragraph | Usage opens with a privacy paragraph before any data. | 🟡 partial | apps/renderer/src/activity/ActivityPage.tsx | IDX-1069 |

## Accounts & CLIs

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Claude pre-flight | Home check that Claude Code is installed and signed in. | ✅ done | apps/renderer/src/claude/ClaudePreflight.tsx | IDX-47 |
| Claude setup notice | Says why a check failed (skipped path, wrong binary). | ✅ done | apps/renderer/src/claude/ClaudeSetupNotice.tsx |  |
| Gemini pre-flight and setup notice | Check for Gemini install and sign-in. | ✅ done | apps/renderer/src/gemini/GeminiPreflight.tsx; apps/renderer/src/gemini/GeminiSetupNotice.tsx |  |
| Grok pre-flight and setup notice | Shown on New chat only when a Grok account exists. | ✅ done | apps/renderer/src/grok/GrokPreflight.tsx | IDX-475 |
| Cursor pre-flight and setup notice | Shown on New chat only when a Cursor account exists. | ✅ done | apps/renderer/src/cursor/CursorPreflight.tsx | IDX-475 |
| Antigravity chat view | Antigravity chat; typed text kept when picked; modes apply from next chat. | 🟡 partial | apps/renderer/src/antigravity/AntigravityChat.tsx | IDX-302 |
| Capability dimming per CLI | Controls a CLI cannot do are dimmed with a reason. | 🟡 partial | apps/renderer/src/chat/cliFeatures.ts | IDX-983 |
| Not set up lists Gemini, Grok, Cursor under composer | Not-set-up CLIs listed under the box. | 🟡 partial | Jira IDX-1078 | IDX-1078 |
| Start failure screen | Plain reason a chat could not start, with install command shown and exits. | ✅ done | apps/renderer/src/startfailure/StartFailure.tsx; apps/renderer/src/startfailure/StartFailureView.tsx |  |
| Recovery screen | Open a readable backup when the app cannot start. | ✅ done | apps/renderer/src/startfailure/RecoveryScreen.tsx |  |
| Codex first-class (full chat parity, split panes, hand-off) | Codex as a full peer of Claude in chat UI; today only the Labs driver exists. | ⬜ not started | Jira IDX-904, IDX-1167 | IDX-904 |
| Gemini model picker with latest names | Flash, flash-lite, pro and custom models remembered. | ⬜ not started | Jira IDX-876 | IDX-876 |
| OpenCode daily-use depth | Custom models and providers, model discovery, best daily use (the basic driver exists). | ⬜ not started | Jira IDX-1129 | IDX-1129 |
| Capture harness (screen lab entry) | Hidden capture boot used for screenshots, not a user feature. | 🟡 partial | apps/renderer/src/capture/main.tsx | IDX-877 |
| CLI card per CLI | One card per CLI with path, detect, forget remembered choices and its accounts | ✅ done | apps/renderer/src/settings/CliCard.tsx | IDX-1165 |
| Detect all | Looks again for every installed CLI and says which were found | ✅ done | apps/renderer/src/settings/pages/accounts.tsx |  |
| Add account wizard | Adds an account of any addable kind to a CLI | ✅ done | apps/renderer/src/accounts/AddAccountWizard.tsx | IDX-276 |
| Claude (first class) | Claude Code through the Agent SDK; six modes, fork, rewind, resume, plan meter, context map | ✅ done | docs/adapters/README.md |  |
| Gemini (first class) | Gemini CLI over ACP; four modes, resume, no plan usage; shell commands through IDX is Labs | ✅ done | docs/adapters/README.md |  |
| Antigravity | chat view by default over agy (IDX-1705); the terminal is a per-account choice, usage read optional | 🟡 partial | docs/adapters/README.md | IDX-302 |
| Grok Build (first class) | grok over ACP; five modes, resume, tokens and cost, optional plan usage read | ✅ done | docs/adapters/grok.md |  |
| Cursor (first class) | cursor-agent over ACP; included and billed models, plan usage read optional, no usage over ACP | ✅ done | docs/adapters/cursor.md |  |
| Kimi Code (off until enabled) | kimi over ACP; shown in the CLI picker only after its switch is turned on | 🟡 partial | docs/adapters/kimi.md | IDX-969 |
| OpenCode (off until enabled) | opencode over ACP; own switch, custom providers form, usage from usage_update | 🟡 partial | docs/adapters/opencode.md | IDX-970 |
| Codex (Labs, unverified) | codex app-server driver; always read-only, every write is an IDX approval; never run against real Codex | 🟡 partial | docs/adapters/codex.md | IDX-1167 |
| DeepSeek Harness (preview) | dsh over ACP; path card only in Advanced; needs your DeepSeek key; stored switch retired | 🟡 partial | docs/adapters/deepseek-harness.md | IDX-971 |
| Account kinds | Claude: your setup, subscription, API key, Bedrock, Vertex, custom endpoint; Gemini: your setup, API key, Google, Vertex | ✅ done | packages/protocol/src/config.ts (ACCOUNT_KINDS) | IDX-276 |
| Metered accounts | API key, Bedrock, Vertex are billed per token; never auto-picked and confirmed once per project | ✅ done | packages/protocol/src/config.ts (ACCOUNT_KIND_INFO) |  |
| Sign-in panel | Runs the CLI's own login in a terminal; IDX never sees the token | ✅ done | apps/renderer/src/accounts/SignInPanel.tsx |  |
| Account capability table | Per account kind: phone access, connectors, fast mode, routines, web search, usage style | ✅ done | apps/renderer/src/accounts/capabilities.tsx | IDX-278 |
| Account folders and share setup | Own config folder per account; share skills, servers and hooks between accounts | ✅ done | apps/renderer/src/accounts/ShareSetup.tsx | IDX-276 |
| Switch account | Move a chat to another account of the same CLI | ✅ done | apps/renderer/src/accounts/SwitchAccount.tsx |  |
| Plan usage chip | Plan limits meter for the chat's account, with Not read yet states | 🟡 partial | apps/renderer/src/accounts/PlanUsageChip.tsx | IDX-1065 |
| Limit reached card | Offers another account or a wait when a plan limit is hit | ✅ done | apps/renderer/src/accounts/LimitReached.tsx | IDX-897 |
| Spend banner | Banner when a metered account passes a spend limit | ✅ done | apps/renderer/src/accounts/SpendBanner.tsx | IDX-873 |
| Read plan usage switches | Grok, Cursor and Antigravity usage is read only if you turn the switch on | ✅ done | packages/protocol/src/config-settings-homes.ts |  |
| Account diagnose | Checks one account's folder, sign-in and endpoint | ✅ done | packages/protocol/src/account-diagnose.ts |  |
| Reset saved keys | Forgets keys in the Keychain when the secret store is sealed | ✅ done | apps/renderer/src/settings/pages/accounts.tsx |  |
| Right account when switching CLI | One account automatic, several default to last used with that CLI, clear switcher | ⬜ not started | apps/renderer/src/accounts/SwitchAccount.tsx | IDX-836 |
| Local or hosted model account kind | Open-weight route for Codex and OpenCode | ⬜ not started | packages/protocol/src/config.ts (ACCOUNT_KINDS) | IDX-883 |
| Setup tools and skills once for every CLI | One shared set of tools and skills handed to all CLIs | ⬜ not started | apps/renderer/src/accounts/ShareSetup.tsx | IDX-915 |
| Remember last-used settings per CLI | New chat of a CLI starts with its last model and mode | 🟡 partial | packages/protocol/src/config-settings-homes.ts | IDX-1126 |
| Searchable model lists with Ollama | Model picker searchable for every CLI including local models | 🟡 partial | packages/protocol/src/model-search.ts | IDX-1125 |

## Trust & permissions

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| New chats start in | Last used, or one fixed permission mode for every new chat | ✅ done | apps/renderer/src/settings/TrustSettings.tsx | IDX-1165 |
| Permission modes | Ask first, Accept edits, Auto, Don't ask, Plan only, Bypass; a CLI missing one dims it | ✅ done | packages/protocol/src/config.ts (PERMISSION_MODES) | IDX-793 |
| Mode menu split | Menu shows Ask first, Accept edits, Plan only, Bypass; Auto and Don't ask under More modes | ✅ done | packages/protocol/src/config.ts (MODE_MENU) | IDX-793 |
| Approve for me | Judge reviews low and medium risk requests; a Trust setting, not a chat mode | ✅ done | packages/protocol/src/config.ts (MODE_JUDGE) |  |
| When I'm away | Seconds and minutes before a safe request is answered for you; cautious ones optional | ✅ done | apps/renderer/src/settings/ApprovalSettings.tsx | IDX-786 |
| Bypass held list | Eleven risky kinds in three groups; each either runs and is reported, or waits for you | ✅ done | apps/renderer/src/settings/BypassKinds.tsx | IDX-916 |
| Bypass learned stops | Projects and kinds where you said stop asking; listed with forget | ✅ done | apps/renderer/src/settings/BypassKinds.tsx | IDX-916 |
| Bypass notices and email | Batched phone alert and email reporting what Bypass ran, with how to undo | ✅ done | packages/protocol/src/config-email.ts | IDX-916 |
| Shell commands with ! | Run commands from the message box; Run and Paste buttons; ask before every Run; risky words | ✅ done | apps/renderer/src/settings/RunShellSettings.tsx |  |
| Always allowed rules | List of allow rules you made, with remove | ✅ done | apps/renderer/src/settings/TrustSettings.tsx |  |
| Files changed | Safeguard files IDX saw change; ask before skipping a CLI trust question | ✅ done | apps/renderer/src/settings/OtherFiles.tsx |  |
| Agents on this Mac | Let agents control other Mac apps through AppleScript; off by default | ✅ done | apps/renderer/src/settings/Permissions.tsx |  |
| Per-project trust | Project menu sets that project's trust level and mode | ✅ done | packages/protocol/src/config-settings-homes.ts |  |
| Always-ask kinds | Kinds you want asked every time, edited on Diagnostics approvals log | ✅ done | apps/renderer/src/settings/Diagnostics.tsx |  |
| Mac sandbox with allowed websites | Run each chat inside a Mac sandbox with a short allowed-site list | ⬜ not started | apps/renderer/src/settings/pages/trust.tsx | IDX-871 |

## Settings

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| General: New chats open in | Picks which CLI a new chat starts on, or follows the last one used | ✅ done | apps/renderer/src/settings/pages/general.tsx | IDX-1165 |
| General: New chats open as | Chat or Terminal for new chats; a project can choose its own | ✅ done | apps/renderer/src/settings/pages/general.tsx | IDX-1165 |
| General: Chat titles and summaries | Chooses who writes a chat's short title and summary | ✅ done | apps/renderer/src/settings/SmartTitleSettings.tsx | IDX-1165 |
| General: Chat recap | Short catch-up when you return to an idle chat, after a set number of minutes | ✅ done | apps/renderer/src/settings/pages/general.tsx |  |
| General: Suggest matching chats | New chat box suggests recent chats like what you type | ✅ done | packages/protocol/src/config-settings-homes.ts |  |
| General: Links and files | Choose browser for links, per-site choice, editor, and where a clicked file opens | ✅ done | apps/renderer/src/settings/LinkSettings.tsx |  |
| General: Keep Mac awake | Keeps the Mac awake while chats work; closed lid still sleeps | ✅ done | apps/renderer/src/settings/KeepAwakeSettings.test.tsx |  |
| General: Stop idle chats after | Frees memory by stopping idle chat processes; Automatic follows free memory | ✅ done | apps/renderer/src/settings/pages/general.tsx |  |
| General: After a restart | Resume Claude terminals or ask; auto-continue work that was interrupted | ✅ done | apps/renderer/src/settings/pages/general.tsx |  |
| General Advanced: Terminals | Scrollback lines, copy on select, newest models first in the model menu | ✅ done | apps/renderer/src/settings/pages/general.tsx |  |
| General Advanced: Browser | Search engine, new-tab page, how many console errors a chat gets | ✅ done | apps/renderer/src/settings/BrowserSettings.tsx |  |
| General Advanced: Turn summary | When a turn ends with a summary card, by seconds or steps | ✅ done | apps/renderer/src/settings/EndOfTurnSettings.tsx |  |
| General Advanced: Fine tuning | Ten millisecond and line-count knobs for notices, tooltips, history and results | 🟡 partial | apps/renderer/src/settings/TuningSettings.tsx | IDX-1020 |
| General Advanced: Sub-agent progress lines | Short model-written line on a running sub-agent | ✅ done | packages/protocol/src/config-settings-homes.ts |  |
| Notifications: On this Mac | Banner and Dock bounce when a chat needs you; optional finished alert and sound | ✅ done | apps/renderer/src/settings/pages/notifications.tsx | IDX-1165 |
| Notifications: Watch alerts | Flags stuck chats, repeated failures and silent background jobs | ✅ done | apps/renderer/src/settings/ObserverSettings.tsx |  |
| Notifications: Spend alerts | Daily, monthly and per-chat dollar limits on metered accounts; warn or stop new API-key chats | ✅ done | apps/renderer/src/settings/SpendSettings.tsx | IDX-873 |
| Notifications: Email | Emails when a chat finishes, fails, hits a usage limit, or a release ships | ✅ done | apps/renderer/src/settings/EmailRows.tsx |  |
| Notifications: Phone alerts | Per paired phone alert channels, shown on Notifications and under each phone | 🟡 partial | apps/renderer/src/settings/PhoneAlerts.tsx | IDX-1022 |
| Notifications Advanced: Email sending | Resend key file, sending domain, two sender rows, quote what the agent said | ✅ done | apps/renderer/src/settings/EmailRows.tsx |  |
| Appearance: Colour scheme | System, Light or Dark with swatch previews | ✅ done | apps/renderer/src/settings/pages/appearance.tsx | IDX-1012 |
| Appearance: Display size | Auto or fixed size; a window can hold its own size with a way back | ✅ done | apps/renderer/src/settings/pages/appearance.tsx |  |
| Appearance: CLI marks | Company colours or monochrome marks beside chats | ✅ done | apps/renderer/src/settings/pages/appearance.tsx |  |
| Appearance: Chat | Chat width, detail level, header labels (ticket, branch, area, PR chips) | ✅ done | apps/renderer/src/settings/pages/appearance.tsx |  |
| Appearance: Chat list | Line under each chat, model, mode badge, CLI mark, chats per project, order | ✅ done | apps/renderer/src/settings/pages/appearance.tsx |  |
| Appearance: Window | Chat columns in wide windows; project tabs at the top | ✅ done | apps/renderer/src/settings/pages/appearance.tsx |  |
| Appearance Advanced: Replies and Sidebar sections | Background replies, long answers in full, hide No project and Open projects, reset sidebar | ✅ done | apps/renderer/src/settings/pages/appearance.tsx | IDX-1091 |
| Keyboard: Message box | Stop with a single Esc; vim keys in the message box | ✅ done | apps/renderer/src/settings/pages/keyboard.tsx |  |
| Keyboard: Hints | Shortcut hint style, reset hints, unmute hints you silenced | ✅ done | apps/renderer/src/settings/pages/keyboard.tsx |  |
| Keyboard: Shortcut list | Read-only list grouped by scope with a filter box; rebinding not built | 🟡 partial | apps/renderer/src/settings/pages/keyboard.tsx | IDX-1100 |
| Settings search | Search box in the rail finds settings and places, opens page and rings the row | ✅ done | apps/renderer/src/settings/SettingsSearch.tsx | IDX-1096 |
| Per-row reset and page reset | Changed dot and reset on each row; Reset this page in the page menu, with undo | ✅ done | apps/renderer/src/settings/SettingsReset.tsx | IDX-1067 |
| Advanced fold per page | Closed fold on a page holding rarely used rows, counted in its title | ✅ done | apps/renderer/src/settings/pages/count.ts | IDX-1165 |
| Cut settings to fewer sections | Collapse ten entries to eight; make Usage its own section | ⬜ not started | packages/protocol/src/config.ts (SETTINGS_NAV) | IDX-1024 |
| Settings on wide displays | Settings stays a narrow card; should use the full width | 🟡 partial | apps/renderer/src/settings/SettingsView.tsx | IDX-1106 |
| Search finds Kimi, OpenCode, DeepSeek | Settings search should list the newer CLIs by name | 🟡 partial | apps/renderer/src/settings/settingsIndex.ts | IDX-1015 |

## Notifications & dock

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Native notifications | A chat that needs you notifies with project and chat, with Allow once and Open buttons on a signed build. | ✅ done | apps/desktop/src/main/attention/notifier.ts | IDX-416 |
| Notification limiter | Per-chat cooldown and a burst cap, then one "N more chats need you" summary. | ✅ done | apps/desktop/src/main/attention/notifier.ts | IDX-116 |
| Finished-reply notices | Notifying when a chat finishes is opt-in, default off. | 🟡 partial | apps/desktop/src/main/attention/notifier.ts | IDX-1017 |
| Limit reset reminder | "Notify me when my limit resets" sets one in-memory timer that fires once. | ✅ done | apps/desktop/src/main/attention/reminders.ts | IDX-314 |
| Dock badge | The number on the Dock icon is the Needs you list, one per chat, union across windows. | ✅ done | apps/desktop/src/main/attention/attention.ts | IDX-636 |
| Dock menu | Right-click the Dock icon: Needs you (N), Pinned, Recent, New Chat, New Sandbox, Search…, New Window. | ✅ done | apps/desktop/src/main/attention/dock-menu.ts | IDX-159 |
| Dock bounce | The Dock icon bounces when a chat needs you. | ✅ done | apps/desktop/src/main/attention/electron.ts |  |
| Notification click opens the chat | Clicking a notification focuses the window and opens that chat. | ✅ done | apps/renderer/src/app/App.tsx | IDX-76 |
| Keep the Mac awake | Holds the Mac awake while chats or jobs work (always, on power, never); the More menu notes it. | ✅ done | apps/desktop/src/main/power/keep-awake.ts | IDX-699 |
| Quit guard | Cmd+Q asks first when chats are working or waiting; Cancel is the default; no answer never means quit. | ✅ done | apps/desktop/src/main/quit-guard.ts | IDX-41 |
| Open at login | The permissions walk offers to start the app at login; there is no separate setting or tray icon. | 🟡 partial | apps/desktop/src/main/permissions/electron-probes.ts |  |
| Spoken alerts | IDX talks back with short spoken alerts on the Mac. | ⬜ not started |  | IDX-676 |
| Linux and Windows attention | Notifications with actions, badge and Dock-menu equivalents on Linux and Windows. | ⬜ not started |  | IDX-445 |

## Memory & rules

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Working rules | One pack of short rules sent with every chat; edit or switch each; applies to user or a project | ✅ done | apps/renderer/src/settings/WorkingRules.tsx |  |
| Shared instructions | One table of instruction files shared across CLIs, with preview and apply | ✅ done | apps/renderer/src/settings/SharedInstructions.tsx |  |
| Context pointers | Writes pointer files into projects after a preview; off by default | ✅ done | apps/renderer/src/settings/IntelSettings.tsx |  |
| Lessons | Ledger of lessons learned, searchable, with status | ✅ done | apps/renderer/src/settings/LessonsRow.tsx |  |
| Templates and instructions | Your own wording for built-in templates, per user or project | ✅ done | apps/renderer/src/settings/LayeredDefaults.tsx |  |
| Project memory for CLIs | A chat may search its own project's chats and text files | 🟡 partial | apps/renderer/src/settings/CliBridge.tsx | IDX-1127 |
| Chat memory record | Per-chat goal, decisions and sources shown in Details | ✅ done | packages/protocol/src/config.ts (LABS) |  |

## Data & backups

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Backups | Daily copies of your data to a backups folder; Back up now; open folder | ✅ done | apps/renderer/src/settings/BackupsCard.tsx | IDX-1001 |
| Backup retention | How many daily copies to keep; shorten large old tool results after a backup | ✅ done | apps/renderer/src/settings/BackupsCard.tsx | IDX-1001 |
| Back up off the Mac | Copy conversations to somewhere outside this Mac and never auto-delete | ⬜ not started | apps/renderer/src/settings/BackupsCard.tsx | IDX-912 |
| Back up new projects to GitHub | Automatic GitHub backup of every new project, with promotion of good ones | ⬜ not started | apps/renderer/src/settings/pages/data.tsx | IDX-911 |
| Archive rules | Archive idle sandboxes after N days; archive empty chats; never deleted | ✅ done | apps/renderer/src/settings/DataPrivacy.tsx | IDX-1016 |
| Search index | Search all chat text on this Mac; turn on or off | ✅ done | apps/renderer/src/settings/SearchIndexCard.tsx |  |
| Past chats index | Reads other CLIs' saved chats so they can be found | ✅ done | apps/renderer/src/settings/RecallIndexRow.tsx | IDX-920 |
| Recorded activity | Record usage and time; delete saved usage rows or time spans | ✅ done | apps/renderer/src/settings/RecordedActivity.tsx |  |
| Import from Yantra | Brings Yantra project folders across; Yantra is only read | ✅ done | apps/host/src/yantra-import/index.ts |  |
| Storage | Shows what IDX stores and where | ✅ done | apps/renderer/src/settings/DataPrivacy.tsx |  |
| Remove all data | Deletes everything IDX stores after you type its name; Help Uninstall opens it | ✅ done | apps/renderer/src/settings/DataPrivacy.tsx |  |
| Rebuild indexes | Rebuilds chat text and past-chat search indexes | ✅ done | apps/renderer/src/settings/Diagnostics.tsx |  |
| Turn snapshots and Undo this turn | Restore files to before a turn, and undo the restore | ✅ done | apps/host/src/snapshots/snapshot-service.ts | IDX-625 |
| Undo digest | Daily digest of saved turn states and one-click Undo this turn | ⬜ not started | apps/host/src/snapshots/snapshot-service.ts | IDX-872 |
| Message pruning and vacuum | Shrinks the database and prunes old messages with backup retention | 🟡 partial | apps/host/src/db/retention.ts | IDX-1001 |
| Docker cold backup | Backup and inventory of Docker volumes and images | ⬜ not started | apps/host/src | IDX-493 |

## Connections & integrations

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| MCP servers | List, toggle and reconnect MCP servers per CLI | ✅ done | apps/renderer/src/settings/McpServers.tsx | IDX-1165 |
| Jira card | Link a Jira site and tag chats with tickets | ✅ done | apps/renderer/src/settings/JiraCard.tsx |  |
| Tickets, PRs and checks in IDX | Write back to Jira, create and watch pull requests | 🟡 partial | apps/host/src/router.ts (pr.*) | IDX-906 |
| Let CLIs talk to IDX | Local MCP server with Read, chats, settings and Act for me switches, change log and undo | ✅ done | apps/renderer/src/settings/CliBridge.tsx |  |
| CLI bridge tools | 30 tools: status, settings, chats, jobs, approvals, alerts, past-chat search | ✅ done | packages/protocol/src/control-tools.ts | IDX-932 |
| Past chats tools | Gives a chat two read-only tools to search and read past chats | ✅ done | apps/renderer/src/settings/RecallToolsRow.tsx | IDX-920 |
| Connections overview | One list of what is connected and how | ✅ done | apps/renderer/src/settings/ConnectionsOverview.tsx |  |
| Phone access | Settings > Phone is the one home for devices: paired list with Remove, Add a device (pairing code and QR), how devices connect; phone access, alerts and the LAN switch sit in one fold below (IDX-1518) | ✅ done | apps/renderer/src/settings/PhoneSettings.tsx | IDX-1099 |
| Paired phones | List, last seen, version compatibility notice, per-phone alerts, revoke | ✅ done | apps/renderer/src/settings/PhoneSettings.tsx |  |
| Phone access for new chats | Off by default; turn it on per chat from its header | ✅ done | apps/renderer/src/settings/PhoneAccessDefault.tsx |  |
| Tailscale setup | Install link and serve command with steps, in Advanced | ✅ done | apps/renderer/src/settings/PhoneSettings.tsx | IDX-1001 |
| Use anywhere link | Phone and browser reach the Mac through a relay; own settings page | ⏳ in PR | PR #983 |  |
| Lock-screen phone alerts | Native push through APNs | ⏳ in PR | PR #1010 | IDX-893 |
| Android alerts | Deliver Android alerts through Expo push | ⬜ not started | apps/host/src/phone/fcm.ts | IDX-1034 |
| Scheduled tasks | Start chats on a schedule, also from the phone | 🟡 partial | apps/host/src/router.ts (schedule.list) | IDX-898 |
| Linux and Windows desktop | Study to working branch; no settings yet | ⬜ not started | apps/desktop/src | IDX-996 |
| Android app and browser client | Plan to working branch | ⬜ not started | apps/phone/src | IDX-997 |

## Labs

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Auto-park old chats | Moves idle or merged chats to the parked fold after 7 days | ✅ done | packages/protocol/src/config.ts (LABS) | IDX-705 |
| Codex as an agent | Starts your signed-in codex as a chat; every write is a request | 🟡 partial | packages/protocol/src/config.ts (LABS) | IDX-1167 |
| Gemini runs commands through IDX | IDX runs shell commands Gemini asks for, shown under Background work | 🟡 partial | packages/protocol/src/config.ts (LABS) | IDX-238 |
| Chats started elsewhere | Lists chats each CLI saved outside the app; previews, hides, opens; adds to search; ships On | ✅ done | packages/protocol/src/config.ts (LABS) | IDX-716 |
| Context changes | Remembers what filled the context after each turn; shows Since last turn; ships On | ✅ done | packages/protocol/src/config.ts (LABS) |  |
| Review compaction and hand-off | Card asks you to approve a compaction summary or hand-off pack; ships On | ✅ done | packages/protocol/src/config.ts (LABS) |  |
| Chat memory record | Records goal, decisions, open items, files, tickets and PRs per chat; ships On | ✅ done | packages/protocol/src/config.ts (LABS) |  |
| Turn snapshots | Saves the folder before and after each turn so you can restore files; ships On | ✅ done | packages/protocol/src/config.ts (LABS) | IDX-625 |
| Guide | Help and palette open a short in-app guide; ships On | ✅ done | packages/protocol/src/config.ts (LABS) | IDX-205 |
| Code Mode | A new Claude terminal starts in Claude Code's experimental Code Mode; a chat that began in it keeps it on resume; Claude terminal chats only (chat view cannot use it today); ships Off | ✅ done | packages/protocol/src/config.ts (LABS) | IDX-1540 |
| A copy per chat | New chat in a git project works in its own worktree and branch; ships On | ✅ done | packages/protocol/src/config.ts (LABS) | IDX-625 |
| Project memory vectors | Re-ranks project-memory search with a small local hash; ships Off | 🟡 partial | packages/protocol/src/config.ts (LABS) |  |
| Let CLIs talk to IDX | Local tool server for CLIs to read and run IDX; same switch as Connections; ships Off | 🟡 partial | packages/protocol/src/config.ts (LABS) |  |
| Browser chat | Chat page in a browser on the phone address, paired like a phone; ships Off | 🟡 partial | packages/protocol/src/config.ts (LABS) |  |
| Answer for me when away (retired) | Moved to Trust; the switch does nothing | 🟡 partial | packages/protocol/src/config.ts (LABS) | IDX-786 |
| Labs page: three states | Each feature Off, Limited to chosen projects, or On; Off keeps what it made | ✅ done | apps/renderer/src/settings/LabsSettings.tsx | IDX-1101 |
| Finished Labs list | 36 former Labs switches graduated and are no longer rows | ✅ done | packages/protocol/src/config.ts (FINISHED_LABS) | IDX-785 |
| Work list (host) | Pieces of work kept by the app outside any chat, tied to chats; state read from them (needs you, stuck, working, open, done); find; counts; a short update feed when one needs you, fails or closes. Host and tools only: no screen yet. | 🟡 partial | apps/host/src/work/work-service.ts | IDX-1587 |
| Work view (All chats) | A Chats \| Work switch next to the All chats search (Labs `master.chat`). Chats view adds Priority and Ticket from the linked work item. Work view groups the same rows under one plain group row per thread of work, with a last group for chats on no list. Priority pill opens High / Normal / Low and writes it as the person's; a chat on no list offers Add to work list in its row menu. Search and filters work in both; it follows `work.changed`. No "Team Lead suggests" pill yet: the host stores one priority, so a master suggestion cannot be told apart from a set value. | ✅ done | apps/renderer/src/browse/AllChatsPage.tsx | IDX-1587 |
| Team Lead chat | One Team Lead chat per project (internally the master chat) that only delegates and tracks, named "Team Lead · project" everywhere a chat is named (never its first prompt) and never listed twice in Pinned: a Team Lead row under each open project with a quiet "N open", a Work column beside the chat (grouped by thread name when any item has one, else by state; in a narrow window the same list is a Work tab of the right panel switch), chat links in its answers as chips with the chat's live state, "Team Lead › item" with Back to Team Lead on the workers it started. Find by asking: the master's `idx_work_find` / `idx_work_list` answers are drawn as result rows from the tool result (title, what it did, live state, priority, last activity; Open chat, Send a note, Set priority, Stop, Archive, Pin chat from the one chat-actions builder, dimmed with a reason when they cannot apply; a quoted excerpt links "from chat title · time" to that message). What reaches you: one display-only digest card (Needs you, Failed, Ready for review, Done) from `work.updates`, remembered per master chat. A worker the master starts gets its work item and owner link by itself. Claude has its edit and shell tools removed; other agents are only asked. | 🟡 partial | apps/host/src/work/master-service.ts, apps/renderer/src/master/ | IDX-1587 |
| CEO on Home | One coordinator (the CEO) above all projects (Labs `master.chat`): a box on Home to ask what everyone is doing or hand out work, and one card per project with working / need you / done counts, plus Chats with no project. It runs in a throwaway folder, only delegates and tracks (Claude has edit and shell tools removed), and its Work column lists every project's items with the project name. | 🟡 partial | apps/renderer/src/home/HomeMaster.tsx, apps/host/src/work/master-service.ts | IDX-1587 |

## Diagnostics

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Health | Background service uptime, memory, restarts, chats, terminals, crash reports | ✅ done | apps/renderer/src/settings/Diagnostics.tsx |  |
| Running now | Lists running processes with stop | ✅ done | apps/renderer/src/settings/RunningNow.tsx |  |
| Supervisor | Four rules watch for stuck, failing, looping and costly chats; limits per rule | ✅ done | apps/renderer/src/settings/SupervisorCard.tsx | IDX-506 |
| Approvals log and What Bypass did | Recent approvals and Bypass actions, with always-ask per kind | ✅ done | apps/renderer/src/settings/Diagnostics.tsx | IDX-916 |
| Real CLI check | Daily one-prompt check of each installed CLI | ✅ done | apps/renderer/src/settings/Diagnostics.tsx |  |
| Log health | Reads logs for repeated problems | ✅ done | apps/renderer/src/settings/LogHealth.tsx |  |
| Sync check | Compares what IDX and the CLIs each believe | ✅ done | apps/renderer/src/settings/SyncCheckCard.tsx |  |
| Versions, Performance, Disk | App, service, Electron, CLI versions, startup times, data folder sizes | ✅ done | apps/renderer/src/settings/Diagnostics.tsx |  |
| Recent errors | Last errors with clear; Report an issue and Show logs buttons | ✅ done | apps/renderer/src/settings/Diagnostics.tsx |  |
| Mac permissions | Shows which Mac permissions IDX holds, with Open pane | ✅ done | apps/renderer/src/settings/Permissions.tsx |  |
| Tools PATH | Shows PATH and refreshes the login shell | ✅ done | apps/renderer/src/settings/Diagnostics.tsx |  |
| About: Version and updates | Version, build id, update status, check now, what's new | ✅ done | apps/renderer/src/settings/About.tsx |  |
| About: Install previous version | Reinstall an older release from the updater feed | ✅ done | apps/renderer/src/settings/PreviousVersion.tsx |  |
| About: Links, licence, notices | Website, terms, privacy, issue link, in-app guide, licence, third-party notices | ✅ done | apps/renderer/src/settings/About.tsx |  |
| Privacy statement | Diagnostics stays on this Mac; no chats, prompts or files uploaded | ✅ done | apps/renderer/src/settings/Diagnostics.tsx |  |
| Anonymous usage counts | One small document of counts a day (features opened, chats and replies per agent, error counts, minutes in front); on by default; every field in TELEMETRY.md; switch and "See exactly what is sent" in Settings > Data and privacy; off by DO_NOT_TRACK=1 or IDX_SIGNALS=0 | ✅ done | apps/host/src/signals/signals-service.ts; apps/renderer/src/settings/UsageSignals.tsx | IDX-1583 |
| Say reported, estimated or not reported | Usage numbers carry how they were obtained | ⬜ not started | apps/renderer/src/usage | IDX-1026 |
| Real bills from every provider | Pull invoices into the usage page | ⬜ not started | apps/host/src/usage | IDX-914 |
| One token ledger | Every token across all tools with a Where did the tokens go page | ⬜ not started | apps/host/src/usage/usage-ledger.ts | IDX-913 |
| Daily spend watch | GitHub usage and Daytona ledger with alerts | ⬜ not started | apps/host/src/usage | IDX-958 |
| Spending as notice with GPU-hour watchdog | Spend alert reaches the phone; nothing blocks | ⬜ not started | packages/protocol/src/config-spend.ts | IDX-873 |

## First run & recovery

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| First-run card | A brand-new data folder shows which CLIs are installed and signed in, read-only, with copyable install lines. | ✅ done | apps/renderer/src/setup/FirstRunSetup.tsx | IDX-517 |
| First-run lists every CLI | The card covers Claude, Codex, Gemini, Antigravity, Grok, Cursor, Kimi, OpenCode and DeepSeek Harness. | ✅ done | packages/protocol/src/config.ts | IDX-1003 |
| macOS permissions walk | An intro, then a watcher and drift banner for permissions IDX needs; it waits for the first-run card. | ✅ done | apps/renderer/src/settings/Permissions.tsx | IDX-209 |
| New chat page readiness cards | A CLI that is not ready shows a full card only when the composer is on it; others are one line. | ✅ done | apps/renderer/src/home/HomeHero.tsx | IDX-638 |
| Not set up list under composer | The composer lists Gemini, Grok and Cursor as not set up when they are not. | 🟡 partial | apps/renderer/src/home/HomeHero.tsx | IDX-1078 |
| Coach mark | A coach mark can sit over Settings on first use. | 🟡 partial | apps/renderer/src/lessons/Lessons.tsx | IDX-1064 |
| Recovery screen | When the host refuses the database it explains in plain words and offers exits; nothing deletes data. | ✅ done | apps/renderer/src/startfailure/RecoveryScreen.tsx | IDX-549 |
| Restore from a backup | The screen lists backups this build can open and restores the latest, never one it already tried. | ✅ done | apps/desktop/src/main/recovery.ts | IDX-549 |
| Chat start failure screen | Names the account, surface and sibling chats, with Retry; New chat never reopens the same failed CLI. | ✅ done | apps/renderer/src/startfailure/StartFailure.tsx | IDX-531 |
| Lessons ledger | An on-demand ledger of lessons; nothing is injected into a chat by itself. | ✅ done | packages/protocol/src/config.ts | IDX-522 |
| Add a project to begin | A fresh Inbox says "Add a project to begin" with one button. | ✅ done | packages/protocol/src/config-home.ts | IDX-1179 |

## Release & updates

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Update pill | A ready update shows "Update X ready" with Restart and Not now in the top bar when the sidebar is hidden. | ✅ done | apps/renderer/src/shell/UpdatePill.tsx | IDX-58 |
| Sidebar update footer | Shows download progress, a ready update (Restart, Release notes, Skip this version) or a quiet Retry. | ✅ done | apps/renderer/src/shell/UpdateFooter.tsx | IDX-226 |
| Headlines before restart | Shows the coming update's headline changes before you restart. | ✅ done | apps/renderer/src/shell/UpdateHeadlines.tsx | IDX-331 |
| What's New card | One quiet toast after an update says what changed; once per version; also Help menu and Settings About. | ✅ done | apps/renderer/src/shell/WhatsNew.tsx | IDX-331 |
| Check for updates | App menu and Settings About check the feed; the menu item changes to Restart to update when ready. | ✅ done | apps/desktop/src/main/menu/app-menu.ts | IDX-41 |
| Updater | Checks on a timer with retry backoff, downloads signed releases, restarts through the quit guard. | ✅ done | apps/desktop/src/main/updater/updater.ts | IDX-41 |
| Nightly channel | A Nightly app follows prerelease tags and may downgrade; stable ignores them. | ✅ done | apps/desktop/src/main/updater/channel.ts | IDX-1113 |
| Install previous version | Settings About rolls back to the previous signed release, restoring the backup if needed. | ✅ done | apps/desktop/src/main/updater/rollback.ts | IDX-708 |
| Skip this version | A skipped version is remembered and a newer one is still offered. | ✅ done | apps/desktop/src/main/updater/prefs.ts | IDX-226 |
| Help menu | Guide, Closing Help, Website, What's New, Release Notes, Report an Issue…, Uninstall…. | ✅ done | apps/desktop/src/main/menu/app-menu.ts | IDX-67 |
| Report an Issue | Describe what happened, preview the zip's files, save to Downloads; nothing is uploaded. | ✅ done | apps/renderer/src/obs/ReportIssueDialog.tsx | IDX-67 |
| Repeated warning notice | One in-app notice for a warning that kept repeating, in the window in use only. | ✅ done | apps/renderer/src/obs/healthNotice.ts | IDX-521 |
| Uninstall and data removal | Help menu opens Settings Data to remove the app's data. | ✅ done | apps/desktop/src/main/uninstall/data-removal.ts |  |
| Native menu bar | App, File, Edit, View (with Right Panel submenu), Chat, Project, Go, Window and Help, built from the shortcut table. | ✅ done | apps/desktop/src/main/menu/app-menu.ts | IDX-167 |
| Packaging targets | Mac DMG (arm64) ships; AppImage, deb and NSIS targets are configured only. | 🟡 partial | apps/desktop/electron-builder.ts | IDX-447 |
| Windows and Linux updater and signing | Update feeds, multi-OS release workflow and Windows signing for Linux and Windows builds. | ⬜ not started |  | IDX-448 |
| Linux and Windows menus and chrome | Ctrl mapping, shortcut conflicts, title bar overlay and window controls per OS. | ⬜ not started |  | IDX-441 |

## Phone web

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Inbox tab (home) | Lists Needs you, Working, Done today for all chats; glance line; gear and New chat buttons | ✅ done | apps/phone/src/screens/Home.tsx | IDX-922 |
| Projects tab | Project list with chat, needs-you and running counts, New project button | ✅ done | apps/phone/src/screens/Projects.tsx | IDX-922 |
| Bottom tab bar | Two tabs, Inbox and Projects; Inbox shows the needs-you count | ✅ done | apps/phone/src/parts/TabBar.tsx | IDX-922, IDX-1111 |
| Mac card | Shows Mac online, connecting, offline or unpaired, last seen, Try again, Pair again | ✅ done | apps/phone/src/parts/MacCard.tsx | IDX-922 |
| Needs-you cards | Risk chip, command, Allow, Deny, Review, Answer, Open per card | ✅ done | apps/mobile/src/screens/Work.tsx | IDX-1185 |
| Allow all safe | One button allows every low-risk waiting request in the Inbox | ✅ done | apps/phone/src/screens/Home.tsx | IDX-1185 |
| Later (snooze) | Swipe a needs-you card right to move it to Later; undo shown | ✅ done | apps/phone/src/parts/NeedsCard.tsx | IDX-698, IDX-1185 |
| Put-away list | Lists snoozed chats with wake time inside Done section | 🟡 partial | apps/phone/src/screens/Home.tsx | IDX-698 |
| Inbox search | Filters chat titles and project names on the phone; no message-text search | 🟡 partial | apps/phone/src/screens/Home.tsx | IDX-922 |
| Offline saved lists | Shows last lists (up to 3 days old) with their time while the Mac is away | ✅ done | apps/phone/src/store.ts | IDX-922 |
| Wide-window desk layout | On a wide window the Inbox sits beside the open chat thread | ✅ done | apps/phone/src/screens/Home.tsx |  |
| Chat thread | Live messages, steps folded, markdown, code, tables, mermaid diagrams, Load earlier messages | ✅ done | apps/phone/src/screens/Chat.tsx | IDX-624 |
| Live working line | Shows the running step, elapsed time and Quiet after 30 seconds | ✅ done | apps/phone/src/screens/Chat.tsx | IDX-1185 |
| Composer | Message box with Send, Stop, mode chip, model chip | ✅ done | apps/phone/src/screens/Chat.tsx | IDX-624 |
| Dictate | Browser speech-to-text button in the composer, only where the browser supports it | ✅ done | apps/phone/src/screens/Chat.tsx |  |
| Offline outbox | Messages typed while the Mac is away wait on the phone and send on reconnect | ✅ done | apps/phone/src/outbox.ts | IDX-1185 |
| Reconnect | Backoff retry, socket replaced on wake, reload of lists after reconnect | ✅ done | apps/phone/src/connection.ts | IDX-624 |
| Approval card | Allow, Deny, Always allow, Deny with a note, Copy command, Show the whole command | ✅ done | apps/phone/src/parts/Approve.tsx | IDX-922 |
| Hold to allow | Serious requests need a 1.2 second press-and-hold | ✅ done | apps/phone/src/parts/Approve.tsx | IDX-1185 |
| Allow with Undo | Low-risk Allow waits 5 seconds on an Undo row before sending | ✅ done | apps/phone/src/parts/Approve.tsx | IDX-1185 |
| Confirm sheet | Medium-risk Allow opens an Allow this? sheet first | ✅ done | apps/phone/src/parts/Approve.tsx | IDX-746 |
| Questions and plans | Answer options or free text; Approve plan, Keep planning; forms say answer on the Mac | ✅ done | apps/phone/src/parts/PermissionCard.tsx |  |
| Next waiting | After the last request, offers the next waiting chat without opening it | 🟡 partial | apps/phone/src/screens/Chat.tsx | IDX-916 |
| Mode switch | Change chat mode (Ask, Accept edits, Plan); Bypass refused from the phone | 🟡 partial | apps/phone/src/screens/Chat.tsx | IDX-679, IDX-1185 |
| Model switch | Pick the model for the chat from the composer chip | ✅ done | apps/phone/src/screens/Chat.tsx | IDX-900 |
| Result card and detail | Finished answer summary, checks, files, Next step, Reply, See changes | ✅ done | apps/phone/src/parts/ResultDetail.tsx | IDX-674 |
| While you were away | Lists what finished since you last cleared, with Clear | ✅ done | apps/phone/src/app.tsx | IDX-674 |
| Pull request chip and ship row | Shows PR number, checks state, Open PR, Re-run, Send failing checks to the agent | ✅ done | apps/phone/src/parts/TurnEndCard.tsx | IDX-1166 |
| Changes viewer | Read-only diff per file for one answer, with line notes behind a flag | 🟡 partial | apps/phone/src/screens/Changes.tsx | IDX-899, IDX-1185 |
| New chat sheet | Project, CLI, model search, mode, first message, four starter templates | ✅ done | apps/phone/src/screens/NewChatSheet.tsx | IDX-746 |
| New project | Pick a folder next to your projects, or make a new sandbox | ✅ done | apps/phone/src/screens/NewProject.tsx | IDX-900 |
| Project page | Project chats, branch, unsaved counts, recent results, New chat | ✅ done | apps/phone/src/screens/Project.tsx | IDX-746 |
| Usage screen | Per-account limit meters with reset time and switch-account sheet | ✅ done | apps/phone/src/screens/Usage.tsx | IDX-747 |
| Settings screen | Mac status and details, alerts link, Usage link, Appearance System/Light/Dark | ✅ done | apps/phone/src/screens/Settings.tsx | IDX-746 |
| Alerts screen | Home Screen checklist, Turn on alerts, per-kind toggles, test, reset, turn off | ✅ done | apps/phone/src/screens/Alerts.tsx | IDX-624 |
| Web Push alerts | Lock-screen alerts with names only, tap opens the chat, via VAPID service worker | ✅ done | apps/phone/src/sw.ts | IDX-624, IDX-893 |
| Icon badge | Home Screen icon number = needs-you chats plus unread replies | ✅ done | apps/phone/src/alerts.ts | IDX-1001 |
| Share target | Share sheet text or link opens New chat with that text as the draft | ✅ done | apps/phone/src/share.ts |  |
| Home Screen app | Manifest, icon, standalone display, iOS Text Size follows | ✅ done | apps/phone/vite.config.ts | IDX-624 |
| Screen error boundary | One bad answer breaks one screen with Try again and Go to Inbox | ✅ done | apps/phone/src/parts/ScreenBoundary.tsx | IDX-922 |
| Keyboard shortcut n | Key n on Inbox or Projects opens New chat (desktop browser) | ✅ done | apps/phone/src/app.tsx |  |
| Pairing page | Code field, phone name, Pair; served to unpaired browsers at /pair | ✅ done | apps/host/src/phone/pair-page.ts | IDX-624 |
| Browser chat page | Two-column desktop browser chat at /desktop, behind a Lab switch | 🟡 partial | apps/host/src/phone/desktop-page.ts |  |
| Use anywhere in a browser | Browser reaches the Mac through the relay without Tailscale | ⏳ in PR | PR #1016 | IDX-1185 |
| Quiet Bypass chip and desktop chat look | Carries the 12 Nov chat look to phone web | ⏳ in PR | PR #1014 | IDX-1193 |
| Activity list | Copy and counts exist for an Activity feed; no screen is built | ⬜ not started | packages/protocol/src/config-phone-v2.ts |  |
| Files browser | Browse project files read-only from the phone | ⬜ not started |  | IDX-899 |
| Rename, pin, archive, fork chat | Chat management from the phone; Archive chat text exists but is unused | ⬜ not started | packages/protocol/src/config.ts | IDX-900 |
| Phone terminal | Run commands with a confirmation each time | ⬜ not started |  | IDX-902 |
| See and stop Mac processes | Show and stop running jobs and builds on the Mac | ⬜ not started |  | IDX-901 |
| Wake a sleeping Mac | Say why the Mac is unreachable and wake it | ⬜ not started |  | IDX-894 |
| Live view of the Mac window | Stream the Mac window to the phone | ⬜ not started |  | IDX-685 |
| Voice calls with the Mac | Free app-to-app voice with good speech-to-text and text-to-speech | ⬜ not started |  | IDX-675, IDX-672 |
| Calling agent | IDX phones you when it needs you | ⬜ not started |  | IDX-664 |

## iOS

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Inbox tab | Needs you, To review and Working, nothing else; empty says Nothing needs you; New chat field at the foot | ✅ done | apps/mobile/src/screens/Work.tsx | IDX-1943 |
| Chats tab | Search (names and message text), recent chats with one mark each, projects and chats with no project | ✅ done | apps/mobile/src/screens/Chats.tsx | IDX-1942 |
| Bottom tab bar | Chats, Inbox (needs-you count), Settings; opens on the tab used last | ✅ done | apps/mobile/src/TabBar.tsx | IDX-1942 |
| Needs-you cards | Risk chip, command, Allow, Deny, Review, Answer, Open per card | ✅ done | apps/mobile/src/screens/InboxV2.tsx | IDX-1185 |
| Swipe on Inbox row | Skip moves a waiting request to the end; Done marks a result; Later hides a working chat until it replies; a swipe never approves | ✅ done | apps/mobile/src/screens/Work.tsx | IDX-1943 |
| Later fold | Chats put off for later, folded at the foot of Chats and of a project, each with Show now | ✅ done | apps/mobile/src/screens/PutAway.tsx | IDX-1943 |
| Project page | That project's chats, newest first, then the New chat field | ✅ done | apps/mobile/src/screens/Chats.tsx | IDX-1943 |
| Allow all safe | One button allows all low-risk waiting requests | ✅ done | apps/mobile/src/screens/Work.tsx | IDX-1185 |
| Message-text search | Search on Chats shows the messages that match; a tap opens the chat at that message | ✅ done | apps/mobile/src/screens/MessageHits.tsx | IDX-1943 |
| Offline saved lists | Saved lists shown until the Mac answers; one Mac per phone | ✅ done | apps/mobile/src/cache.ts | IDX-1185 |
| Chat screen | Live thread, folded steps, code blocks with full screen and Copy, tables, jump to Latest | ✅ done | apps/mobile/src/screens/ChatV2.tsx | IDX-1185 |
| Live line and agent notes | Running step with elapsed time; expandable agent notes | ✅ done | apps/mobile/src/screens/ChatV2.tsx | IDX-1185 |
| Composer | Message box, Send, Stop, model chip, mode chip | ✅ done | apps/mobile/src/screens/ChatV2.tsx | IDX-1185 |
| Offline outbox | Queued messages survive leaving the chat; file copy is best effort | 🟡 partial | apps/mobile/src/screens/ChatV2.tsx | IDX-1185, IDX-1196 |
| Reconnect on foreground | Socket checked when the app returns to the front | ✅ done | apps/mobile/src/App.tsx | IDX-674 |
| Pinned approval | Request pinned above the composer with reason, command, answer buttons | ✅ done | apps/mobile/src/chat/Approval.tsx | IDX-1185 |
| Hold to allow | Serious requests need press-and-hold with haptics; VoiceOver gets a confirm | ✅ done | apps/mobile/src/chat/Approval.tsx | IDX-1185 |
| Allow with Undo | Low-risk Allow waits on Undo and survives leaving the screen | ✅ done | apps/mobile/src/safeAllow.tsx | IDX-1185 |
| Questions and plans | Answer options, Other, Skip, Send; Approve plan, Keep planning | ✅ done | apps/mobile/src/chat/Approval.tsx |  |
| Next waiting row | After the last request, offers the next waiting chat | ✅ done | apps/mobile/src/chat/NextWaiting.tsx | IDX-916 |
| Chat settings sheet | Switch mode and model; Bypass confirm but Bypass refused from the phone | 🟡 partial | apps/mobile/src/chat/SettingsSheet.tsx | IDX-679, IDX-1185 |
| Pull request chip and ship card | PR chip, checks, Open PR, Re-run failed, Send failing checks | ✅ done | apps/mobile/src/chat/ShipCard.tsx | IDX-1166 |
| Results list and detail | Latest finished answer per chat; detail with checks, files, Reply, Review | ✅ done | apps/mobile/src/screens/Results.tsx | IDX-674 |
| Changes viewer | Read-only diff per file for one answer | ✅ done | apps/mobile/src/screens/Changes.tsx | IDX-899 |
| New chat | Project, agent, model, mode, first message, templates; no New project | 🟡 partial | apps/mobile/src/screens/NewChat.tsx | IDX-900 |
| Project detail | Chats, branch, recent results, New chat | ✅ done | apps/mobile/src/screens/ProjectDetail.tsx | IDX-746 |
| Usage screen | Per-account windows with meters and reset times | ✅ done | apps/mobile/src/screens/Usage.tsx | IDX-747 |
| Settings screen | Mac facts, appearance, alert switches, Usage link, versions, Remove this Mac | ✅ done | apps/mobile/src/screens/Settings.tsx | IDX-1044 |
| Pairing screen | Scan QR with camera and torch, or type address and code; Keychain token | ✅ done | apps/mobile/src/screens/Pair.tsx | IDX-674 |
| Update needed wall | App or Mac too old: Try again, Use in Safari, read-only when Mac is old | ✅ done | apps/mobile/src/screens/UpdateNeeded.tsx | IDX-746 |
| Chat links | idx://chat opens a chat; one waiting request opens on launch | ✅ done | apps/mobile/src/links.ts |  |
| Alerts settings | Switches show but say Not on this iPhone; no Apple push in this build | 🟡 partial | apps/mobile/src/screens/Settings.tsx | IDX-893 |
| Push and lock-screen alerts (APNs) | Apple push alerts and badge on the iPhone | ⏳ in PR | PR #1010 | IDX-1185, IDX-893 |
| Use anywhere link | iPhone reaches the Mac through the relay | ⏳ in PR | PR #1011 | IDX-1185 |
| Quiet Bypass chip | Carries the 12 Nov look to the iPhone | ⏳ in PR | PR #1003 | IDX-1193 |
| Face ID | Bypass from the phone is refused until a Face ID lane exists; no biometric code | ⬜ not started | packages/protocol/src/config.ts |  |
| Widgets, Live Activities, intents | Home and lock-screen widgets for Needs you | ⬜ not started |  | IDX-1044 |
| Share extension | Share text from other apps into New chat | ⬜ not started |  |  |
| Dictation | No speech input in the iPhone composer | ⬜ not started |  | IDX-675 |
| Android build | Expo Android config exists; alerts are design only | 🟡 partial | apps/mobile/app.json | IDX-997 |
| Google Play closed test | Start 12 testers, 14 days early | ⬜ not started |  | IDX-677 |
| Files browser | Browse project files read-only | ⬜ not started |  | IDX-899 |
| Chat management | Rename, pin, archive, fork | ⬜ not started |  | IDX-900 |
| Terminal | Phone terminal with a confirmation per command | ⬜ not started |  | IDX-902 |
| Wake a sleeping Mac | Say why unreachable and wake the Mac | ⬜ not started |  | IDX-894 |

## Remote / pairing

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Enable phone access | Settings switch; off by default, host listens only when on | ✅ done | apps/renderer/src/settings/PhoneSettings.tsx | IDX-624 |
| QR and typed code | Show pairing code: QR plus 8-character code, one use, 10 minutes | ✅ done | apps/host/src/phone/pairing.ts | IDX-624 |
| Tailscale path | Detects Tailscale, shows the serve command, pairs over HTTPS | ✅ done | apps/host/src/phone/tailscale.ts | IDX-624 |
| Home Wi-Fi path | Optional unencrypted LAN listening for trying it at home | ✅ done | apps/renderer/src/settings/PhoneSettings.tsx | IDX-624 |
| Paired phones list | Lists phones with last used, connected now; Remove with confirm | ✅ done | apps/renderer/src/settings/PhoneSettings.tsx | IDX-624 |
| Phone alerts rows | Per-phone alerts switch, per-kind toggles, test alert, reset | ✅ done | apps/renderer/src/settings/PhoneAlerts.tsx | IDX-1165 |
| New chats default access | Setting for what phone-started chats may do | ✅ done | apps/renderer/src/settings/PhoneAccessDefault.tsx |  |
| Gateway guard | Method allow-list, rate limits, Host check, revoked phone socket closed | ✅ done | apps/host/src/phone/gateway.ts | IDX-624 |
| Version compatibility probe | Phone asks the Mac its version before sending a code | ✅ done | apps/host/src/phone/gateway.ts | IDX-746 |
| Web Push channel | VAPID web push with node crypto only; names never message text | ✅ done | apps/host/src/phone/web-push.ts | IDX-624 |
| Android alert token store | Stores an Expo push token; sending is deferred | 🟡 partial | apps/host/src/phone/fcm.ts | IDX-997 |
| Quiet when at the Mac | No alerts while you are at the Mac, from presence samples | ✅ done | apps/host/src/phone/mac-presence.ts | IDX-674 |
| Link crypto package | Noise handshake, pairing QR, Ed25519 keys, fingerprint words | 🟡 partial | packages/link/src/index.ts | IDX-1185 |
| Relay service (Use anywhere) | Cloudflare Worker forwards encrypted frames; not deployed | 🟡 partial | services/relay/README.md | IDX-1185 |
| Host link to a paired phone | Mac dials the relay and serves a paired phone | ⏳ in PR | PR #963 | IDX-1185 |
| Use anywhere settings page | Settings page to turn on Use anywhere | ⏳ in PR | PR #983 | IDX-1185 |
| Keep Mac awake for phone | Keeps the Mac awake for phone access while charging | ⏳ in PR | PR #962 | IDX-1185 |
| One-step pairing | Pair in one step and hand a chat to the phone from its menu | ⬜ not started |  | IDX-936 |
| Phone settings lead with prose | Settings ▸ Phone opens on setup prose, not state | 🟡 partial | apps/renderer/src/settings/PhoneSettings.tsx | IDX-1099 |

## Headless host

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| Headless mode flag | host runs with --headless, no window, own data folder | ✅ done | docs/headless-host.md | IDX-701 |
| Bind rules | Loopback or Tailscale addresses only; anything else exits | ✅ done | docs/headless-host.md | IDX-701 |
| host.json connect file | Port and token file at mode 0600; connect with ws and token | ✅ done | docs/headless-host.md | IDX-701 |
| Secrets on Linux | Secret Service or an owner-only key file, with warnings | ✅ done | docs/headless-host.md | IDX-701 |
| systemd user service | Unit file keeps the host running after logout | ✅ done | docs/headless-host.md | IDX-701 |
| Smoke checks | Native and Docker scripts prove start, restart and persistence | ✅ done | docs/headless-host.md | IDX-701 |
| Remote pairing for headless | One-time code to device token for a remote host is not built | ⬜ not started | docs/headless-host.md | IDX-701 |

## Host & RPC

| Feature | What it does | Status | Evidence | Ticket |
|---|---|---|---|---|
| settings | settings.get, settings.set, settings.reset for host-stored settings | ✅ done | apps/host/src/router.ts |  |
| project | project.create, project.open, project.archive, project.createSandbox, project.promote | ✅ done | apps/host/src/router.ts |  |
| session | session.create, session.send, session.interrupt, session.fork, session.rewind, session.snapshotRestore | ✅ done | apps/host/src/router.ts |  |
| account | account.create, account.diagnose, account.models, account.usage, account.setSharing | ✅ done | apps/host/src/router.ts |  |
| cli checks | claude.check, gemini.check, grok.check, cursor.check, kimi.check, opencode.check, codex.check, dsh.check | ✅ done | apps/host/src/router.ts |  |
| files and git | files.tree, files.read, git.status, git.commit, git.undoCommit, branch.badges | ✅ done | apps/host/src/router.ts |  |
| worktree | worktree.copies, worktree.preview, worktree.remove, worktree.undo, worktree.setupSet | ✅ done | apps/host/src/router.ts |  |
| pr and jira | pr.create, pr.checks, pr.rerunFailed, jira.issue, jira.tag | ✅ done | apps/host/src/router.ts |  |
| recall and search | recall.search, recall.read, recall.rebuild, search.status, search.rebuild | ✅ done | apps/host/src/router.ts |  |
| db and backups | db.backupNow, db.setBackupKeep, db.status | ✅ done | apps/host/src/db/database.ts |  |
| usage | usage.status, usage.activity, usage.timeline, usage.spend, usage.export | ✅ done | apps/host/src/router.ts |  |
| approvals and trust | approvals.log, approvals.alwaysAsk, approvals.bypassLog, trust.rules, trust.removeRule | ✅ done | apps/host/src/router.ts |  |
| observer and supervisor | supervisor.list, attention.list, attention.dismiss, processes.list | ✅ done | apps/host/src/router.ts |  |
| snooze and limits | snooze.set, snooze.wake, limitResume.arm, schedule.list | ✅ done | apps/host/src/router.ts |  |
| phone gateway | phone.configure, phone.startPairing, phone.revoke, phone.alerts, phone.status | ✅ done | apps/host/src/phone/phone-service.ts |  |
| mcp | mcp.status, mcp.toggle, mcp.reconnect, mcp.call, mcp.undo | ✅ done | apps/host/src/router.ts |  |
| intel, memory, lessons | intel.apply, intel.preview, context.read, lesson.add, lesson.search | ✅ done | apps/host/src/router.ts |  |
| instructions and rules | instructions.apply, rules.get, defaults.get, defaults.set | ✅ done | apps/host/src/router.ts |  |
| labs | labs.get, labs.set | ✅ done | apps/host/src/router.ts |  |
| yantra import | yantra.detect, yantra.projects, yantra.add | ✅ done | apps/host/src/yantra-import/index.ts |  |
| diagnostics and health | diagnostics.info, health.summary, syncCheck.run, smoke.last, secrets.reset | ✅ done | apps/host/src/router.ts |  |
| found folders and outside chats | found.scan, found.list, outside.list, outside.open | ✅ done | apps/host/src/router.ts |  |
| orchestration and compare | orchestration.delegate, compare.start, compare.keep, bgAgents.list | ✅ done | apps/host/src/router.ts |  |
| time ledger | time.summary, time.export, time.insights | ✅ done | apps/host/src/router.ts |  |
| terminal and windows | terminal.open, terminal.write, window.list, view.open | ✅ done | apps/host/src/router.ts |  |

## Open PRs that add no new feature (fixes, polish, tests, tooling)

| PRs | Ticket | What |
|---|---|---|
| #1066, #1063, #1008, #982, #866 | IDX-1192, IDX-1191, IDX-1178, IDX-1152 | Look polish: measured row scale, quieter chat frame, desktop gaps, CLI mark placement |
| #1065, #1036, #1022, #1050, #1051, #1045, #1046 | IDX-1191 | Browser hover text replaced by the kit tooltip; Settings, menus and toasts match Claude |
| #1061, #1060, #1059, #1058, #1057 | IDX-1192 | Screen lab (Storybook): stories for Settings pages, chat states, main pages, panel, unhappy paths |
| #1056, #1055, #1054, #1053, #1052, #1047, #1042, #1041, #1037, #1035, #1034, #1032, #1030, #1029, #1028, #1026, #1025, #1024, #1023 | IDX-1196 | Bug fixes and tests: chat races, streaming redraw, settings write order, phone queue, host leaks and path escapes, layout at min size, quit and update safety, control names, CLI stream errors |
| #1049, #1040, #1031, #1027 | IDX-1193 | Phone tests, phone web preview of every screen, shared tokens for iPhone |
| #1048 | IDX-1168 | Cut the first window script (startup speed) |
| #1043, #1039, #1019 | IDX-1194 | One motion scale for the kit; balanced surface steps and light line contrast; chat wording |
| #1033, #1006, #986 | IDX-1195, IDX-1189 | Release and live-check reliability; Linux live-suite trial |
