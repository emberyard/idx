# Handover

How IDX is built, where the words live, how to run a live test, and how a release goes out. One page.

## How it is built

- `apps/desktop` is the Mac app (Electron). It owns windows and menus.
- `apps/renderer` is the window UI.
- `apps/host` is the local service: the database, chats, and the agents. It talks to the window over RPC.
- `packages/protocol` is the shared contract: message shapes, RPC names, and every user-facing word and limit.
- `packages/adapter-*` is one package per agent. `apps/phone` is the browser phone. `apps/mobile` is the native phone app.

## Where config lives

- Words, limits and the shortcut list: `packages/protocol/src/config.ts`. Smaller areas have their own `config-*.ts` beside it.
- Labs switches: `LABS.features` in that file (23 now). A saved switch is a row in the host settings table, key `lab:<id>`. No database migration.
- Shortcut rows: `SHORTCUTS` in the same file. Menus, Settings and this guide read that list. Do not type a key anywhere else.

### Labs switches

- Auto-archive old chats (`chats.auto-park`) ships off
- Codex as an agent (`agents.codex`) ships on
- Gemini runs commands through IDX (`chats.gemini-terminal`) ships on
- Answer for me when away (`approvals.away-answer`) ships off, retired
- Agents a chat started (`chats.started-agents`) ships on
- CEO and Team Lead (`master.chat`) ships off
- Fresh starts for the CEO and Team Lead (`master.fresh`) ships off
- Anonymous usage counts (`app.signals`) ships on
- Chats started elsewhere (`chats.started-elsewhere`) ships on
- Context changes (`chats.context-changes`) ships on
- Review compaction and hand-off (`chats.context-review`) ships on
- Chat memory record (`chats.memory-record`) ships on
- Reply snapshots (`files.turn-snapshots`) ships on
- Keep a copy of agents' chat files (`usage.archive`) ships on
- Guide (`help.guide`) ships on
- A copy per chat (`chats.worktree-per-task`) ships on
- Project memory vectors (`chats.memory-vectors`) ships on
- Let agents talk to IDX (`settings.cli-bridge`) ships on
- Browser chat (`desktop.browser`) ships off
- Voice notes from the phone (`phone.voice-notes`) ships on
- Run watch (`run.watch`) ships on
- Keep the Mac awake for the phone (`phone.keep-awake`) ships off
- Code Mode (experimental, Claude Code) (`claude.code-mode`) ships off

### Settings, the list on screen (SETTINGS_LOOK)

- What IDX can do (`capabilities`)
- Agents and accounts (`agents`)
- Trust and permissions (`trust`)
- Limits (`limits`)
- Chats (`chats`)
- Memory and instructions (`memory`)
- Toolbox (`toolbox`)
- Phone (`phone`)
- Voice (`voice`)
- Notifications (`notifications`)
- Appearance (`appearance`)
- Data and privacy (`privacy`)
- Labs (`labs`)
- About and updates (`updates`)

### Settings pages by stored id (SETTINGS_PAGES)

- What IDX can do (`capabilities`)
- Chats (`general`)
- Notifications (`notifications`)
- Appearance (`appearance`)
- Keyboard shortcuts (`shortcuts`)
- Agents and accounts (`profiles`)
- Toolbox (`connections`)
- Phone (`phone`)
- Memory and instructions (`rules`)
- Trust and permissions (`permissions`)
- Data and privacy (`data`)
- Labs (`labs`)
- Diagnostics (`diagnostics`)
- About and updates (`about`)

### Keys the guide names

- Windows and projects → Settings `general`: window.new mod+shift+n, project.open mod+o, projects.go mod+0, project.quickSwitch mod+p, project.switch mod+1…9, session.switch mod+alt+1…9
- Chats and drafts → Settings `chats`: chat.new mod+n, composer.stash ctrl+s, composer.clearDraft esc, composer.send enter
- Approvals and trust levels → Settings `permissions`: permission.allow 1, permission.always 2, permission.deny 3, composer.cycleMode shift+tab
- Needs you → Settings `general`: attention.next mod+shift+u, attention.prev mod+alt+u
- Usage → Settings `usage`: no key
- Phone → Settings `phone`: no key
- Labs → Settings `labs`: no key
- Shortcuts → Settings `shortcuts`: shortcuts.guide mod+/, settings.open mod+,

## How to run live tests

- Build first: `pnpm build`.
- One suite: `pnpm live:<name>`. The guide suite is `pnpm live:guide`. Layout is `pnpm live:layout`.
- Windows stay hidden. The suite uses a scratch data folder and a fake agent. It does not touch your own data.
- Unit tests: `pnpm typecheck` and `pnpm test`.

## Release

- A feature PR may add `packages/protocol/changelog.d/<ticket>.json` (not required). It does not edit the unreleased changelog entry and it does not bump the version.
- The version bump is its own PR. `node scripts/release/release.mjs <version> --ticket <ticket>` folds the fragments, runs the checks, opens the PR, and tags after CI is green.
- The steps in full are in `docs/DEVELOPING.md` under Release.
- Trust & permissions and Labs are Settings pages, not release gates.
