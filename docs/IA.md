# IDX information architecture (IA)

Ticket IDX-1207. Basis: `origin/dev` 38d07fb53, read from code (nothing run); open PRs and Jira read 20 Nov 2026. Companion: [FEATURES.md](FEATURES.md). Evidence paths are from the repo root (`apps/…`, `packages/…`). Short names such as `sidebar/NeedsYouRail.tsx` are under `apps/renderer/src/`. Labels in quotes are the exact UI strings.

## 1. Map at a glance

| Surface | Top level | Count |
|---|---|---|
| Desktop | Sidebar nav: New chat, Search, then the work groups (Needs you, To review, Working) and the lists; foot icons Activity and Settings (the phone until one is paired; Home while the work column is off) | IDX-1899: Memory opens from Settings ▸ Tools and memory and ⌘K |
| Desktop views in the store | chat, home (Inbox), projects, archive, activity, chats, tiles, settings, cockpit (dead alias) | 9 ids, 8 reachable |
| Desktop Settings | 10 entries + Advanced (Labs, Diagnostics, About) | 13 pages |
| Desktop right panel | Files, Browser, Changes, Terminal, Details | 5 tabs |
| Phone web | Tabs Inbox, Projects; Settings by gear | 2 tabs, 12 screens |
| iOS | Tabs Inbox, Projects; Settings by gear | 2 tabs, 13 screens |

## 2. Desktop site map

### 2.1 Regions of the main window

| Region | Holds | Shown when |
|---|---|---|
| Top bar | Window controls, project tab strip, "N need you" button, update pill, More menu (Search, tiles, windows) | Strip only with 2+ projects and not in Settings; title only for settings, home, projects, chats, archive, tiles |
| Sidebar | Nav rows, Needs you rail, "This project" chats, "Open projects" / "Other projects", Chats with no project, parked and snoozed folds, footer (Settings, usage meter) | Hidden by Cmd+B; swapped for the Settings list inside Settings |
| Main | One view from section 2.2 | Always |
| Chat header | Title, status, branch, meter, CLI/terminal switch, menu | Chat view only |
| Composer | Message box, CLI/model/mode chips, attach, send/stop, queue | Chat view and New chat page |
| Right panel | Files, Browser, Changes, Terminal, Details | Chat view with a project |
| Terminal drawer | Quick shell | Chat view only |

### 2.2 Places, settings, panels, overlays, windows

| Place | How you reach it | Why it exists | Back / exit | Notes |
|---|---|---|---|---|
| View chat | Default view; sidebar chat row, New chat (sidebar, Cmd+N, Cmd+T, More menu), palette, any chat link, notification click, Dock menu rows | The work surface: transcript, composer, chat columns, terminal drawer | Cmd+W closes the focused thing; Back to chats from any page; Cmd+[ and Cmd+] walk history | Title row shows the chat's own header (drawn into the `topbar-chat` slot); "New chat" page when no chat is open (HomeHero); right panel and drawer only here |
| View settings | Sidebar gear "Settings", Cmd+, , app menu "Settings…", palette "Open settings", palette setting hits, guide topic "Open in Settings", About menu | Preferences, accounts, Trust, Labs, Diagnostics, About | Esc or "Back to <place>" (SETTINGS_NAV.copy.backTo); returns to `settingsReturn` view | Drawn as an overlay (SettingsShell) over the previous view, not a replacement; top bar shows title "Settings"; at 1024 px the list becomes a Select "Settings page" |
| View chats | Palette "All chats with no project…" and "All chats in <project>…", sidebar "View all N chats", `openBrowser({kind:'chats'})` | Searchable list of every chat of one project or no-project | Esc or back arrow labelled "Back to chats" (ACTION_COPY.backToChats) | Duplicate of Projects ▸ "All chats…" drill-down (same ChatBrowserList); no-project case without a focused project is redirected to Projects; top bar title "Chats"; footer repeats "Back" with Cmd+W |
| View archive | Palette "Archive" / "Archive (N)", Ctrl+Cmd+A, project menu "Archive of this project (N)", toast "Archive" links, `openArchive()` | Restore or delete hidden projects, sandboxes and chats | Click any Projects tab or Back to chats; Settings alias `archive` also lands here | Alias: renders ProjectsPage with Archived tab; store keeps `view:'archive'` until a tab is clicked; top bar title "Archive" while Projects page title is "Projects"; no sidebar entry any more (IDX-1165) |
| View activity | Sidebar nav row "Activity", Cmd+Shift+Y, palette "Activity" / "Where did my time go" / "Open Usage", Settings aliases `usage` and `time`, Inbox near-limit line | Limits, cost, scheduled work, time in one place | No back control; leave through sidebar nav, Cmd+0, or a go-key | Top bar has no title for it (TOP_BAR.viewTitle lacks `activity`); replaces Settings Usage, Activity panel and Time view; region `time` scrolls to the Time region |
| View projects | Sidebar nav "Projects", Cmd+0 or Cmd+Shift+H, palette "Projects", tab strip, "Past chats" palette command, Settings alias | Manage every project, find old chats, restore archived | Sidebar nav, Back to Projects (inside drill-down) | Three tabs; menu id `projects.go` label is "Projects" while old docs call it Home; ProjectsPage max width fixed (LAYOUT.projectsColumnWidth) |
| View home | Sidebar nav "Inbox", Cmd+Shift+I, top-bar "N need you" button, Dock menu, `actions.openHome()`; a main window lands here | The Inbox: Needs you, Working, Done today | Sidebar nav or any go-key | Store id is `home` but label everywhere is "Inbox" (InboxPage, `data-home-page`); config file still named config-home.ts and HOME_PAGE; palette still matches words board, home, cockpit |
| View tiles | Top-bar More menu "Show projects as tiles" (needs two or more projects), palette tile commands, Window menu tile items | Several projects side by side in one window | More menu "Back to one project" | Only one entry point; no shortcut; no sidebar row; top bar title "Tiles"; tile commands run only while this view shows |
| View cockpit | Not reachable; legacy id | Old Board | Not applicable | Alias of `home`: a store subscription rewrites `cockpit` to `home` (actions.ts line 376); `openCockpit()` calls openHome; COCKPIT.nav "Board" and "Open the board" kept in config-cockpit.ts; Sidebar `onInbox` still tests both ids |
| Settings General | Settings list, palette hits, aliases `chats`, `instructions`, `context` (scroll into General or Rules) | Window, sidebar, chat columns, tabs, keep awake, links, project tab switches | Esc to previous place | 10 entries plus Advanced group (SETTINGS_NAV); labels: General, Notifications, Appearance, Keyboard, Accounts & CLIs, Connections, Phone, Rules & memory, Trust, Data |
| Settings Advanced | Settings list "Advanced" group | Labs, Diagnostics, About | Esc | Labs (switches, many already finished), Diagnostics, About (updates, What's new, Install previous version); alias `notices` opens About ▸ Notices |
| Settings Keyboard | Settings list "Keyboard"; section id is `shortcuts` | All shortcuts and their editing | Esc | Id `shortcuts`, label "Keyboard"; the overlay Cmd+/ is called "Keyboard shortcuts"; long list with no own search (IDX-1100) |
| Settings aliases | `actions.openSettings with an old id such as usage, time or archive` | Old links keep working after wave 4 | Lands on target place | `usage` goes to Activity, `time` to Activity time region, `archive` to Projects Archived tab, unknown id to General (SETTINGS_ROUTES) |
| Projects tab Projects | Projects page default tab; badge shows project count | Table of every project | Other tabs | Columns Name, Path, Chats, Last activity, Window, Actions; State column only when something needs saying; sorts Recent, Name, Needs you |
| All chats ▸ Outside | All chats page (⌘⇧K) filter Outside; palette "Past chats" | Every CLI-saved chat on this Mac: search in their words, by folder, by tool, Resume | Another filter | IDX-1899: was a tab of Projects |
| Projects tab Archived | Projects page tab; Archive aliases; badge shows archived count | Restore or delete archived items | Other tabs | Columns Name, Kind, Project, Archived, by; chats never deletable |
| A project's chats | Row action "All chats…" or the "No project · N chats" row on Projects | The All chats page, scoped to that project or to no project | Back | IDX-1899: one page lists chats; Projects has two tabs, Active and Archived |
| Projects legacy tabs | `noProject` and `found` ids from older links | Old Chats-with-no-project and Found folders tabs | Normalised to Projects tab or Add dialog | PROJECTS_PAGE.tabs still carries `noProject: 'Chats with no project'`; Found folders now lives in Add project dialog "Found on this Mac" |
| Right panel Files | Panel tab, Ctrl+Cmd+1, palette "Show Files", file links | Browse and open project files | Close panel (Cmd+J, Cmd+W) | Same folder is also browsable from Projects and the file menu; Details also shows file previews (IDX-1102) |
| Right panel Browser | Panel tab, Ctrl+Cmd+2, palette, link chooser "built-in browser", dev server rows | Test pages, Reports, Sites, annotate | Cmd+W closes a tab; panel closes with last tab | Modes Sites and Reports; start page; opens blank for some (IDX-1103); `Search all Browser tabs` Cmd+Shift+A |
| Right panel Changes | Panel tab labelled "Changes" (REVIEW.copy.tabLabel); Ctrl+Cmd+3; palette "Show Diff"; ship commands | Review and ship the chat's changes | Close panel | Tab id is `diff`, label "Changes", shortcut label "Show Diff", pop-out kind `diff`, DiffView stub kept for pop-outs |
| Right panel Terminal | Panel tab, Ctrl+Cmd+4, palette, "New terminal" | Long-running shells and CLI terminals | Cmd+W closes a tab | Same registry as drawer and the chat's "Show as <CLI>"; empty state is a second page (IDX-1062) |
| Right panel Details | Panel tab, Ctrl+Cmd+5, chips in chat, palette "Show Details" | Items opened from chat: files, steps, agents, memory, layers | Esc returns to the chip; w closes item | Fifth tab; nothing opens by itself; views Timeline, Layers, Memory, Loaded by CLI |
| Terminal drawer | Ctrl+` , palette "Toggle terminal drawer", chat terminal menu | Quick shell under the chat | Ctrl+` or Cmd+L returns to the composer | Only in chat view; same PTY registry; Esc belongs to the shell |
| Chat terminal view | Header control "Show as <CLI>", palette "Show terminal", Cmd+Opt+T "New chat in terminal" | See the chat as its real CLI | "Back to chat" or Cmd+Shift+. | Called Chat or Terminal switch in docs, "Show as Claude" and "Back to chat" in UI; chat and CLI choice also in composer (IDX-1061) |
| Overlay Command palette | Cmd+K; top-bar More "Search…"; Dock menu "Search…" | Search and run everything | Esc | Modes: all, projects ("Go to a project"), switch ("Switch project or chat", Cmd+P), recent ("Open a recent project or chat"); placeholder "Search projects, chats and commands" |
| Overlay Shortcuts guide | Cmd+/ , Help ▸ Keyboard Shortcuts, palette "Keyboard shortcuts" | Learn keys by area | Esc | No sidebar icon any more (IDX-1159); duplicates Settings Keyboard |
| Overlay In-app Guide | Help ▸ Guide, palette "Guide" | Eight short topics | Close | Labs "Guide" (on); each topic links to a Settings page |
| Overlay Past chat viewer | Palette hit under "Past chats" or "From terminal" | Read a past chat read-only | Close | Can quote a message into a draft; "Open the chat" opens it |
| Overlay Snooze picker | Chat menu "Put away" ▸ Pick a time… | Choose a wake time | Cancel | Date picker arrives with #1062 |
| Overlay Fork to another CLI | Chat menu "Fork to another CLI…" | Start a hand-off chat on another CLI | Cancel | Behind Labs memory record (on) |
| Overlay Close project confirm | Tab ×, project menu "Close project", Cmd+W on a tab | Close a project that has working or waiting chats | "Keep open" default | Chats keep running either way |
| Overlay Add project dialog | Projects "Add project", Cmd+O "Add Folder as Project…", palette | Add a folder or pick a found one | Close | Also accepts a folder dropped on the window |
| Overlay Open now | Project menu More ▸ Open now…, palette | List and close everything a project has open | Close | Close many shows one confirm then one Undo toast |
| Overlay Background agents | Project menu More ▸ background agents | See the Claude CLI's own background agents | Close | Shown only for projects the feature allows |
| Overlay Chats started elsewhere | Sidebar "N started elsewhere", project menu, palette hits | Preview or adopt terminal chats | Close | Same words "Started elsewhere" and "From terminal" for one concept |
| Overlay Link chooser | Click a link with "Ask each time" | Pick built-in or your browser | Esc opens nothing | Remember per site; listed in Settings General |
| Overlay Report an Issue | Help ▸ Report an Issue… | Build a diagnostic zip | Close | Nothing is uploaded |
| Overlay Yantra picker | Palette, Dock menu, Settings Data (only when Yantra data exists) | Import old projects | Close | Temporary (IDX-114) |
| Overlay First-run card | A fresh data folder only | Show CLI readiness | Dismiss | Always on now; macOS permissions walk waits for it |
| Overlay What's New card | After an update only | Tell what changed once | Goes away by itself | Same list in Help ▸ What's New and Settings About |
| Overlay Delegate dialog | Details sub-agent board "Delegate…" | Start a child chat on a CLI | Cancel | Opened from the sub-agent board in Details (ChildrenBoard) |
| Overlay Try it N ways | Palette "Try it N ways" with a project in front | Run a prompt in several copies | Cancel | Command shown only with a project open |
| Screen Recovery | Replaces the whole app when the host refuses idx.db | Safe exits for a damaged database | Choose an exit | No menus; no data deleted |
| Screen Start failure | Replaces a chat that did not start | Retry the start | Pick another CLI or chat | Registers the failure so New chat does not reopen it |
| Screen Boot | Window launch | Show "Starting IDX…" | Automatic | Draggable; keys queue |
| Window Pop-out view | Cmd+Opt+N, chat menu "Pop out to new window", panel menu "Pop out panel" | One view in a slim window (chat, terminal, diff, file, Browser tab) | Dock back (Cmd+Opt+B) or close window | Header "title — project", own attention dot; no sidebar, strip or panel; shortcut gaps tracked in IDX-1000 |
| Window Project window | Project menu "Open in new window", Cmd+Enter in palette, drag a tab out | One project alone | Re-attach (Window menu) | Sidebar swaps nav rows for a project switcher; "Lock Window to Its Project" in Window menu |
| Window Main window | New window, Cmd+Shift+N | Several projects as tabs | Cannot be closed by Cmd+W | Lands on Inbox |
| Menu bar | Native: App, File, Edit, View, Chat, Project, Go, Window, Help | Every key action has a menu path | Not applicable | Go menu: Projects, Activity, Inbox, Next Needs You, Previous or Next Project, Switch Project…, Project 1..9; Window menu also holds tile and lock commands |
| Dock menu | Right-click Dock icon | Quick jumps | Not applicable | Rows: Needs you (N), Pinned, Recent, New Chat, New Sandbox, Search…, New Window; "All that need you…" |
| Top bar More menu | Ellipsis in the top bar | Hidden extras | Esc | Holds Search…, Open a project as a tab, tiles toggle, window rows, keep-awake note; New chat only when the sidebar is hidden |

### 2.3 Settings pages and routes

| Place | How you reach it | Why it exists | Back / exit | Notes |
|---|---|---|---|---|
| Settings (whole) | ⌘, (settings.open), App menu Settings…, ⌘K Settings group, sidebar footer, chat setup notices | One place for preferences | Esc, ⌘W or Back to the place you came from (Back to chat/Inbox/Projects/Activity) | One 760-wide centred column; 10 entries plus closed Advanced group (SETTINGS_NAV) |
| Settings search | Box at top of the rail; ⌘K lists up to 8 settings; results list in main pane (40 max) | Find a setting or place without knowing its page | Esc clears the box; Enter opens page and rings the row for 2.4 s | A place (Activity, Projects) outranks a setting that merely mentions the word; IDX-1096 says two search boxes confuse |
| General | Nav row General; ⌘K; alias chats opens General and rings smartTitles | Daily behaviour of the app | Esc or Back | Default target for any unknown id (resolveSettingsTarget) |
| Notifications | Nav row Notifications; ⌘K | Every alert and where it goes (Mac, watch, spend, email, phone) | Esc or Back | IDX-1022 wants one Tell me page for Mac, phone and email; per-phone alert rows still also sit on Phone |
| Appearance | Nav row Appearance; ⌘K; View zoom keys change Display size per window | Look of the app and chat list | Esc or Back | Long page; Advanced fold holds Replies and Sidebar sections |
| Keyboard | Nav row Keyboard (id shortcuts); ⌘K; shortcuts guide key | Message box keys, hints, read-only shortcut list | Esc or Back | Rebinding not built; filter box only on this page |
| Accounts & CLIs | Nav row Accounts & CLIs (id profiles); ⌘K; deep links from 9 call sites (setup notices, account chips, limit cards, sidebar) | Install state, paths and accounts per CLI | Esc or Back | Head has Detect all and Add account; Not installed CLIs fold away |
| Connections | Nav row Connections; deep link from MCP and CLI bridge notices | MCP servers, Jira, Let CLIs talk to IDX, past-chat tools | Esc or Back | Labs links phrases to this page |
| Phone | Nav row Phone; Continue on phone in a chat header; pairing prompts | Pair and manage phones | Esc or Back | Advanced fold holds Tailscale setup; PR #983 adds a Use anywhere page |
| Rules & memory | Nav row Rules & memory; aliases instructions and context reveal their section | Working rules, shared instructions, context pointers, lessons | Esc or Back | Applies to picker also chooses whose templates the Advanced fold edits |
| Trust | Nav row Trust (id permissions); Approve for me row in mode menu; project menu Trust... | How much the agent may do without asking | Esc or Back | Mac permissions moved to Diagnostics; email rows moved to Notifications |
| Data | Nav row Data; Help Uninstall; alias archive leaves to Projects Archived | Backups, search, import, storage, removal | Esc or Back | Rebuild indexes lives on Diagnostics |
| Advanced group | Closed group under the 10 entries in the nav (Labs, Diagnostics, About) | Rarely used or risky pages | Click again to close | Label comes from SETTINGS_NAV.copy.advanced |
| Labs | Advanced nav row; deep link from Settings text (phrases link to pages) | Switch features Off, Limited or On | Esc or Back | Limited means only chosen projects; 11 live rows |
| Diagnostics | Advanced nav row; Report an issue; start-failure screen | Health, running jobs, supervisor, logs, versions, permissions, PATH | Esc or Back | Head has Refresh, Show logs, Report an issue |
| About | Advanced nav row; App menu About; Install previous version | Version, updates, links, licence | Esc or Back | Sub-view notices opens Third-party notices with its own way back to About |
| Advanced fold (row level) | Closed fold at the foot of General, Notifications, Appearance, Accounts & CLIs, Rules & memory, Data, Phone | Hide rare rows | Click the fold title | Title shows count: Advanced · N settings; search opens it and rings the row |
| Reset | Row dot and reset in each row; Reset this page in the page menu, shown only when something differs | Return to defaults without hunting | Undo toast 5 s | Reset never touches sign-in, accounts, per-project trust or stored credentials; IDX-1067 says reset sits on every title row |
| Alias: usage | resolveSettingsTarget sends to Activity | Usage numbers are a place, not a setting | Back | settings/routes.ts SETTINGS_ROUTES |
| Alias: time | Sends to Activity time region | Time ledger is on Activity | Back | settings/routes.ts |
| Alias: archive | Sends to Projects Archived tab | Archived projects live with projects | Back | settings/routes.ts |
| Alias: chats | Opens General and rings smartTitles | Old Chats page folded into General | Back | settings/routes.ts |
| Alias: instructions | Opens Rules & memory, section Shared instructions | Old Instructions page folded in | Back | settings/routes.ts |
| Alias: context | Opens Rules & memory, section Context pointers | Old Context page folded in | Back | settings/routes.ts |
| Alias: notices | Opens About sub-view Third-party notices | Notices sub-page of About | Back to About | settings/routes.ts |
| Unknown id | Lands on General | No dead links from stored ids | Back | resolveSettingsTarget |
| Usage settings place | Footer meter menu Hide limits meter; Activity Limits Set balance | Controls live where the thing is used | n/a | config-settings-homes.ts kind place |

## 3. Phone web map

| Screen | How you reach it | Why it exists | Back / exit | Notes |
|---|---|---|---|---|
| Inbox (home) | Bottom tab "Inbox"; route #/ | Triage: what needs you, what works, what finished | Is a tab root; none | Title "Inbox"; sections "Needs you", "Working", "Done today"; buttons "New chat", "Settings"; search "Search chats and projects" |
| Projects | Bottom tab "Projects"; #/projects | Browse all projects | Tab root | Row facts "N chats", "N need you", "N running"; button "New project" |
| Project | Tap a project row; #/p/<id> | One project's chats, branch, results | Header back arrow | Button "New chat"; section "Recent results" |
| Chat | Tap any chat row or alert; #/c/<id> | Read, reply, approve | Header back arrow | Composer chips for model and mode; buttons "Send", "Stop", "Dictate", "Latest" |
| Changes | "See changes" on a result; #/c/<id>/changes/<id> | Read-only diff of one answer | Header back arrow | Title "Changes"; footnote "Read only. Undo and revert are on your Mac." |
| New chat | "New chat" on Inbox or Project, key n, share target; #/new-chat | Start a chat | "Cancel" in sheet | Sheet fields "Project", "CLI", "Model", "Mode", "What should it do?", "Start from"; button "Start" |
| New project | "New project" on Projects; #/new-project | Add a folder or sandbox as a project | Header back arrow | Button "New sandbox"; list "Search folders" |
| Settings | Gear "Settings" on Inbox; #/settings | Mac status, alerts, usage, appearance | Header back arrow | Groups "Paired Macs", "This phone"; rows "This Mac", "Alerts", "Usage", "Appearance"; no Remove Mac (done on the Mac) |
| Alerts | Settings row "Alerts"; #/alerts | Turn on Web Push alerts and choose kinds | Header back arrow | Buttons "Turn on alerts", "Send a test alert", "Turn off alerts on this phone" |
| Usage | Settings row "Usage"; #/usage | Account limit meters | Header back arrow | Title "Usage"; not a tab |
| Pairing page | Any unpaired browser; /pair | Pair this phone with a code | None; Pair button | Title "Pair this phone"; fields "Pairing code", "Name for this phone"; button "Pair" |
| Browser chat | /desktop on the Mac address | Wide two-column browser chat | None | Title "Chats"; behind Lab switch |

## 4. iOS map

| Screen | How you reach it | Why it exists | Back / exit | Notes |
|---|---|---|---|---|
| Inbox | Bottom tab "Inbox" (root tab shell) | Triage: needs you, working, done | Tab root; none | Large title "Inbox"; system search "Search chats, projects, messages"; icons "Settings" (gear), "New chat" (plus); row "See finished results" |
| Projects | Bottom tab "Projects" | Browse all projects | Tab root | Field "Filter projects"; sections "Pinned", "All, by last activity"; pull to refresh |
| Project | Tap a project row | One project's chats, branch, results | Chevron or swipe back | Button "New chat"; section "Recent results"; keeps tab bar |
| Chat | Tap a chat row or alert link idx://chat/<id> | Read, reply, approve | Chevron or swipe back | Chips model and mode open chat settings sheet; buttons "Send", "Stop" |
| Chat settings sheet | Tap model or mode chip | Switch mode and model | "Done" | Bypass confirm exists but Bypass refused from the phone |
| Changes | "See changes" on result | Read-only diff | Chevron or swipe back | Same words as web |
| New chat | Plus icon in Inbox, "New chat" in Project, empty state | Start a chat | Chevron or swipe back | Pushed screen, not a sheet; modes exclude Bypass; no New project |
| Results | Inbox row "See finished results" | Latest finished answer per chat | Chevron or swipe back | Title "Results"; empty "No finished answers yet."; web has no Results screen |
| Result | Tap a row in Results or Project | One answer: summary, checks, files, next step | Chevron or swipe back | Buttons "Reply", "See changes" |
| Settings | Gear "Settings" on Inbox; Mac card "Mac and phone settings" | Mac, appearance, alerts, versions, remove Mac | Chevron or swipe back | Rows "Appearance" System/Light/Dark, "Usage", "About", "Remove this Mac"; alert switches say "Not on this iPhone" |
| Usage | Settings row "Usage" | Account limit meters | Chevron or swipe back | Not a tab |
| Pairing | Shown when no Mac is paired | Pair with the Mac | None; "Cancel" while scanning | Title "Pair with your Mac"; buttons "Scan the code", "Type the address and code", "Pair" |
| Update needed | Shown when app or Mac version mismatch | Block with a fix | "Try again", "Use in Safari", read-only | Titles "Update IDX on your Mac" / "Update this app" |

### 4.1 Phone web vs iOS vs desktop

| Thing | Phone web | iOS | Desktop |
|---|---|---|---|
| Tab names | Inbox, Projects (labels, route home) | Inbox, Projects (tab ids inbox, projects) | Projects row; Inbox and Activity foot icons in sidebar |
| Third place for Usage | Settings row "Usage" (page #/usage) | Settings row "Usage" | Activity view |
| Settings entry | Gear "Settings" in Inbox header | Gear "Settings" in Inbox header and Mac card | Settings page and Settings ▸ Phone |
| Results screen | none (Result card in chat and Inbox) | "Results" screen via "See finished results" | none (Inbox rows) |
| New chat form | Sheet with templates and model search | Pushed screen with templates | Full New chat page |
| New project | Yes, "New project" with folder or sandbox | No | Yes |
| Alerts | "Alerts" screen with Web Push | Switches say "Not on this iPhone" until APNs PR 1010 | Notifications ▸ Phone alerts per phone |
| Message-text search | No (titles only) | Not wired (host call exists, no screen) | Search page |
| Search entry | Inline field "Search chats and projects" | Header system bar "Search chats, projects, messages" | Command palette |
| Navigation | Hash routes, header back arrow | Native stack, swipe back, chevron | Sidebar and tabs |
| Remove paired Mac | No; done on the Mac | "Remove this Mac" in Settings | "Remove" in Paired phones |
| Done section | "Done today" (24 h) | "Done" (24 h) | none on phone-scale |
| Dictation | Browser "Dictate" | None | Desktop dictation |
| Share into app | Yes, web share target to New chat | No | n/a |
| Haptics | 15 ms vibration | expo-haptics | n/a |
| Bypass from phone | Refused (mac-only) | Refused; Bypass not offered at New chat | Allowed with confirm |
| Wide layout | Inbox beside chat | Portrait phone only (supportsTablet false) | Full window |
| Always allow | Yes ("Always allow") | No | Yes (rules) |
| Snoozed list | "Put away" list in Done section | Old Inbox.tsx only; InboxV2 has no put-away fold | Sidebar parked and snoozed |

## 5. Navigation rules today

| Rule | What happens | Evidence |
|---|---|---|
| One main view at a time | `view` in the store picks the main area; Settings draws over the previous view | apps/renderer/src/app/App.tsx, store/store.ts:26 |
| Settings is an overlay with its own list | The sidebar slot becomes the Settings list; Esc or "Back to <place>" returns to `settingsReturn` | settings/SettingsNav.tsx |
| Old ids never dead-end | Any unknown or retired Settings id lands on General; `usage`, `time` go to Activity; `archive` goes to Projects ▸ Archived; `cockpit` is rewritten to `home` | settings/routes.ts; store/actions.ts:376 |
| Back is by label | "Back to chats" (one label for Settings, Archive, browsers); inside Projects "Back to Projects" | ACTION_COPY.backToChats |
| Cmd+W closes the focused thing only | Tab, panel or window, by focus; "Nothing to close" note when none | FOCUS_KEYS, keys/shortcuts.ts |
| Cmd+T follows focus | New chat, terminal or Browser tab depending on the focused area; controls that always make a chat say "New chat" | SIDEBAR_NAV.copy comment, IDX-469 |
| Esc is layered | Closes the open layer; then sends queued messages; stops a turn only if "Stop with a single Esc" is on; Esc Esc rewinds | SHORTCUTS turn.stopAsk, rewind.open |
| Project tabs need 2+ projects | The strip is hidden with one project and in Settings | app/App.tsx showTabs |
| Cmd+1..9 jump to project N; Cmd+Shift+[ ] step projects; Ctrl+Tab goes to recent | Project switching has four keys | SHORTCUTS project.* |
| Go keys | Cmd+0 or Cmd+Shift+H Projects; Cmd+Shift+Y Activity; Cmd+Shift+I Inbox; Ctrl+Cmd+A Archive | SHORTCUTS |
| Pop-outs are slim windows | One view, no sidebar or strip; Dock back returns it | views/ViewWindow.tsx |
| A main window lands on Inbox | A project window lands in its project | B-ia Window rows |
| Phone: hash routes (web), native stack (iOS) | Header back arrow (web), chevron or swipe (iOS); two tabs only | apps/phone/src/app.tsx; apps/mobile/src/nav.tsx |

## 6. IA problems found

Ranked by how much each costs a daily user. Rows 1 to 10 are the top ten.

| # | Problem | What was seen | Evidence | Tickets |
|---|---|---|---|---|
| 1 | Landing place has four names | Store id `home`, UI "Inbox", legacy `cockpit` / "Board" (palette still matches home, board, cockpit), and Projects is bound to Cmd+Shift+H (H for Home). A new page cannot be named without picking a side. | apps/renderer/src/store/store.ts:26; config-cockpit.ts; palette/CommandPalette.tsx:63; SHORTCUTS projects.go | IDX-1111 |
| 2 | Needs you is shown in five places | Sidebar rail and the same chat again in its project, Inbox page, top-bar "N need you" button, Dock menu and window title count. The top bar count splits "Failed" from "need you". | sidebar/NeedsYouRail.tsx; shell/TopBar.tsx; app/useNeedsYouSurfaces.ts | IDX-1048, IDX-1108, IDX-1049, IDX-1050 | IDX-1899: with the work column on, the foot bell and the count under the Projects title are gone. |
| 3 | Six lists of chats, no single "all my chats" | Chats view, Projects "All chats…" drill-down (same list), Projects ▸ Past chats (CLI-saved, other source), Archived tab, "N parked" and "N snoozed" folds, "N started elsewhere". A user cannot tell which one holds a given chat. | browse/Browser.tsx; projects/ProjectsPage.tsx:70; sidebar/ParkOldChats.tsx | IDX-1108 | IDX-1899: the Projects lists merged into the All chats page. |
| 4 | Five ways to remove a chat from view | Park ("Done with this"), "Put away", Snooze, Archive, Close project. Words differ from the code (`park`, `putAway`, `snooze`) and between Labs, menus and settings. | CHAT_ACTIONS in packages/protocol/src/config.ts; Labs chats.auto-park |  |
| 5 | Usage lives in four places with three names | Sidebar "Activity", footer meter "Usage", palette "Open Usage", Notifications ▸ "Spend alerts", Settings alias `usage`, "Where did my time go". Config strings still say "Settings ▸ Usage ▸ Spend alerts" and a Time view "Back to Diagnostics". Activity has no top-bar title and no Back. | sidebar/Sidebar.tsx:135; config-spend.ts:40; config-time-ledger.ts:84; TOP_BAR.viewTitle | IDX-1097, IDX-1021, IDX-1007 |
| 6 | Three search boxes with different scopes | Cmd+K palette (everything), top-bar "Search…" (opens the palette), Settings search (rail, separate results page), plus transcript find (Cmd+F), Browser "Search all tabs" and Past chats search. At 900 px Search loses its word. | palette/CommandPalette.tsx; settings/SettingsSearch.tsx | IDX-1096, IDX-1080 |
| 7 | New chat has about eight doors with different meanings | Sidebar row, top bar (when sidebar hidden), Cmd+N, Cmd+T (follows focus: may open a terminal or Browser tab), project row "New chat", palette, Dock "New Chat", File "New Chat or Tab", the New chat page itself. Cmd+N and Cmd+T differ without saying so. | sidebar/Sidebar.tsx:129; keys/shortcuts.ts; SIDEBAR_NAV.copy | IDX-1083, IDX-1076 |
| 8 | CLI choice and Chat \| Terminal are in the header and in the composer | "Chat" and "Claude CLI" are both a header control ("Show as <CLI>") and a composer choice; "New terminal" and "New Claude terminal" are twin buttons; the terminal empty state is a separate page. | chat/ChatTerminal.tsx; composer/Pickers.tsx; panel/TerminalPanel.tsx | IDX-1061, IDX-1063, IDX-1062, IDX-1117 |
| 9 | Files are browsable in three places | Right panel Files, project folder from Projects, and file previews in Details; each has its own tree and refresh. | panel/FilesView.tsx; projects/ProjectsPage.tsx; details/ | IDX-1102 |
| 10 | Permission mode has four words for one idea and the risky one is unnamed | Page "Trust" (id `permissions`), "Permissions" (macOS walk), "Approvals" (log, mode menu "Approve for me"), mode label "Bypass" (owner, 20 Nov: "Run without asking"). Bypass is also a chat title in places instead of a state. | PERMISSION_MODES; SETTINGS_NAV; settings/Permissions.tsx | IDX-1023, IDX-1093 |
| 11 | Settings ids differ from labels | `shortcuts` is "Keyboard", `profiles` is "Accounts & CLIs", `permissions` is "Trust"; config text still says "Settings ▸ Profiles" and "Settings ▸ Permissions". Two kinds of "Advanced" (nav group and per-page fold). Paths use both ">" and "▸". | settings/routes.ts; config.ts:6031, 11414, 13787 | IDX-791, IDX-1024 |
| 12 | Alerts are split across pages | Notifications has Mac, Watch, Spend, Email, Phone alerts; Phone page also holds per-phone alert rows; Trust holds "When I am away"; Diagnostics holds the Approvals log. IDX-1022 wants one "Tell me" page. | settings/pages/notifications.tsx; settings/PhoneSettings.tsx | IDX-1022, IDX-1008 |
| 13 | Orphan and legacy views | `cockpit` (dead alias), `tiles` (one entry: top-bar More menu, no shortcut, no sidebar row), `archive` (no sidebar row; only Ctrl+Cmd+A, palette, menus), Projects tab ids `noProject` and `found` kept for old links, DiffView stub for pop-outs, `Quick chat` banned in UI but still in code ids. | store/store.ts; config-tiles.ts; PROJECTS_PAGE.tabs |  |
| 14 | Keys are taught in three places | Shortcuts overlay (Cmd+/), Settings ▸ Keyboard (read-only list, no own search, no rebinding), In-app Guide topic. Guide vs shortcuts guide both under Help. | keys/ShortcutsGuide.tsx; settings/pages/keyboard.tsx; guide/InAppGuide.tsx | IDX-1100 |
| 15 | Window words overlap | "Pop out to new window" (panels, chat in front) vs "Open in new window" (project or chat) vs "Detach" / "Re-attach" vs "Dock back"; "Move to window", Tiles and "Lock window to its project". | ACTION_COPY; WINDOW_PLACE; CHAT_ACTIONS.dockBack | IDX-618 |
| 16 | Dead ends and missing way back | Activity has no Back control and no title; Settings sub-view needs its own "Back to About"; Past chat viewer is read-only with a separate "Open the chat"; start-failure screen replaces a chat. | B-ia rows: Activity, Settings, Past chat viewer |  |
| 17 | Phone apps differ in structure | Same two tabs and different screens: "Results" only on iOS, "New project" and "Always allow" and Alerts only on web, search by title only on web, text search on neither, no Activity on either phone. Usage is a Settings row, not a tab. | D-ia DIFFS | IDX-1111, IDX-1185 |
| 18 | Status words are not one set | Done / Finished / Done today; Working / Running; Needs you / Waiting / Attention / Asked for you / Needs a look; Failed / Stopped / Stopped with an error. | D-ia TERMS; config.ts ATTENTION_STATE | IDX-985, IDX-816 |
| 19 | Review tab named three ways | Tab id `diff`, command "Show Diff", panel label "Changes", phone "Changes", and Review in ticket text. | config.ts PANEL_MENU; config-review.ts | IDX-919 |
| 20 | "Chat" vs "session" in user text | "Copy session as Markdown", "Session stopped", "An approval says the session stopped" while the rest of the UI says chat; PR #1019 fixes part. | config.ts:2368, 2114; PR #1019 | IDX-1055 |

## 7. One term per concept: conflicts found

"Use" is the single term to keep. Owner rulings of 20 Nov 2026 are marked; a few rows are still open and say "open".

| Concept | Words found | Use | Fix |
|---|---|---|---|
| The landing page | Inbox (UI) / Home (store, docs, `data-home-page`) / Board / Cockpit | Inbox | Retire Home, Board, Cockpit in config, palette aliases and code ids |
| A conversation with an agent | chat (UI) / session (code, a few UI strings) / task (Delegate) / thread (not in UI) | chat | Fix "Copy session as Markdown", "Session stopped" |
| The folder an agent works in | project / folder / sandbox / place (code) / workspace (not in UI) / "No project" | project; sandbox is a kind of project | Decide whether "No project" chats are a kind of project |
| Remove from the list | Park / Done with this / Put away / Snooze / Archive / Close project | Archive (owner, 20 Nov) | One word for taking a chat out of view; Park, Put away and Snooze-as-hide are retired. Close project is a different effect and keeps its name |
| Chats that need me | Needs you / Waiting / Attention / Asked for you / Needs a look / Come back | Needs you | Waiting and Attention stay in code ids only |
| A finished chat | Done / Finished / Done today / Result / Results | Finished (status), Result (the answer) | Align Home "Done" with Usage "Finished" (IDX-985) |
| A running chat | Working / Running | Working | Phone search state says Running |
| Usage page | Activity / Usage / Time / Spend / Limits | Activity (page), Usage (meter and limits) | Time and Spend are regions of Activity |
| Risky permission mode | Bypass / Run without asking / Ran without asking | Run without asking (owner, 20 Nov) | Replaces Bypass in user words; never red. Bypass stays in code ids only |
| Permission settings page | Trust / Permissions / Approvals / Trust & permissions | Trust | Rename internal id `permissions`; "Mac permissions" is a different thing |
| Account page | Accounts & CLIs / Profiles / Accounts / Sign-in | Accounts & CLIs | Fix "Settings ▸ Profiles" strings |
| Phone link | Phone / Phone access / Remote / Use anywhere / Pairing | open | PRs 983, 1011, 1016 add "Use anywhere" |
| Experimental features | Labs / Experimental / Preview | Labs | Model menu suffix "Experimental"; DeepSeek Harness "(preview)" |
| Colour spelling | Colour (UI) / Color (none found in user text) | Colour | IDX-1012 asks for one spelling |
| Review tab | Changes / Diff / Review | Changes | Rename the command "Show Diff" |
| Open another window | Pop out / Open in new window / Detach / Re-attach / Dock back | open | Pop out for a view; Open in new window for a project |
| Settings path in text | ">" vs "▸" | ▸ | Both appear in config strings |
| Allow | Allow / Approve / Always allow / Hold to allow | Allow | "Approve plan" and "Approve" remain in attention states |
| Update restart | Restart / Restart to update / Update ready | open | Minor |
| Help overlays | Guide / Keyboard shortcuts | open | Two entries for learning the app |

### 7.1 Raw conflicts by source

**Desktop shell and navigation (B)**

| Term A | Term B | Where |
|---|---|---|
| Home | Inbox | Sidebar row, page title, Cmd+Shift+I: Inbox; store view id and `data-home-page` stay `home` (apps/renderer/src/store/store.ts:26) |
| Home | Projects | Menu command "Projects" has keys Cmd+0 and Cmd+Shift+H; comment in config.ts calls it "Home = the projects home" (packages/protocol/src/config.ts:7654 area, id `projects.go`) |
| Inbox | Board | COCKPIT.nav 'Board' and palette alias "board home cockpit" (packages/protocol/src/config-cockpit.ts; apps/renderer/src/palette/CommandPalette.tsx:63) |
| Inbox | Cockpit | View id `cockpit` rewritten to `home` (apps/renderer/src/store/actions.ts:376) |
| Tiles | Project tiles | Top-bar item "Show projects as tiles", view id `tiles`, title "Tiles", config "Project tiles", Labs id `windows.project-tiles` (packages/protocol/src/config-tiles.ts) |
| Tiles | Board | Both mean several projects side by side in older docs; Inbox is not that (config-cockpit.ts comment "command board") |
| New chat page | Home hero | Component HomeHero in home/, page title "New chat", heading "What should we work on…" (apps/renderer/src/home/HomeHero.tsx) |
| Chats page | Past chats | "Chats" view lists a project's live chats; "Past chats" tab lists CLI-saved chats on this Mac (apps/renderer/src/browse/Browser.tsx; packages/protocol/src/config.ts PROJECTS_PAGE.tabs) |
| Chats page | All chats… | Same list as Projects drill-down "All chats…" and palette "All chats in <project>…" (apps/renderer/src/projects/ProjectsPage.tsx:70) |
| Archive | Archived | View `archive`, palette "Archive", ARCHIVE_PAGE vs Projects tab "Archived"; banned phrase list forbids "Archived (" (GLOSSARY.banned) |
| Archive | Parked | "N parked" fold and "Done with this" (park) vs Archive (hide, restorable) vs "Put away" (SIDEBAR; CHAT_ACTIONS.park, putAway) |
| Parked | Snoozed | "N parked" and "N snoozed" folds; Put away unifies both (packages/protocol/src/config.ts SNOOZE, CHAT_ACTIONS) |
| Put away | Park | CHAT_ACTIONS `putAway` label "Put away" vs `park` label "Done with this"; Simpler IDX replaces eight rows with Put away |
| Snooze | Snooze Watch alerts | CHAT_ACTIONS `snoozeChat` "Snooze" vs `snooze` "Snooze Watch alerts" |
| Activity | Usage | Sidebar "Activity"; palette "Open Usage"; guide topic "usage"; sidebar footer "Usage"; Settings alias `usage` (apps/renderer/src/settings/routes.ts) |
| Activity | Time | Palette "Where did my time go" (TIME_LEDGER.copy.paletteCommand) opens Activity time region; ticket "Time ledger" (packages/protocol/src/config-time-ledger.ts:86) |
| Usage | Limits | Region "Limits" on Activity, strip "Usage strip", bar "Usage bar" (apps/renderer/src/usage/UsageBar.tsx) |
| Needs you | Waiting | NEEDS_YOU.label "Needs you"; palette group "Needs you"; "Waiting since" age label; code and tickets say "waiting on you" (apps/renderer/src/sidebar/NeedsYouRail.tsx) |
| Needs you | Attention | Shortcut id `attention.next` label "Next chat that needs you"; Dock "Needs you (N)"; store/attention.ts |
| Needs you | Come back | CHAT_ACTIONS `comeBack` "Come back to this" (older flag) and Your turn filter counts "Come back" |
| Needs you | Failed | Failed chats count apart: "3 need you" vs "2 Failed" in the top-bar button (apps/renderer/src/shell/TopBar.tsx) |
| Needs you | Stuck | Stuck and Failing flags from the observer are folded into Needs you list in ticket 636 notes |
| project | folder | "Add folder as project", "Add Folder as Project…", "Choose a folder…", "A project is a folder on this Mac." (packages/protocol/src/config.ts ACTION_COPY; config-home.ts) |
| project | sandbox | "New sandbox", "Discard sandbox" menu row, "Sandbox ·" window title prefix; Projects page "New sandbox" (placeMenu.ts) |
| project | place | Code calls any project, sandbox or no-project chat a "place" (placeMenu, PlaceIcon, placeNoun) while UI says project or sandbox |
| project | workspace | Not used in the UI; code uses "window" for a set of open projects |
| sandbox | Quick chat | "Quick chat" is banned wording (GLOSSARY.banned); code still names QUICK_CHAT ids and `isQuickChat`; UI says "No project" |
| No project | Chats with no project | Section name "No project" (SIDEBAR_ITEMS chats); tab id `noProject` "Chats with no project"; row "No project · N chats" |
| Open projects | Other projects | SIDEBAR_ITEMS openProjects "Open projects"; SIDEBAR_NAV.copy.otherProjects "Other projects"; component OtherProjects (apps/renderer/src/sidebar/OtherProjects.tsx) |
| This project | current project | Section "This project"; top-bar crumb "<name>: switch project"; sidebar switcher "Project: <name>. Switch project" |
| Open a project | Go to project | "Open a project as a tab" (More menu), "Go to project…" (palette), "Open recent project" (PROJECT_CLOSE) for one scoped palette |
| New chat | Start a chat | Nav "New chat"; composer placeholders "Start a chat" and "Message"; Dock "New Chat"; File menu "New Chat or Tab" |
| New chat | New chat in this project | Menu rows "New chat in this project", "New chat in <name>", "New chat" under a project |
| chat | session | Shortcut ids and files use `session.*`; labels say chat; "Copy session as Markdown" and "Session stopped" in UI (packages/protocol/src/config.ts:2368, 2114) |
| chat | thread | Not used in UI; "transcript" is the conversation area ("Find in Transcript…") |
| chat | task | Palette "Delegate" says task; PR #1019 "Say chat where the screen meant a chat" is open |
| Pop out | Open in new window | ACTION_COPY.popOut "Pop out to new window" for panels and the chat in front; "Open in new window" for projects and chats (ACTION_COPY) |
| Pop out | Detach | WINDOW_PLACE role "detached"; Re-attach is the way back; Dock back is for popped-out views |
| Dock back | Re-attach | Dock back returns a popped-out view; Re-attach returns a detached project (config.ts WINDOW_PLACE, CHAT_ACTIONS.dockBack) |
| Close project | Archive | "Close project" leaves tabs, chats run; "Archive project" hides everywhere (placeMenu.ts) |
| Diff | Changes | Tab id `diff`, command "Show Diff", panel tab "Changes" (packages/protocol/src/config.ts PANEL_MENU.tabs; config-review.ts tabLabel) |
| Terminal | CLI | "Show as <CLI>" in the header; "New chat in terminal"; "Claude CLI" in composer; "Chat" and "Claude CLI" both header and composer choices (IDX-1061) |
| Settings Keyboard | Shortcuts | Settings id `shortcuts` label "Keyboard"; overlay "Keyboard shortcuts"; guide topic "shortcuts" |
| Trust | Permissions | Settings id `permissions` label "Trust"; Permissions component also names the macOS permissions walk |
| Bypass | Run without asking | Owner ruled "Run without asking" on 20 Nov; the UI still says "Bypass" until the rename lands (GLOSSARY.bypass) |
| Search | Search settings | Top-bar and palette "Search…" vs Settings "Search settings" (SETTINGS_NAV.copy.searchOpen) (IDX-1096) |
| Update | Restart | "Update X ready" with button "Restart"; menu "Restart to update"; "Restart" vs "Restarting…" |
| Guide | Shortcuts guide | Help ▸ Guide (tour) vs Help ▸ Keyboard Shortcuts (key list) |

**Settings and config (C)**

| Term A | Term B | Where |
|---|---|---|
| Bypass | Run without asking | Owner ruled "Run without asking" on 20 Nov; the mode label is still "Bypass" (PERMISSION_MODES) until the rename lands |
| Bypass | Trust | Page is named Trust; its Bypass section holds the 11 kinds; older strings say "Trust & permissions" (packages/protocol/src/config.ts:23, config-away.ts:18, config-email.ts:100) |
| Trust | Permissions | Nav row Trust; internal id permissions (SETTINGS_NAV); Diagnostics section "Mac permissions" (config.ts:11414 says "Settings ▸ Permissions") |
| Permissions | Approvals | Mode menu "Approve for me" and Diagnostics section "Approvals log" and "Approvals" (config.ts:11646 section: 'Approvals') |
| Approvals | Answer for me | Trust section "When I’m away" row "Answer for me" vs Labs retired "Answer for me when away" (config-settings-homes.ts approvalAwayMinutes) |
| Accounts | Profiles | Nav label "Accounts & CLIs" but internal id profiles and config.ts:6031 "Settings ▸ Profiles"; account-diagnose.ts:4 "Settings ▸ Accounts ▸ Diagnose" |
| Accounts | Sign-in | Sign in button (Accounts.tsx:449) vs "Sign-in didn't" (SignInPanel.tsx:15) vs "Gemini Google sign-in" kind label |
| Phone | Remote | Nav row Phone; capability "Phone access" hint "Remote Control" (config.ts:9940); remote session title (config.ts:1287) |
| Phone | Use anywhere | Nav row Phone; PR #983 adds "Use anywhere" settings page and link (apps/host, apps/renderer) |
| Phone | Pairing | Section "Phone access" holds pairing; button text from PHONE copy pairTitle; tailscaleNeedsServe says "Pairing over Tailscale" (config.ts:1654) |
| Labs | Experimental | Page Labs; model menu suffix label "Experimental" (config.ts:2847) |
| Labs | Preview | DeepSeek Harness labelled "(preview)" in account kind (config.ts:9903) but off by a retired switch, not a Labs row |
| Colour | Color | Settings uses Colour (Appearance "Colour scheme", "Company colours"); IDX-1012 wants one spelling; no Color label found in user strings |
| Usage | Activity | Alias usage goes to Activity; config-spend.ts:40 says "Settings ▸ Usage ▸ Spend alerts" but the row is Notifications ▸ Spend alerts |
| Usage | Spend | Sections: "Spend alerts" (Notifications) vs Bypass kind "Spend money" (config.ts:26) vs "Activity" place |
| Diagnostics | Health | Page Diagnostics has section "Health" and Health panel "Log health" (config.ts HEALTH.copy.section) |
| Settings page | Advanced | Group named Advanced and each page's fold also named Advanced (SETTINGS_NAV.copy.advancedFold) |
| Settings > | Settings ▸ | Strings use both ">" and "▸" for paths (config.ts:13787 vs config.ts:43) |
| Trust level | Mode | "New chats start in" row picks a mode; project menu says "Trust…" (config-settings-homes.ts trustByProject) |
| Parked | Put away | Auto-park lab says parked; settings homes say "Put away" (config-settings-homes.ts putAwayMigrated) |

**Phone apps (D)**

| Term A | Term B | Where |
|---|---|---|
| Inbox | Home | apps/phone/src/app.tsx (route name 'home', tab id 'home', label "Inbox") |
| Inbox | Activity | packages/protocol/src/config-phone-v2.ts activityTitle "Activity"; desktop sidebar has Activity (usage and time), phone has none |
| Inbox | Needs you (rail) | apps/renderer/src/sidebar/NeedsYouRail.tsx; phone Inbox section "Needs you"; desktop Inbox foot icon counts the same chats |
| Waiting | Needs you | PHONE_REMOTE.app.waiting "Needs you"; PHONE_NATIVE.next.title "Next waiting"; "N more waiting" |
| Needs you | Asked for you | PHONE_V2.copy.event.needs "Asked for you" (in drop list of config-phone-words.ts) |
| Needs you | Needs a look | PHONE_REMOTE.push.copy.state.supervisor "Needs a look" (stuck chat alert) |
| Chat | Session | Phone UI says chat; code, routes and methods say session (session.list, #/c/); PR #1019 fixes desktop copy |
| Chat | Conversation | none found; "Chats" is the heading on /desktop |
| Bypass | Run without asking | PHONE_REMOTE.copy.bypassTurnedOn "Run without asking turned on from <phone>"; email "Ran without asking (Bypass)." config-email.ts:135; BYPASS_ASKS_NONE "Runs everything without asking" |
| Bypass | Ran something risky | push state "Ran something risky"; kindRow "Something risky ran in Bypass" |
| Allow | Approve | PHONE_V2.copy.approve = "Allow"; ATTENTION_STATE answer "Approve" (config.ts:2477); button "Approve plan"; config.ts:8846 approve "Approve" |
| Allow | Always allow | PHONE_REMOTE.app.always "Always allow" (web only) |
| Deny | Not now | PHONE_V2.copy.confirmCancel "Not now" (in drop list); sheet Cancel is "Cancel" |
| Done | Finished | PHONE_REMOTE.app.done "Done"; ATTENTION "Finished: the last turn is done"; PHONE_V2.copy.event.done "Finished"; push state "Finished" |
| Done | Done today | Inbox section "Done today" (web) vs "Done" (PHONE_V2.copy.done); Results screen "Finished" |
| Working | Running | PHONE_WORDS state running = "Working" but PHONE_V2.copy.running "Running" and search state "Running"; both phones show section "Working" |
| Stopped with an error | Failed | PHONE_WORDS state failed; alert kind "A chat failed"; search state "Stopped" |
| Later | Snooze | UI "Later"; code snooze.set, "put away" in iOS Inbox.tsx |
| Put away | Snoozed | PHONE_REMOTE.native.copy.putAway; ATTENTION_STATE snoozed |
| Results | Finished results | iOS "Results" screen vs row "See finished results"; web "Result" card and "While you were away" |
| Result | Answer | PHONE_REMOTE.app.result "Result"; summaryMissing "Open the chat to read the answer." |
| Settings | Phone (desktop) | Phone: Settings ▸ Phone on Mac; PHONE_REMOTE.copy.section "Phone"; pairing steps say Settings > Phone and Settings ▸ Phone |
| Paired Macs | This Mac | phone Settings group "Paired Macs", row "This Mac"; PHONE_NATIVE.mac.fallbackName "Your Mac" |
| Pair | Pairing code | "Show pairing code" button vs "Show QR code (Tailscale)"; pairPage "Pairing code" |
| Project | Folder | New project screen "From a folder" vs "Add"; desktop "Projects" |
| Sandbox | New sandbox | PHONE_REMOTE.app.sandbox "New sandbox" |
| Agent | CLI | phone "CLI" (new chat sheet) vs PHONE_REMOTE.app.agent "Agent" |
| Mode | Permission mode | chip "Mode"; desktop GLOSSARY chip.mode "Mode: Auto" |
| Remove | Revoke | button "Remove" (Mac), "Remove this Mac" (iOS), code revoke |
| Alerts | Notifications | Phone: "Alerts"; desktop settings "Notifications ▸ Phone alerts" |
| Hold to allow | Allow | PHONE_NATIVE.approval.hold "Hold to allow" for serious; "Allow" others |
| Use anywhere | Phone access | PRs 983/1011/1016 "Use anywhere" vs settings "Phone access" (PHONE_REMOTE.copy.enable) |

**Chat, composer, approvals (A)**

| Term A | Term B | Where |
|---|---|---|
| chat | session | "Copy session as Markdown" and "Model · this session" vs "Copy chat ID" (packages/protocol/src/config.ts:2368, :2966) |
| chat | session | "Permissions · this session" label in apps/renderer/src/composer/Pickers.tsx:300 |
| chat | conversation | "Restore code and conversation" and "Restore conversation only" vs "A new chat continues from here" (config.ts REWIND.copy) |
| Allow | Approve | "Approve and switch to Auto" vs button "Allow" (config.ts:2090, :1726) |
| Allow | Allow once | Button "Allow" vs shortcut label "Allow once" (config.ts:1726, :7813, :11450) |
| Approve for me | Allow all safe | Two names for letting the app answer requests (config.ts:2634 vs ALLOW_ALL_SAFE) |
| Done with this | Put away | Park row "Done with this" vs "Put away" vs "Archive" (config.ts:2381, :2387, :2358) |
| Done with this | Mark as handled | Two verbs for closing out a chat (config.ts:2381, :2377) |
| Snooze | Put away | "Snooze" and "Snooze Watch alerts" vs "Put away" until a time (config.ts:2384, :2373, :2387) |
| Finished | Done | "Finished chats appear here" and state "Finished" vs "Done" turn text (config.ts:1419, :1540, :2448) |
| Stop | Interrupted | "Stopped by you" vs "Interrupted by restart" vs "Stopped with an error" (chat/StoppedRow.tsx, chat/RestartedRow.tsx, config.ts:1540) |
| Needs you | Waiting | Header pill "Needs you" vs internal key "waiting" and "Needs a look" (config.ts:1707, :1719, :1540) |
| Bypass | Run without asking | Mode is "Bypass" everywhere; description says "never asks" style sentence (config.ts:2602); no "Run without asking" label found |
| Sub-agent | Agent | "Sub-agents" board and "Sub-agent" kind vs "Agent" step and "this agent" in Stop confirm (config.ts:9855, ui/StopConfirm.tsx) |
| Sub-agent | Child | "Sub-agent" vs "Open child" and "a finished child" (chat/ChildResultRow.tsx) |
| Sub-agent | helper | "Sub-agents" vs "background helper" vs "Closed 1 page the app opened for it" (config.ts:3698, chat/LongReplyFoldView.tsx) |
| Background jobs | Background work | Menu "Background jobs…" vs dialog title "Background work" vs "Sub-agents" dialog (config.ts:12351, :4384, :9855) |
| Send now | Redirect | Two verbs for sending mid-turn; one keeps the step, one stops it (config.ts:971) |
| Queue | Queued | Button "Queue" vs state word "Queued" and "Send" doing the queueing (composer/Composer.tsx, config.ts:971) |
| Fork chat | Fork to another CLI | "Fork" (whole chat), "Fork to another CLI…" and hand-off pack (config.ts:2352, :2354) |
| Retry | Retry last answer | "Retry" under an answer vs "Retry last answer" in the menu; Rewind arrow is not Retry (config.ts:2355, :9455) |
| Rewind | Restore | Menu "Rewind…", row "Rewind to here", panel "Restore code and conversation", per-file "Put back" (config.ts:2356, :9445, ship/UndoTurn.tsx) |
| Dismiss | Not now | "Dismiss", "Not now" and "Never mind" used for the same cancel action (config.ts:3220, :3252, :9458) |
| Commit… | Open pull request… | Chat menu uses "Open pull request…"; chip says "PR" and "#12" (ship/shipMenu.ts, ship/PrChip.tsx) |
| Chat and Claude CLI | CLI toggle | Header control and composer choice both switch Chat vs Claude CLI (tickets.txt IDX-1061) |

## 8. Unknowns and how to settle them

| Unknown | How to find out |
|---|---|
| Whether each entry point above works at runtime (nothing was run) | Open the app and walk the map in section 2.2; the Screen lab (`pnpm --filter @idx/renderer lab`) shows states |
| ~~Which phone client ships~~ DECIDED (owner, 10 Nov): BOTH stay. Native iOS (`apps/mobile`) is primary, phone web (`apps/phone`) must keep working; same design on both | Plan iOS from the final desktop design; keep the two on par (IDX-1111 same tabs) |
| Which closed-ticket keys cited in FEATURES.md match their feature exactly | Search Jira for each key; they come from code comments next to the feature |
| ~~Final names: Run without asking, Inbox, Archive~~ DECIDED (owner, 20 Nov). Still open: the phone link name ("Use anywhere"), Pop out vs Open in new window, Guide vs Keyboard shortcuts | Owner decision (IDX-1185) |
| Open PRs not on this tree (18 feature rows marked "in PR") change section 2 once merged | Re-read after merge; PR #1038 adds keys, #983 adds a Settings page |
