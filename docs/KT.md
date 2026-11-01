# Handover

How IDX is built, where the words live, how to run a live test, and how a release goes out. One page.

## How it is built

- `apps/desktop` is the Mac app (Electron). It owns windows and menus.
- `apps/renderer` is the window UI.
- `apps/host` is the local service: the database, chats, and the CLIs. It talks to the window over RPC.
- `packages/protocol` is the shared contract: message shapes, RPC names, and every user-facing word and limit.
- `packages/adapter-*` is one package per CLI. `apps/phone` is the browser phone. `apps/mobile` is the native phone app.

## Where config lives

- Words, limits and the shortcut list: `packages/protocol/src/config.ts`. Smaller areas have their own `config-*.ts` beside it.
- Labs switches: `LABS.features` in that file (45 now). A saved switch is a row in the host settings table, key `lab:<id>`. No database migration.
- Shortcut rows: `SHORTCUTS` in the same file. Menus, Settings and this guide read that list. Do not type a key anywhere else.

### Labs switches

- Phone app v2 (`phone.v2`) ships on
- Supervisor (`supervisor`) ships on
- Layered defaults (`defaults.layered`) ships on
- Usage timeline (`usage.timeline`) ships on
- Cost bar (`usage.cost-bar`) ships on
- Usage bar (`usage.bar`) ships on
- Usage page (`usage.page`) ships on
- Keep usage up to date (`usage.readings`) ships off
- Auto-park old chats (`chats.auto-park`) ships off
- Close helper pages with their chat (`chats.close-helpers`) ships on
- Reopen cost hint (`chats.reopen-cost`) ships off, retired
- Next-step chips (`chats.next-step-chips`) ships on
- Scheduled work (`chats.scheduled-work`) ships on
- Limit card (`chats.limit-card`) ships on
- Workflow rows (`chats.workflow-rows`) ships on
- Gemini runs commands through IDX (`chats.gemini-terminal`) ships off
- Phone usage (`phone.usage`) ships on
- Spend alerts (`usage.spend-alerts`) ships on
- Correct course (`chats.correct-course`) ships on
- Lessons (`lessons.ledger`) ships on
- Answer for me when away (`approvals.away-answer`) ships off
- Try it N ways (`chats.try-n-ways`) ships on
- Background agents (`agents.background`) ships on
- Found folders (`projects.found-folders`) ships on
- Background work survives restart (`jobs.survive-restart`) ships on
- Frecency (`nav.frecency`) ships on
- Chats started elsewhere (`chats.started-elsewhere`) ships on
- Context changes (`chats.context-changes`) ships on
- Review compaction and hand-off (`chats.context-review`) ships on
- Context layers (`chats.context-intel`) ships on
- Chat memory record (`chats.memory-record`) ships on
- Turn snapshots (`files.turn-snapshots`) ships on
- Jira and PR beside the chat (`integrations.jira-pr`) ships on
- Orchestration (`orchestration`) ships on
- Simpler IDX (`ui.simpler`) ships on
- Annotate (`browser.annotate`) ships on
- Sync check (`diagnostics.sync-check`) ships on
- Phone chat v2 (`phone.chat-v2`) ships on
- Health panel and chat timeline (`diagnostics.health`) ships on
- Several projects in one window (`windows.project-tiles`) ships on
- New look (`look.new`) ships on
- Phone: new screens (`phone.new-screens`) ships on
- First-run setup (`setup.first-run`) ships on
- Follow mode (`chats.follow-mode`) ships on
- Guide (`help.guide`) ships on

### Settings, full list

- General (`general`)
- Trust & permissions (`permissions`)
- Appearance (`appearance`)
- Accounts (`profiles`)
- Connections (`connections`)
- Phone (`phone`)
- Working rules (`rules`)
- Shared context (`context`)
- Shortcuts (`shortcuts`)
- Archive (`archive`)
- Data & privacy (`data`)
- Labs (`labs`)
- Usage (`usage`)
- Time (`time`)
- Diagnostics (`diagnostics`)
- About (`about`)

### Settings, shorter list

- General (`general`)
- Chats (`chats`)
- Appearance (`appearance`)
- Accounts & CLIs (`profiles`)
- Phone (`phone`)
- Rules & memory (`rules`)
- Trust (`permissions`)
- Data (`data`)
- Labs (`labs`)
- About (`about`)

### Keys the guide names

- Windows and projects → Settings `general`: window.new mod+shift+n, project.open mod+o, projects.go mod+0, project.quickSwitch mod+p, project.switch mod+1…9
- Chats and drafts → Settings `chats`: chat.new mod+n, composer.stash ctrl+s, composer.clearDraft esc, composer.send enter
- Approvals and trust levels → Settings `permissions`: permission.allow 1, permission.always 2, permission.deny 3, composer.cycleMode shift+tab
- Needs you → Settings `general`: attention.next mod+shift+u
- Usage → Settings `usage`: no key
- Phone → Settings `phone`: no key
- Labs → Settings `labs`: no key
- Shortcuts → Settings `shortcuts`: shortcuts.guide mod+/, settings.open mod+,

## How to run live tests

- Build first: `pnpm build`.
- One suite: `pnpm live:<name>`. The guide suite is `pnpm live:guide`. Layout is `pnpm live:layout`.
- Windows stay hidden. The suite uses a scratch data folder and a fake CLI. It does not touch your own data.
- Unit tests: `pnpm typecheck` and `pnpm test`.

## Release

- A feature PR adds `packages/protocol/changelog.d/<ticket>.json`. It does not edit the unreleased changelog entry and it does not bump the version.
- The version bump is its own PR. `node scripts/release/release.mjs <version> --ticket <ticket>` folds the fragments, runs the checks, opens the PR, and tags after CI is green.
- The steps in full are in `docs/DEVELOPING.md` under Release.
- Trust & permissions and Labs are Settings pages, not release gates.
