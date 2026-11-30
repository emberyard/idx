<div align="center">

# IDX

**A Mac cockpit for people who run agent CLIs all day: Claude Code, Gemini CLI, Grok, Cursor and Antigravity.**
One window per project, chat and terminal side by side, every sub-agent one click from full size, and you always choose the account.

[![CI](https://github.com/emberyard/idx/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/emberyard/idx/actions/workflows/ci.yml)
&nbsp;macOS, Apple Silicon&nbsp;·&nbsp;v0.1.88&nbsp;·&nbsp;private beta, working name

[Landing page](https://emberyard.github.io/idx-site/) · [Download](https://github.com/emberyard/idx-releases/releases/latest) · [What's new](https://github.com/emberyard/idx-releases/releases) · [Developing](docs/DEVELOPING.md)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="https://emberyard.github.io/idx-site/img/hero-light-2560.webp">
  <img src="https://emberyard.github.io/idx-site/img/hero-dark-2560.webp" alt="IDX: a project window with a chat, the sidebar of projects and chats, and the Files panel" width="100%">
</picture>

</div>

## What it is

IDX is a native-feeling desktop app that sits on top of the agent CLIs you already pay for and already trust. It does not
replace them and it does not hold your keys: it starts your own `claude`, `gemini`, `grok` and `cursor-agent` (and hosts `agy` as a terminal) with your own accounts, shows
the work as a calm chat, and keeps a real terminal one click away for the moments you want the raw TUI.

The point is the shape of a working day with many agents: five projects open, a dozen chats running, two of them
waiting on you. IDX keeps each project in its own window, tells you which chat needs you, and survives restarts so
nothing you started is lost.

**Who it is for:** developers and technical operators who already live in Claude Code (and increasingly Gemini CLI),
run several sessions in parallel across several projects (Claude first, and increasingly Gemini, Grok and Cursor), and want one place that shows what every agent is doing
without giving up the CLI.

**Who it is not for (yet):** anyone looking for a hosted service, a team product or a Windows or Linux app. It is a
single-user Mac app, in private beta.

## A tour

### One window per project, and a sidebar that says who needs you

Each project gets its own window (or a tab in one). The sidebar shows "this project" and the projects you have open, puts
chats that are waiting on you first, and `⌘K` jumps to any project or chat. **Projects** (`⌘0`) is the launch page: a
full-width table of every project with search, sort and a Recent chats column, plus a tab for chats that have no project.
Chats and their windows come back after a restart or a crash.

The sidebar is calm on purpose. Amber means one thing: it needs you. A **Watch list** names chats that are stuck, failing,
over time or waiting too long, one line each. Background jobs a chat started show in the chat, and one with no new output
for 30 minutes is marked **Possibly stuck** (Stop asks first). The time beside a chat is its last message or reply, which is
also the sort order, and rows never move under your cursor. A reply you have not read shows a dot on the chat and its project.
**Done with this** parks chats unused for a week into one row, and Undo brings them back. Every approval shows a risk level
(safe, caution or serious) and why.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="https://emberyard.github.io/idx-site/img/switcher-light-1485.webp">
  <img src="https://emberyard.github.io/idx-site/img/switcher-dark-1485.webp" alt="The ⌘K switcher listing projects and chats" width="560">
</picture>

### Pick the CLI first, then the rest

New chat is the message box plus an **In:** row (the project, or none). The toolbar reads **CLI, Model, Effort, Mode, Settings** (the Settings chip lists every setting of the chat with its value and changes it in place, including fast mode, output style, account and plan, and context):
the CLI decides what the rest can offer, and it is fixed once you send. Switching CLI on a blank chat keeps your text,
keeps the model and mode the new CLI supports, otherwise picks the safer one and says what it changed. Each CLI remembers
its own model and mode; Settings has "New chats start with", and a project can pin its CLI. A control a CLI cannot offer
is dimmed with the reason on hover, not removed. Cursor models are grouped Included or Billed per token, and a billed
model asks once per project. Small CLI marks on chat lists show which CLI each chat uses, and a missing or signed-out CLI
gets a notice that says what to run (IDX never signs in for you).

### Chat and terminal in one place

Chat is the default view; the same session is one click away as a real terminal tab (`Chat | Terminal`, for Claude,
Gemini, Grok and Cursor chats), and the Terminal panel gives you plain shells next to it. `⌥⌘T` starts a new chat
directly in the CLI's terminal; it works for Claude, and for Grok and Cursor from v0.1.40. `⌘T` makes the kind of tab that has focus: a terminal, a Browser tab, else a chat. A terminal that
goes stale repairs itself, and **Redraw terminal** does it on demand. Terminals have find in the whole scrollback, a copy menu, copy
session as Markdown, clickable `file:line` paths that open in the Files panel, scroll to bottom, Clear, copy on select
and their own text size keys. Claude, Gemini, Grok, Cursor and Antigravity terminals all get them.

Shell code blocks in an answer (`sh`, `bash`, `zsh`, `shell`, `console`, or an unlabelled block that starts with `$` or a known command) have **Run** and, in its menu, **Paste without running**. Run types the text into a project terminal and presses Return (several lines go as one pasted block, so nothing runs half-way); Paste leaves it at the prompt. It never runs by itself: a command that looks risky (`rm -rf`, `sudo`, `curl | sh`, `dd`, `mkfs`, `chmod -R`, a force-push, `git reset --hard`, writes outside the project, or more than 10 lines) shows its exact text and asks first, once per kind per session. A shell that is busy is never typed into. `⌥⌘R` runs the last shell block of the last answer. Settings ▸ Trust and permissions ▸ Shell commands turns it off, asks before every Run, edits the list and resets it.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="https://emberyard.github.io/idx-site/img/terminal-light-1562.webp">
  <img src="https://emberyard.github.io/idx-site/img/terminal-dark-1562.webp" alt="The Terminal panel with a test run and a clickable file path" width="640">
</picture>

### Sub-agents and everything bulky, in a Details panel

Long command output, edits, plans, to-do lists, files an agent wrote and pictures a tool returned each show up as one
calm chip in the thread. Click it and it opens at full size in the **Details** tab: search a long log or show only the
errors, preview Markdown, images, SVG, PDF, HTML (scripts off), CSV, JSON and notebooks, step back and forward, pin
tabs, and optionally follow the running sub-agent. Nothing opens on its own and a click never steals focus. For Gemini
it shows what Gemini's protocol sends, no more.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="https://emberyard.github.io/idx-site/img/details-light-1280.webp">
  <img src="https://emberyard.github.io/idx-site/img/details-dark-1280.webp" alt="The Details panel showing a finished sub-agent with its prompt, steps and result" width="100%">
</picture>

### Folds and Detail level

A long turn is a short summary you can open. Detail level (Summary, Normal, Everything) sets how much of each turn
is unfolded; Collapse all and Expand all steps work on the whole thread, and the same fold behaviour runs through the
Files tree, Diff and Settings lists. Long code blocks fold to their first lines and still copy in full.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="https://emberyard.github.io/idx-site/img/folds-light-900.webp">
  <img src="https://emberyard.github.io/idx-site/img/folds-dark-900.webp" alt="A turn with folded steps and an expanded edit" width="480">
</picture>

### Send, Send now, and a queue you can reorder

Type while the agent is working. **Send** queues your message, and it says what it waits for ("Waiting for the current
step: Install … · 8m"). After 30 seconds a **Send now** button appears: the running step moves to the background and keeps
going, Claude reads your message at once, and nothing is stopped. **Redirect** is the one that does stop the turn,
including a running tool. Queued messages can be reordered by drag or keyboard, and the agent reads them in your order.
Esc with messages queued sends them as one message. Stop always asks first.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="https://emberyard.github.io/idx-site/img/sendnow-light-900.webp">
  <img src="https://emberyard.github.io/idx-site/img/sendnow-dark-900.webp" alt="A message typed into the box while a command is running" width="560">
</picture>

### From your phone

Turn it on in **Settings ▸ Phone**, scan the QR code with your iPhone and add the page to your Home Screen. Tailscale is
recommended. The phone talks to your Mac directly; nothing goes through another company's server. From the phone you can
see what **Needs you**, approve or deny, read and reply, stop a chat, and start new chats and new projects. Starting or
switching a chat to **Bypass** asks the same once-per-project question as on the Mac. Alerts (needs you, finished, failed,
stopped) show only the project, the chat and what happened; they need iOS 16.4 or later and the app on the Home Screen.

### Accounts and limits are yours to handle

Accounts each get their own folder, so a work account and a personal one never share state. "Share my setup" brings
your instructions, plugins and MCP servers over; sign-in happens inside the account row. When a plan limit is reached
you get a calm strip with the reset time and a **Switch account** button. IDX never rotates accounts for you:
every account change is a click of yours.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="https://emberyard.github.io/idx-site/img/limit-light-900.webp">
  <img src="https://emberyard.github.io/idx-site/img/limit-dark-900.webp" alt="Connected accounts, and a chat that stopped at a session limit with the reset time" width="560">
</picture>

### Browser, working rules and records

The Browser panel has a **Reports** list (titles, folders, newest first, a dot when a file changed), site tabs that can
sit down the side, and **Attach page to chat**, which adds the address, title, newest console errors, selected text and a
screenshot to your next message without sending it. **Settings ▸ Memory and instructions ▸ Working rules** are standing rules IDX hands to every chat
on any CLI. They ask the model and cannot force it. Parallel thinking, Bounded waits, No unverified claims and Verify before
done are on by default. The app measures each turn's time itself, so agents do not restate it. **Settings ▸ Data and privacy ▸ Recorded activity** is a local record of each turn's usage; nothing is sent anywhere. IDX also backs up its own database before an
update that changes it and once a day (Settings ▸ Data and privacy ▸ Backups).

### What's new, in the app

Every update shows a one-card "What's new" (not on a first install) and the same list lives in Help and Settings ▸
About. The text comes from one changelog file that also writes the update button's headlines and the release notes.
Keyboard people: `⌘/` opens the shortcuts guide, which also lists the list and fold keys. A quiet tip names the key for what you keep doing with the mouse (switching project or chat included); it comes back now and then while you still click, and "Don't remind me about this" stops it for good (Settings ▸ Appearance ▸ Keyboard shortcuts turns it back on).

### Reports

`scripts/report-kit` builds a single-file HTML report from a JSON spec (answer first, KPI tiles, sortable tables, charts,
source and confidence on every table and chart). `gate.mjs` checks a finished report in headless Chrome at 3840x2160,
1440 and 390 wide, saves a screenshot of each size, and prints a pass / fail table plus one verdict line; `catalogue.mjs` writes an `index.html` listing a folder of reports newest
first, with frozen checkpoints; `publish-confluence.mjs` appends a summary to a Confluence page only when you run it
yourself with `--send`. Instructions any CLI can follow: [docs/report-kit.md](docs/report-kit.md). No app screen is involved.

## Honest scope

- **Claude Code** is the main driver, through the Agent SDK and your installed `claude`. **Gemini CLI**, **Grok Build**
  (`grok agent --no-leader stdio`) and **Cursor** (`cursor-agent acp`) run over the agent client protocol (ACP) in the
  chat view, with the terminal as the fallback. Each needs your own CLI and login. Grok chats start lean (your Claude
  Code setup is off until you turn it on in Settings) and show cost and context; Cursor reports neither. Adapter notes
  and a CLI by feature table: [docs/adapters](docs/adapters/README.md).
- **Antigravity (`agy`) is terminal-only.** Google's FAQ does not support wrapping it in other apps or rotating its
  accounts on consumer plans, so IDX hosts it as a terminal you type into: no scripted prompts, no account switching.
- **Accounts are chosen manually.** No automatic rotation, ever. Moving a chat to another account asks first and says
  what changes.
- **Gemini sign-in note:** Gemini CLI stopped serving free, Google AI Pro and Google AI Ultra accounts on
  18 Jun 2026; IDX shows a route-not-confirmed note for a Google sign-in until you say it has a Code Assist licence.
- **Mac only, Apple Silicon.** Single user. Closed source for now; the licence is undecided.
- It is a beta with a working name: "IDX" is not final.

## Install and update

Download the signed and notarized DMG from the
[latest release](https://github.com/emberyard/idx-releases/releases/latest), open it and drag IDX to Applications.
You need Claude Code installed and logged in (`claude` once in a terminal); Gemini CLI, Grok, Cursor and Antigravity are optional.

Updates are automatic in the background. When one is ready, a pill appears in the title bar with the headlines of that
version; nothing restarts until you press **Restart**. Your chats, windows and terminals come back after it.

## How it is built

pnpm monorepo, TypeScript throughout.

- `apps/host`: a long-lived Node daemon (projects, sessions, windows, attention, SQLite) speaking JSON-RPC over a
  token-protected loopback WebSocket. The host, not a window, owns your sessions.
- `apps/desktop`: Electron main and preload. Supervises the host, restores windows, runs the updater and packaging.
- `apps/renderer`: the React UI every window loads.
- `packages/protocol`: zod schemas, RPC methods and events, and every config constant.
- `packages/adapter-claude`: the Claude Code driver (Agent SDK on your installed CLI).
- `packages/adapter-gemini`: Gemini CLI over ACP, plus the Antigravity terminal host.
- `packages/adapter-grok`: Grok Build over ACP (`grok agent --no-leader stdio`). Design: `docs/adapters/grok.md`.
- `packages/adapter-cursor`: Cursor CLI over ACP (`cursor-agent acp`). `packages/acp`: the shared ACP client. Design: `docs/adapters/cursor.md`.
- `packages/adapter-kimi`, `packages/adapter-opencode`, `packages/adapter-codex`, `packages/adapter-dsh`: Kimi, OpenCode, Codex, and the DeepSeek harness. The index is [docs/adapters](docs/adapters/README.md).
- `packages/acp`: the shared ACP client (also named on the Cursor line above).
- `packages/mcp`: a small MCP server so a CLI can read the app and change a short allow-list. The host decides.
- `packages/phone-core`, `apps/phone`, `apps/mobile`: shared phone logic, the browser phone, and the native phone app.
- `packages/link` and `services/relay`: remote-access crypto (no network) and the Use anywhere worker (opaque frames). Deploy notes: [services/relay/DEPLOY.md](services/relay/DEPLOY.md).
- `packages/tokens`: OKLCH design tokens for light and dark, with contrast tests.
- `packages/salvage/pty`: the terminal manager.
- A screen lab (`pnpm --filter @idx/renderer lab`, Storybook on port 6016) shows kit parts and the main screens. It is a development tool. It is not in the app you install.
- Account secrets are sealed with AES-256-GCM. The 32-byte key is wrapped by Electron `safeStorage` (on macOS, a key in your login Keychain) and kept in the owner-only file `secrets.key` in the data folder. The key itself is not a Keychain item. A Gemini Google sign-in is not stored by IDX: the `gemini` CLI keeps its token in a file inside that account's own IDX folder by default, not in the Keychain. Details: `docs/DEVELOPING.md`, "Where secrets live".

The process map, where state lives, and the package list are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Live suite selection is in [docs/LIVE-SUITES.md](docs/LIVE-SUITES.md). A release follows [docs/RUNBOOK.md](docs/RUNBOOK.md).

## Docs

| Doc | What it is |
|---|---|
| [VISION](docs/VISION.md) | What IDX is, who it is for, the one-line promise, what it is not |
| [DECISIONS](docs/DECISIONS.md) | Dated owner rulings and the libraries in use |
| [FEATURES](docs/FEATURES.md) | What exists, what is partial, what is only in a PR |
| [IA](docs/IA.md) | Places, names, and the information-architecture problems |
| [MILESTONES](docs/MILESTONES.md) | Elite programme captures, starting at m0 |
| [DESIGN-QA](docs/DESIGN-QA.md) | Checklist every UI pull request must pass |
| [DESIGN-REFERENCES](docs/DESIGN-REFERENCES.md) | Reference apps, banned tells, art direction |
| [UX-WRITING](docs/UX-WRITING.md) | The four user words: Inbox, Run without asking, Archive, What should we work on? |
| [Review](docs/review/README.md) | Brief, fix plan and overlap note. Scored reviews are on Confluence. |
| [KT](docs/KT.md) | How it is built, where the words live, how a release goes out |
| [Developing](docs/DEVELOPING.md) | Setup, scripts, data on disk |
| [Architecture](docs/ARCHITECTURE.md) | Process map and packages |
| [Runbook](docs/RUNBOOK.md) | Release steps |
| [Adapters](docs/adapters/README.md) | One note per CLI |

## Quality: live checks

Unit and renderer tests gate every PR in CI (`pnpm typecheck && pnpm test && pnpm build`). On top of that, over a hundred
live scripts drive a hidden scratch copy of the real app (fresh data, fake CLIs, over CDP; never your data or screen)
and check what unit tests cannot: layout at 720 to 3840 px wide, menus staying inside windows, 120 terminals across
windows, restore after a crash, sending while an agent runs. Run one with `pnpm build && pnpm live:<name>`; the list and
what each checks is in [docs/DEVELOPING.md](docs/DEVELOPING.md). How a suite is chosen is in [docs/LIVE-SUITES.md](docs/LIVE-SUITES.md).

## Status and contributing

Private beta, working name, single maintainer. The repo is private and not open to outside contributions. Work is
tracked in Jira (every PR title carries its `IDX-n` key), branches are short-lived, `main` is protected and PRs are
squash-merged behind the `gate` check. Developer setup, the script list and the on-disk data layout are in
[docs/DEVELOPING.md](docs/DEVELOPING.md). The release procedure is [docs/RUNBOOK.md](docs/RUNBOOK.md). Agent rules are in [CLAUDE.md](CLAUDE.md).

All rights reserved; see `LICENSE`.
