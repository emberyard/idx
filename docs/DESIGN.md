# One design for Mac and iPhone

The app is a quiet place to browse and talk. It never reports to the person using it.

This is the standing design: new work moves towards it, and some of it is not built yet. Where an older design note disagrees, this one wins. Colours, sizes and type come from [design/design-language.md](design/design-language.md) and `packages/tokens`; every shared word is in `WORDS` (`packages/protocol/src/config.ts`), read by both apps; the one mark per state is `STATE_MARK` in `packages/tokens`.

## Seven rules

1. **Browsing belongs to the person.** An agent never adds to, moves or resizes a list they browse.
2. **One home per fact.** The full list is in the Inbox. Elsewhere: one mark on the chat's row, or one number.
3. **The person goes to it.** Nothing opens, comes forward or takes the keyboard unless they acted.
4. **No new way to interrupt.** Notification defaults stay.
5. **A new place replaces an old one,** named in the same change.
6. **One thing, one word, both devices.**
7. **One layout.** The old path is deleted in the same change. Judge it full: 6 waiting, 7 finished, 40 chats.

Removing a screen never removes stored data or a setting value, and what the screen showed stays reachable. A change that deletes a part also deletes or updates its tests.

## Words

| Word | Means | Stops being said |
|---|---|---|
| Project, Chat, Agent | folder, conversation, the AI | session, CLI (in sentences) |
| Helper | anything a chat starts that is an agent | sub-agent, worker (CEO and Team Lead keep their names) |
| Background task | a command left running | background job, shell, detached |
| Inbox | the one queue page | Home, Work |
| Needs you / Working / New reply | the only chat marks; Run without asking is said once, in red, on the message box's mode; the header says it only for a chat shown as its terminal | |
| To review | Inbox group for new replies | Ready for review |
| Mark reviewed / Mark all reviewed / Reviewed, next | done with a result, a changed file or one change | Good, Good next, Mark all as reviewed, Accept, Looked at |
| Skip | pass one over; it stays in To review | Later (there) |
| Later | hide until it replies or a time; "Show now" returns it | snooze, park, put away, "Archive" used for this |
| Archive / Restore | finished with it | |
| Stop | end what runs now | Stop chat, abort, kill |
| Undo | put files back | Revert |
| Copy | own copy of the project | worktree |
| Scratch folder | | sandbox |
| Account, Sign in, Limit | | profile, login, quota |
| Terminal | the agent's own terminal, beside Chat in the switch | |
| Shell | the side panel with a plain terminal | Terminal (there) |
| IDX | also what runs the chats behind the window ("IDX is not answering"); "IDX in the background" where a list tells the two apart | engine, background service, host |
| Review | see what a request touches; it sends nothing | Review before allowing |
| Always allow… | opens what it would cover; it grants nothing | More choices |
| Deny and send / Send answer / Keep planning and send | what the send button does while something waits | Deny and send note, Submit answer |
| Send after answer | the words queue, the request stays | |
| Allow now / Don't allow yet | after Allow on a low-risk request | Run now, Undo (there) |
| Copy summary | a chat in a paragraph another agent can read | Copy handoff |
| Details, Files, Browser | the other panels, beside Shell | Changes, Reports, Opened, Agents, Work as panel names |
| Helpers | a Details tab | Work tab |
| Usage | limits and use | Activity |
| Ask first, Plan only, Run without asking | modes shown; Allow edits, Auto, Don't ask under More | Edits only |
| Search (Command K) / All chats | jump / browse | Past chats, Command palette |

Every sentence: under 15 words, says what happened or what a button does. "Host", "idx.db" and "token" appear only in Diagnostics or behind "Copy details" (tokens also on Usage).

## Kit

Button: **secondary by default**, one primary per surface (ink in both themes, never blue), quiet, danger; sizes 32 and 28 only. Segmented picks a value; Tabs switch a view. Empty state: one line, or a page (icon, title, one action). One limit row; every plan-limit bar fills with what is LEFT, so the bar and its words say one thing (the context meter alone fills with what is used). One icon per idea: warn TriangleAlert, error CircleAlert, risk ShieldAlert, retry RotateCw, undo RotateCcw, new chat SquarePen, more Ellipsis. Focus ring for the keyboard only. No new cards, bars, badges or switches.

## Mac

**Left.** New chat, Search, projects and chats, a quiet foot with the Inbox number. No queues, buttons, progress or tips. A project is its folder and a strong name; its chats stand one step (24 px) in under a line from the folder, a helper one step further under its parent, which says "3 helpers". A chat row is its agent's mark first (the person's usual agent too: many agents share one list), its name, and at the right one thing: Needs you, Failed, the working ring, a new reply, else the time. A folded project says "5 chats" and who waits. None of these cues is taken away to look calmer without a glance test. Hover says the whole title. A chat opened from elsewhere brings its row into view, unless the pointer or the keyboard is in the list. The only "needs you" numbers: the Inbox button (and rail) and the Dock badge. The menu bar and Dock menu stay as outside doors. No number in the window title, Projects table, All chats, New chat, Command K, Quick entry, chat header or Details button.

**Chat, top to bottom**

1. Header: project / title / branch (and copy) on the left. On the right: the Chat | Terminal two-part switch, always visible (dimmed with the reason where a chat cannot use it), panel buttons, one ... menu. Panel buttons are Details, Files, Browser and Shell; only the switch says Terminal. The header is one line across the whole sheet, so its buttons never move when a column opens. They are icons at every width, named with their key on hover; one click opens, shows or closes a panel. In a narrow header the project name, then the branch button, step aside for the title; a chat in its own copy keeps the button, as an icon, to bring its changes in. Kept because they have no other home: linked chats, the coordinator crumb and Back, the Antigravity settings chip, cost on a metered account, "Not sure" for a terminal chat without hooks, and "1 background task" while a terminal chat has one running. One state pill after the title, so the title never moves (Needs you, Failed, New reply), with a thin bar over the header in the same colour. A chat shown as its terminal also says Runs without asking there, without the bar. Working and Needs you are not said there while the working block or the open request card says them in the same chat. No jobs chip or time chip.
2. Thread, in a reading column; two left edges, as drawn: boxes and cards stand on the message box's edge, everything in the thread 17 px in, where the box's own words begin. A running helper is in its reply from the start, with its name and step. Latest shows whenever the thread is away from its end; while the line of work above the box offers Show, that is the one way down. Your message is a bubble; it is only ever marked "Queued" or "Not sent"; hover on a queued one: Send now, x.
3. **A reply is at most three things:** one work line ("Worked 2m · 7 steps"; "1 failed" only if unfixed; "over" only when it ran well past what the agent expected; cost, model and the expectation on hover); the answer (code, tables, sent files); one result block: files, checks, **Undo this turn and Undo the undo on every turn with changes**, ship state and Commit, reports and pictures the chat made (also ones outside the project). A closed "2 things to remember" line at its foot opens the memory form. Hover: Copy, ... (Retry inside). A failure card replaces the result. Failed says what failed where the run itself said it: "Tests failed: 1 of 412, keeps the old key", or the agent's own first error line on the card; else only that it failed.
4. **One live line** at the foot of the thread, for as long as anything is alive, idle or not: "1 background task · 4m · Open" (Stop is behind Open). Its hover holds the goal. It is the only running display besides the helper rows. Each thing is said once: the helpers are counted in its head, a helper shows its own time only when it differs from the turn's, and a command that takes a while has its own row by name, with Show for its exact text (Stop is in the message box).
5. **One slot above the box, one winner:** (a) what the person just opened: side question, rewind, file question, shell first-use confirm, context review; (b) a request: question, approval, plan, worker ask, high-risk arrival, quiet-files question, a helper waiting (a command's title says what runs and in which project); (c) a blocker with its one button: failed start, sign-in or setup, open in terminal, spend limit, plan limit, not sent; (d) "Next: <chat> · Open" after an answer, or the Done / Skip walk bar on a result; (e) one quiet line: coordinator digest, or "Idle 16h · Start fresh with notes", only where a fresh chat saves real money (a cold, big one), never offline or while scrolled up. Whatever lost is one line on the winner, never dropped. Nothing opens a chat by itself. An approval never takes the keyboard.
6. Message box: plus, model word, mic, send, context ring (on a Claude chat it also says when older messages are summarised; plan limits are in the model list and on Usage). While IDX does not answer the line about it is one surface with the box. Near a plan limit the model word turns amber, and after the account's name stands the window and what is left; hover adds the reset. When the row is too narrow the mode shows its icon, then the window's name goes, then the figure (amber and hover stay): the account's name outlasts its limit. While the agent's model list is not read yet a started chat names its agent alone and a new chat says "Choose model". A terminal or Antigravity chat shows that word in the header. Plus = Attach, Try several ways. Stash and editing notes stay with the box.
7. Under the box, drafts only: project · branch.

While IDX does not answer, one line above the message box says so and offers Restart (on this Mac), which asks first and names what was last seen working or waiting. State marks and limit figures lose their colour and stand still meanwhile, and the line says from when they are; a failure keeps its mark. A message in an open chat shows as waiting, with Edit, and is handed over once when the service answers; a new chat or a command keeps its words in the box. The line goes by itself, with no second notice.

**Limits** say the window, then what is left ("5-hour 14% left", "Week 19% left"). "5-hour: limit reached" is only the agent's own refusal; a window read as full with no refusal is "5-hour 0% left". It is said the same way everywhere on both devices (`LIMIT_VIEW.copy.named`); a table that names its windows in its heads shows only what is left. A reset time is never cut off.

No facts card, changed-files chip, Go ahead / Not now, "another chat in this folder" or next-chat row in the thread. Where those facts live: branch in the header; changes, checks and made files in the result block; Commit for older uncommitted changes in Files; goal, time, cost and recap in Details Overview; helpers and their Stop in Details Helpers; context in the ring; "Start fresh with notes" in the menu; a remote machine's name beside the branch.

**New chat:** heading, box, place line. No Recent list, ticket row or dimmed controls; typed-match suggestions stay. The place list has every known project (open, then recent), Add folder, No project; changing the place keeps words and picks. One model list (grouped by agent and account, effort at the foot). Terminal start: the same calm row. A used-up account shows in the slot before send. Under the place line, one line only when it says what the model word does not: the account cannot run, or it runs low and another account has more left.

**Right.** Closed until the person opens it. Under 1800 px it is one column: Details and the other panels take turns, the hidden one stays open and returns when there is room. Each chat keeps the side asked for last. Four panels: **Details** (Overview, then Helpers, Context, Usage and Tools once there is something in them; Overview says how the last answer ended, "Finished" and what failed in it, and its menu holds the helpers switch before the first helper and what the chat was given), **Files** (files, changes, reports, and Opened while something is opened from the chat; asked for with nothing in it, Files comes on the view it is on), **Browser**, **Shell**. An agent using the browser never opens it; its step has "Open browser".

**Pages** (one header, one width, one search field)

- **Inbox:** Needs you, To review, Working. One kind of row for all of them: the state's mark, the chat's whole name, one line of what it waits for, then the time and the answers, each in one column down the page. Finished chats that changed nothing, ran no check and ask nothing are one line ("7 finished with no changes"). Nothing is picked until the person picks: a click (or J K) opens the chat beside the list, with its card and message box, and only then do keys answer; Return, or Open chat, goes to it. With no room beside the list a click opens the chat. Results already looked at, uncommitted work and tickets stand behind a word at the end; limits are on Usage. A result to review is one line (its name, its project, how its checks ended); the rest is its hover. The page has no window ⋯: those rows are in the command search, the menu bar and a project's menu. A Low or Medium command is answered on its row only when all of it is on the row, with the card's own steps; High shows its whole command on the row, and Review opens the card on its Review step.
- **All chats:** one newest-first list, chats started outside the app marked. Search reads message text. Filters All, Pinned, Archived. Opening never restores; Restore is a button.
- **Projects:** a list and a project page (box, chats, one "Memory and rules" link). Archived projects folded at the foot. No Archive tab.
- **Usage:** what each account has left is the page: a name is never cut, a plan stands under it only when the agent reported one, and every account with nothing to say is one line with Show all. Everything else (use by period, Time, what was left at each reset) is behind one closed History row, and is asked for only when that is open. Recording switched off or stopped is said outside it. Scheduled is in the page's menu; the export of what History lists is there while History is open, because it follows the period and filters shown. How figures are counted is one info tip, not paragraphs; a figure nobody reported has no tile of its own and is said once, never as 0.
- **Memory:** what agents are told. No chat or output lists.
- **Running on this Mac:** programs, with Stop. Opened from Command K and its Settings link, not the sidebar.
- **Settings:** one short page list, every setting reachable; the rest of a page sits behind one "More settings" row.
- **Search:** empty shows four recent chats, three projects and four commands (fewer chats and projects in a short window, so commands stay in view); the chats end in one line, All chats, and the list never ends on a heading with nothing under it; typed text ends with "All results", which opens All chats.

No Open now dialog (Close all and Archive finished stay in the project menu), no Guide, no Work mode or Needs you chip on All chats. Tiles, the "started elsewhere" dialog and New sandbox stay for now.

## iPhone

JavaScript changes only; nothing becomes newly readable or doable. The web phone app gets the shared words only.

No tab bar. Chats is home; **Chats** and **Inbox** share one dock at the foot: the other page (with the Inbox number), New chat, and speak. Search and Settings are header buttons. It opens on the page used last, never on a chat.

- **Chats:** search field always visible (chats and message text); Recent (8); Projects (first row "Chats" = no project; then name, branch, age; no counts, no amber). A chat is one row everywhere: title (two lines at most) and age; under it its state word, then the project or branch, with the agent's mark on every chat. A Later fold at the foot. Every row has a bar at its left edge that says its state. A project: its chats newest first, and New chat in it.
- **Inbox:** Needs you (answer in place), To review, Working. Each waiting item is a card: the risk in words, the command in its own box, buttons at least 8 points from the area that opens the chat. A high risk whose card, with its command, would not fit on the screen leaves the command to Review, so Deny and Review are on the screen. Nothing else; empty says "Nothing needs you". Next in the answer sheet, or swipe Skip, passes one without answering. No Earlier, no agent filter.
- **Chat:** title, ...; under it agent · project and the account's limit with its bar; thread; request on the box; one line (working + Stop); box. A reply ends in one card: what was measured, what the agent says, and Skip and Reviewed, next while it is being judged. While typing, the text takes the whole width and one row stands under it: +, mode and model as words, never cut: where they do not fit beside the buttons they take the line above them ("Run without asking" in red; while a request waits only that red word stays), the mic, Send. While the agent works the arrow sends next, as the empty box says; "Send now" and "Stop and send" are on a long press of Send and among its VoiceOver actions, so there is one Stop on the screen. At large text, once there are words, the box stops at 4 lines (2 under a working line or a request) and scrolls inside, the mode and model words step aside (they are in "This chat"; "Run without asking" stays), the header's second line goes unless a request waits, and the working line keeps to one line each. An unreachable Mac is said once, by one line with "Try again" under the title. A queued message says when it sends and offers Send now; Stop and send, Edit and Remove are on a long press. The limit is the window that binds first, named, with what is left; amber only when low; it steps aside while he types unless it is reached, and with no figure nothing stands there: This chat says "Limit not reported"; a tap opens the Settings bars. Failed tests say how many and which ("Tests failed: 1 of 412, crops to a face") when the output on the phone states it, and a stopped run shows the program's own error line under the reason. The title opens This chat, a short floating sheet with one row per fact; Mode and Model open their choices. ... = Pin, Rename, Copy last answer, Later, Archive; plus = camera and library. Stop and Bring back stay. No Details sheet; its pictures and checks are in This chat.
- **Request card:** 8 points above the box: the risk in words and Copy, what it does, what it loses, the whole command, Deny and Allow, "Always allow…". It is measured: while he types, or where it would take most of the screen, it is smaller; where the whole command does not fit there is no command and no Allow, only Deny and Review. At large text it takes nearly all the room between the header and the box, so the command and Allow stay. The smaller card says what it loses too, and has the same Allow for a low risk, because the whole command is on it (a medium one asks for Review first while the keyboard is up); for a moment after it comes up beside the keyboard that Allow does nothing. The title never names the project: the header does, and in the Inbox and the Review sheet the line that names the chat does. A plan has Approve only while all of it shows, else its first lines and Read plan. A question lists every option; another answer is typed in the box, and while those words answer it the box has the only send button (it takes the picks along).
- **Review sheet:** chat, project and agent, what each step does, in order (neighbours that do the same are one line with their count), the whole command, Deny, then Allow, or Hold to allow (one second; let go early and nothing is sent; VoiceOver gets a second question) on high risk. Words to the agent are typed in the message box; opened from the Inbox the sheet has no field for them, except by a long press on the row (Say what to do instead), and Next on the chat's line passes the request without an answer. Always allow is asked for in the chat only.
- **New chat:** a pushed page: Back, the title, one row each for project (and branch), agent, account and what is left, model and mode, over the box with the keyboard up. With words written the rows fold to one line. No project list on the page.
- **Settings:** Limits (every window, each with its own age), Mac (name, state, version, Forget), Voice, Look, the Nightly section, and the alert switches when alerts are set up. No row about missing alerts.

**Requests, on both devices.** The title says what runs and, on the Mac, where: each step of a short chain is named, and a deploy says where when the command does. The line under it is left out when it only says the title again; else it names everything the command loses that can be read from its words, not only the worst step. Allow says the outcome where the request does one known thing. A command wraps only between words, and there is no Allow while any of it is hidden. Low: Allow, with a short way back. Medium: Allow, then a second press that names what it lets through. High: Review, then hold. "Always allow…" first says what it covers and for how long, and takes a second step; it is behind the card on medium risk and never offered on high.

**One place to type.** While a request, question or plan waits, the words in the message box answer it, and the button that sends them names what it does (Deny and send, Send answer, Keep planning and send). Send after answer queues them (on the iPhone it is also on a long press of Send, and only there when the row has no room for its words). Nothing is sent by a button that does not say so. A mode asks exactly as often as it did. At the largest text sizes a waiting request that does not fit is its title with Deny and Review.

**Nothing covers text.** The jump button has its own strip under the thread and the New chat field its own band under a list; both step aside for the keyboard. **With the Mac away** one line says so and when you can answer; answer buttons keep their place, dimmed, states and limit figures are quiet (they are as of then), and the New chat field steps aside.

The app never jumps into a chat by itself. No "Read only" notes. One connection line. One sheet header (title, Close). Command lists are system menus; long pickers stay sheets.
