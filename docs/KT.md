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
- Labs switches: `LABS.features` in that file (15 now). A saved switch is a row in the host settings table, key `lab:<id>`. No database migration.
- Shortcut rows: `SHORTCUTS` in the same file. Menus and Settings read that list. Do not type a key anywhere else.

### Labs switches

- Side questions (`chats.side-question`) ships on
- Codex as an agent (`agents.codex`) ships on
- Venice price and privacy in the model list (`opencode.venice-catalog`) ships on
- Auto-archive old chats (`chats.auto-park`) ships off
- Chats that hand out work (`master.chat`) ships off
- Restart long coordinator chats with a brief (`master.fresh`) ships off
- Anonymous usage counts (`app.signals`) ships on
- Chats started elsewhere (`chats.started-elsewhere`) ships on
- Keep a copy of agents' chat files (`usage.archive`) ships on
- Daily event file (`data.event-feed`) ships on
- Let agents talk to IDX (`settings.cli-bridge`) ships on
- Browser chat (`desktop.browser`) ships off
- Keep the Mac awake for the phone (`phone.keep-awake`) ships off
- Agents keep working through a restart (`engine.stays`) ships off
- Code Mode (experimental, Claude Code) (`claude.code-mode`) ships off

### Settings, the list on screen (SETTINGS_LOOK)

- Agents and accounts (`agents`)
- Safety (`safety`)
- Chats (`chats`)
- Notifications (`notifications`)
- Appearance (`appearance`)
- This Mac (`mac`)
- Tools and memory (`tools`)
- Phone (`phone`)
- Data and about (`data`)
- Diagnostics (`diagnostics`)

### Settings pages by stored id (SETTINGS_PAGES)

- Chats (`general`)
- Notifications (`notifications`)
- Appearance (`appearance`)
- Keyboard shortcuts (`shortcuts`)
- Agents and accounts (`profiles`)
- Tools and memory (`connections`)
- Phone (`phone`)
- Memory and instructions (`rules`)
- Safety (`permissions`)
- Data and about (`data`)
- This Mac (`mac`)
- Beta features (`labs`)
- Diagnostics (`diagnostics`)
- About and updates (`about`)

## How to run live tests

- Build first: `pnpm build`.
- One suite: `pnpm live:<name>`. Layout is `pnpm live:layout`.
- Windows stay hidden. The suite uses a scratch data folder and a fake agent. It does not touch your own data.
- Unit tests: `pnpm typecheck` and `pnpm test`.

## Release

- A feature PR may add `packages/protocol/changelog.d/<ticket>.json` (not required). It does not edit the unreleased changelog entry and it does not bump the version.
- The version bump is its own PR. `node scripts/release/release.mjs <version> --ticket <ticket>` folds the fragments, runs the checks, opens the PR, and tags after CI is green.
- The steps in full are in `docs/DEVELOPING.md` under Release.
- Trust & permissions and Labs are Settings pages, not release gates.
