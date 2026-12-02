# Developing IDX

Developer reference: how the repo is laid out, how to run, test, package and release it. The product overview is the
[README](../README.md); the contract is `docs/superpowers/specs/2026-10-11-idx-spec.md`; agent rules are `CLAUDE.md`.
Processes and where state lives: [ARCHITECTURE.md](ARCHITECTURE.md). The release as the scripts do it now: [RUNBOOK.md](RUNBOOK.md). How a live suite is chosen: [LIVE-SUITES.md](LIVE-SUITES.md). Every `package.json` script is listed under [Scripts](#scripts).

The repo is public and MIT licensed since 30 Nov 2026. "IDX" is still a working name: UI strings read `PRODUCT_NAME` in
`packages/protocol/src/config.ts`, so a rename is one constant; the codename `idx` is fixed: `@idx/*`, `dev.emberyard.idx`.
What changed in each version is the in-app What's new list (`packages/protocol/src/changelog.ts`) and the release notes.
A PR may add a changelog fragment (`packages/protocol/changelog.d/<TICKET>.json`); none is required.
Never edit `packages/protocol/src/changelog.ts`.

A fragment is JSON: optional `headline` (one plain line), and optional lists `new`, `improved`, `fixed`, `removed`, `switches`, `behind`.
A line with no mark is something the person will see. Internal work (tests, runners, the release path) goes in `behind`, or on a line in the other lists that starts with `[behind] ` (the mark is dropped when the fragment is folded).
What's new shows every version as two groups, **You will see this** and **Behind the scenes**. An older entry with no `behind` lines still shows the second group, and says nothing in that release was only behind the scenes.
Untagged fragments keep working. Do not put a ticket number in the prose.

## Repo layout

pnpm workspace (`apps/*`, `packages/*`, `packages/salvage/*`). 

| Path | What it is |
|---|---|
| `apps/host` | Long-lived Node daemon: projects, sessions, windows, attention, SQLite; JSON-RPC over a local WebSocket. |
| `apps/desktop` | Electron main + preload: supervises the host, windows/restore, browser views, menus, updater, packaging. |
| `apps/renderer` | React UI loaded by every window (subsystem D). |
| `packages/protocol` | zod schemas, RPC methods/events, RPC client/server, and all config constants (`config.ts`). |
| `packages/adapter-claude` | Claude Code driver via the Agent SDK, using the installed `claude` CLI. |
| `packages/adapter-gemini` | Gemini CLI over ACP in the chat view, with the terminal as fallback; the Antigravity `agy` stream-json driver (chat view for business accounts only). Verified Gemini CLI range: `GEMINI_CLI.verified` (0.63 to 0.65). |
| `packages/adapter-grok` | Grok Build over ACP (`grok agent --no-leader stdio`), lean env by default (IDX-458). Design, evidence and open questions: `docs/adapters/grok.md`. |
| `packages/adapter-cursor`, `packages/acp` | Cursor CLI over `cursor-agent acp` in the chat view (IDX-459); `@idx/acp` is the shared newline-delimited JSON-RPC client and ACP types (Gemini and Grok can move onto it). Design, evidence and the plan caveat (Grok and Composer included, other models billed): `docs/adapters/cursor.md`. |
| `packages/tokens` | Design tokens (OKLCH tokens for both themes, with contrast tests). |
| `packages/salvage/pty` | PTY manager ported from Yantra (terminals, subsystem E). |
| `apps/phone` | Browser phone. The host serves it. Shared logic is `packages/phone-core`. |
| `apps/mobile` | Native phone (Expo). Same host gateway as the web phone. |
| `packages/adapter-kimi`, `packages/adapter-opencode`, `packages/adapter-codex`, `packages/adapter-dsh` | Kimi, OpenCode, Codex, and the DeepSeek harness (`dsh`). Index: `docs/adapters/README.md`. |
| `packages/mcp` | MCP stdio server (`idx-mcp`). A thin forwarder. The host decides. |
| `packages/link` | Remote-access crypto only (Noise IK / IKpsk2). No network and no disk. The host does not import it. |
| `services/relay` | Cloudflare Worker that forwards opaque frames. Deploy: `services/relay/DEPLOY.md`. |

The workspace globs are `apps/*`, `packages/*`, `packages/salvage/*`, and `services/*` (`pnpm-workspace.yaml`).

## Prerequisites

- macOS on Apple Silicon.
- Node 22 (`.nvmrc`). With nvm: `export PATH="$HOME/.nvm/versions/node/v22.22.2/bin:$PATH"`.
- pnpm 12. The exact version is in the root `package.json` `packageManager` field (`corepack enable` picks it up). A fresh clone needs pnpm 12.11.2 (`corepack pnpm@12.11.2 install`); pnpm 10 fails with BROKEN_LOCKFILE.
- Claude Code CLI (verified against 2.1.283 to 2.1.296; Agent SDK 0.3.299), already logged in (`claude` once in a terminal). IDX finds it from Settings ▸ Claude Code path, `$IDX_CLAUDE_PATH`, your login-shell PATH, then the usual install folders (`~/.local/bin/claude` for the native installer).
- Antigravity (`agy`) is a first-class agent, hosted only as a terminal you type into (account kinds `antigravity-default` / `antigravity-google`, one isolated HOME per account, local-only Check, no `-p` or stream-json, no prompt injection, no account switching; Google's FAQ forbids wrapping it on consumer plans). Decisions and limits: Confluence IDX "Antigravity support (decisions and limits)"; hidden check: `pnpm live:agy`.
- Optional: `grok` (Grok Build) and `cursor-agent` (Cursor CLI), each signed in by you; IDX only reads their status. Index of all five CLIs and what each supports: `docs/adapters/README.md`.
- Optional: `gemini` CLI (API-key or company plans; Google ended free personal use in the CLI on 18 Jun 2026) or `agy` (Antigravity; chat view only for business accounts, personal logins stay in the terminal). Agents and tests never run a real sign-in; they use the fake CLIs in `scripts/live`.

```sh
pnpm install
```

pnpm 12 only runs approved build scripts (`allowBuilds` in `pnpm-workspace.yaml`). Electron downloads its
binary lazily on first launch.

## Run in development

```sh
pnpm dev                     # electron-vite dev for apps/desktop
```

- Data dir: `~/Library/Application Support/IDX-dev` (the installed app uses `.../IDX`, so dev never adopts
  or overwrites the installed app's host).
- `IDX_DATA_DIR=/tmp/idx-try pnpm dev` puts all data elsewhere; the value is passed to the host unchanged.
- `IDX_RENDERER_URL` points the windows at a different renderer dev server (default is
  `RENDERER_DEV_PORT` in config).
- `IDX_HOST_NODE=/path/to/node` runs the host under that Node instead of Electron-as-Node.
- Logs: `<data>/logs/main.log` (desktop) and `<data>/logs/host.log` (host stdout/stderr).

`pnpm dev:latest` checks out `origin/main` in `~/idx-dev-latest` (created once with `git worktree add --detach`; other checkouts are left alone; a dirty worktree is refused) and runs `pnpm dev` there on the `IDX-dev` data dir.
It runs `pnpm install --frozen-lockfile` only when `pnpm-lock.yaml` changed since the last run (the hash is `~/idx-dev-latest.state.json`), then builds `@idx/protocol` and `@idx/host`, and prints the commit.
`--with-my-data` copies the newest file in `~/Library/Application Support/IDX/backups` onto `IDX-dev/idx.db` (copy only; the installed folder is not opened, written or locked) and refuses when the dev app is already running. It prints that backup's name and age.
`--print-plan` prints the same lines and does not fetch, install, copy or open a window.
A dev-flavor build prefixes the window title with DEV and shows `<short> · main <age>` in the sidebar footer (`DEV_MARKER` in config). A prod build shows neither.
Words and the short-commit length live in `DEV_MARKER`.

The desktop starts the host itself (`@idx/host/dist/main.js` under Electron-as-Node), so build it first:
`pnpm build`, or at least `pnpm --filter @idx/protocol --filter @idx/host build`.

## Scripts

Every script in every `package.json`, one line each, grouped by job. Commands are the script values on this tree. A live suite's assertions stay in the Live checks table. `pnpm live:<name>` is the root script of that name.

### Workspace root

#### Checks, tests and builds

- `pnpm typecheck` — Typecheck every workspace package that has a `typecheck` script (`pnpm -r --if-present`).
- `pnpm check:pr` — Plan the checks for this branch (`scripts/dev/check-pr.mjs`). The base branch is resolved in this order: `--base <branch>`, env `CHECK_PR_BASE`, the open PR's base (`gh`), the nearer of `origin/dev` and `origin/main`, default `origin/dev`; the first output line names it and why. It fetches only that base (not with `--no-fetch` or `CHECK_PR_NO_FETCH=1`) and, when the branch is behind, stops with `git -C <root> merge origin/<base>`; it never rebases unless `--rebase` is given (clean, never-pushed branch only). It runs what CI's jobs would run for your files (each job and its local step: `CI_JOBS` in `scripts/dev/check-pr-lib.mjs`): lane, PR title key, lint, `live:stale`, guard tests, renderer tests (`--full` for the whole suite), typecheck (`--build` also builds), and `appearance` (tokens build first when needed). At most 3 checks at once, `VITEST_MAX_WORKERS=6` unless set; it ends with each check's time. Exit 1 on any FAIL.
- `pnpm lint` — Run `tsc --noEmit` in every `apps/` and `packages/` package that has a `typecheck` or `lint` script (`scripts/lint.mjs`). It does not walk `services/`. There is no ESLint.
- `pnpm test` — Run every package `test` script, one package at a time.
- `node scripts/dev/gate.mjs` — The per-change merge gate (see "Lanes"). `--plan` prints it; `--safety <name|all>` runs safety entries.
- `scripts/dev/daily.sh <report> [--sweep] [--only <text>]` — The daily run, one plain report. Never blocks.
- `scripts/dev/pre-stable.sh` — Lists what to run before a stable release.
- `pnpm test:faults` — Host fault-injection tests plus the ACP connection fault file.
- `pnpm build` — Build every workspace package that has a `build` script.
- `pnpm check:harness-versions` — Print pinned harness versions next to the latest on npm or GitHub (`scripts/check-harness-versions.mjs`). `--strict` exits 1 when a stable is newer.
- `pnpm drift:fakes` — Compare the fake CLIs with the newest capture fixtures (`scripts/drift-fakes.mjs`). No network and no real CLI.

#### Develop

- `pnpm dev` — Start the Electron dev app (`@idx/desktop` `dev`).
- `pnpm dev:latest` — Dev app from a detached `origin/main` worktree at `~/idx-dev-latest` (`scripts/dev/latest.mjs`).
- `pnpm smoke:real` — One tiny prompt to each installed CLI in a throwaway repo, using logins already on the Mac (`scripts/smoke-real.mjs`). It does not open a login flow and it refuses to run in CI. Needs `pnpm build` first.
- `pnpm record:acp` — Record an ACP capture (`scripts/record-acp.mjs`). By hand, on a CLI you are already signed in to.

#### Remote boxes

- `pnpm check:remote` — Preflight for a remote-box run (`scripts/remote/check-remote.mjs`).
- `pnpm remote:box` — Start a throwaway cloud box for the full gate (`scripts/remote/box.mjs`).
- `pnpm remote:sweep` — Delete leftover remote boxes (`scripts/remote/sweep.mjs`).
- `pnpm remote:snapshot` — Build or refresh the warm box snapshot (`scripts/remote/snapshot-cli.mjs`).
- `pnpm remote:report` — Print a remote-run report from the ledger (`scripts/remote/report.mjs`).
- `pnpm remote:config` — Show or set one remote-run setting (`scripts/remote/config-cli.mjs`).
- `pnpm test:remote` — Node tests of the remote-box scripts (`scripts/remote/remote.test.mjs`).

#### Live selection

- `pnpm live:affected` — Select suites for the diff and run them (`scripts/live/select-suites.mjs --run`). See `docs/LIVE-SUITES.md`.
- `pnpm live:batch` — One shared live pass for several pull requests or branches (`scripts/live/batch-affected.mjs`).
- `pnpm live:display4` — The display suite in four shards (`scripts/live/display-shards.mjs`). `RUN_AS` sends `live:display` here.

#### Bench

- `pnpm bench:chat` — Chat bench (`scripts/bench/chat-bench.mjs`).

#### Live suites

Each of these starts a hidden scratch app through the file in the root `package.json`. Meta scripts are in Live selection above. `live:affected` runs `display` as `display4`.

- `pnpm live:hugefiles` — Hidden scratch app: files huge check (`scripts/live/files-huge-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:switch` — Hidden scratch app: switch test (`scripts/live/switch-test.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:rewind` — Hidden scratch app: rewind check (`scripts/live/rewind-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:snapshots` — Hidden scratch app: snapshots check (`scripts/live/snapshots-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:undoturn` — Hidden scratch app: undoturn (`scripts/live/undoturn.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:worktrees` — Hidden scratch app: worktrees check (`scripts/live/worktrees-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:draft` — Hidden scratch app: draft check (`scripts/live/draft-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:terminals` — Hidden scratch app: terminal scale test (`scripts/live/terminal-scale-test.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:scatter` — Hidden scratch app: terminal scatter test (`scripts/live/terminal-scatter-test.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:termrecovery` — Hidden scratch app: terminal recovery test (`scripts/live/terminal-recovery-test.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:transcript` — Hidden scratch app: transcript check (`scripts/live/transcript-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:transcriptscroll` — Hidden scratch app: transcript scroll check (`scripts/live/transcript-scroll-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:attach` — Hidden scratch app: attach check (`scripts/live/attach-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:status` — Hidden scratch app: status check (`scripts/live/status-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:layout` — Hidden scratch app: layout check (`scripts/live/layout-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:windows` — Hidden scratch app: windows (`scripts/live/windows.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:menus` — Hidden scratch app: menu check (`scripts/live/menu-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:paneltabs` — Hidden scratch app: panel tabs check (`scripts/live/panel-tabs-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:modelmenu` — Hidden scratch app: model menu check (`scripts/live/model-menu-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:lifecycle` — Hidden scratch app: lifecycle test (`scripts/live/lifecycle-test.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:stopchat` — Hidden scratch app: stop chat check (`scripts/live/stop-chat-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:dock` — Hidden scratch app: dock menu test (`scripts/live/dock-menu-test.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:agy` — Hidden scratch app: agy check (`scripts/live/agy-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:rules` — Hidden scratch app: rules check (`scripts/live/rules-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:grok` — Hidden scratch app: grok check (`scripts/live/grok-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:cursor` — Hidden scratch app: cursor check (`scripts/live/cursor-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:kimi` — Hidden scratch app: kimi check (`scripts/live/kimi-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:opencode` — Hidden scratch app: opencode check (`scripts/live/opencode-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:dsh` — Hidden scratch app: dsh check (`scripts/live/dsh-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:termstart` — Hidden scratch app: termstart check (`scripts/live/termstart-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:startfail` — Hidden scratch app: startfail check (`scripts/live/startfail-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:startfault` — Hidden scratch app: startfault check (`scripts/live/startfault-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:hoststart` — Hidden scratch app: hoststart check (`scripts/live/hoststart-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:shortcuts` — Hidden scratch app: shortcuts guide test (`scripts/live/shortcuts-guide-test.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:guide` — Hidden scratch app: guide check (`scripts/live/guide-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:trust` — Hidden scratch app: trust test (`scripts/live/trust-test.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:approvals` — Hidden scratch app: approvals test (`scripts/live/approvals-test.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:approvalcard` — Hidden scratch app: approval card check (`scripts/live/approval-card-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:accounts` — Hidden scratch app: accounts check (`scripts/live/accounts-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:archive` — Hidden scratch app: archive check (`scripts/live/archive-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:search` — Hidden scratch app: search check (`scripts/live/search-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:outside` — Hidden scratch app: outside check (`scripts/live/outside-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:consistency` — Hidden scratch app: consistency check (`scripts/live/consistency-check.mjs`), then the visual consistency sweep (`scripts/live/consistency-sweep-check.mjs`, IDX-1355: icons in menus, kit sizes and radii, type roles, literal colours). What it asserts is the Live checks table when this name has a row.
- `pnpm live:acctkinds` — Hidden scratch app: acctkinds (`scripts/live/acctkinds.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:acctui` — Hidden scratch app: account ui check (`scripts/live/account-ui-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:colour` — Hidden scratch app: colour check (`scripts/live/colour-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:climark` — Hidden scratch app: climark check (`scripts/live/climark-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:projectcards` — Hidden scratch app: project cards check (`scripts/live/project-cards-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:synccheck` — Hidden scratch app: sync check check (`scripts/live/sync-check-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:onebrain` — Hidden scratch app: onebrain check (`scripts/live/onebrain-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:foundfolders` — Hidden scratch app: found folders check (`scripts/live/found-folders-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:compare` — Hidden scratch app: compare check (`scripts/live/compare-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:jira` — Hidden scratch app: jira check (`scripts/live/jira-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:phone` — Hidden scratch app: phone check (`scripts/live/phone-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:sentfiles` — Hidden scratch app: sentfiles check (`scripts/live/sentfiles-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:sidebar` — Hidden scratch app: sidebar check (`scripts/live/sidebar-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:turn` — Hidden scratch app: turn check (`scripts/live/turn-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:calm` — Hidden scratch app: calm check (`scripts/live/calm-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:recap` — Hidden scratch app: recap check (`scripts/live/recap-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:home` — Hidden scratch app: home check (`scripts/live/home-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:tiles` — Hidden scratch app: tiles check (`scripts/live/tiles-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:attnsurfaces` — Hidden scratch app: attention surfaces check (`scripts/live/attention-surfaces-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:observer` — Hidden scratch app: observer check (`scripts/live/observer-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:keepawake` — Hidden scratch app: keep awake check (`scripts/live/keep-awake-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:usagepage` — Hidden scratch app: usage page check (`scripts/live/usage-page-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:usagereaders` — Hidden scratch app: usagereaders (`scripts/live/usagereaders.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:connections` — Hidden scratch app: connections (`scripts/live/connections.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:costbar` — Hidden scratch app: costbar check (`scripts/live/costbar-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:time` — Hidden scratch app: time check (`scripts/live/time-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:labsrollback` — Hidden scratch app: labs rollback check (`scripts/live/labs-rollback-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:openprojects` — Hidden scratch app: openprojects check (`scripts/live/openprojects-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:tabwarm` — Hidden scratch app: tab warm check (`scripts/live/tab-warm-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:termcopy` — Hidden scratch app: terminal copy check (`scripts/live/terminal-copy-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:termmem` — Hidden scratch app: terminal mem measure (`scripts/live/terminal-mem-measure.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:termperf` — Hidden scratch app: terminal perf measure (`scripts/live/terminal-perf-measure.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:termfind` — Hidden scratch app: terminal find check (`scripts/live/terminal-find-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:fileopen` — Hidden scratch app: fileopen check (`scripts/live/fileopen-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:rightpanel` — Hidden scratch app: rightpanel (`scripts/live/rightpanel.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:chatlinks` — Hidden scratch app: chatlinks check (`scripts/live/chatlinks-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:limits` — Hidden scratch app: limits check (`scripts/live/limits-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:limitcard` — Hidden scratch app: limitcard check (`scripts/live/limitcard-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:geminiterm` — Hidden scratch app: geminiterm check (`scripts/live/geminiterm-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:stopped` — Hidden scratch app: stopped check (`scripts/live/stopped-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:startover` — Hidden scratch app: start over check (`scripts/live/start-over-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:gaps` — Hidden scratch app: gaps check (`scripts/live/gaps-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:subagents` — Hidden scratch app: subagents check (`scripts/live/subagents-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:orchestration` — Hidden scratch app: orchestration check (`scripts/live/orchestration-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:bgjobs` — Hidden scratch app: bgjobs check (`scripts/live/bgjobs-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:bgsurvive` — Hidden scratch app: bgsurvive (`scripts/live/bgsurvive.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:devservers` — Hidden scratch app: dev servers check (`scripts/live/dev-servers-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:titles` — Hidden scratch app: chat titles test (`scripts/live/chat-titles-test.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:labels` — Hidden scratch app: chat labels check (`scripts/live/chat-labels-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:memory` — Hidden scratch app: memory check (`scripts/live/memory-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:context-changes` — Hidden scratch app: context changes check (`scripts/live/context-changes-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:context-review` — Hidden scratch app: context review check (`scripts/live/context-review-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:context-intel` — Hidden scratch app: context intel check (`scripts/live/context-intel-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:fork` — Hidden scratch app: fork check (`scripts/live/fork-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:permissions` — Hidden scratch app: permissions test (`scripts/live/permissions-test.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:sendnow` — Hidden scratch app: sendnow check (`scripts/live/sendnow-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:latency` — Hidden scratch app: send latency check (`scripts/live/send-latency-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:links` — Hidden scratch app: links check (`scripts/live/links-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:browsererrors` — Hidden scratch app: browser errors check (`scripts/live/browser-errors-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:annotate` — Hidden scratch app: annotate check (`scripts/live/annotate-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:browseroverlay` — Hidden scratch app: browser overlay check (`scripts/live/browser-overlay-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:reports` — Hidden scratch app: browser reports check (`scripts/live/browser-reports-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:browsertabs` — Hidden scratch app: browser tabs check (`scripts/live/browser-tabs-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:bgagents` — Hidden scratch app: bgagents check (`scripts/live/bgagents-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:closemany` — Hidden scratch app: closemany check (`scripts/live/closemany-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:folds` — Hidden scratch app: folds check (`scripts/live/folds-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:history` — Hidden scratch app: history check (`scripts/live/history-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:newbyfocus` — Hidden scratch app: new by focus check (`scripts/live/new-by-focus-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:runshell` — Hidden scratch app: run shell check (`scripts/live/run-shell-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:switchcarry` — Hidden scratch app: switch carry check (`scripts/live/switch-carry-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:newchat` — Hidden scratch app: new chat draft check (`scripts/live/new-chat-draft-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:newchatpicks` — Hidden scratch app: new chat picks check (`scripts/live/new-chat-picks-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:dbrecovery` — Hidden scratch app: db recovery check (`scripts/live/db-recovery-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:openmode` — Hidden scratch app: open mode check (`scripts/live/open-mode-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:folderdrop` — Hidden scratch app: folder drop check (`scripts/live/folder-drop-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:whatsnew` — Hidden scratch app: whatsnew check (`scripts/live/whatsnew-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:details` — Hidden scratch app: details check (`scripts/live/details-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:termattn` — Hidden scratch app: terminal attention check (`scripts/live/terminal-attention-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:chatkeys` — Hidden scratch app: chat keys check (`scripts/live/chat-keys-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:shell` — Hidden scratch app: shell check (`scripts/live/shell-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:chatdogfood` — Hidden scratch app: chat dogfood (`scripts/live/chat-dogfood.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:activitysort` — Hidden scratch app: activity sort check (`scripts/live/activity-sort-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:rollup` — Hidden scratch app: rollup check (`scripts/live/rollup-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:lessons` — Hidden scratch app: lessons check (`scripts/live/lessons-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:snooze` — Hidden scratch app: snooze check (`scripts/live/snooze-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:frecency` — Hidden scratch app: frecency check (`scripts/live/frecency-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:simpler` — Hidden scratch app: simpler check (`scripts/live/simpler-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:loaders` — Hidden scratch app: loader check (`scripts/live/loader-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:motion` — Hidden scratch app: motion check (`scripts/live/motion-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:chatworking` — Hidden scratch app: chat working audit (`scripts/live/chat-working-audit.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:chatstream` — Hidden scratch app: chat stream dogfood (`scripts/live/chat-stream-dogfood.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:display` — Hidden scratch app: display check (`scripts/live/display-check.mjs`). What it asserts is the Live checks table when this name has a row.
- `pnpm live:restart` — Hidden scratch app: restart check (`scripts/live/restart-check.mjs`). What it asserts is the Live checks table when this name has a row.

### Apps and packages

Run a package script with `pnpm --filter <name> <script>` from the repo root, or `pnpm --dir <package dir> <script>`.

#### `@idx/desktop`

- `dev` — Electron dev app: `node scripts/dev-app.ts --run electron-vite dev`.
- `dev:app` — The desktop launcher with no extra arguments (`node scripts/dev-app.ts`).
- `build` — Write third-party notices, then `electron-vite build`.
- `notices` — Regenerate the third-party notices file.
- `dmg:background` — Draw the DMG background (`scripts/dmg-background.ts`).
- `typecheck` — `tsc -p tsconfig.json`.
- `test` — Vitest, then the node tests for `latest-plan`, `check-pr`, `lib-until` and `sleep-check`.
- `package:dir` — Unsigned local Mac arm64 zip. Turns certificate discovery off, then unregisters built apps.
- `package:release` — Prod-flavor `electron-builder` for Mac arm64. This is the signing path. Use `package:dir` for an unsigned local build.
- `package:nightly` — Nightly-flavor Mac arm64 build with `--publish never`.

#### `@idx/host`

- `build` — Compile the host with `tsc -p tsconfig.build.json`.
- `typecheck` — `tsc -p tsconfig.json`.
- `test` — Vitest.
- `dev` — Run the host from source with `tsx` (`src/main.ts`).
- `start` — Run the built host (`node dist/main.js`).

#### `@idx/renderer`

- `dev` — Build tokens, then the Vite dev server.
- `build` — Build tokens, then `vite build`.
- `typecheck` — `tsc --noEmit`.
- `test` — Vitest.
- `lab` — Storybook on port 6016, without opening a browser.
- `lab:build` — Static Storybook build in `storybook-static`.
- `lab:shots` — Photograph the static lab (`scripts/lab-shots.mjs`). Exits with status 1 until `storybook-static/index.json` exists. Serves port 6017.

#### `@idx/phone`

- `build` — Build tokens, then the phone web app.
- `typecheck` — Typecheck the app and the service worker.
- `test` — Vitest.

#### `@idx/mobile`

- `typecheck` — `tsc --noEmit`.
- `test` — Jest in CI mode.
- `start` — Expo dev server.
- `prebuild:ios` — Expo prebuild for iOS, without installing pods.
- `prebuild:android` — Expo prebuild for Android, without installing dependencies.
- `smoke:ios` — Simulator smoke (`scripts/sim-smoke.mjs`). Do not start a simulator on a loaded machine unless that is the task.
- `postinstall` — Patch the menu bridge (`scripts/patch-menu-bridge.mjs`) after install.

#### `@idx/protocol`, `@idx/acp`, and the adapters (`claude`, `codex`, `cursor`, `dsh`, `gemini`, `grok`, `kimi`, `opencode`)

- `typecheck` — `tsc -p tsconfig.json` in that package.
- `test` — Vitest in that package.
- `build` — `tsc -p tsconfig.build.json` in that package.

#### `@idx/adapter-claude` extra

- `record` — Record a Claude fixture (`scripts/record-fixture.ts`) with the source condition.

#### `@idx/mcp`

- `typecheck` — `tsc -p tsconfig.json`.
- `test` — Vitest.
- `build` — Compile to `dist`, including the `idx-mcp` bin.

#### `@idx/link` and `@idx/phone-core`

- `typecheck` — `tsc --noEmit`.
- `test` — Vitest. Neither package has a `build` script.

#### `@idx/tokens`

- `build` — Emit the token CSS (`node --experimental-strip-types src/build.ts`).
- `typecheck` — `tsc --noEmit`.
- `test` — Vitest, including contrast checks.

#### `@idx/salvage-pty` (`packages/salvage/pty`)

- `typecheck` — `tsc -p tsconfig.json`.
- `test` — Vitest.
- `build` — `tsc -p tsconfig.build.json`.
- `postinstall` — Fix the spawn helper (`scripts/fix-spawn-helper.mjs`) after install.

#### `@idx/relay` (`services/relay`)

- `typecheck` — `tsc --noEmit`. `pnpm lint` at the root does not walk this package.
- `test` — Vitest plus `scripts/deploy.test.mjs`.
- `deploy` — `scripts/deploy.mjs`. Refuses a dirty tree. Uploads only with `--yes`. See `services/relay/DEPLOY.md`.

### Commands that are not a package script

These are the entry points a release or a live run calls. Each directory has more helpers. Read the header of the file before you run it.

- `node scripts/release/release.mjs` — The release coordinator. Steps: `docs/RUNBOOK.md`.
- `node scripts/release/pretag-check.mjs` — Live gate before the tag. Writes the reuse record.
- `node scripts/release/pretag-reuse.mjs` — Decide which pre-tag passes the regression may reuse.
- `scripts/release/regression.sh` — Release live gate, then the rest of the full set. Posts the commit statuses.
- `scripts/release/regression-start.sh` — Start that regression in its own worktree after the tag push.
- `scripts/release/promote.sh` — Flip a complete draft to published and Latest when the regression is success.
- `scripts/release/publish-draft.sh` — Flip a draft to Latest when the CI gate is green and the regression is success. The watch calls it on the non-promote.yml path, and with `--skip-regression` when a person typed that waiver.
- `scripts/release/release-watch.sh` — One poller for the build, the regression and the feed checks.
- `scripts/release/phone-build.sh` — Background TestFlight build when phone code changed.
- `node scripts/release/hotfix-ticket.mjs` — Open the ticket for a full-set failure after a green gate.
- `node scripts/release/parallel-policy.mjs` — Pure helpers for parallel, serial, and publish. The release script imports it.
- `scripts/live/nightly.sh` — Nightly full live run on `origin/main` in `~/idx-nightly`.
- `scripts/live/stop-all.sh` — Stop the affected runner and its child processes.
- `node scripts/live/record-coverage.mjs` — Refresh `coverage-map.json`. Refuses when the load is above 8.
- `node scripts/headless/smoke.mjs` — Headless host smoke. CI on main runs it on the owner's Mac runner. Guide: `docs/headless-host.md`.
- `scripts/headless/docker-smoke.sh` — The same proof in a container.
- `node scripts/compat/snapshot.mjs` — Phone protocol snapshot. `--check` is a release cheap check.
- `node scripts/batch/land.mjs` — Merge a list of pull requests into one worktree and open one pull request.
- `node scripts/changelog-fragments.mjs` — Read `changelog.d` for the release fold.
- `scripts/post-install-check.sh` — Read-only check of the installed app after publish.
- `node scripts/ci/classify-changes.mjs` — Pick the CI lane for a pull request (notes, light, full, release bump).
## Package (unsigned, local)

```sh
pnpm --filter @idx/desktop package:dir
```

Output: `apps/desktop/release/mac-arm64/IDX.app` (plus a zip). Check it with `codesign -dv` → `Signature=adhoc`.

> **Warning:** do not run plain `electron-builder` on a Mac that has a Developer ID certificate in the
> keychain. It auto-discovers the identity and signs. `package:dir` turns discovery off
> (`CSC_IDENTITY_AUTO_DISCOVERY=false`, `mac.identity=null`, `mac.notarize=false`).

Config is `apps/desktop/electron-builder.ts`. It reads `APP_ID` and `PRODUCT_NAME` from protocol config and
has no signing identity.

## Lanes (IDX-1113)

Branch from `dev` and open the pull request into `dev`. `main` is for the promotion and for official releases. The full rules, the light gate, the nightly app and the branch-protection commands (not applied) are in `docs/WORKFLOW.md`.

**Merging into dev (IDX-1275: checks run on our own Macs; GitHub Actions is off for good).** `dev` is the unstable work branch. Three tiers, one list of which test runs where (`scripts/ci/test-tiers.json`):
- **Per change, before the merge** (`node scripts/dev/gate.mjs`, about 1 to 3 minutes of checks; the merge script runs it in one heavy-job slot and squash-merges on PASS): the PR title has a ticket key; a **secret scan** of the branch's own commits (IDX-1416: `scripts/ci/secret-scan.mjs`, gitleaks with `.gitleaks.toml`, about 0.1 to 0.3 s; a finding prints file, line and rule, never the value; a Mac without gitleaks prints one SKIP line; `check:pr` also scans staged, unstaged and untracked files; the whole history is the `secret-scan` safety entry, so it runs daily and when the allowlist changes, about 8 s); the branch contains the dev tip; typecheck of the changed packages and their dependents, incremental and without test files (`scripts/dev/typecheck-fast.mjs`; a changelog fragment does not make a change a protocol change); the tests related to the changed files, one hop: the tests that import a changed file directly or are named after it, plus the tests that name a changed doc or live script, minus the daily-only tests (`GATE_RELATED=deep` uses `vitest related`, the whole import graph: on PR 1195 that was 392 of 613 renderer test files against 6); and the **safety set** entries whose paths changed: approvals and answer paths, permission widening, database safety and migrations, the rollback schema table, path escapes, secrets and personal strings, the protocol compat snapshot, the phone-core contract, the updater feed; and, whatever files changed, the **always set** (`always` in `scripts/ci/test-tiers.json`, IDX-1332, about 25 s): the custom lint rules (raw controls, motion, icons) and the tests that read the whole source tree or pin a repo-wide count (wording, look, kit and source guards; the migration count and fingerprints), because one hop never selects them. A failed test group runs once more before it counts. `--plan` prints the plan; `--safety <name|all>` runs safety entries by name.
- **Daily, never blocking** (`scripts/dev/daily.sh <report file> [--sweep]`, not scheduled yet): full typecheck with test files, every unit suite, every guard (wording, look, kit, source guards: these also run per change since IDX-1332), the tests of the test tooling, `drift:fakes`, `live:stale`, the raw-controls lint, the safety set in full and, with `--sweep`, the real-app sweep (`IDX_REAL_SWEEP` = its `run.sh`). One plain report: PASS/FAIL per group with the failing test names. Heavy steps go through `$IDX_SLOT` when set.
- **Before a stable release** (`scripts/dev/pre-stable.sh` lists it; nothing runs by itself): the daily run green with the sweep, a build, the live suites (`pnpm live:affected --full`), then the release script.
- Dev health: with Actions off there is no post-merge GitHub run; `node scripts/dev/dev-health.mjs` only shows the last GitHub result (before 21 Nov). The daily report (`scripts/dev/daily.sh`) is the health check of the dev head. Dev health: commit status `dev/health` on each dev head, the run summary, and the pinned issue "dev health" (#1165 on GitHub; label `dev-red` while red; a comment when it turns red, edited while red, one when green again). From a terminal: `node scripts/dev/dev-health.mjs` (`--json`) prints the head, the last green head, failing jobs and tests, and the PRs merged since the last green head.
- Release (open follow-up, IDX-1275): the stable release scripts still wait for a green GitHub `gate` check (`scripts/release/release.mjs` requiredChecks, `release-gate-status.sh`, `publish-draft.sh`, `promote.sh`, `release-watch.sh`), which cannot run while Actions is off; until they read the local results, run `scripts/dev/pre-stable.sh`'s list by hand. Release: promotion `dev` into `main` and every pull request into `main` run the full gate plus `promotion-regression`; the tag gets its own full run on `main` and the live regression. Nothing on `main` reads the dev results. Promoting `dev` to `main` is a merge commit titled `<KEY> Promote dev to main` (or with head branch `dev`). That pull request runs the full gate plus the cheap promotion checks. The live regression stays on the tag. Releases still start only from `main`.

Look at the nightly app without packaging, on its own folder (create that folder first; do not point this at the stable folder):

`IDX_BUILD_FLAVOR=nightly IDX_DATA_DIR="$HOME/Library/Application Support/IDX-nightly" pnpm --dir apps/desktop dev`

The app throws if the data folder is the stable one or the dev one. The copy tool refuses the real folders unless you pass `--real-folders`.

The nightly app is "IDX Nightly", bundle id ending in `.nightly`, data folder `IDX-nightly`, updater channel `nightly`. It does not open the stable or dev conversations database. The first chat in a project names all three folders. Later chats leave that to the window title and to Settings, About. Copy, never move: `node apps/desktop/scripts/copy-stable-data.ts` (same safe path as the app, below).

## Channels (IDX-1113)

| | Nightly | Stable |
|---|---|---|
| Built from | `dev`, many times a day | `main`, occasionally |
| Checks | the fast lane on the PR into `dev`, plus a hidden smoke start of the built app | the full gate, the live run on the tag, then signed and notarized (`package:release`, `release.yml`) |
| App | `~/Applications/IDX Nightly.app`, bundle id `dev.emberyard.idx.nightly`, signed with the Developer ID found in this Mac's keychain, not notarized, this Mac only | `/Applications/IDX.app`, Developer ID signed and notarized |
| Data folder | `~/Library/Application Support/IDX-nightly` | `~/Library/Application Support/IDX` |
| Updates | `node scripts/nightly/update.mjs` | the release feed (electron-updater) |
| May break | yes | no |

**Update.** `node scripts/nightly/update.mjs` in the build worktree (`~/idx-wt/nightly`, detached at `origin/dev`) fetches `origin/dev` and stops if Nightly already runs that commit. Otherwise it installs if needed, builds (`pnpm -r build`, then `electron-builder --mac dir` with the nightly flavour, no identity, no notarization), writes `nightly-build.json` (sha, time, PRs since the previous Nightly, signer) into `apps/desktop/out` so it is inside the signed bundle, signs with the Developer ID Application identity in the keychain (hardened runtime, the stable entitlements, no notarization; `IDX_NIGHTLY_IDENTITY=adhoc` signs ad hoc), and starts the built app hidden on a scratch data folder until its host is up. Only then does it install. If Nightly is closed, or open with no window in front for 5 minutes and nothing running (the app writes `~/Library/Caches/idx-nightly/activity.json` every 30 s), it quits Nightly and swaps the app in by rename. Otherwise it stages the build and Settings, About shows **Update ready**. `--now` installs at once (Nightly still asks before stopping a running chat). `--auto` is the schedule: it also waits 30 minutes after the last build and skips while a hold file exists (`~/Library/Caches/idx-nightly/HOLD`, or any file in `IDX_NIGHTLY_HOLD_FILES`). `IDX_NIGHTLY_GATE` names a heavy-job gate the build runs through. Every run writes one line to `~/Library/Caches/idx-nightly/nightly.log`: action, dev sha and PR numbers.

**Schedule.** On the owner's Mac a launchd agent runs `update.mjs --auto` every 10 minutes (it builds only when dev moved and 30 minutes have passed): `~/Library/LaunchAgents/dev.emberyard.idx.nightly-update.plist`. Stop it with `launchctl bootout gui/$(id -u)/dev.emberyard.idx.nightly-update` (and move the plist out of `~/Library/LaunchAgents` so it does not come back at login). A file at `~/Library/Caches/idx-nightly/HOLD` pauses it without unloading.

**Roll back.** Settings, About, **Roll back to the previous Nightly**, or `node scripts/nightly/update.mjs --rollback`. One step: the build before the current one is kept in `~/Library/Caches/idx-nightly/previous/`. Rolling back again swaps forward.

**Data.** It flows one way, from stable into Nightly. On its first start Nightly copies the stable app's projects, chats and settings (`idx.db` and the settings files in `NIGHTLY_CHANNEL.seedFiles`). It never copies the provider token, locks or caches. While the stable app is open, the copy takes its newest backup (`backups/idx-*.db`, a finished file), so it can be hours old. When the stable app is closed, the copy takes `idx.db` and its `-wal`. Files are copied byte for byte and no database is opened in the stable folder. After that first copy nothing is copied automatically. **Bring my data over again** (Settings, About) is the only way to copy again: it warns, moves Nightly's own `idx.db` into `replaced-<time>/` inside the Nightly folder, copies, and reopens. Nightly's database may be a newer schema than the stable app's. Nothing writes it back into the stable folder.

**Signing and permissions.** macOS keeps a privacy grant (Full Disk Access, Accessibility, Screen Recording, Automation) against the app's designated requirement (Apple TN3127). An ad-hoc signature's requirement is its own code hash, so every ad-hoc build is a new app to macOS and asks again. Every Nightly is therefore signed with the same Developer ID: its requirement is `identifier "dev.emberyard.idx.nightly"` plus the team, the same for every build (`codesign -d -r- "$HOME/Applications/IDX Nightly.app"`). The update also drops the app's own "seen granted" memory once when the signer changes, so no "A permission was turned off" banner fires for a grant this signer never had.

**First open.** A locally built app has no quarantine flag, so macOS opens it without the "downloaded from the internet" prompt (`spctl` reports "Unnotarized Developer ID", which only matters for a downloaded copy). If macOS ever blocks it, open it once from Finder with Control-click, then Open.

## Landing a batch

`node scripts/batch/land.mjs --prs 604,611,613 [--branch integ-N] [--live] [--push]` fetches `origin/main` and each `pull/N/head` into `refs/rev/N`, then merges those PRs in order onto a new branch in a new worktree at `/Users/you/idx-wt/W-batch-<time>`. It does not reuse a worktree and stops if that worktree is dirty. Known conflicts it will fix: a NEXT changelog entry with more than two headlines (the extra lines move into `improved`), an import both sides only added names to (the names are unioned), and `packages/protocol/changelog.d/*.json` (lines are unioned). Two migrations that take the same version number stop the run; it never renumbers them. It rewrites `docs/KT.md` with the guide test's `renderKnowledgeTransfer` helper (`UPDATE_KT=1`) and the working-rules default markdown the same way, then runs `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm typecheck` and `pnpm test`. `--live` runs `pnpm live:affected --full` and reruns each failed suite once: `switch`, `modelmenu` and `sidebar` passing alone are load flakes; a suite that fails alone is real. The summary is `/tmp/land-<branch>.md`. `--push` pushes the branch and opens one PR. It does not merge that PR and it does not close the source PRs.

## Release

The version bump is its own small PR, as v0.1.21 and v0.1.22 did (`IDX-194`, `IDX-215`): feature and fix PRs never
bump the version. When the fixes for a release are merged, one bump PR (titled with its own ticket key, for example
`IDX-215 Release v0.1.22: version bump`) changes `version` in the files listed in `RELEASE.bumped` inside `scripts/release/release.mjs`,
and is squash-merged like any other PR. The current steps are [RUNBOOK.md](RUNBOOK.md).

0. Check the CLIs we drive: `pnpm check:harness-versions` prints the pinned Agent SDK and the verified Claude Code, Gemini CLI and
   Antigravity (`agy`) versions next to the latest on npm / GitHub (read-only; `--strict` exits 1 when a latest stable is newer).
   A newer release is a prompt to re-verify (gate plus the live harnesses with the fake drivers), then bump in its own small PR
   (SDK pin in `packages/adapter-claude/package.json`, `HARNESS_VERIFIED` and `GEMINI_CLI.verified` in `packages/protocol/src/config.ts`
   with a recorded fixture for a new Gemini max). A release under a day old is refused by pnpm's `minimumReleaseAge`; wait or pin the previous one.
**IDX-544: one command does steps 1 to 6.** `node scripts/release/release.mjs <version> --ticket IDX-n` bumps the `package.json` files in `RELEASE.bumped` (13 paths; the comment above that array still says 12), README's header line, folds `changelog.d` fragments into the changelog `// NEXT (not yet released)` entry when that marker is present (with no marker, the entry is built from the fragments), turns that entry into the version, deletes the fragment files, and adds the previous release to `ROLLBACK.knownSchemas`, runs the cheap checks, opens the ticket-keyed PR, waits for the bump PR's `gate` and `ticket-key`, squash-merges (never `--admin`), tags, and starts `release-watch.sh`. Parallel is the default for that tag (`resolveParallel`): the tag goes out right after the merge. `--serial` or `IDX_RELEASE_SERIAL=1` waits for `gate` on the merge commit, then tags. `--dry-run` prints every step, both timelines, and changes nothing. Only when Rahul says release. The numbered list below is the older walkthrough. Where it disagrees with [RUNBOOK.md](RUNBOOK.md), follow the runbook and the scripts.

**IDX-844 / IDX-845: the bump PR is the test run.** Start a release as soon as the feature PRs are merged; do not wait for the CI run on main first. The bump PR changes only versions, so its checks run the same code main has, and the release script's own gates (below) are the ones that count. CI gives a version-bump PR a fast lane: when the branch is `feat/<KEY>-release-v<semver>`, the title is `<KEY> Release v<semver>: version bump`, the PR is not from a fork, and the changed files are exactly the bump set (the `RELEASE.bumped` `package.json` files with only their `version` line changed, README's header version line, `ROLLBACK.knownSchemas` gaining a row in `config.ts`, `changelog.ts`, deleted `changelog.d` fragments, one new `fixtures/host/<semver>.json`), `check` and the renderer shards are skipped and `release-bump-fast` runs instead (release notes, README version, personal strings, rollback schemas, phone protocol snapshot, protocol typecheck, the full protocol unit tests (a short list skipped the phone ship test), and the desktop notices and packaging tests). `gate` stays the required check and is green on that lane only when `release-bump-fast` succeeded. One more file, one changed line outside the bump lines, or any doubt means the full lane. The rules are `scripts/ci/classify-changes.mjs` (tests: `packages/protocol/test/ci-classify.test.ts`). The script waits for `gate` and `ticket-key` and stops on any failed or cancelled check. When it ends it prints `phase-time <phase> <seconds>s (...)` lines for `checks-wait`, `merge`, `tag` and `build` (IDX-847 time ledger). Rollback of the fast lane: revert the IDX-844 PR (the `changes` job returns to docs-only skipping, `gate` to check + renderer-test).
**IDX-771.** Local `pnpm typecheck`, `pnpm test` and `pnpm build` are off (`--local-tests` runs them; `--skip-gate` still forces them off). CI runs those on the release PR. Cheap checks stay: README version, rollback schemas, release notes, phone protocol snapshot.
Parallel tagging is the default in `scripts/release/parallel-policy.mjs` (`resolveParallel`). It tags right after the squash-merge. `--serial` or `IDX_RELEASE_SERIAL=1` waits for the post-merge `gate`, then tags. The GitHub variable `RELEASE_PARALLEL` is a second switch, read only by `.github/workflows-mac/release.yml`: `true` uploads a draft and asks `promote.yml` once the CI gate is green; any other value does not dispatch `promote.yml`, and that job publishes the draft itself only when `release/regression` is already success and the gate is green. The live feed stays put until publish is allowed. The current value of `RELEASE_PARALLEL` was not read while writing this. See [RUNBOOK.md](RUNBOOK.md).
`release-watch.sh --parallel` waits for `release/regression` to be success (heartbeat lines, then stops at `--max-min` without publishing) and for the CI gate to be green, then promotes (promote.yml when the Release run asked promote.yml, otherwise `publish-draft.sh`) and checks feed, sha512, size, staple, Gatekeeper and signature.
A pending or failed regression is NOT PUBLISHED. A red gate is not promoted. The draft stays invisible.
The only waiver is `--skip-regression`, which a person must type. It prints WAIVED and records the commit status `release/regression-waiver`. The coordinator never passes it.
`--dry-run` prints the default timeline and the `--parallel` timeline.

1. In the bump PR, set `version` in every `package.json` (the Release workflow fails if `apps/desktop` differs from the tag) and add that version's entry (New / Improved / Fixed, plain words, one or two headlines, today's date) at the top of `packages/protocol/src/changelog.ts`. That list is the only source of the in-app What's new, the update button's headlines and the GitHub release notes; CI (`node scripts/release-notes.ts --check`) fails a bump without an entry. Also bump the version in README's header line (`macOS, Apple Silicon · vX.Y.Z`); CI (`node scripts/check-readme-version.mjs`) fails if it differs from `package.json`. Add the PREVIOUS release to `ROLLBACK.knownSchemas` in `packages/protocol/src/config.ts` (`'<previous>': <migrations.length at its tag>`): Install previous version refuses a release it has no schema for (IDX-733: the 0.1.57 bump lacked 0.1.56). CI (`node scripts/check-rollback-schemas.mjs`, which reads every `v*` tag's `apps/host/src/db/migrations.ts`) fails the bump otherwise and prints the line to add; `--version X.Y.Z` checks ahead of the bump.
2. Merge the bump PR (squash, `gate` green on the PR). Do not wait for CI on main before starting the release (the bump PR's checks already ran this code); after the merge the Release workflow reads the merge commit's `gate` itself and re-runs the tests only if it is not green.
3. IDX-542: build and regression run at the same time. The coordinator tags in parallel by default and starts `regression.sh` itself ([RUNBOOK.md](RUNBOOK.md)). The repo variable `RELEASE_PARALLEL` is read by `.github/workflows-mac/release.yml`: `true` uploads a draft and dispatches `promote.yml` when the CI gate is green; any other value does not dispatch `promote.yml`, and the job publishes the draft itself only when `release/regression` is already success and the CI gate is green (IDX-1136). `gh variable set RELEASE_PARALLEL --repo emberyard/idx --body false` turns that dispatch off. A pending or failed regression leaves the draft invisible. The value of the variable was not read while writing this. The old path where the build published on its own and the regression was left to an agent is gone. Right after the merge, in a checkout of the merge commit (`git switch --detach origin/main`), start both:
   `git tag v<version> <sha> && git push origin v<version>` and `scripts/release/regression.sh <version>`. It runs in two tiers (IDX-543), every suite behind `scripts/live/live-lock.sh`: the GATE (`select-suites.mjs --release-gate --base <previous v* tag>`: suites the diff since the last release can touch, shared-core files adding only the smoke set `RELEASE_SMOKE`, minus the slow tail `RELEASE_POST_PUBLISH` = display) posts commit status `release/regression` (`pending`, then `success` or `failure`) and calls `promote.sh`; then the REST of the full set runs and posts `release/regression-full`. A failure there opens a Jira hotfix ticket (`hotfix-ticket.mjs`), and if the release is not public yet it also flips `release/regression` to `failure`, so the publish is still stopped. Trade-off: after the gate passes, users can get a release whose last suites are still running (window = the rest of the full set, minutes, not the whole run); the update only moves a user when they press the Restart pill, and the previous release can be made Latest again (`gh release edit v<previous> --repo emberyard/idx-releases --latest`). Per-PR runs still use `pnpm live:affected`. One live run at a time on the Mac (the lock queue); never a copy of the lock script under /tmp.
   Hotfix with a reason to skip: `regression.sh <version> --waive "<reason>"` posts a success that says WAIVED and who did it.
4. `.github/workflows-mac/release.yml` runs on the self-hosted macOS ARM64 runner: install, typecheck, build, then the
   tests only if CI's `gate` is not already green on the tagged commit (`scripts/release-gate-status.sh`; it waits up
   to 8 min for a still-running gate). Then it signs, notarizes and staples, and uploads to a DRAFT release on the
   public `emberyard/idx-releases` repo. **It never publishes unless `release/regression` is success and the CI gate is green.** With `RELEASE_PARALLEL=true` it only uploads the draft and asks promote.yml. The release body and `releaseNotes` in `latest-mac.yml` are written from the changelog entry (`scripts/release-notes.ts`), so the update button can show the headlines before restarting.
5. Publishing is `.github/workflows-mac/promote.yml` (also `scripts/release/promote.sh <tag>` by hand): it flips the draft to published + Latest (what electron-updater reads) only when the draft has all 5 assets AND `release/regression` is `success` on the tagged commit, and never moves Latest backwards. It is idempotent: the Release workflow calls it when the build ends and `regression.sh` calls it when the regression ends, so whichever finishes last does the flip; an early call prints `NOT_READY` and changes nothing. Release time = max(build, regression), not the sum. **Rollback = do not promote**: a failed regression leaves an invisible draft; fix forward and cut the next version. If a dispatch ever fails, run `scripts/release/promote.sh <tag>` locally (`--dry-run` shows the gates).
6. Watch it with ONE command, never a sleep loop (IDX-535): `scripts/release/release-watch.sh <version>` right after the tag push (`--pr <N>` first also waits for the bump PR to merge and its `gate` to go green; `--interval 15`, `--max-min 60`, `--no-download` are the knobs). It polls the Release run every 15 s with a heartbeat line, then waits for the regression status and the promotion, and checks the run, the signing / notarize / staple / upload-to-draft steps, the `release/regression` status, the release promoted as latest with 5 assets, the public feed `latest-mac.yml` version and release notes, the DMG and ZIP sha512 and size against the feed, and the DMG's staple, Gatekeeper ("Notarized Developer ID") and signature. Output is one PASS/FAIL table; exit 0 only when every row passes. Read-only (never pushes, tags or edits a release; the downloaded DMG is deleted, never mounted or installed). The table also shows the post-publish full-set status. Release agents run `regression.sh` and this one command, report its table, and stop: they do not write their own `sleep` loops or `gh run watch` polls. A FAIL row names the failed step (`gh run view <run> --log-failed`). Apple's notarization wait (about 9 min, up to 20) is the only slow part of the build.

Branch protection is untouched: nothing pushes to `main` except through a PR with `gate` and `ticket-key`.

Secrets on the repo, by name: `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `CSC_LINK`, `CSC_KEY_PASSWORD`,
`GH_PAT` (write access to `emberyard/idx-releases`).

Updater rule (from Yantra): `autoInstallOnAppQuit = false`, and install only via `quitAndInstall(true, true)`.

Per PR: run `pnpm live:affected`. It takes `git diff <base>...HEAD` (plus uncommitted files); the base is `origin/dev` or `origin/main`, whichever your branch sits closest on top of (IDX-1433), or `--base <ref>`. When `scripts/live/coverage-map.json` is under 30 days old (IDX-774), a changed file selects the suites whose recorded set contains that file: the set is the repo source files that suite's hidden app actually executed (V8 coverage of the built main and host bundles, CDP precise coverage of the renderer, mapped back through source maps, file level). A file in no set (docs, tests, tools) selects nothing. A source file the map has never seen, or a map older than 30 days, falls back to the table in `scripts/live/suite-map.mjs` for that file. A source file recorded for at least 90% of suites (`BASE_SHARE` in `scripts/live/select-suites.mjs`) is a base file: a change that touches only base files, plus docs and tests, selects the smoke list in `scripts/live/smoke-suites.json` and the selection line says so (the nightly run still covers the rest). A change that also touches a non-base file selects only the union of suites whose recorded set contains that file; `--full` and `scripts/live/nightly.sh` still run the whole release set. Each suite runs behind the shared queue (`scripts/live/live-lock.sh`). After that parallel pass, each suite that failed is rerun alone (one slot, nothing else running) and must pass twice in a row to count as passed; one miss in those two leaves it red. At most 3 suites are rescued this way, and a fourth failure fails the run with no retries (the numbers are `LIVE_RETRY` in `scripts/live/live-retry.mjs`). The summary prints `RETRIED live:<name> (failed in parallel: <first failing line>; passed alone 2/2)` and `retried: N`, and the same list is written to `<run log>.retried.json` (`IDX_LIVE_RUN_LOG`, or stdout or stderr when that is a file). `IDX_LIVE_RETRY=0` turns the rescue off. No flag widens it. Only `SLOTS` suites are started at once (default 6; `IDX_LIVE_SLOTS` or `SLOTS` in the environment wins over `scripts/live/live-slots.conf`). `--serial` runs one after the other. A second `pnpm live:affected --run` or `--full` refuses while one runner holds the lock under the live state dir and names that owner pid; `--queue` waits instead. The same check guards the live step in `scripts/batch/land.mjs`. Before each suite the runner waits while the 1-minute load average is above `LIVE_MAX_LOAD` (default 12). If the load stays above three times that for 60 seconds it stops launching, prints a loud line and exits non-zero; suites already running are left to finish. Each suite command starts with `taskpolicy -b` (or `nice -n 10` when taskpolicy is missing). `scripts/live/stop-all.sh` reads the runner-lock owner pid, signals that process and every descendant by exact pid (SIGTERM, then SIGKILL), removes their slot dirs, and also reaps orphans whose parent is gone when the command line names this worktree. It prints each pid it killed. Do not run all suites per PR. The run prints the files changed and the suites selected; `--explain` adds why.
- `pnpm live:affected --list` prints the selection without running; `--explain` shows why each file was picked; `--base <ref>` changes the diff base; `--no-coverage` forces the suite-map table.
- Several open pull requests share one pass: `pnpm live:batch 120 121 feat/some-branch` (`scripts/live/batch-affected.mjs`). A number is fetched as `pull/N/head`; anything else is a local branch or `origin/<name>`. It starts a temporary worktree at `origin/dev` (`--base` changes that), merges each ref in order, and leaves out a ref that conflicts. The combined diff is selected with the same `select()` as `live:affected` (one union, not one pass per pull request). It builds once, then runs the selected suites through the same pool as `select-suites.mjs --run` (`scripts/live/suite-runner.mjs`): at most `SLOTS` at once, the `LIVE_MAX_LOAD` wait-then-abort rule, and `scripts/live/live-lock.sh` (a suite that declares an exclusive resource stays exclusive). `--serial` runs one after another, which is how the batch used to run. Suites that failed in the previous `--out` file for the same inputs go first, then suites an input's own diff selects, then the rest. After each suite it prints `done/total`, the failed names so far, and the elapsed time. `--rerun-failed result.json` reruns only that file's failed suites on a fresh merge of the same inputs at their current heads, each suite alone, twice, and writes `pass/pass`, `pass/fail`, `fail/pass` or `fail/fail` to a new file (never the old one). A suite is passed only when it passed in this run. `--also-base` runs each failed suite again on `origin/dev` alone and records whether it fails there too. A `live:*` script the suite map does not list as a suite is skipped and printed as `unregistered` (including one a branch added that is not registered yet). Meta scripts such as `live:batch` are not suites. `--out result.json` writes that file and `result.txt`. The JSON records the commit and tree of the integration branch and of every input head. For each failed suite the text lists the inputs whose own diff selects that suite. Those inputs stay red for that suite; the batch never waives a failure. `--bisect` reruns only the failed suites, once per owning input, on a fresh merge of the other inputs, and marks an input as the culprit when the suite passes with that input removed. The original failure stays red until a later full run of that suite.
- Refresh the map with `node scripts/live/record-coverage.mjs --all` (or `--suites a,b`) after `pnpm build`. It refuses when `uptime` load is above 8. Suites run through `live-lock.sh`.
- Without a fresh map, unknown paths and shared core (`packages/protocol`, `apps/desktop` main/preload/shared, host core, `package.json`, lockfile, `scripts/live/lib.mjs`) select the full set. Docs, unit tests and CI files select none. Any renderer change adds `live:layout`.
- `pnpm live:affected --release-gate --base <tag>` is the release gate (IDX-543, used by `scripts/release/regression.sh`); `--with-smoke` and `--except a,b` are its parts.
- Adding a `live:*` script: put it in a row of `suite-map.mjs` (or in `RELEASE_ONLY` for audits and measurements). `packages/protocol/test/live-suites.test.ts` fails when a script is unreachable, so the table cannot drift.
Before a release: `release.mjs` starts `scripts/release/regression.sh <version>` itself in the background right after the tag push, in both the parallel order and `--serial` (IDX-961, IDX-1136, `scripts/release/regression-start.sh`, own worktree, log `/tmp/idx-regression-<version>.log`, result line at the end of the run; it never waives; `--no-regression` or `IDX_RELEASE_REGRESSION=off` skips it and you run it by hand, and nothing publishes until the regression is success). The phone build stamps the release version as the app version (IDX-960). By hand it is: the release agent runs `scripts/release/regression.sh <version>` (the gate tier, then the rest of `pnpm live:affected --full`, on a build of the release commit, in parallel with the tag build; it skips `live:termmem` and `live:termperf`; read each `N/N passed` line, not only the exit code) When the pre-tag check already passed a suite on this commit and this tree, and the tag is that commit, the gate does not run that suite again. The log names the suites and the pre-tag run. A different commit, a different tree, a missing tag, a suite that did not pass, or a record that is not usable runs that suite as before.). The pre-tag check (`scripts/release/pretag-check.mjs`) and this regression both run through `select-suites.mjs --run`, so both get the same alone-twice rescue. A rescued suite keeps the run green. `regression.sh` puts the count in the commit status, for example `129 ok, 1 retried: closemany`, and writes `<log>.retried.json` beside that tier's log.

### Nightly run

`scripts/live/nightly.sh` checks out `origin/main` in `~/idx-nightly` (a worktree of this repo; reset hard each night), runs `pnpm install --frozen-lockfile`, `pnpm build`, then `pnpm live:affected --full`. Every suite that failed in that pack is rerun once, alone. A suite that then passes is a load flake; a suite that fails again is real. The report is `~/Library/Caches/rahul-reset/idx/nightly/<date>.md`: what passed, flakes with a count over the last 14 nights, and real failures with the commit range since the last green night and `git log --first-parent`. The script exits non-zero only for real failures. It refuses when `uptime` load is above 8 and prints why. Windows stay hidden. Nothing here installs a scheduler.

The plist is not loaded. To install it, save this as `~/Library/LaunchAgents/dev.example.idx.nightly.plist` and run the one command under it. Point `ProgramArguments` at `scripts/live/nightly.sh` in the checkout the nightly should test. The sample uses that placeholder. The `PATH` below is this machine's Node 22 from `.nvmrc` and is an example.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>dev.example.idx.nightly</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>/REPLACE/WITH/CHECKOUT/scripts/live/nightly.sh</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/Users/you/.nvm/versions/node/v22.22.2/bin:/opt/homebrew/bin:/usr/bin:/bin</string>
    <key>HOME</key>
    <string>/Users/you</string>
  </dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>3</integer>
    <key>Minute</key>
    <integer>15</integer>
  </dict>
  <key>StandardOutPath</key>
  <string>/Users/you/Library/Caches/rahul-reset/idx/nightly/launchd.out.log</string>
  <key>StandardErrorPath</key>
  <string>/Users/you/Library/Caches/rahul-reset/idx/nightly/launchd.err.log</string>
</dict>
</plist>
```

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.example.idx.nightly.plist
```

After it publishes, verify the installed app **read-only**: `scripts/post-install-check.sh` (version, Gatekeeper,
notarization, stapling, which executable runs, LaunchServices registrations; it never launches or signals the app).
Before restarting a running IDX onto the new version, look at its database read-only
(`sqlite3 -readonly "$HOME/Library/Application Support/IDX/idx.db"`, for example `PRAGMA integrity_check;` and
`PRAGMA user_version;`). Migrations are append-only and run on the first start of the new version, so this is the last
look at the pre-upgrade file. Never write to, copy over or delete the live data folder.

## Release speed

Measured before this change (Actions job `build-mac` on the self-hosted Mac, step clocks from the jobs API). A tag push still signs and notarizes. The checks are the same. What changed is what is downloaded and how much git history is fetched.

| Step | v0.1.59 run 41207252657 | v0.1.60 run 41265407036 | v0.1.61 run 41277673928 |
|---|---:|---:|---:|
| Checkout (`fetch-depth: 0`, full history) | 9 s | 11 s | 13 s |
| pnpm setup + Node | 9 s | 12 s | 13 s |
| Install | 44 s | 42 s | 45 s |
| Typecheck and build | 13 s | 14 s | 15 s |
| Tests | 250 s (gate was not green yet) | 2 s (skipped, gate green) | 1 s (skipped) |
| Draft release | 3 s | 2 s | 3 s |
| Package, sign and notarize | 474 s | 452 s | 489 s |
| Notarize and staple the DMG | 126 s | 124 s | 115 s |
| Upload | 17 s | 23 s | 17 s |
| Job total | 962 s | 698 s | 731 s |

What was cold each time, from the v0.1.61 log (the other two match the install and notarize clocks):

- **pnpm store: cold.** Install printed `Packages: +1180` and downloaded tarballs (the agent SDK alone is 125 MB). The store path was `/Users/you/setup-pnpm/node_modules/.bin/store/v11`, next to that job's pnpm, so the next release did not see it. `setup-node` had `cache: false` on purpose (IDX-105): the GitHub actions cache would have added a download and an upload.
- **Electron zip: already on the machine.** electron-builder logged `downloaded` at 100% and extracted the zip in about 2 s (`electron=44.7.0`). The default cache is `~/Library/Caches/electron`.
- **electron-builder cache: the slow part is not a download.** The package step is about 8 minutes because Apple notarizes the app (`notarization successful` near the end of that step). The DMG step then waits again (`notarytool submit --wait`, about 109 s of the 115 s on v0.1.61, Accepted). Those waits stay. The workflow now also pins `~/Library/Caches/electron-builder` so builder tooling is not fetched into the workspace.
- **Checkout depth: full history, 9 to 13 s.** `release-notes.ts` does not read git. The gate script fetches `origin/main` itself and does not need tags. The checkout is now one commit (`fetch-depth: 1`). The gate fetches the last 300 commits of `main` only when the checkout is shallow.
- **Notarize wait: unchanged on a real tag.** It is the long pole (about 8 min for the app plus about 2 min for the DMG).

A pull request's CI (ubuntu, run 41297726710, success) is a different runner. Checkout is already shallow (3 to 4 s). Install is 5 to 8 s because `setup-node` restores the pnpm store from the actions cache. The long pole there is tests (check job 349 s, renderer shards 224 to 292 s), not packaging.

**After, dry runs** on this branch. None of them signed, notarized, uploaded or called promote (those steps are skipped).

| | [41298734990](https://github.com/emberyard/idx/actions/runs/41298734990) | [41299049370](https://github.com/emberyard/idx/actions/runs/41299049370) | [41299289498](https://github.com/emberyard/idx/actions/runs/41299289498) |
|---|---:|---:|---:|
| Job | 131 s | 124 s | 78 s |
| Checkout (depth 1) | 14 s | 9 s | 7 s |
| Install | 40 s | 41 s | 4 s |
| Typecheck and build | 15 s | 14 s | 16 s |
| Unsigned package | 34 s | 31 s | 32 s |
| pnpm store | cold, and the path was still the setup-pnpm directory | cold, first fill of `~/Library/Caches/idx-release/pnpm-store` | hot, same path |

The first dry run set the store directory in the environment, and pnpm ignored it (the setup action's own store won). The install command now passes `--store-dir`. The second run filled that directory (still `Packages: +1180`, 41 s). The third linked from it: the workspace was empty, so pnpm still says `Packages: +1180`, and the install was 4 s instead of 40–45 s. Electron and electron-builder caches logged hot on all three. Checkout of one commit was 7–14 s; the full-history checkouts were 9–13 s, so history was not the cost. Unsigned packaging is about 32 s. A real tag still notarizes (about 8 min for the app plus about 2 min for the DMG). That wait is unchanged.

`workflow_dispatch` input `dry_run` (must be true) runs install, the changelog check, typecheck, build and the unsigned `package:dir`, then prints each step's seconds. It does not sign, notarize, open a draft, upload, or call promote.

## The gate

GitHub Actions is off for good (owner's order, 21 Nov 2026); every check runs on our own Macs, in three tiers (see "Lanes" for what each runs):

| Tier | Command | Blocks |
|---|---|---|
| Per change | `node scripts/dev/gate.mjs` (the merge script runs it on a local merge with the current dev, in one heavy-job slot) | the merge into `dev` |
| Daily | `scripts/dev/daily.sh <report> [--sweep]` | nothing; the report is the result |
| Before a stable release | `scripts/dev/pre-stable.sh` (lists it) | the stable release |

Which test runs where is one file, `scripts/ci/test-tiers.json`: the safety set (blocking, per change when its paths change), the always set (blocking, on every change: lint rules and tree-reading tests) and the daily-only groups (never per change, except the tests the always set names). A full local run is `pnpm typecheck && pnpm test && pnpm build`; on a busy Mac run it through the daily script instead. GitHub Actions stays off until the owner switches it on in the order in docs/WORKFLOW.md "Hosted checks" (IDX-1423: the repo is public; `.github/workflows/` holds only the fork-safe hosted `checks.yml`, and the Mac workflows are in `.github/workflows-mac/`, which GitHub never reads). The Mac workflow files (ticket 1386) are: `ci-dev.yml` runs only the seconds-long checks (guard, changelog fragment, docs pack) on pull requests into dev, so this per-change gate is not repeated on the same Mac; `ci.yml` the full suite on main, and release, promote and nightly are manual and inert. No job may run on a GitHub-hosted machine: `node scripts/ci/no-hosted-runners.mjs` (always set and `pnpm lint`) fails if one could. How to switch Actions on and off, and what can still cost money: `docs/RELEASING-LOCALLY.md`.

## Remote runs: the full gate on throwaway cloud boxes (IDX-868)

`pnpm check:remote` runs the whole gate (the CI `check` job split over two boxes, plus the renderer in 4 shards) on throwaway Daytona
sandboxes, in parallel, from **this worktree as it is**: uncommitted and untracked files included, `.gitignore` respected, `docs/design/**`
and doc media left out, secret-looking files (`.env*`, keys) dropped, and the upload refused if the API key appears in any file. Steps run
as the `node` user (root ignores file permissions and breaks host tests). It prints one line per finished step, then a PASS/FAIL table with
the same step names as `check:pr` and CI, writes every step's full log to a run folder, appends one line to the run ledger, and always
deletes its boxes (also on failure, Ctrl-C and SIGTERM; 3 tries each, then a loud block with the exact `remote:sweep --id` line).

| Command | What it does |
|---|---|
| `pnpm check:remote` | Full gate, about 3–4 minutes, about $0.08–0.14 (measured; see the ledger). Exit 0 pass, 1 fail, 2 error, 3 not set up, 4 blocked by a budget guard. |
| `pnpm check:remote --only apps/host` · `--only apps/host/test/x.test.ts` | Typecheck + tests of one package or one test file, one box. |
| `pnpm remote:box --cmd "<shell>" [--with-code] [--get <path>]` | On-demand box for experiments and heavy captures: create, (optionally) put this worktree in `/work/idx`, run, copy files out, delete. |
| `pnpm remote:sweep [--yes] [--id <id>] [--run <runId>]` | Lists every `project=idx` box; marks those past their `ttl` label, without one, or whose run on this Mac is gone. Dry run unless `--yes`; deletes by exact id only. |
| `pnpm remote:snapshot build\|list\|prune` | The warm base image (repo at an origin/main commit, `node_modules` and pnpm store installed). Built by upload, no GitHub credentials. |
| `pnpm remote:report [--review]` | One HTML report from the ledger: time, cost and counts per ticket, agent, purpose and day; setup vs compute; estimate vs actual; failures and teardown problems; time saved against GitHub's gate. |
| `pnpm remote:config [--reset]` | Prints the settings in force; `--reset` moves your override file aside. |
| `pnpm test:remote` | Unit tests (`scripts/remote/remote.test.mjs`; CI runs them through `packages/protocol/test/remote-runner.test.ts`). |

**How the code gets in (`transport`).** `upload` (default) packs the worktree's tree (a temporary git index, so the real index and branch
are never touched). With `uploadFanout` (default on) the Mac uploads it **once** to the first box, which serves it on one port; the other
boxes fetch it inside the datacenter through a signed preview URL (bound to that port, expires in 5 minutes, revoked once all have it) and
check its sha256; a box whose fetch fails gets a direct upload. Each box then installs cold (13–24 s). `snapshot` starts boxes from the warm
base and uploads only a binary patch (`git diff --binary` from the base tree), installing only when `pnpm-lock.yaml` changed. Either way the
box hashes its tree (`git add -A && git write-tree`) and the run stops unless it equals the tree hash computed on the Mac: a run always names
commit + exact tree (+ patch hash) in the ledger, and an old base can never be tested by mistake. Why upload is the default (measured
4 Nov 2026, numbers in the IDX-868 notes): ready in 24–37 s with fan-out against 45–63 s from a snapshot (a fresh snapshot is pulled to each
runner, and a reused one loads its files lazily: 40 s for the first `git add`); letting boxes pull from GitHub was about 15 s faster but
needs a repo credential in every box, and the org has deploy keys turned off.

**Settings (`scripts/remote/config.mjs`, one table).** Box size 4 vCPU / 4 GiB (measured best; Daytona caps a sandbox at 4 vCPU / 8 GiB),
up to 20 concurrent boxes (80 of a 100 vCPU quota; the live org quota is read before every run and a run **queues** when there is no room,
up to 30 min), per-run cost cap $1, soft daily notice $10 (printed and written to the ledger), hard stop $25/day (`--override-daily-cap`
needs the owner's yes). Each box gets labels `project=idx ticket agent purpose run role ttl`, a hard wall-clock TTL of 2.5x the expected
duration (rolling median of the last 20 passing runs of that purpose, else the measured default; at least 10 min), auto-stop after 10 idle
minutes and delete-on-stop; the script also runs its own watchdog at the TTL. Prices live in the same table with the date they were read
(`ratesCheckedAt`); cost is list price x seconds alive, labelled an estimate, and a box with no recorded end is charged until now and marked
unverified (never assumed free). Overrides: `~/.config/idx/remote.json` (or `IDX_REMOTE_CONFIG`), env, or `--set key=value` for one run;
unknown keys are refused. Ledger default: `<OS cache>/idx/remote-runs/ledger.jsonl` (`ledgerPath`, or `IDX_REMOTE_LEDGER`).

**The key.** `DAYTONA_API_KEY` (and `DAYTONA_ORGANIZATION_ID` when the key needs it), or `keyCommand` in the user config: an argv list run
without a shell that prints the key or JSON `{api_key, api_url, organization_id}`. Read at run time, checked by length (never by "found"),
held only in memory, scrubbed from every error, refused by the ledger writer, never sent to a box. No key: one clear message, exit 3,
nothing created. Who ran it: `IDX_AGENT_NAME`, else the CLI session id, else the OS user; the ticket comes from the branch name (a warning
and `ticket=none` without one).

**What does not run remotely.** iOS simulators and anything Xcode, code signing and notarizing (the Mac runner keeps them), and the live
Electron suites (`pnpm live:*`). No script in this tree starts those suites on Linux. The Linux and Windows workflow (`platform.yml`) was removed with the ban on GitHub-hosted runners (ticket 1386); run Linux checks on a remote box (above). Heavy local work still goes through the heavy-job lock.

**Fault drill.** `IDX_REMOTE_FAULT=refuse-delete` makes the first box's deletes fail on purpose: the run prints the loud block, the ledger
marks the box and its cost unverified, and `pnpm remote:sweep --yes` removes it.

## Fake CLI drift check (IDX-730)

`pnpm drift:fakes` (`scripts/drift-fakes.mjs`, logic in `scripts/drift-fakes-lib.mjs`, CI step "Fake CLIs match their captures", about 2 s, no network, no real CLI) keeps the fake CLIs honest. For Grok, Gemini and Cursor (old shape, signed out, new shape) it spawns the fake with `node`, runs a short ACP session (initialize, session/new, set mode/model/option, a plain prompt, `!edit`, `!permission`, session/load), reduces every message the fake sent to a shape and compares it with the newest real capture fixture of that CLI. Claude is compared on the `result` message's `usage` / `modelUsage` against `claude-2.1.295-result-usage.json`. Agy is not checked: its fake replays the capture file itself.

| Fixture | Fake |
|---|---|
| `packages/adapter-grok/src/fixtures/grok-1.0.67-{acp,tool-acp}.jsonl` | `scripts/live/fake-grok.mjs` |
| `packages/adapter-gemini/src/fixtures/gemini-0.64.0-acp.jsonl` (shape; 0.65.0 is the version-gate capture) | `scripts/live/fake-gemini-acp.mjs` |
| `packages/adapter-cursor/src/fixtures/cursor-2026.01.23-{signed-in,signed-out}-acp.jsonl`, `cursor-2026.10.22-session-new.json` | `scripts/live/fake-cursor-acp.mjs` (`FAKE_CURSOR_SHAPE=old|new`) |
| `packages/adapter-claude/test/fixtures/claude-2.1.295-result-usage.json` | `scripts/live/fake-claude-sdk.mjs` |

A message is keyed by what it is (`session/new#result`, `session/update:tool_call`, a request such as `session/request_permission`). Per key it fails on: `fake-never-sends` / `fake-invents` (a whole message kind), `field-missing` (the capture has a path the fake never sends), `field-extra` (the fake sends a path the capture never shows), `type-mismatch`, `enum-missing` / `enum-invented` (values of `stopReason`, `sessionUpdate`, `kind`, `status`, `type`, `subtype`, `outcome`). Two relaxations, because no fake should copy vendor telemetry: a field only the capture has inside a `_meta` object is not missing, and a Grok `_x.ai/*` message only the capture has is not "never sent" (what the fake invents there still counts). The failure prints each finding with its id.

Known gaps are listed in `scripts/drift-fakes.allow.json` with a reason (`<cli>|<check>|<message>|<path>`, `*` matches anything). An entry that matches nothing fails as stale, so fixing a fake means deleting its line; never add a line to silence new drift, fix the fake or refresh the capture. Most entries today are the fakes' backlog (shapes the real CLI sends that the fake simplifies): the fix is to copy the real shape into the fake and delete the entry, then run the live suite that uses that fake (`live:grok`, `live:cursor`, `live:draft`, ...) because the fakes refuse wrong shapes on purpose.

**Refresh a capture** (after a CLI release, on a Mac, by hand: the check never runs a real CLI and agents must not either). Record the exchange with the CLI you are already signed in to, using a scratch empty folder and no spend (a promptless probe for `initialize` + `session/new`, one cheap prompt for a turn): for the ACP CLIs save one JSON line per message as `{"t":ms,"dir":"out|in","msg":{...}}` (Gemini also `"proc":"A"`), with a first line `{"fixture","version","captured","note"}`. Scrub home and scratch paths, ids, tokens and account details; keep the keys and types exactly (drop whole notifications you will not model, and say so in the note, as the Grok header does). Name it `<cli>-<version>-<what>.jsonl` next to the older one, move the path in the `FX` table in `scripts/drift-fakes.mjs` to the new file, run `pnpm drift:fakes`, and either fix the fake or add an allow line with the reason for each new finding. Then move the version note in the fake's header comment and, for Gemini, `GEMINI_CLI.verified` (see "Gemini CLI versions IDX is verified against" in CLAUDE.md).

## Tests never start a real CLI (IDX-560)

No unit or e2e test may run a real `claude`, `gemini`, `agy`, `grok` or `cursor-agent`: they time out on a Mac that has them installed and could reach an account. A host test passes `hermeticClis()` (`apps/host/test/helpers.ts`: empty home, no login-shell PATH, nothing executable, every run throws) to `startHost`; a driver test injects `spawn` pointing at a fake. `packages/adapter-gemini/src/fixtures/fake-agy.mjs` refuses wrong shapes on purpose (unknown flag, a flag without its value, half-set stream-json, unknown mode, an input line that is not `{event:'user', message:{content}}`), and a test pins that.

## Fault-injection suite (IDX-552)

`pnpm test:faults` (about 10 s; also part of `pnpm test`, so CI's `check` job runs it) breaks things on purpose and asserts IDX recovers in plain words and never loses what the person wrote. Nothing here starts a real CLI or touches a real data folder.

- Databases, on copies in a temp folder, through a real `startHost` (`apps/host/test/faults/db-faults.test.ts`): a database from an older app (several schema versions with chats in them: backed up first, migrated, every message unchanged), rows of the wrong shape (the readable ones are served, the others are skipped, noted in `rowProblems()` and left byte for byte as they were), and a schema marker that does not match the tables. The damaged-FILE cases (truncated, zero bytes, garbage header, bit flips, newer schema, read-only) are `db-safety.test.ts` (IDX-549).
- CLIs in a chat (`apps/host/test/faults/cli-faults.test.ts`): the real SessionService and real Grok driver on `scripts/live/fake-grok.mjs`, whose in-turn faults are the prompts `!exit-mid`, `!exit-junk`, `!junk`, `!huge` and `!lose` (with `FAKE_GROK_LOSE_ALL=*`); start faults are `FAKE_GROK_START` (IDX-551, `grok-driver.test.ts`).
- The shared ACP client against a real misbehaving process (`packages/acp/src/connection.faults.test.ts`): garbage then exit 0, exit mid-frame, a hang, 5 MB lines, wrong-shaped frames, kill reaching grandchildren.

A new failure class gets a case here first, then the fix.

## Live checks (scratch app, fake CLIs)

Release-time checks that drive a hidden scratch `IDX Dev` (fresh data dir and HOME, fake drivers, CDP only; never your
data, Keychain or screen). Run `pnpm build` first, then any of them, each as `pnpm live:<name> [outDir]`. The root
`package.json` lists them; `CLAUDE.md` says which release-time changes need which. Selection, slots, the load guard, batch, the stale-process sweep, and what a failure means: [LIVE-SUITES.md](LIVE-SUITES.md). There is no `pnpm live:stale` script.

Display suite in 4 shards (IDX-536): `scripts/live/live-lock.sh display pnpm live:display4 [outDir]` runs `live:display` as four hidden scratch apps at once inside ONE lock (about 24 min down to the slowest shard): shard 1 size matrix (first 3 sizes) + narrow drawer, 2 toast / chat columns / chat width / display size + the last 2 matrix sizes, 3 and 4 the drag sweep (62 sizes, split so both halves cost the same). Each shard has its own temp data dir and HOME, its own free debug-port pair (`livePorts`) and an ephemeral renderer port; the runner makes the per-clone `IDX Dev` copy once, prints one PASS/FAIL table and exits 1 if any shard failed. **Real duration (IDX-491, measured 26 Oct under other agents' runs):** `live:display4` took 6m32s wall (shards 5m22s, 6m32s, 6m25s, 6m17s; 162/162, 174/174, 2/2, 2/2); plain `live:display` is about 24 min. It did not hang: agents that ran it in the foreground hit their own 10 minute tool limit, which killed the harness (the watchdog and the lock sweep now clean up after that). Run `live:display4` in the background and poll its log every minute; a sane hard cap for the lock run is 20 min (3x), and the harness's own stall guard fails a step with no answer for 4 min (`IDX_LIVE_STALL_MS`). A single shard alone: `pnpm live:display [outDir] --shard=3/4`. Plain `pnpm live:display` is unchanged (the whole suite in one app). `pnpm live:affected` runs the `display` suite through `live:display4` (`RUN_AS` in `scripts/live/suite-map.mjs`); `display4` is not a suite of its own.

Observer check (IDX-514): `pnpm build && scripts/live/live-lock.sh observer pnpm live:observer [outDir]` drives the fake Claude (`fake-claude-sendnow.mjs`, `!long:150000` = a tool that reports nothing for 150 s) with the Stuck limit at its 1 minute floor: no list before the limit, then one Watch line and the same mark on the row, a click opens the chat, the line survives a reload (measured from the host's last event), the Stuck switch off removes it, and ending the turn clears it. It takes about 3 minutes. Rules and settings: `OBSERVER` in `packages/protocol/src/config.ts`, logic in `apps/renderer/src/store/observer.ts`.

Keep the Mac awake (IDX-699): the HOST decides, desktop MAIN applies. `KeepAwakeService` (`apps/host/src/power/keep-awake-service.ts`) counts chats of any CLI in status Working (`SessionService.workingCount`, terminal chats too; a chat waiting on the person is not work) plus tracked background jobs (`BackgroundJobs.runningCount`: SDK background tasks of a chat whose CLI is up, and detached jobs IDX watches by pid) and broadcasts `power.keepAwake {chats, jobs, mode}` on every change and every 15 s while work runs (`method power.keepAwake` answers the same once after connecting). `KeepAwakeController` (`apps/desktop/src/main/power/keep-awake.ts`) holds ONE Electron `powerSaveBlocker` of type `prevent-app-suspension` (stops idle system sleep, the display may sleep; checked in the repo's Electron 44.7.0 `electron.d.ts`; `prevent-display-sleep` is deliberately not used) while the host reports work AND the setting allows it: Settings > Chats > This Mac > "Keep the Mac awake while chats work" = Always / On power adapter only (default) / Never (host setting `keepAwake`, own Reset). It lets go 5 s after the host reports all idle (`KEEP_AWAKE.graceMs`), at once on Never, on going onto battery under adapter-only, when the host socket closes, when the host is silent for 45 s (hung host; the 15 s heartbeat keeps a live one fresh) and on quit (`will-quit` calls `dispose`). A quiet note in the top bar (`KeepAwakeNote`, tooltip names the counts) shows while it holds. It never blocks a manual sleep: the Apple menu > Sleep and closing a MacBook lid still sleep the Mac; the setting help says so. Tests: `apps/desktop/src/main/power/keep-awake.test.ts` (state machine on a manual clock), `apps/host/test/keep-awake-service.test.ts`, `session-keep-awake.test.ts`, `background-jobs.test.ts`, `KeepAwakeNote.test.tsx`, `KeepAwakeSettings.test.tsx`; live: `pnpm build && scripts/live/live-lock.sh keepawake pnpm live:keepawake [outDir]` (about 2 minutes; dev builds with `IDX_TEST_POWER_HOOK=1` expose `__idxKeepAwake.state()/setBattery()/dispose()`).

Reset in Settings (IDX-589): General, Trust & permissions, Appearance and Shortcuts show "Reset <section> to default" beside the page title only while a value differs from `DEFAULT_PREFS` (built from the DEFAULT_* constants); the confirm lists each setting, now and default. The keys it may touch are the `SETTINGS_RESET.sections` table in config.ts and nothing else: `SETTINGS_RESET.excluded` lists what it never reaches (trust levels and Bypass confirmations per project, accounts and sign-in, saved keys, per-project and per-window picks) and a test fails if an entry names one. A new Settings preference = one entry there. Settings stored by the host (`SETTINGS_RESET.excluded.host`) keep their own controls. The limit-reached banner (`LIMIT_REACHED.copy`) is an IMPORTANT-level surface: warning tokens, dashed left edge, never red.

Chat width (IDX-406): Auto is `clamp(chat 736, chat-share 62cqw of the chat column, chat-auto-max)`; `chat-auto-max` is 1800 px (was 1200), so a 3840 or 5120 window gives the transcript 50% or more of the screen (about 30% before) while columns under about 1935 CSS px (every laptop width) are unchanged. `autoReadingWidth(windowPx)` in `apps/renderer/src/lib/readingWidth.ts` is the same calculation in code (tested at 1440, 1920, 2560, 3840, 5120); the cap lives in `packages/tokens/src/tokens.ts`, the longest-line check in `CHAT_WIDTH.autoMaxLineChars`. The default is Auto, and Settings > Appearance > Chat > Chat width shows Reset when it is not.

Harness hygiene: a project made over the host RPC (or seeded in the db) is not a tab, so the sidebar does not list it: open it with `openProject(c, id)` / `openAllProjects(c)` from `scripts/live/lib.mjs`. Live runs never use fixed debug ports (IDX-546): every harness takes `const PORTS = await livePorts(['cdp', 'inspector'])` from `scripts/live/lib.mjs` (free ports found by binding, claimed in `/private/tmp/idx-live-ports`, released at exit). A test (`packages/protocol/test/live-ports.test.ts`) fails if a port number is written into a harness. **Slots:** `scripts/live/live-slots.conf` (`SLOTS=6`; an exported `IDX_LIVE_SLOTS` or `SLOTS` wins over the conf; `scripts/live/live-lock.sh --status` shows who holds what). A waiter sleeps at least 2 seconds (plus a little jitter) and does not call `seq` while it waits. `scripts/live/stop-all.sh` is how you end a run that has walked away from its parent. **Priority:** `LIVE_PRIORITY=release` (the release regression, `regression.sh` sets it) goes ahead of every normal waiter, FIFO inside a class, never preempting a running suite. A suite that needs the real screen alone declares an exclusive resource: `live-lock.sh --exclusive=screen <label> ...` or `EXCLUSIVE_MAP` in the conf; same-resource suites run one at a time, others are not held up (none today: every run is hidden). `dev-app.ts` takes a lock while it makes the IDX Dev copy, so parallel first launches are safe. Measured 24 Oct on the M2 Ultra under other agents' load: 8 suites in 151 s vs 495 s serial. A scratch `IDX Dev` left running by an earlier run can still make a run fail with `timeout waiting for windows hook`: find it with `ps` and kill the leftover by its exact scratch path (never with a broad `pkill` pattern, which can hit your real IDX). Read the `N/N passed` line of a run, not only its exit code. **No orphans (IDX-435, `scripts/live/reaper.mjs`):** `launch()` spawns the scratch app `detached` (its own process group), puts `IDX_LIVE_RUN=<run id>` in its environment (children inherit it) and tracks its exact pid. The harness process reaps that pid and group on exit, SIGINT, SIGTERM and an uncaught error, even when a test throws before `close()`, `close()` and `dropAfterCrash()` do NOT reap the group (IDX-567: the host outlives its app on purpose and the next `launch()` adopts it, so a relaunch check needs it alive); the group is reaped at harness exit. At exit a final check lists any process still carrying the marker (or the scratch dir), kills it by exact pid / group, prints `FAIL IDX-435 ... outlived it` and makes the run exit 1. Nothing is ever killed by name or pattern. Unit tests with a fake child: `packages/protocol/test/live-reaper.test.ts`. **Hard kills and the lock (IDX-491):** (1) `runGuard` also starts a detached `scripts/live/watchdog.mjs` per harness: if the harness is SIGKILLed (a tool timeout, a crash of node) and so runs no handler, the watcher kills whatever still carries that run's marker, by exact pid, never a group. (2) `live-lock.sh` exports `IDX_LIVE_TAG=<label>-<lock pid>-<time>` to everything it starts (`launch()` passes it to the scratch app) and, after the command or when interrupted, runs `node scripts/live/sweep.mjs --tag <tag> --kill`: survivors are listed, killed by exact pid, and the run fails with `FAIL IDX-491 ... left processes` (exit 1). Check by hand: `node scripts/live/sweep.mjs --tag <tag>` (read-only; exit 1 if any). macOS hides the environment of its own system binaries (`sleep`, `sh`), so a test orphan must be a node/Electron process. `live:hugefiles` uses the same guard for its host. Tests: `packages/protocol/test/live-reaper.test.ts`. **Cold start budget:** `launch()` waits up to `LAUNCH_MS` (90 s, env `IDX_LIVE_LAUNCH_MS`) for the app's inspector and window hook, and fails at once if the app has already exited: under load (other agents' runs, builds) a cold Electron start took more than the old 20 s, which showed as `live:switch` failing at step "start". **Wait on the project in front, not on a view that is already true:** `live:newchat` "abandon: open another project" waits for `activeProjectId` to be the other project, then for its view to settle.

| Command | What it checks |
|---|---|
| `live:phone` | IDX-624 phone remote in a headless iPhone-sized Chrome: pairing, Home, chats, approvals, Stop, new project / sandbox, Remove, off; S2: service worker, Turn on alerts (PushManager stubbed), alerts to a local fake push service (`fake-push.mjs`: VAPID JWT checked, payload decrypted, names and state only), per-kind switch and Reset, notification shown by the real worker, tap opens the chat, New reply marks cleared by reading, reconnect after the page sleeps through a gateway restart, no alert after Remove; IDX-674 P0: result card, read-only changes, catch-up list and Clear, alerts held while at the Mac and sent on stepping away |
| `live:labsrollback` | IDX-708 Settings ▸ Labs in two hidden windows (On in one shows in the other at once, no reload; Off back; Limited + a ticked project) with the test-only switch (`IDX_TEST_LABS=1`), then Settings ▸ About ▸ Install previous version against a LOCAL fake feed (`IDX_ROLLBACK_FEED_URL`, dev builds only) up to the danger confirm (backup named, the chat made in the run listed as lost, Cancel focused), Cancel changes nothing, and a dev build's confirm leads to the DMG + guided steps. Refuses any .zip/.dmg request; never touches a real data folder |
| `live:home` | IDX-727 Home: a window with nothing in front lands there; sections in fixed order, each chat in one section, recap quote, unsaved old folder, tickets from labels, amber only on Needs you, a new row joins at the end while the pointer is on the page, layout clean at 1440 / 3840 / 720 |
| `live:lessons` | IDX-522 Lessons ledger (Labs ▸ Lessons, Off): every `lesson.*` call is refused while Off and ⌘K has no Lessons…; On without a restart: add, search by words, a newer lesson that contradicts marks the older disputed, false / superseded keep the row, no delete; ranked search, tags, `lesson.check`, `supersedes`, evidence link back, `lesson.context`, Copy as context fills the message box and sends nothing; ⌘K Lessons… opens the list; Off keeps the data; survives a relaunch |
| `live:recap` | IDX-705 recap card on reopen (quotes, files, ticket, merged PR), Labs cost hint making Fresh with hand-off primary and the hand-off draft, New chat suggestions while typing (ticket then words) and the chip sending there, Labs auto-park preview, confirm, park, activity brings back, Undo; a waiting or pinned chat is never parked |
| `live:time` | IDX-732 time ledger (P3 worklog cards and P5 history cards included): your time (focused chat, fresh input, credited to the chat and its ticket), idle over 3 min ends it at the last input, the REAL lock-screen / unlock-screen / suspend / resume listeners open their gaps and sleep ends the agent span, a held approval recorded as a wait from request to answer, the view from the sidebar footer (tiles, lanes, gaps by cause, Week) with the layout audit at 1440x900 and 3840x2160 and pictures, Export CSV ids and times only |
| `live:keepawake` | IDX-699 keep the Mac awake while work runs: reads the REAL `powerSaveBlocker` (id and `isStarted`) through `__idxKeepAwake`; idle holds nothing, a working chat holds one blocker and the top bar says why, two chats share it, release within the grace after the last stops, Never / Always / adapter-only incl. a pretend battery, the quit path, a SIGKILLed host (exact pid). Never sleeps the Mac or touches `pmset` |
| `live:devservers` | IDX-735 dev servers a chat started: a REAL node server (child of a fake-Claude chat) is listed with its chat, Stop asks first (Cancel keeps it), the chat ends and the row reads Left running, a confirmed Stop closes exactly that port while a decoy in the same folder and the app stay alive |
| `live:switch` | startup, chat switching, pop-out, the ⌘W chain, sandboxes, window placement (grouping, lock, Move to Window, Bring Here) |
| `live:history` | IDX-697 Back / Forward between chats: header buttons (dimmed at the ends, tooltip names the key), ⌘[ / ⌘] across a project switch, the sidebar rows never reorder, the caret stays in the message box, a two-finger swipe (vertical scroll does nothing), the Browser panel keeps its own keys, the trail is saved with the window. Two pictures: header dimmed / active |
| `live:agy` | Antigravity: a fake agy in two accounts gets two homes, no flags, nothing typed or written outside its folder, Check stays local, Resume only on request |
| `live:kimi` | Kimi Code: a fake kimi (bytes of the real 0.20.1, rejects wrong shapes) through the real host: off by default, the switch, pre-flight, promptless model probe, Ask/Deny/Always, Plan, Bypass, Stop, resume with session/load, no login ever |
| `live:cursor` | Cursor: a fake cursor-agent (formats captured from the real 2026.01.23) through the real host: account, pre-flight, model policy, Ask/Always/Bypass, Stop, resume, signed out, billed-only, no login ever; IDX-532: the model list is preloaded by a promptless probe (no prompt, no chat, process gone) |
| `live:grok` | Grok (IDX-458): a fake grok over ACP through the real host: account, pre-flight, lean env and telemetry off, modes, models, usage and context, Stop, resume, signed out; IDX-532: a new chat's model menu and effort chip are filled before the first send. IDX-464 (26 Oct): the old flake was a harness race, not an app bug: right after New chat the previous chat's composer is still on screen for a moment, its profile picker disabled and locked (`click()` on a disabled button does nothing, so the menu never opened and never flickered shut; no `aria-expanded` change, no menu node). `pick()` now polls: it clicks the picker only while enabled and collapsed, then clicks the row; the Medium-effort checks wait for the stored effort and chip instead of reading them the instant the fake sees the call |
| `live:startfail` | IDX-531 failed starts have real exits, on fake TUIs, each case under a hard 15 s: Cursor Start with no included model (shared failure screen, exits in the fixed order, inline model picker, light and dark shots at 1440x900), Enter retries, Esc goes Back, New chat opens on the last working CLI and mode with one calm line, a missing CLI, a resume that cannot spawn then Retry after the fix |
| `live:termstart` | IDX-476 New chat in terminal for Grok and Cursor on fake TUIs: Start card (Gemini says chat view only), one deferred session, launch lines, folder-trust screen reads Needs you, Return to chat, reopen |
| `live:switchcarry` | IDX-471 CLI switch on a blank chat across fake Claude, Gemini, Grok and Cursor: text kept, mode and model kept or stepped to the safer one with the note, per-CLI memory, "New chats start with" and the project pin |
| `live:newchatpicks` | A new chat starts exactly what its pickers show: for each New chat door (project row +, sidebar New chat with no project, ⌘N, Inbox Start a chat, the In chip to a project and to No project) and picker order (CLI then mode, mode then CLI, CLI changed after typing, Default model while the CLI remembers another), the chips before Send equal the host's new session (CLI, account, mode, model), the text sent is the text typed, and the started chat shows the same mode. `NEWCHATPICKS_SHOTS=<dir>` saves 1440 and 2560 pictures, dark and light |
| `live:newbyfocus` | IDX-461 ⌘T follows focus: terminal panel or drawer, Browser tab, else chat; ⌘T / ⌘W read the focused pane group (`focusedKind`), a last tab closes only its own group, an empty group says "Nothing to close" (IDX-1533) |
| `live:runshell` | IDX-541 Run / Paste on shell blocks of every CLI's chat into a REAL zsh tab (echo only, `sudo` is never confirmed): new tab when none, multi-line as one paste, console `$` stripped, risky and long text asks (Cancel, Esc, remembered per kind), a busy shell is skipped, Show, ⌥⌘R, Settings off and Reset. `--shots` writes 1440 pictures (light, dark) |
| `live:termrecovery` | IDX-462 stale terminal repairs itself (lost WebGL context, focus, tab switch) and the Redraw terminal button, on a replayed real Grok session |
| `live:status` | the status line never lies: slow tool named in words, parallel sub-agents, a background shell, a silent tool |
| `live:limits` | plan-limit truth: the strip, hint, chip and Diagnostics agree; "limit reached" only on a standing genuine rejection |
| `live:geminiterm` | IDX-238 Gemini ACP depth on the fake gemini: Labs ▸ Gemini runs commands through IDX Off/On/Off (terminal capability, output as the tool result, refused out loud), a background command in Background work (running, completed with its last line), the CLI's later reply, context reading from `usage_update`; the fake rejects wrong answer shapes |
| `live:limitcard` | IDX-728 limit card for Gemini / Grok / Cursor quota failures (fake `!quota` / `!fail`): one note, the card, the hand-off draft (nothing sent), Labs ▸ Limit card Off |
| `live:stopped` | a question or approval on a stopped chat: Resume and send answer / allow / deny, Needs you wording, nothing resumes by itself |
| `live:rightpanel` | one file viewer for Details, the Files tab and a popped-out file; one open rule (`OPEN_PLACE`, pinned file place); the panel ⋯ menu inside the window at three sizes, docked and expanded (the one Expand / Restore button covers the chat; Esc restores; IDX-1518) (IDX-523, 526) |
| `live:fileopen` | one file-opening model: click opens a project file in Details (HTML and files outside the project in the Browser panel), ⌘-click the editor, line jump, missing file note |
| `live:chatlinks` | IDX-634: every path / URL form in an assistant message is a link only when it is on disk (file:// with %20 in a Markdown link and in code-block lines, inline code relative to the chat folder or shortened, absolute paths with spaces, ~, folders, URLs in code) and each click opens it in the right place |
| `live:chatkeys` | Claude Code key habits in the message box: Up recall, Shift+Tab, Esc Esc, Ctrl+R, Ctrl+S, Ctrl+G, Option+P |
| `live:shell` | `!` shell mode in the message box |
| `live:menus` | every menu, tooltip and list stays inside the window, next to its trigger |
| `live:paneltabs` | Ticket 530: ⌃⌘1…5 open Files, Browser, Diff, Terminal, Details; the panel menu is the one Pop out inside the panel |
| `live:modelmenu` | Model menu at 1440 and 3840: search box stuck to the top, newest models first in one list (no More models row), typing filters, Escape back to the chip, a row with no CLI description says so, a chat on an older model shows it checked with Older, picking a filtered row sets the model, Settings Off = the CLI's order with search; Mode menu lists six modes with Caution on Auto; pictures to outDir |
| `live:layout` | hostile content and size matrix: no overflow, clipping, overlap |
| `live:newchat` | ticket 423: a new chat (chat or Claude terminal) creates no session, row or process until the first send / Start; abandon and relaunch leave nothing |
| `live:draft` | a new chat is a draft until the first send; the chips' model reaches the CLI |
| `live:lifecycle` | chat CLIs start on send, stop when idle, no orphans, memory budget |
| `live:terminals` | 120 terminals across 3 windows: hooks, paste, flood, relaunch, SIGKILL relaunch. IDX-572: the harness types each chat's first prompt only after the fake claude logs `ready` (raw mode on) and waits for the `turn`; typing right after `start` lost the prompt in about 1 run of 3, so that chat had no conversation and correctly relaunched as `mode:new` (not an app bug: the host resumes every chat that has a conversation). Run it alone: three at once exhaust process spawns (`posix_spawnp failed`) |
| `live:scatter` | terminal/TUI size and visibility |
| `live:titles` | short chat names, CLI title upgrade, rename always wins |
| `live:archive` | archive, toast, Archive page, restore in place |
| `live:search` | IDX-700 ⌘K search over all chat text: the host's background backfill, every CLI + archived chats, tool output never indexed, `in:` / `cli:` filters, kept current by triggers, highlighted snippet with CLI / chat / age, Enter opens the chat at the message and highlights it, Settings > Data and privacy switch + Rebuild index (pictures to outDir) |
| `live:shortcuts` | shortcuts guide and adaptive hints (IDX-602 Relentless default: learned is soft, no once-per-session limit, 60 s cooldown, the same key hinted again after the cooldown; mouse project switches; mute and undo in Settings). IDX-607: includes a 62 s deliberate wait for the cooldown |
| `live:approvals` | smart approvals: risk judge, timeout default, away auto-allow, log |
| `live:trust` | Careful / Balanced / Bypass; IDX asks before it changes a CLI's own trust file (nothing outside its data folder changes until you allow it), backup, list, Undo; the question sits inline above the message box and covers nothing at 1440 and 3840 with the Browser panel open (IDX-643) |
| `live:openprojects` | IDX-415 the sidebar lists only open projects (tab order), Go to project…, Close with Undo and the working-chat question, calm sidebar drag (line), tab glide, cancel and no-flicker drop |
| `live:tabwarm` | Ticket 803: hover a project tab, then time the click to the chat's first paint cold and warmed (same timer as live:latency). A pass-over does not read. Neighbours are ready. No project open, no agent |
| `live:consistency` | IDX-469 one wording per action (Go to project…, Import from Yantra…, no ⌘T on New chat in this project), the New chat "In:" row rule, Projects page at 1440 to 5120 wide and 390, Archive with 28+ rows (no page scroll, Restore always in reach, sticky header), and (IDX-529) the chat header ⋯, sidebar chat row and ⌘K spelling and keying every chat action from `CHAT_ACTIONS`, dimmed actions kept with their reason; `--shots` saves pictures |
| `live:termattn` | IDX-416 terminal attention: fake hook CLI + every surface (sidebar, rail, tab, title, Dock, notifications, chip), IDX_LIVE_SHOTS=1 for screenshots |
| `live:restart` | IDX-422 restart and resume: crash and quit mid-turn (chat view and terminal chats, fake CLIs), reopen of projects/tabs, "Interrupted by restart" mark, Continue sends the note exactly once, auto-continue rules |
| `live:windows` | Ticket 719: two windows (main and a detached project) come back in place after a crash, and Re-attach moves the project into the main window |
| `live:transcript` | transcript shapes (migrated sandboxes, screenshots, /compact, hooks) |
| `live:dock` | the Dock menu and window titles |
| `live:accounts` | Settings ▸ Agents and accounts: sign-in inside the row, folders, Share my setup, existing folder, capabilities |
| `live:gaps` | Claude gaps: plan usage, MCP elicitation, MCP servers, effort / fast mode, Chat settings popover (IDX-504), background, agent checklist |
| `live:subagents` | Sub-agents (IDX-704): the closed fold under a chat row, its children (name, role, CLI mark, state, elapsed, last line), calm refresh, the Sub-agents board from ⌘K and the Details header, "not reported" for a Grok chat (fake claude with background sub-agents, fake grok) |
| `live:orchestration` | Orchestration (IDX-729, Labs): delegate over RPC with the switch Off / Limited (cap 1), queue then auto-start, one summary card per finished child, a child cannot delegate, the Children board in the Sub-agents board and Stop on a queued child (fake driver; written without a Mac run) |
| `live:bgjobs` | Background jobs (IDX-398/399/403): SDK background shell and a detached `nohup … &` job (fake claude, real child processes): plain name, raw command on hover, live 3-line tail with percent / n of m / ETA, ended vs failed (quiet New reply mark vs Needs you error + notification), the finished-job notification only with the toggle on, Stop on a detached job; IDX-566 section G (written without a Mac run): the quiet row shows the job's last log lines. `live:bgsurvive` (IDX-566, not yet run): a real detached job outlives a host restart and is watched again; a reused pid is not adopted or signalled; Stop kills only that job's process group. Per-CLI survival: docs/adapters/background-work.md; restart cases are unit tests in `background-jobs-survive.test.ts` |
| `live:climark` | CLI marks (IDX-712): a chat on each of the five CLIs; the right letters on sidebar rows (Antigravity from its account), every chat header names its CLI after the title, ⌘K marks the non-default CLIs, Settings ▸ Appearance ▸ Colour gives five colours none of them amber, no header overlap or sideways scroll from 3840 to 760 wide; `--shots` pictures at 3840, 1440, 900 and 760, dark and light, mono and colour |
| `live:tiles` | IDX-519 several projects in one window (always on; the Labs id is finished): three fake projects tiled, one row of 3 columns at 1440 and 3840 wide (tiles >= 420 px, inside the board), one focused tile, Glance (status dot and one line), Compact (last lines, read only), Full live only while focused, background Full tiles paused, two 4K display slots keep their own order, Option+Arrow reorder, relaunch restores order / density / focus, taking a tile off keeps the project open. Hidden windows only |
| `live:projectcards` | IDX-706 the "what is this" project cards: eight fake projects (clean pushed, dirty, dormant clean, dormant dirty, no git, monorepo, hostile 300-char text, 5000+ entries); the first `project.cards` call answers at once from the cache; every card right (description, state, Unsaved work, Suggest archive); the Projects page at 1440 and 3840 (rows stay 44 px, no overlap or clipping, long text cut with hover text); the sidebar project line carries the card on hover and stays inside at widths 200 to 420; nothing in any project folder changed (every file and the git index compared before and after). Pictures go to outDir |
| `live:colour` | project colour: clear accents in both themes, choose / Automatic in the project menu, same colour on tab, the Projects page and ⌘K, remembered after a relaunch |
| `live:onebrain` | IDX-736 Shared instructions (written, not yet run): fake CLIs load only what the docs say; Gemini/Cursor see the CLAUDE.md text only after Apply, own text kept, Undo, user scope, out of date, secret blocks Apply, the page at 900 and 1440 |
| `live:synccheck` | IDX-520 Sync check (Labs): one scratch git repo (a GitHub-looking origin that is never contacted) with a documented change, a squash commit with no ticket key and an undocumented change. Off: `syncCheck.run` answers `enabled:false` and the section is absent from Diagnostics; On: exactly the expected findings (the key-less commit opens `/pull/7`), the Jira rule says it did not run (nothing connected); nothing is read until Check now is clicked; lines stay inside the card at 900 and 1440 wide with hover text on cut text; no file or git index in the repo changed. Pictures go to outDir |
| `live:foundfolders` | IDX-725 Found folders (Labs): a scratch HOME with a dozen real git repos and folders (two clones of one repo, a repo with two linked worktrees, a plain project folder, repos under node_modules and Library, symlink loops, a 2000+ entry folder, a CLI-only folder) and the five CLIs' history stores. Off: `found.list` and `found.scan` do nothing; On with no ask: no pass starts by itself; `found.scan` lists exactly the right folders (worktrees grouped, duplicate clones flagged, CLIs per folder, an already-added project left out) with every card read; the Projects page tab at 1440 and 3840 (44 px rows, no overlap or clipping, long text cut with hover text); worktrees open under their repo; Ignore, Restore and Add as project; Settings ▸ Labs roots / excludes / depth; Off removes the tab at once; no file, folder or git index in the scratch folders or the CLI stores changed. Show in Finder is checked present, not clicked. Pictures go to outDir |
| `live:sentfiles` | sent files under the answer text: readable thumbnails with name and size, file cards, calm missing state, Retry tip below the row |
| `live:folderdrop` | a Finder folder dropped anywhere in the window opens as a project; message-box drop still attaches; missed drop never replaces the app |
| `live:activitysort` | IDX-653 Latest activity order: three chats with replies list newest first; clicking chats (their CLI starts, status changes) never reorders past the idle delay; a reply landing while the pointer or keyboard focus is in the sidebar moves nothing (sampled every 150 ms); leaving applies the order after `LISTS.resortIdleMs` and the moved rows slide |
| `live:snooze` | IDX-698 Snooze: the row menu offers the five choices, a snoozed chat folds into one "N snoozed" row (when it comes back, Wake now), Wake now / a passed time / a reply each bring it back with the New reply dot, Needs you overrides a snooze, Pick a time refuses the past, the snooze survives an app relaunch, listed rows keep their order; `--shots` saves pictures |
| `live:simpler` | IDX-737 Labs > Simpler IDX (ships On): no Watch list, Your turn filter or sidebar clock; the row menu has Put away and at most 15 top rows; Put away > Until it replies folds the chat into ONE "N put away" row and Bring back returns it; a parked chat is copied into Put away once; Settings shows 9 sections and General + Chats at most 40 rows before Advanced; Use the old layout turns the switch Off over the host and On works again without a restart; `--shots` saves 1440 and 3840 pictures. The old-layout checks (snooze, observer, turn, calm, time, chat labels, recap 3-4) switch it Off first |
| `live:rollup` | IDX-652 project roll-up: a reply landing in a project you are not in puts the chat row's ink dot on its tab, its folded row and the folded Open projects header (on screen, not clipped); an approval there wins (tab keeps its quiet count, folded header shows the needs-you look); reading the chat clears every mark with the chat's dot; nothing reorders; `--shots` saves both themes |
| `live:loaders` | IDX-651 loaders while a chat streams: per frame, the header, live line and sidebar loaders (same element and animation the whole time, longest held position <= 120 ms, sidebar never a still open ring), frame gaps and long tasks, then reduced motion (breathes, never frozen); 2x close-ups to the out dir |
| `live:chatworking` | chat working-state audit: human step titles, Command button, failure reasons, background-work strip, status line in words, Running / Finished chip |
| `live:startover` | a chat the CLI cannot open ("Session ID is already in use"): opens fresh or Start this chat over, empty chat wording |
| `live:links` | open links either way: Browser panel, other browser, sign-in links, remembered sites |
| `live:browsererrors` | Browser panel failures (ticket 524): typed paths load as file URLs, and a missing file, bad host, closed port, empty page and blocked scheme show an in-panel explanation with Try again / Open in my browser / Copy URL / Show the folder; Try again recovers; ticket 527: Local file tag and decoded address, one-row toolbar at 420 px / 1440 / 2560, loading line and Stop, Developer menu, console copy, typed text searched with the configured engine (loopback, never the real Google), new-tab start page setting; pictures in Light and Dark |
| `live:termcopy` | terminal Copy…, Select all, flood, Copy session as Markdown |
| `live:termfind` | terminal find, scroll to bottom, Clear, file-path links, copy on select, right-click menu, text size |
| `live:termmem` | prints memory with N full terminal tabs at a scrollback size (measurement, not part of the release gate) |
| `live:termperf` | prints flood, key-echo and resize timings for the terminal (measurement, not part of the release gate) |
| `live:sendnow` | Send / Send now / Redirect for Claude and Gemini. IDX-739 section 9: the fake CLI plays the CLI's hooks (`hook_callback` control requests): the mid-run Stop ask, the wait guard (also in Bypass), the Delivered / Expected chips and the long-reply fold |
| `live:latency` | Enter to bubble, New chat (button, ⌘T, ⌘N), first send, send to a running and a stopped chat for Claude, Gemini, Grok, Cursor; Open Antigravity; a refused send keeps its bubble with Retry. `--measure` prints the table only; `--realdb=<copy>` also times a real database's busiest chat (IDX-663) |
| `live:stopchat` | Stop chat and the Esc stop question |
| `live:sidebar` | sidebar navigation: this project vs others, Needs you, collapse, move keys. IDX-607: synthetic drags report screen coordinates and travel 40 px (past `TAB_DRAG.clickSlopPx` 12, else the app treats the drag as a click and ignores the drop); a 5.8 px wobble on a strip tab must still activate it and reorder nothing |
| `live:calm` | IDX-617 calm sidebar: seeds 13 projects, 120 chats, 45 old finished ones; nothing amber, Your turn 0, rows never move after 5 clicks plus activity, the front project shown once, one approval = one amber place, bulk park preview / park / Undo, 4K audit; saves 3840x2160 pictures to the out dir |
| `live:turn` | IDX-502 whose turn it is: the Your turn / AI working tag on rows and in the header, Not sure for a quiet terminal CLI, the filter row and its list, Come back to this (menu, reminder, sticky, kept after a relaunch), Mark as handled, sidebar widths 200 to 420; `--shots` saves 1440x900 light and dark pictures |
| `live:folds` | folds on Files, Diff and Settings lists: one primitive, tree keys, Expand all / Collapse all |
| `live:details` | the Details panel: a sub-agent is a row in the reply's Agents block (its chip, Follow and with-sub-agents header checks were retired with IDX-1259), output viewer, change / plan / to-do, file previews on real files, previous / next item opened, header labels, O keeps focus on the opened item's tab (IDX-1533), a Gemini chat, a tool-returned picture after a relaunch, keys, widths 720 to 3840, drawer below 1100 px; check 6 still expects the old window panel beside two chat columns (owner decision open, IDX-1533) |
| `live:openmode` | "Same as last time" opening mode, remembered per project |
| `live:attach` | image attach from anywhere; unreadable files; Retry |
| `live:rewind` | Rewind to a prompt, dry-run list, Restore code only |
| `live:display` | text and target sizes across screen sizes and Display size |
| `live:permissions` | Mac permissions center with a fake backend |
| `live:acctkinds` | Diagnose per account kind (subscription, API key, cloud, signed in outside the app) and per failure (folder missing, broken link, CLI missing, signed out, timed out, status broken); read-only, Repair asks first (IDX-289/291) |
| `live:acctui` | account menu "Switch this chat to", terminal `--mcp-config` line, queued-message drag |
| `live:whatsnew` | the What's new card after an update (not on a first install), Help menu entry |
| `live:chatdogfood` | chat vs the CLI: a 60-turn messy chat and a 500-message chat, captures, muscle-memory probes, typing latency (measurement plus checks) |
| `live:chatstream` | streaming feel on a long thread: frame gaps, stick-to-bottom, scroll-up and selection while streaming (measurement, not a gate) |

## Phone alerts (IDX-624 S2)

What leaves the Mac, who can subscribe, and how it is tested. Code: `apps/host/src/phone/web-push.ts` (VAPID + aes128gcm on node:crypto, no
dependency), `phone-push.ts` (when to alert, per-device settings), `apps/phone/src/sw.ts` + `sw-logic.ts` (service worker), `alerts.ts` and
`screens/Alerts.tsx` (the phone's Alerts screen); words and limits in `PHONE_REMOTE.push` and `PHONE_REMOTE.app`.

| Question | Answer |
|---|---|
| What leaves the Mac | One HTTPS POST per alert to the phone's push service (Apple `*.push.apple.com` for iOS). The body is encrypted to the phone's key (RFC 8291), so the push service sees only its size, the time, the urgency, a 32-character topic hash and our VAPID public key. Inside: project name, chat name, state word, chat id, the badge number. Never message text, tool output, paths or errors. |
| Channels | Delivery is behind one interface, a sender per channel (`push-channels.ts` `PushChannel`; `PHONE_REMOTE.push.channels` = `webpush` today). Subscriptions are stored per phone and channel (`alerts.subscriptions[channel]`), each in its channel's own shape, checked by that channel. Native apps add `apns` / `fcm` as senders; the gateway calls, unread, reconnect and tap-to-open (by `sessionId`) do not change. |
| Who can subscribe | Only a paired phone, over its socket (cookie checked, Origin checked). `phone.alerts.*` are device-scoped: the gateway sets `deviceId` to the caller's own device, so a phone cannot read or change another phone's alerts. The endpoint must be https on a known push service host (`push.endpointHosts`), so a phone cannot make the Mac POST to any other URL. |
| Removing a phone | Settings ▸ Phone ▸ Remove deletes the device row, which holds the subscription; alerts read the device list for every alert, so none reaches it again (unit test and live:phone). A push service answering 404 or 410 drops the subscription and Settings says "stopped accepting alerts". |
| Defaults and Reset | Alerts on, every kind on (`push.defaults`). The phone (Alerts screen) and Settings ▸ Phone (per phone) switch them off per kind; Reset appears only while a value differs. |
| iOS limits | iOS/iPadOS 16.4+, only from the Home Screen app, only over HTTPS (the Tailscale address; plain home Wi-Fi gets no alerts), permission asked from a tap, and every push must show a notification (the worker always does). Read 27 Oct 2026: webkit.org/blog/13878, developer.apple.com "Sending web push notifications in web apps and browsers". Not verified on a real iPhone yet. |
| Tests | No test calls a real push service. `scripts/live/fake-push.mjs` plays the push service and the phone: it verifies the VAPID JWT (signature, aud, exp, sub), TTL and Content-Encoding, decrypts the body, and refuses anything of the wrong shape. Unit: `apps/host/test/phone-push.test.ts`, `apps/phone/src/alerts.test.tsx`, `PhoneSettings.test.tsx`. Live: `live:phone` (PushManager stubbed in the page). |

**New screens (IDX-746 P7, Labs ▸ Phone: new screens, `phone.new-screens`, ships Off).** Four phone screens behind one switch the phone reads with `labs.get` (On only; Limited, Off or an older Mac reads Off and the v1 screens stay): the one-sheet New chat (`screens/NewChatSheet.tsx`: project, CLI, model from `account.models`, mode with the desktop's Bypass confirmation, starter templates that fill the box and never send, "Run on N agents" a disabled placeholder), the detailed Result (`parts/ResultDetail.tsx`: what happened, why, not done, checks, files, one next action), Usage (`screens/Usage.tsx`: `account.usage` as each CLI reported it; no report = "Unknown", never 0%; key-billed accounts listed apart, not counted) and Settings (`screens/Settings.tsx`: the Mac's version and protocol from `host.version`, alerts, appearance with System default). Words are `PHONE_REMOTE.v2`. Host side, additive only: `session.result` takes an optional `detail: true` and then adds `ChatResult.detail` (`resultDetail` in `@idx/protocol/spoken`, rules only: the reply's own sentences sorted into happened / why / not done, the closing question, and checks from the turn's shell calls, last run of each kind wins; `PHONE_REMOTE.results.detail`); a phone that never asks never gets the field its strict schema would reject. The phone may also read `account.usage`, `account.models` (guarded to accounts a phone may start) and `labs.get`; `labs.set` stays on the Mac. The tab bar and the Mac-side handshake belong to other IDX-746 work; Home gets three links only while the switch is On. Tests: `apps/host/test/phone-results.test.ts`, `packages/protocol/test/spoken.test.ts`, `apps/phone/src/screens-v2.test.tsx`; live: `live:phone` P7 section.

Unread on the phone: a chat with a finished reply nobody read (the host's `done` attention item, the Mac's New reply mark) shows "New reply" on its row and "N new" on its project; opening it on the phone dismisses the item, so it is read on the Mac too. Waking up: on `visibilitychange`, `pageshow` and `online` the phone pings its socket (`app.resumePingMs`); a frozen one is replaced at once and every screen reloads what it shows.

## Native iPhone app (IDX-674 P1)

`apps/mobile` is an Expo app (iOS first) on the same host gateway as the web phone app. Shared logic is `packages/phone-core` (pure: state updates, the Inbox, result cards, pairing codes, the reconnecting `Connection`); the web app moves onto it after IDX-674 P0 lands (P0 edits `apps/phone/src/store.ts` in parallel).

Plan limits on both phone apps come from the desktop's one view (`@idx/protocol/limit-view`, "N% left"); the chat sheet shows the chat's own account; controls the Mac always refuses (change the model of a started chat, re-run failed checks, switch account on Usage) are not drawn (IDX-1529, IDX-1530). New chat's + adds pictures (Photo library / Take photo), sent after the chat is made with the first message (IDX-1528).

| Topic | Fact |
|---|---|
| Versions | Verified live 31 Oct 2026 (npm registry `npm view`): `expo` 58.0.21 (latest tag, published 28 Oct), `react-native` 0.88.1 (27 Oct), React 19.3.0; module versions from the SDK 58 `bundledNativeModules.json` (expo-camera ~58.0.14, expo-secure-store ~58.0.2, jest-expo ~58.0.13). `npx expo install --check` and `expo-doctor` pass (20/20) with `typescript` excluded: the repo pins TS 7.0.2, Expo expects ~6.0.3 and only uses it for type checks. |
| Monorepo | Expo sets Metro up for pnpm workspaces itself (SDK 52+, docs.expo.dev/guides/monorepos). `metro.config.js` adds the `@idx/source` condition and maps NodeNext `./x.js` imports inside `packages/` to the `.ts` file. `npx expo export --platform ios` bundles (774 modules). |
| Pairing | The QR in Settings > Phone is `<origin>/pair#<code>`; `parsePairingUrl` takes the origin and code. `POST /api/pair` with `client: 'native'` and no browser Origin returns `{ token, deviceId }` in the body (no cookie). |
| Auth | `Authorization: Bearer <64 hex>` on the socket (React Native's WebSocket headers) and on HTTP; same SHA-256 store, allow-list, guard, rate limit and connection cap as the cookie. Never a query-string token. A request with no Origin is accepted only with a bearer token or the native pairing flag; a request with an Origin must name this Mac (`originOk` in `gateway.ts`). |
| Token | `expo-secure-store`, `WHEN_UNLOCKED_THIS_DEVICE_ONLY` (not iCloud Keychain, not restored to another phone), one key `PHONE_REMOTE.native.secureKeys.hosts` holding the paired-host list (one host today; a remote host later is a second entry). |
| Screens | Inbox (Needs you first and the only loud part; the rest quiet, newest first; one "N put away" fold for snoozed chats), Chat (messages, Allow / Deny, plan, single questions, Stop, composer), New chat (project, agent, Ask / Accept edits / Plan; Bypass waits for Face ID in P2), Results (latest answer per chat: 1-2 sentence summary, P0's `spokenSummary` when the Mac sends it, files changed). Colours and sizes only from `@idx/tokens` through `src/theme.ts`; words from `PHONE_REMOTE.app` / `.native.copy`. Every control has a testID. |
| Look (IDX-743) | iOS-shaped and calm: SF system font at Apple's default Dynamic Type sizes (`ios.text` in `packages/tokens`, scaled up to `ios.maxFontScale`), 4/8 pt spacing, 44 pt hit targets and 50 pt big buttons, inset grouped lists, chevron back button naming where it goes. Accent = the tokens' steel blue (`info-foreground` fill in light, `info` in dark with ink text; `ACCENT` in `apps/mobile/src/theme.ts`, contrast tested), never the Mac's ink fill. Amber only for Needs you and requests, red only for errors; CLI marks are neutral letters. Every shared piece is in `apps/mobile/src/ui.tsx` (Bar, LargeHeader, Btn, Chip, Group, Row, EmptyState, ConnectionLine). No haptics: `expo-haptics` is not a dependency (add it with Allow/Deny haptics if wanted). |
| Tests | `pnpm --dir apps/mobile test` (jest-expo: Keychain options, pairing request, theme has no purple, accent contrast, code fences, Inbox order and its Loading / offline / empty states) and `packages/phone-core` (vitest). |
| Simulator | `node apps/mobile/scripts/sim-smoke.mjs [outDir] [--maestro]`: prebuild (CNG; `ios/` is gitignored), pods, a Release build for the simulator signed ad-hoc only ("Sign to Run Locally", identity `-`: no Apple account or certificate; a build with `CODE_SIGNING_ALLOWED=NO` has no entitlements and the Keychain then refuses the device token), a throwaway simulator booted headless with `simctl` (Simulator.app never opens), install, launch, still running, screenshot, optional Maestro flow by testID, then the simulator is deleted. Needs CocoaPods 1.15+ (`IDX_POD=<path>` for a newer one) and the iOS simulator platform matching Xcode. Passed 31 Oct 2026 on Xcode 26.6 / iOS 26.5, and paired against a scratch host (fake CLIs, loopback) with Inbox, Chat, New chat and Results checked in dark and light. |
| Fixture shots | `pnpm --dir apps/mobile shots:build` runs the same prebuild and pods, then a Release simulator build with `EXPO_PUBLIC_PHONE_SHOTS=1` so the fixture root is bundled (no Metro, no Apple account; ad-hoc identity `-` only). It prints the `.app` path. Then `IDX_MOBILE_APP=<that .app> node apps/mobile/scripts/shots.mjs <outDir>` boots a throwaway iPhone SE (3rd generation) and iPhone 16 Pro, sets dark and light with `simctl ui appearance`, and screenshots every scene in `src/shots.tsx` after the app acks the scene server. Derived data defaults to a temp dir (`IDX_SHOTS_DERIVED` overrides). Do not commit `apps/mobile/ios` or the build products. |
| IDX Nightly on TestFlight (IDX-1358) | `bash apps/mobile/scripts/testflight.sh --nightly`: private internal build of the Nightly iPhone app (`dev.emberyard.idx.phone.nightly`), same update address, certificate and runtime as the development build, so it takes the Mac's Nightly updates. Details: `apps/mobile/README.md`, IDX Nightly. |
| Not done here | No signing, no Apple account, no TestFlight, no EAS. A device build needs Xcode signed in with the team, then `npx expo run:ios --device` (P5 does TestFlight internal). |

## Phone ↔ Mac compatibility (IDX-746)

Plan: `docs/design/phone-v2/compat-plan.md` (on branch `docs/IDX-746-747-design`). Everything is in `packages/protocol/src/config-compat.ts` (`PHONE_COMPAT`: protocol range, feature table with the first release of each, `legacyFeatures()` for Macs too old to answer).

- **Handshake, both ways.** `GET /api/info` (no pairing; versions and ids only; the Host check still applies) is asked before a code is sent; pairing sends `appVersion`, `protocol`, `features` and gets the Mac's back; every connect runs `host.hello` first (phone-core `negotiate()`), falls back to `host.version` + the frozen table, then to "unknown" (chat basics only, nothing blocked). A dropped socket or timeout is never read as "old".
- **Wire rules.** Add methods, events, fields and enum values; never rename or remove one inside the window; new fields optional; a changed meaning is a new name. A new phone-allowed method needs a `PHONE_COMPAT.features` row (so an older Mac is never called with it: `Connection.call` answers `NotSupported` -32030, distinct from `Forbidden`). A test checks every feature method exists and is phone-allowed.
- **Tolerant decoding.** The phone's `Connection` decodes with `decodeLenient`: an item its schema rejects is dropped and counted (`Connection.skipped`), the rest of the list is kept; an unknown event type is counted. Strict decoding stays the default for every other client.
- **Pairing.** "Wrong code" only when the Mac's body says `wrong`; a 403 the Mac did not explain is "Mac too old" (`outdated`).
- **Update screens (PR 2).** Words are `PHONE_COMPAT.copy` (plan §4); the phone shows `UpdateNeededScreen` (Try again / Open TestFlight, Use in Safari = the Mac's own web phone app) when the handshake verdict is not `ok`, and the pairing error card offers the same two buttons. Settings ▸ Phone notes a phone that reported an out-of-range version or protocol (`phoneAppStatus`; the Mac keeps only versions in the device row, no migration).
- **Recorded protocol snapshots and the contract tests (IDX-746 P2).** `packages/protocol/fixtures/host/<version>.json` is the phone-facing protocol of one release: `PHONE_REMOTE.methods` and `.events` with the JSON Schema of each method's params (what the Mac accepts) and result (what it sends) and of each event payload (`snapshotOf` in `compat-snapshot.ts`, zod's `toJSONSchema`). v0.1.50 to v0.1.59 were built from their git tags (`node scripts/compat/snapshot.mjs --backfill 0.1.50 0.1.59`: `git archive` of the tag, loaded with vite's SSR loader, nothing installed, no network); v0.1.50 has no phone gateway (empty list). The same file is the Mac of that release (for the new phone) and the decoder of that release's phone (for the new Mac). `compat-fixtures.test.ts` reads `phoneMethods` and the event names and fails if a method a past Mac offered a phone disappears, and checks the frozen feature table against each tag.
  - **The CI check** (`node scripts/compat/snapshot.mjs --check`, a CI step, also `packages/protocol/test/compat-snapshot.test.ts`): this build against the newest recorded release. Fails on a removed or renamed method, event or field (any depth), a field that was always sent and is now optional, a changed type, a param that became required, a param enum that shrank, a params object that became strict. Allowed: new methods, events, optional fields, wider result enums. The message names the key (`session.list.result[].title`). A deliberate retirement is a row in `DEPRECATIONS` (`config-compat.ts`: `name` = that key or a prefix of it, `removeAfter` = a release); it passes only once the newest recorded release is at or past `removeAfter`.
  - **Contract tests** (`packages/phone-core/test/contract.test.ts`, pure Node, about 7 s): (A) the current `Connection` against a fake Mac replayed from each of the last `COMPAT_CONTRACT.window` (10) snapshots: it negotiates through `host.version`, the frozen `PHONE_COMPAT.features` table matches what that release allowed, a method the release lacks is `NotSupported` and never sent, every answer (every enum value and union branch) and every event decodes; (B) each of those releases' phones against the current host: its requests still pass the host's param schemas, every method it calls is still answered, and what the host sends still satisfies that phone's own (strict) decoder. A phone older than the open-enum release cannot read a value added after it: that is listed in `KNOWN_STRICT_PHONE_LIMITS` with a reason, never silently.
  - **Recording a release.** `scripts/release/release.mjs` records the PREVIOUS release (`--record <previous>`, from its tag, next to the `ROLLBACK.knownSchemas` row) in the bump PR and runs `--check` with the other checks. By hand: `node scripts/compat/snapshot.mjs --record 0.1.60`. A fixture is never edited by hand and never re-recorded (`--force` only to repair a broken one).
  - **Not covered.** The Mac app and its host ship together, so the desktop's own methods are not compared across versions. The check compares against the newest recorded release; a change made in the release cycle after the newest tag but not yet recorded is compared at the next bump.
- **Releasing.** `apps/mobile/src/appInfo.ts` `APP_VERSION` must equal `apps/mobile/app.json` (a test checks it); bump both with the phone build.

## Sealed home Wi-Fi and the device key (IDX-1347)

Security review findings 2 and 5. Words and limits: `PHONE_LINK` in `packages/protocol/src/config-phone-link.ts`. Nothing new is shown on the phone except short status lines; Settings ▸ Phone gets the plain switch and a per-phone "Pair again" line.

**Rule: a phone gets its device key and sealed secret only at pairing: from the QR, or (IDX-1356) found on the Wi-Fi and confirmed by picking its number on the Mac.** The secret is in the home QR, the key in the sealed pairing request. There is no call that sets or replaces either after pairing (an already paired phone cannot be told apart from anyone holding its token, on any transport, so every "upgrade later" path is a race). A phone paired without them stays as on dev until it is paired again.

| Part | Where | Rule |
|---|---|---|
| Sealed endpoint | `apps/host/src/phone/link-leg.ts`, gateway upgrade `PHONE_LINK.path` (`/v1/link`) | Binary frames in the relay's shape, one leg per socket; the Mac announces the leg, then runs `startHostSession` with the secrets in `phone:link` (`PhoneStore.link*`). `pair` only with the current, unexpired QR secret (`isPendingKey`: never a paired or removed phone's); `auth` needs the phone's secret AND the token from that sealed pairing (`tokenSealed`). After `rotated` the Mac commits, answers `ready` and closes; the phone keeps nothing before `ready`, then opens a sealed session. Refused: an Origin that is not this Mac's own address (IDX-1372: the iPhone's WebSocket, SocketRocket, always sends `Origin: http://<dialled host:port>`; that one passes when it is in the allowed hosts, or equals the Host header and names an IP or `.local`), any bearer or query on the upgrade, more than `connectsPerMinute` per address, more than `pendingPerAddress` unfinished sockets per address (ended by `Gateway.close()`). |
| QR | `phone.startPairing { via: 'lan' }` | `/pair?s=<one-time secret>#<code>`: released phones read only origin, path and fragment. A browser that opens it sends the query; the Mac drops that secret. Any new code ends the previous secret. The secret lives in memory only. No secrets key within `sealerWaitMs` = a plain QR. `PhonePairing.scan` is the exact QR text. |
| Sealed token | `StoredDevice.tokenSealed`, gateway `deviceOf` | Accepted only inside its own seal, over the relay, through Tailscale Serve (with its login check) or the away address. Refused (403) on every other connection, a bare loopback one included. |
| Pairing again | sealed `pair` with `replaces: { deviceId, token }` | The earlier pairing of that phone (proved by its token) ends at the new one's first sealed session (`takeReplaces`), which also sets `replacedAt` (a dated Settings line). A sealed row never used within `firstAuthMs` is removed (`dropUnproven`, on the next `/v1/link` connect). |
| Removed phone | `LinkSecrets.removed` | A removed phone's secret is kept `removedKeepMs` (at most `removedKeep`) only so its seal opens and `auth` answers `unauthorized`: the phone shows "removed on the Mac". It never pairs. Past that the seal is refused; after `refusedBeforeLine` refusals the phone shows `copy.notKnown`. |
| Secrets at rest | `LinkSealer` (start-host → `SecretStore.sealValue/openValue`) | Each phone's secret is sealed with the Mac's secrets key (Keychain via the desktop, or the headless key store); the row keeps only its key id. While the key is locked it is asked for and the seal refuses. The relay secrets (`phone:relay`) are still plain, as before this change. |
| Settings | `PhoneDevice.sealed`, `pairAgain`; `phone:config.plainHome` | `sealed` = sealed pairing + a sealed session since (`linkProvenAt`). `pairAgain` = an iPhone app (`native`) not paired with the seal: one line and the home Wi-Fi QR button. `replacedAt` = a dated "Replaced the earlier pairing" line. The plain switch shows only when every phone is sealed (or it is already off); beside it, `plainOffStops` names every phone that is not sealed. Off: home-network requests get 403 except `/api/info`, the Nightly update routes and the sealed endpoint. |
| Addresses | gateway `host.hello` result | A sealed phone never gets the address list on a plain home socket; unsealed phones get it as before (#1301). |
| iPhone app | `apps/mobile/src/secure/device.ts`, `modules/idx-device-key` (local Expo module), `expo-crypto`; logic in `@idx/phone-relay/link` | Detected at run time; a binary without them behaves as before. With them: a QR with the secret pairs only inside the seal (`noSeal` / `sealUsed`, nothing POSTed); sealed pairings live under `secureKeys.hostsSealed`, which builds without the native parts never read; a sealed phone never opens a plain socket and never falls back to plain (a Mac that no longer offers the seal shows `PHONE_LINK.copy.reconnect`); 403 at home shows `plainOffPhone`; the key goes in a plain-path pairing only over https; `PhoneConnection.call` signs Run without asking for a keyed phone. Needs a new native binary (the expo fingerprint changes). |
| Tests | `apps/host/test/phone-sealed-home.test.ts`, `apps/host/test/phone-sealed-home-attacks.test.ts` (both review rounds' attacks, inverted), `apps/mobile/test/sealedHome.test.ts` | Real host on this Mac's home address. |

## Phone finds the Mac on the same Wi-Fi (IDX-1356)

Words, limits and service types: `PHONE_FIND` in `packages/protocol/src/config-phone-find.ts`. One tap on the phone ("<Mac> · Connect"), one click on the Mac (the number the phone shows, among three). QR pairing stays the second way (under "Other ways to pair") and is never affected by any find limit. Settings ▸ Phone has one switch for the plain path, "Allow unencrypted home Wi-Fi" (`unencryptedHome` = `lan && plainHome !== false`; on writes both, off writes `plainHome: false`), and at the top "Let phones on this Wi-Fi find this Mac" (`find`).

| Part | Where | Rule |
|---|---|---|
| When it runs | `findOnFor` (`apps/host/src/phone/phone-store.ts`) | Listener and advert only while phone access is on AND (home Wi-Fi already allowed (`lan`), OR a phone was paired by finding before (`findPaired`), OR the switch is on). The switch, once touched, decides; `find: null` returns to the default. A Mac whose owner never turned on home Wi-Fi gets nothing new. |
| What ships (round 6) | `FIND_PAIRING_SHIPPED` (false) in `packages/protocol/src/config-phone-find.ts`, read through `findPairingOn()` | A new phone pairs by QR; a sealed pairing finds its Mac again by itself. Pairing a new phone by finding is built and tested (tests set `findPairingOverride.current = true`) but unreachable: the app has no Connect, `findPair` returns `qr` without opening a socket, `pairFound` never passes the stored-link check, the Mac answers every `/v1/find` message `qr` before making a key pair, the advert never has `pair=1`, and Settings shows neither the switch below nor Turned away. The phone shows one card per Mac id: Scan the QR code, or (a Mac it is paired with) "Paired with this iPhone. Connecting…" while its stored link is tried at the found address. |
| New phones (default QR) | `PhoneConfig.findPair`, Settings ▸ Phone ▸ Advanced "Let a new phone pair by finding this Mac" | Off by default (round-5 review: unprompted look-alike prompts, R5-2; a fake Mac on a first pairing, R5-12). Off: every `/v1/find` pairing request gets the `[1,5,qr]` refusal before any charge, prompt or notification; the advert has no `pair=1`, and the phone's found-Mac card says "On that Mac: Settings › Phone › Show QR code" with "Scan the QR code". Finding still runs (per `findOnFor`) so a paired sealed phone re-finds its Mac; a QR sealed pairing keeps the Mac id from inside the seal, so that needs no step. On: pairing by finding as below. |
| Advert | `apps/host/src/phone/advertise.ts` (`dns-sd -R` on macOS, `avahi-publish-service` on Linux, else none) | One type per channel (`_idx-phone._tcp`, `_idx-nightly._tcp`). Name = `scutil --get ComputerName`; port = the sealed listener; TXT `v=2`, `id=` (hash of the link id). Nothing secret. Runs under a shell watchdog on the host's pid in its own process group (`spawnWatched`): a crashed host leaves no advert; a stale one from a pid file is ended on start. Test runs never advertise. |
| Sealed listener | gateway `deps.sealed` (`0.0.0.0`, phone port + 2, else any free port) | Only `/v1/link` and `/v1/find` upgrades; every plain request is an empty 404. Sealed phones get its addresses first in their list. |
| Exchange | `packages/phone-relay/src/find-session.ts` | X25519 with a commitment: phone sends A, C = H(A, Np) and I = H(device key, name); Mac sends B, Nm; phone reveals Np. Number = 6 digits of H(transcript incl. I); keys = HKDF(DH, H(transcript)). The Mac shows the number among two random decoys; the window is never told which is real; only the exchange's own number pairs. |
| Budget (R4-1) | `find-requests.ts` `charge` | Charged when the Mac sends its half (KEYS), before any number exists on its side, and only after the first message parsed as a well-formed commitment (junk is dropped free): 3 per minute and 8 per 10 minutes across ALL addresses, 3 per address per 10 minutes, one exchange in flight. A dropped socket after KEYS is a spent try. Nothing is charged while the Mac app is not open (the phone gets `macClosed`, "Open IDX on the Mac"). `/v1/find` upgrades have their own per-address counter (`upgradesPerMinute`), apart from `/v1/link`'s. Refused = an unauthenticated `[1,5,reason]` frame (`limited` / `busy`); the phone says "Too many tries. Use the QR code, or wait a few minutes" and opens Other ways. Worst case per owner attempt (the phone waits at most ~90 s, two minute windows, plus one number charged earlier and still held as a live prompt): 7 Mac-side numbers x 1e-6 = 7e-6 < 1e-5, whatever the number of addresses. Address entries are evicted oldest first, never cleared. |
| Request | `find-leg.ts` | The hello names the device key and is signed by it over this exchange (`findHelloMessage`), and the name and key must be the ones bound into the number (I); otherwise refused before any prompt. Then a per-phone limit, the ignore list (three refusals) and one prompt at a time. "Not now" / Escape (`phone.find.later`) ends a request without a refusal. The device's `lastVia` is the network the socket came in on. |
| Pairing again (R4-2) | `find-leg.ts` `onPair`, `@idx/phone-relay/find` | Never a token: the phone sends the old device id and `HMAC(old sealed secret, "idx-find-replace" | H(transcript))`; the Mac checks it and answers `replacedProof` = `HMAC(old secret, "idx-find-replaced" | H(transcript))`. In the app the new pairing is saved first (the old entry kept), then its link is opened once (the Mac ends the old pairing then), and only after that proof (`replaceProven`) plus that open is the old entry dropped, by device id. A find result is never merged by origin or Mac id, and one reusing a device id the phone holds is refused (a real Mac issues a fresh one). A QR re-pair names only the entry with the exact same stored origin. |
| Mac prompt | `apps/renderer/src/shell/PhoneFindPrompt.tsx`, `apps/desktop/src/main/attention/phone-find-notice.ts` | Fixed title; the phone's name only as quoted plain text (`plainPhoneName`, also used for every name in Settings ▸ Phone: control, format, zero-width and direction characters, blank letters and double quote marks out, combining-mark runs cut to two, `nameShownMax`). One request owns the dialog until it ends; the next opens after it has closed; buttons enable after `armMs`. In front of every dialog. System notification: fixed wording, at most 1 a minute and 3 per 10 minutes. |
| iPhone app | `apps/mobile/modules/idx-find`, `src/find/*` | A Mac the phone already holds a sealed pairing for: its link is tried at the found address first (`linkOpensAt`); if it opens, it is used, nothing is paired. Re-find runs only for sealed pairings, and a found address is used only after the sealed link opened there (beside the normal connect: it never delays it and never counts as a refusal). Probes: one at a time per pairing, at most `refind.per10Min` per 10 minutes; found addresses wait in a queue of `refind.queue` (a newer advert never pushes an older one out), and a failed one is tried again after its own doubling pause. A probe's first message carries the link key id (the link protocol needs it to pick the secret), so a fake advert can see that id. A find id is stored only as the Mac said it inside a seal; a public id alone never merges two pairings. |
| Tests | `apps/host/test/phone-finds-mac.test.ts`, `phone-finds-mac-attacks.test.ts` (the round-4 review's proofs, inverted), `phone-find-budget.test.ts`, `packages/phone-relay/test/find-session.test.ts`, `apps/mobile/test/findMac.test.tsx`, `findMacAttacks.test.tsx`, renderer and desktop tests | Real host on this Mac's home address; one test uses the system responder with test-only types. |

## Phone results and quiet alerts (IDX-674 P0)

| Part | Where | Rule |
|---|---|---|
| Spoken summary | `packages/protocol/src/spoken.ts` (`spokenSummary`) | The reply's first sentence, plus the second when the first is under `PHONE_REMOTE.results.spoken.shortChars`; at most `maxChars`. Markdown, code blocks, tables, headings, pictures and HTML are removed, bare links become "a link", list items are sentences. Rules only: never a model call. The native app reads this aloud later (IDX-674 P3). |
| Result | `apps/host/src/recap/chat-result.ts`, `session.result` / `session.results` | Read-only over stored rows: the last reply since the person's last ask (tool results are not asks), the turn summary row (`worked` / `files_changed`) and its id for `session.diff`. None while working; `failed` when the chat ended in an error. Catch-up = each live chat's latest result since `since` (default a day), newest first, at most `results.catchupMax`. |
| Phone | `parts/ResultCard.tsx`, `screens/Changes.tsx`, Home "While you were away" | Quiet styling (hairline, no attention colour); a chat that needs you is never in the catch-up list. Changes are read only, each file cut to `results.diffLinesMax` lines with "N more lines" pointing at the Mac. Clear stores its time in the page's localStorage (a convenience; absent = the Mac's default). |
| Quiet while at the Mac | `apps/host/src/phone/mac-presence.ts`, `phone-push.ts` (`atMac`, `releaseHeld`) | At the Mac = a fresh `time.presence` sample (`quiet.staleMs`), input within `quiet.idleMs`, not locked, not asleep. Alerts are held, one per chat and kind; on stepping away each is sent only if it still applies (still waiting, still unread, a recent stop; finished/stopped older than `quiet.holdMs` are dropped). No sample (no desktop app) = away. |
| Tests | `packages/protocol/test/spoken.test.ts`, `apps/host/test/phone-results.test.ts`, `apps/phone/src/results.test.tsx`, `live:phone` P0 section | live:phone pins presence with `IDX_TEST_POWER_HOOK` (`__idxPresence.override`) so the Mac's real idle time never decides a check. |

## Visual language: one channel per meaning (IDX-382)

Every list surface (sidebar first, then the Projects page, ⌘K, the tab strip) uses each visual channel for ONE meaning, so nothing is told
apart by hue alone and nothing repeats on every row. Design page: Confluence IDX "Sidebar nav" ▸ "Sidebar visual language".

| Meaning | Channel | Rule |
|---|---|---|
| Status | SHAPE (+ motion), `StatusGlyph` | idle small dot · working spinning open ring · needs you (IDX-585: by the host judge's risk level, `APPROVAL_RISK`: low = open triangle, caution = filled triangle, serious = red octagon with a bar; red is for serious and failed only) / question filled rounded square / plan filled diamond · finished check · error cross · stopped empty ring. Colour backs the shape up; every glyph has an `aria-label` and hover text, at the row's left. |
| Project identity | the NAME (+ the optional colour the person picked) | IDX-424: every folder icon is ONE calm shared colour (token `project-icon`, a warm neutral); nothing assigns hues automatically (the IDX-414 least-used spreading and the IDX-182 id hash are retired). Project menu ▸ Project colour… offers Default + 7 optional colours; a pick shows on its icon only (`PlaceIcon`, hover text "Project colour: X … not a status"), never on a status, a dot or a row background. |
| Mode / danger | one small badge (`sidebar/marks.tsx` `ModeBadge`) | only where the mode changes from its parent: a chat in another mode than its project, a project in another mode than New chat (`rowDetail.modeBadge`). Red only for a mode that runs tools without asking (Bypass). |
| Whose turn | `TurnTag` (`chat/TurnTag.tsx`) | ticket 502: one short word, only where it is worth a glance. Row: Your turn (a reply, approval, question, error or a restart cut-off waits on you) or AI working, plus a small flag when you flagged it. Header: also Not sure / Nothing pending. Calm primary tint for Your turn (a row adds the cause: approval, question, error, finished, cut off), muted for the rest; the words always say it (never colour alone). The sentence behind it is the tooltip, per CLI (`TURN.cli`). A CLI in a terminal that reports nothing (`TURN.signal`) says Not sure, never a guess. |
| CLI identity | company mark from `packages/protocol/src/brand-icons.ts`, `ui/CliMark.tsx` (IDX-474, IDX-712, IDX-813) | one component everywhere a chat is named: sidebar rows (Settings switch, off by default), Needs you, approvals rail, Projects page Recent chats, chat browser (always), ⌘K Chats rows (Listbox `trail`), the chat header and column headers (always, `md`, dropped under `CLI_MARK.headerHideBelow`), the phone app (`apps/phone/src/parts/ui.tsx`). Lists leave the default CLI unmarked; the header names every CLI. Tooltip and accessible name `CLI_MARK.copy.tooltip`: "Runs on Claude · <model> · <account>" (Claude, never "Claude Code": Agent SDK branding rules) (a model the list cannot name is left out). Monochrome by default, ink from `surface` (`sidebar` / `panel`; `warning` / `error` on a Needs you card keep the card's colour); Settings ▸ Appearance ▸ CLI marks ▸ Colour tints the letters with the `cli-*` tokens (no amber, red or purple; tested in packages/tokens). The company mark is the shared registry (bundled; trademarks used only to name the CLI). Never colour alone. Sub-agents inherit their chat's CLI, so their rows carry no mark. |
| Recency | `Age` | always time since the last activity (Needs you: since the request), one short form, the full date on hover. |
| Hierarchy (layers) | type + weight + indent + hairlines, never hue | IDX-424: section header (`group-label`: 12 px uppercase, tracked .05em, `sidebar-subtle-foreground`; sections divided by a `sidebar-border` hairline and one rhythm) > project row (icon in `project-icon` + semibold name in `foreground-strong`, chevron slot) > chat row (normal weight, `sidebar-foreground`, indented so its glyph sits under the project icon, hanging from a `sidebar-guide` hairline that drops from the chevron column: `PROJECT_CHATS_NESTED`). |
| Selection / hover / focus | raised surface / quiet fill / focus ring | IDX-424: one language in the sidebar AND the header: selected = raised surface (`sidebar-row-active` + `shadow-xs` in the sidebar; `tab-active` + `shadow-xs` + hairline ring for the tab in front) with `foreground-strong` text; hover = `sidebar-row-hover` / `hover` over the whole item (a tab's × included); focus = the ring, for the keyboard only (IDX-1542: `data-focus-kbd`). Never colour on the text. A hairline (`data-strip-divider`) separates New chat (an action) from the project tabs. |

A diamond always carries its number (IDX-577): `WaitingMark` (`ui/StatusGlyph.tsx`) draws the diamond plus the count of chats waiting (`waitingCount`, ticket 410) on project tabs, the Projects page and the project browser; a count of 0 draws nothing, never a bare diamond. The chat header's Chat | Terminal switch is `flex-nowrap shrink-0` (the shared `Segmented` wraps by default; two lines made the header taller than its row at narrow widths), and the sidebar's windows tip starts as one title line unless the window is at least `LAYOUT.windowsTipMinHeight` (1200) tall.

Palette (IDX-424, measured in `packages/tokens/src/contrast.ts`, both themes): sidebar hover was 1.06:1 in dark (now 1.09), selected
rows are clearly raised (dark 1.29, light 1.18), light status shapes deepened from 3.1-3.4:1 to 3.5-3.9:1 on the sidebar, dark muted text
and light subtle text a step firmer. New roles: `project-icon`, `sidebar-guide`, `tab-active`. The seven optional project colours keep their
hues (no purple, none in the red/amber band); light chroma lowered to .13.

Focus, fields and high-contrast modes (IDX-588): the focus ring is always the full `ring-ring` (never `/70`, `/40`, `/24`; a primary Button
rings one gap outside its fill), a text field's edge is `border-field-border` (3:1; `border-input` stays for outline buttons and selected
options), a deleted-line count is `text-diff-del` (never `error-foreground`, which means failed). `styles.css` has a `forced-colors: active`
block (outline in `Highlight`, status shapes and badges redrawn in `CanvasText` via `data-glyph-shape` / `data-badge`) and a
`prefers-contrast: more` block (borders and quiet text step up to `field-border` / body tokens). A Tailwind colour class that names no token
(`text-destructive`, `bg-accent`) paints nothing: `lib/colourClasses.test.ts` fails on it. Not checked live: a real forced-colors window.

Menus and lists (IDX-601): focus stays in the owner (the menu container, the composer, the search box) and the highlighted row is named by
`aria-activedescendant` (`DropdownMenu`, `Listbox`, and the Projects and Chats browsers: the search box carries `aria-controls` plus the
active row's id). `Rewind` keeps roving tabindex because its rows take focus. `contrast.test.ts` asserts the ring is opaque and at least 3:1
on every surface it sits on, both themes. The approval grade (safe / caution / serious, from `APPROVAL_RISK`) shipped in IDX-585. A High
Contrast theme was not added: forced-colors and `prefers-contrast: more` cover the need, a fixed palette is a separate ticket.

Actions in running text (IDX-427): a line that DOES something but sits in a sentence or under a title (the empty chat's "Start in the Claude terminal instead", `NewChatHero`, words in `NEW_CHAT_TERMINAL_LINK`) is a real `<button>` drawn as a link: `text-foreground`, underline with a muted decoration (`decoration-muted-foreground/50`, full on hover), `focus-visible:ring-2`, never the muted-subtitle colour. Muted text stays for things that are not clickable.

Whose turn it is (ticket 502, constants `TURN`, logic `store/turn.ts`, no host change, no DB migration): one answer per chat from the status, the attention items, the restart marker and the person's own marks. `you` = the next move is yours (error, approval, question, a restart cut-off, a finished reply not marked handled); `ai` = working; `idle` = nothing pending; `unknown` = Not sure (a CLI in a terminal that reports no hooks has gone quiet: Gemini, Grok, Cursor and Antigravity; the app judges from the terminal's output and says so). A question asked in plain prose stays "finished": the text is never parsed. Marks (`prefs.turnMarks`, local only, synced across windows): Come back to this = a flag with an optional reminder (`TURN.flag.reminders`), sticky until you write in the chat (a terminal chat holds no messages here, so clear it by hand) or Clear come-back flag; Mark as handled closes a finished reply until something new happens in the chat. The sidebar filter (`sidebar/TurnFilter.tsx`, under New chat / Projects, only while it has something to count) replaces the sections by `TurnList` (chats of that turn across open projects, grouped by project); it is not remembered. Reminders toast once per run (`useTurnReminders`). The three actions are rows in `CHAT_ACTIONS` + builder `add(...)`s (header, sidebar, palette; not the menu bar). Locked by `store/turn.test.ts`, `sidebar/TurnFilter.test.tsx` and `pnpm live:turn`.

Chat identity (ticket 599, constants `CHAT_IDENTITY` and `CHAT_LIST.sorts`, no host change, no DB migration): a sidebar row says what the chat is about, which CLI runs it, and whose turn it is with the cause. About line = `sidebar/aboutLine.ts`: the first and the latest message you wrote (replies like "ok", code blocks and a leading slash command dropped), cut at a sentence or word by code points (any script), `first → latest` when the chat moved on; rules only, no model, no network, no cost; an unloaded chat uses the first prompt the host keeps. An auto title (`titleSource` auto-local or absent) gives line 1 to the about line; a rename, a CLI title or a pin keeps line 1 and the about line sits beneath it. Every chat row shows its CLI mark (`CliMark always`, two letters from `agentOfSession()`); the mark is hidden for the default CLI only when the about line is off. `TurnTag` on a row adds the cause word to Your turn (approval, question, error, finished, cut off; short word kept in a narrow sidebar, the accessible name always has the cause), and a 2px rail at the row's left edge carries the cause colour (decoration only; the shape, the word and the accessible name say the same). The sidebar menu has Chats: Your turn first (`nav.chatSort = 'turn'`, `sidebar/turnSort.ts`: approval, question, error, cut off, finished, AI working, Not sure, the rest; recency kept inside a rank; pinned chats stay on top; Previous / Next chat follow it). Settings ▸ Appearance ▸ Chat list ▸ Chats shown per project: the line On / Off (default On) and its length (default `CHAT_IDENTITY.aboutChars`), each with Reset. Locked by `sidebar/aboutLine.test.ts`, `sidebar/turnSort.test.ts` and `sidebar/chatIdentity.test.tsx`; the live suites were not run for it. IDX-608: the about line shows only in a wide window (`LAYOUT.wide.minWidth`, 2200 CSS px), the same rule as the preview line, so narrower windows keep one-line rows (the CLI mark stays); and a row's trailing group (cause text, mode key, age) can shrink: the cause text truncates with the full sentence as its title, the age and the mode key never clip (locked by `live:display` `SIDEBAR_EDGE` and `chatIdentity.test.tsx`).

Text rules: a meta line never repeats the title (`rowDetail.distinctPreview`, whole words, any case or punctuation); "New
chat" appears once (the last row of This project; other projects have a "+" on hover). Locked by `sidebar/*.test.ts(x)`,
`ui/basic.test.tsx` and `pnpm live:sidebar` (section 1b).

Project order (IDX-383): one order per window for the tab strip and the sidebar (`sidebar/projectOrder.ts`): pinned first, then
Manual (the order you dragged, in either place, or Move up / down / to top) or Opening order; the first move switches to Manual;
Open projects ▸ ⋯ ▸ Sort. Saved with the window layout (`nav.projectSort`, `nav.order.projects`). Settings ▸ Chats ▸ Project tabs
hides the strip for sidebar-only use (the sidebar then follows the same rules).

Open projects only (IDX-415, v0.1.35): the sidebar lists exactly the projects open in this window (`windowProjectIds`, the tabs), in the
shared order, minus This project. Closing (tab ×, project menu "Close project", ⌘W) removes it from the sidebar; chats keep running and
nothing is deleted. Other projects open from Projects (⌘0, the top row), ⌘K, **Go to project…** (palette scope `projects`: projects
only, recent first; the + beside the tabs is the same) or a dropped folder, and join the end of the list in front. A chat working in a
closed project shows under "Running in closed projects" (`OtherProjects.tsx` `ClosedRunning`); one that needs you stays in Needs you
(its row reopens the project via `openChat`). A Needs you row (IDX-426, `NEEDS_YOU.rowPx`) is the question on line 1; on a `LAYOUT.wide` window line 2 holds "Stopped · project", narrower the same words are the row's hover text and accessible name, never beside the question. Migration: a window saved before the flag `nav.sidebarOpenOnly` keeps every project its
sidebar listed open, once, with one quiet note (`sidebar/openOnlyMigration.ts`). Empty: "No other project is open…".

Closing safely (IDX-415, constants `PROJECT_CLOSE`): × at the END of the tab (24 px hit target, 6 px gap, away from the icon that drags and
from the tab's ⌄ menu), visible on hover or for the tab in front; IDX-611: every tab reserves the same end slot (`PROJECT_CLOSE.endSlot` = × + gap + menu button), and the ⌄ (front tab only) and the × sit over it, so a tab never changes width or shifts its neighbours or the + when focus changes (replaces IDX-425's overlay on the label; locked by `ProjectStrip.test.tsx` and `live:openprojects` 2a); middle-click only on the tab body; "Close project"
in menus is its own group at the end (`placeMenu`), plain not danger. A project with a working or waiting chat asks once (`shell/
closeProjectConfirm.tsx`, Keep open is the default); otherwise it closes at once with "Closed <name>" + Undo for `undoToastMs` (8 s; Undo
restores position and front state). ⌘⇧T (reopen closed tab) is the keyboard undo. `actions.closeProject` asks, `closeProjectNow` closes.

Live reorder (IDX-415, IDX-421, `lib/liveReorder.ts`, constants `LIVE_REORDER`): ONE engine behind every drag-to-reorder list.
`liveReorder.begin({ items, ids, draggedId, axis, look?, glide? })` on dragstart, the drop reads `liveReorder.result()` (`{before}` /
`{after}`). Two looks. **`line` (every sidebar list, via `reorderDrag.start`)**: calm. No neighbour ever gets a transform or transition;
the dragged row is lifted (`LIVE_REORDER.liftOpacity` + the composer shadow token) and one fixed `[data-live-line]` bar (2 px, `--idx-ring`)
marks the landing place; it hides when the pointer is off the rows or the drop would change nothing. **`glide` (default: queued messages,
browser tabs, project tab strip)**: the others slide with a transform (token `--idx-motion-base`; the strip passes `glide: 'fast'` =
`--idx-motion-fast`, 120 ms, `--ease-standard`), the dragged item shows a dashed slot. Both: rects measured ONCE at pick-up, nothing is
written to the page until the pointer has moved `startPx`, writes only when a shift changes, no React state per move; a pointer off the list
across its axis (`crossSlackPx`) returns everything to rest; a long list scrolls at its edge; after a drop the transforms / lift are held
until the new order has rendered (at most `commitWaitMs`) so there is no snap-then-reorder frame; a cancelled drag (Esc, drop outside)
glides back. Reduced motion: 0 ms, no pulse. The OS drag image stays the ghost that follows the pointer, so cross-window drag and tear-off
(`DragCoordinator`) are untouched. Geometry is the pure `planReorder`. Locked by `lib/liveReorder.test.ts` and `pnpm live:openprojects`
(checks 4, 4b to 4e: no neighbour motion in the sidebar, one line, no pick-up shift, fast-token glide, cancel, no flicker frame).

### Times and ages (IDX-389, IDX-411)

Two formatters, never a third. An *age* ("5m", "3mo", "2y"; `formatAge` / `relativeAge`, `AGE_LABELS`) says how long ago. A *when* (`compactTime(ts, now)` in `apps/renderer/src/lib/format.ts`, words in `COMPACT_TIME`) says "Today 08:01", "Yesterday 22:10", "Mon 14:20" (within `LIST_CAPS.weekdayWithinDays`), "12 Oct", "12 Oct 2025". The sidebar secondary line of same-titled chats and the Archive date column both use `compactTime`; the Archive cell's hover text keeps the full local date and time.

## Attention path of a terminal chat (IDX-416)

How IDX learns a terminal chat needs him, and where it shows. Claude: the `claude` in the tab gets `--settings claude-hooks.json`
(HTTP hooks: SessionStart, UserPromptSubmit, PreToolUse, PermissionRequest, Elicitation, Notification, PostToolUse(Failure), Stop,
StopFailure; names checked against code.claude.com/docs/en/hooks) -> `HookSignals` (de-spam: a prompt counts after `promptSettleMs`,
one per dialog) -> `SessionService.terminalSignal` -> status (working / needs_you / done / error) -> the `attention` table ->
renderer. Keystroke rules (`isTyping`): terminal replies (focus reports, cursor/device replies, mouse) are not typing; typing after a
prompt means Claude carries on (Working); Esc / Ctrl-C with no hook for `interruptSettleMs` means interrupted (Idle; Claude sends no
Stop for an interrupt). Gemini CLI / agy have no injectable hooks: `OutputIdle` derives working / done from the tab's own output
(Enter + output, then silence); it cannot tell a finished answer from a permission dialog.

| Surface | Rule |
|---|---|
| Sidebar row, Needs you rail + count, project tab | status = shape; a finished reply keeps the check (row and tab) until the chat has been in front of a focused window for `seenAfterMs` (`useMarkSeen` dismisses the `done` attention item) |
| Everything that counts "waiting for you" | ticket 410: ONE definition, `apps/renderer/src/store/needsYou.ts` (`waitingChats`, `waitingCount`, `waitingByProject`, `nextWaiting`, hook `useWaitingChats`). A chat waits when it is live and listed (not archived, not mid-Undo, not a shell) and has an urgent attention item (permission, question, error) or a pending request in the store. A bare `status` never counts (the host derives attention from it, so a leftover status is a dismissed error). `done` never waits. The unit is the chat; its requests are listed newest first. Sidebar rail, project row badge, project tabs, Projects page, project browser, approvals rail and its sheet, window title, chat lists and the pop-out window all read it; `store/needsYouSites.test.ts` fails when another file counts on its own (allow-list with a reason). Words: `NEEDS_YOU` in config.ts |
| Window title `(N) name` | IDX-577: `waitingCount` over every project (the sidebar rail's number), never scoped to the window and never adding finished-unread chats |
| Dock badge | chats that need you + finished unread, one per chat |
| macOS notification | only when he is NOT looking: window unfocused, or another chat/project in front (`windows.viewing()`); one cooldown per chat and kind; silent unless Settings ▸ Notifications ▸ On this Mac, sound is on (Do Not Disturb silences it); setting `notifyAttention` (default on) |
| Dock bounce | once, for something that needs you; never for a finished reply |
| In the terminal | edge pulse once (`attn-flash`) when the chat starts waiting / finishes; chip "Claude is waiting for you" only while scrolled up |

Locked by `terminal-claude.test.ts`, `output-idle.test.ts`, `notifier*.test.ts`, `chat/terminalAttention.test.tsx` and `pnpm live:termattn`
(`scripts/live/fake-claude-hooks.mjs` posts the CLI's own hook events when the check appends them to its control file).

## Restart and resume (IDX-422)

What a restart (update restart, quit, crash, host restart) keeps and what happens to work that was cut off.

| What | Where it lives | After a restart |
|---|---|---|
| Open projects, tab order, front project, the chat in front of each project, chat columns, terminal tabs | `windows` table (`project_ids`, `active_project_id`, `layout`), a tab open / close / reorder or a project moved between windows is written at once (`WindowPersister.scheduleNow`, IDX-431); sizes, positions and other layout are written `WINDOW_SAVE_DEBOUNCE_MS` (400 ms) after a change, and everything is flushed on quit | reopens as it was (a crash loses at most the last 400 ms of size / position / layout, never a tab change) |
| Terminal tabs | `layout.terminals` + the terminal store (scrollback, saved launch) | a plain shell with the old output dimmed; a Claude terminal chat resumes its own conversation (`--resume <id>`) the first time its tab is shown (Settings ▸ Chats); the rest offer Run again |
| Chat status | `sessions.status`, written on every transition (SQLite is the crash-safe snapshot) | read once at launch BEFORE it is settled |
| Interrupted mark | `sessions.restart_interrupt` `{at, was: working | waiting}` | set by `RestartService.snapshot` (before the host stops its chats at quit, via RPC `runstate.snapshot` from the shutdown, and again at launch in `settleOrphans`) |
| Pending approvals / questions | `permissions` rows | asked again on the stopped card (IDX-371), never auto-approved; eager resume skips every chat with an open request, in front or not (IDX-430), so it is never closed as deny at launch; only the person's click resumes it |
| Queued messages | `outbox` | handed back to the message box with a reason (IDX-199) |
| Composer drafts, scroll | per-chat localStorage (Polish A) | restored |

Marking (`sessions/restart-resume.ts`, pure): status `working` = working; `needs_you` with an open request = waiting; at launch also a recent chat (6 h) whose
transcript ends in a tool call with no result or a prompt with no reply (not for terminal chats: their rows are the CLI's own). Shown as the quiet
"Interrupted by restart" row (chat view, `chat/RestartedRow.tsx`), a banner above the terminal (`chat/ChatTerminal.tsx`) and the hollow status shape on the
sidebar row (the same "not running" shape as a stopped chat, its tooltip says why). One Continue: `session.continueAfterRestart` takes the mark first (so the note
goes at most once; a failed send puts it back), then sends `RESTART_RESUME.note` as a message (chat view) or types it into the CLI (terminal chat: after the
tab resumes and Claude's SessionStart hook arrives; Antigravity is only resumed, never typed into). A Gemini, Grok or Cursor terminal chat
(no hooks) comes back as a shell in the same folder with the row "Interrupted: Continue"; Continue re-runs that CLI's own resume (`gemini --resume <uuid>` on Gemini CLI 0.65.0, whose `--help` names latest and an index and whose session resolver also takes a full UUID) and sends no message. Any new message or turn in
the chat, or Dismiss, ends the mark.

Setting `autoContinueInterrupted` (off) + `autoContinueByProject` (per project, beats the setting): only chats that were WORKING, only projects that reopened, never a metered
account, never a waiting chat, a Bypass/Auto chat only when its project is explicitly On. Terminal chats continue when their tab starts the CLI.

Locked by `restart-resume.test.ts`, `session-restart.test.ts`, `startup.test.ts` (snapshot before stop), `chat/RestartedRow.test.tsx` and `pnpm live:restart`.

## Huge projects: the Files watcher and listings (IDX-512)

A GUI app inherits launchd's soft limit of 256 file handles. A project with ~110k folders and ~1.3M files used to exhaust them
(one chokidar watcher on the whole root: one kqueue handle per FILE, 263 in a 256-limit host on the 55k-folder fixture), which blocked the host's event loop for tens of seconds, made
the desktop's ping watchdog kill and restart the host ("host unresponsive after 3 pings", seen in `main.jsonl`), and the Files panel
showed "Files didn't load: Connection closed". Now:

- **Watching** (`apps/host/src/files/files-watcher.ts`): never the whole tree. One non-recursive `fs.watch` for the project root
  level plus one per folder the Files panel has open (`files.watchDirs`, per view `owner`, unioned), shallowest first, at most
  `FILES.watchDirBudget` (200) per project. Over the budget, or on the first EMFILE/ENFILE/ENOSPC, the watcher keeps what it has
  (EMFILE: only the root level), stops adding, sends ONE `files.changed { fallback }` and logs ONE warning (`FILES.watchLogMinIntervalMs`
  rate limit; the next line says how many were held back). The panel then shows `FILES_PANEL.copy.largeProject` and re-lists on
  window focus (at most every `focusRefreshMinMs`) and whenever a folder is opened.
  A directory watch costs no file handle on macOS (measured: 200 watchers, 0 extra handles); the budget bounds OS-side work, and the EMFILE path
  (unit-tested with a failing `fs.watch`; it could not be provoked for real on macOS) covers other platforms and limits.
- **Listing** (`files-service.ts`): one folder per call, `lstat` in parallel chunks, one shared `Intl.Collator`, an entry cap
  (`FILES.treeMaxEntries`) and a time box (`FILES.listTimeBudgetMs`); `limit: 'entries' | 'time'` says why it stopped. The panel draws
  a folder `FILES_PANEL.rowChunk` rows at a time ("Show N more"), says plainly when a listing was cut, shows a "still reading"
  line after `slowLoadAfterMs`, and a listing that failed because the host restarted loads again by itself when the connection is back.
- **Tests**: `node scripts/huge-fixture.mjs create [dirs] [outDir]` / `clean <path>` builds a 55k-folder fixture under the OS temp dir
  (never a real project). `scripts/live/live-lock.sh hugefiles pnpm live:hugefiles [--baseline <old host main.js>]` starts a REAL host under
  `ulimit -n 256` (`--ulimit=N`) on it and checks first tree time, ping gaps, handles held, 250 open folders (fallback once), log lines, change events, cleanup. Unit tests:
  `files-watcher-budget.test.ts`, `files-tree.test.ts`, `panel/FilesLarge.test.tsx`.
- **Known whole-project costs left** (not watcher/listing): `git status --porcelain --untracked-files=all` at each turn start for the
  Diff panel (`sessions/turn-snapshots.ts`, async, 10 s timeout) and the `@` menu's / Filter's depth-8 scan (capped at 5000 entries, time
  boxed; the `@` menu shows no "partial" note).

## Live tests against real services

Tests that talk to real services are skipped unless `IDX_LIVE=1`. Run them per package, for example:

```sh
IDX_LIVE=1 pnpm --filter @idx/adapter-claude exec vitest run test/live.smoke.test.ts
```

`IDX_LIVE=1 pnpm test` at the root runs every live test. That includes sending a real prompt to Claude with
your logged-in account, which spends tokens.

## Usage ledger (IDX-496)

Safety prefs (ticket 412, audit S6, migration v26 `safety_prefs`, standing): a project's Trust level (`trustByProject`), the default mode, Always use Bypass (`alwaysBypass`, `alwaysBypassIntroduced`) and the Bypass confirmations (`bypassConfirmed`) live in the host database, not in localStorage, so clearing site data cannot wipe them and every window reads one answer. Host: `apps/host/src/safety/safety-prefs.ts` (one row per fact, `kind` + `subject`, no foreign keys, a row that is not a known value reads back as nothing = ask again), RPCs `safety.get`, `safety.set` (key by key: a `null` / `false` map entry removes the key, a missing field is untouched) and `safety.import`, event `safety.changed` to every window. Renderer: `store/safetyPrefs.ts` (`startSafetyFeed`, called by hydrate, which waits for the first answer before it picks a new chat's mode); `usePrefs.update` sends only the safety keys that changed and never writes them to the localStorage blob. Until the host answers, and when it cannot be reached, the store shows the most careful values (`SAFETY_PREFS.unreachableLevel`: Careful, Bypass off, nothing confirmed) and one warning toast; it never falls back to what localStorage says. Import: on the first start with this build the renderer sends the old blob's safety keys (sanitised) once through `safety.import`; rows the host already has win, `imported` is set, a second call changes nothing, and only then are the old keys removed from localStorage (before that, other writes keep them so a failed import can be retried). Words and limits: `SAFETY_PREFS` in config.ts. Tests: `apps/host/test/safety-prefs.test.ts` (service + RPC, restart), the v26 case in `apps/host/test/db.test.ts` (a copy of a v25 file, every table's rows compared, original untouched), `store/safetyPrefs.test.ts` (import, unreachable, key-by-key sends, `safety.changed`); the renderer fake host (`test/fakeHost.ts` `fakeSafety`) runs the real protocol schemas so a wrong shape throws. Live harnesses never seed these through localStorage (`packages/protocol/test/live-safety-seed.test.ts` fails if one does): set them with the host RPCs (`safety.set`, `safety.import`) or a session RPC with an explicit `permissionMode`. A new safety pref = a `SAFETY_KEYS` entry, a `safety_prefs` kind (additive migration: the CHECK list), and a field in the three schemas in `packages/protocol/src/schemas/safety.ts`.

`usage_events` (migration v25) holds one row per turn plus feature events, local only, counts and ids, never content. Written by `UsageLedger` from `SessionService` (a finished turn's usage part, idempotent by message id); a write that fails is logged and dropped, never thrown. Settings > Data and privacy > Recorded activity has the switch (`usageTracking`), Export and Reset. Add a feature event with the `usage.event` RPC (dotted `featureId`, no migration). What each CLI reports, and what stays "not reported": `docs/adapters/usage.md`. Migration safety check used for v25: copy `idx.db` with its `-wal` and `-shm` (never open the original), run `migrate` on the copy, compare every table's row count before and after, and compare backfilled rows with the usage parts in the old messages.

**Cost rule and the one-time repair (IDX-1519, migration v66, standing).** Claude Code restores a session's earlier `total_cost_usd` into a resumed or forked call, so a reply's cost is the change in that running total (the total itself when it went down; the first reply in a list keeps its stored figure). That rule lives once in `correctedReplyCosts` (`packages/protocol/src/measured.ts`) and applies only to `RUNNING_TOTAL_AGENTS` (Claude); every other agent's `totalCostUsd` is IDX's own sum per launch and its stored costs stand. `usage-cost-fixed.ts` is the same rule as SQL for the ledger (`usageEventsFixed`; a parity test runs both). Readers: `withCorrectedCosts(messages, agent)`, `chatCostTotal` (each reply once; null when none reported), `chatCostSince` (the Observer "Over" rule), `UsageLedger.spend` and `chatCost` (spend alerts, the Supervisor budget). Callers must pass the chat's agent; no agent = no correction. Never read a stored `totalCostUsd` as a chat's cost.
The repair (`apps/host/src/usage/cost-repair.ts`): migration v66 only adds the `cost_repair_events` (first stored figure per ledger row) and `cost_repair` tables (no column on a shipped table: the upgrade guard forbids it) (so the backup before a pending migration runs first). `CostRepair` then runs in the background after start, one chat per transaction, in 40 ms chunks, and rewrites each changed reply's `costUsd` (message part and `usage_events` row), keeping the first stored figure in `costAsStoredUsd` (part) and `cost_repair_events` (row); presence of the part field marks a reply as repaired and every reader passes it through; a chat with a `cost_repair` row is skipped by the repair and by the SQL read. Pending chats are still read through the rule, so nothing waits on the repair. The Activity cache (`usage-cost-cache.ts`, IDX-1601) skips repaired chats and, once every Claude chat is repaired, returns the plain `usage_events` table (pass-through). Measured on 240 chats / 100,800 messages: longest single block 71 ms (a chunk is capped at 40 ms), whole repair 115 ms. Never touched: token counts, `totalCostUsd`, replies with no total, a null cost or a zero cost. Undo: restore `costAsStoredUsd` (or `cost_repair_events.cost_usd_first`) and delete the `cost_repair` rows. Gemini placeholder zeros (cost and total) become null only for Gemini chats; Grok zeros are left (a reported 0 cannot be told from "no cost"). Drivers now store null, never 0, for "not reported" (Gemini, Antigravity, Grok, the shared ACP harness; Claude still writes 0 for a result with no total).
Helper (sub-agent) cost: Claude's `total_cost_usd` and `modelUsage` include sub-agents; `usage` (what the token fields come from) excludes them. So a helper's cost is counted once, inside the reply running when it finished (a background helper lands in a later reply), and tokens undercount helper work. Not double counted; mis-attributed in time and not itemised.

## Time ledger (IDX-732)

IDX's own time spans in `time_spans` (migration v34), local only, ids and times, never content. Same switch as the usage ledger (`usageTracking`); Settings > Data and privacy > Recorded activity has Export (JSON, CSV) and Reset; Activity > Time ("Where did my time go", also the clock in the sidebar footer and ⌘K) shows a day or a week. Words and limits: `TIME_LEDGER` in `packages/protocol/src/config-time-ledger.ts`; arithmetic (clip, split at local midnight, groups, swimlanes) in `packages/protocol/src/time-ledger.ts`.

| Span | Rule | Source |
|---|---|---|
| focus (your time) | an IDX window is in front AND input within `idleLimitMs` (3 min) AND not locked / asleep. Ends at the last input when idle | renderer focus reports (`approvals.focus`, the window and its chat) + desktop main's presence (`time.presence`, `apps/desktop/src/main/power/presence.ts`: `powerMonitor.getSystemIdleTime()`, `lock-screen` / `unlock-screen`, `user-did-resign-active`, `suspend` / `resume`, every 15 s and at once on each event) |
| review | focus on a chat whose reply is finished (status `done`), until a new turn starts or focus moves; part of focus, basis `derived` | focus x status |
| agent | per chat, status `working` to the next status (`done` / `needs_you` / `error` / `stopped`); a sleep ends it (`asleep`), wake starts it again. Basis from `TURN.signal` (terminal chats of CLIs without hooks = `output`) | the host's `session.event` status broadcast |
| wait | an attention item permission / question / error, from its `since` to the item clearing, kept as history; cleared `answered` (the turn went on), `phone` (a phone call named the chat within 15 s), `dismissed`, `auto` | `attention.changed` broadcast, `AttentionService.onDismiss`, the phone gateway's `onSessionCall` |
| gap | `idle`, `locked`, `asleep`, `closed` (IDX not running: presence stopped, or the time between the last heartbeat and the next start), `off` (recording off). `before` (range before recording began) is computed, never stored | the same signals |

Crash safety: open spans carry `hb_ts`, updated every 60 s with `time_state.heartbeat_ts`; the next start closes every open span at its last heartbeat (`closed_by_restart` = 1) and writes one `closed` gap from the last heartbeat to now. A host frozen between ticks for over a minute (the Mac slept unreported) writes an `asleep` gap and ends focus and agent spans at the freeze. The rules are the pure `SpanMachine` (`apps/host/src/time/span-machine.ts`); `TimeLedger` (`time-ledger.ts`) feeds it and writes; a failed write is logged and dropped. Tests: `apps/host/test/time-span-machine.test.ts`, `time-ledger.test.ts` (crash, graceful close, switch, export, a frozen host, the real host over RPC), `packages/protocol/test/time-ledger.test.ts`, `apps/desktop/src/main/power/presence.test.ts`, `apps/renderer/src/settings/TimeView.test.tsx`. Live: `pnpm build && scripts/live/live-lock.sh time pnpm live:time [outDir]` (main's `__idxPresence` hook with `IDX_TEST_POWER_HOOK=1`: an idle / app-focus override and `emit` of the real powerMonitor events; hidden windows are never focused). Not built yet: Jira worklog cards (P3), whole-Mac app sampling and ActivityWatch (P4, off by default), the Diagnostics cards of Part C (P5).

### Worklog suggestions and Diagnostics history (IDX-732 P3 + P5)

- **Worklogs (P3):** `ticketDays` in `time.summary` (per ticket and local day: focus, review, agent, wait, chats); `worklogSuggestion` / `ticketUrl` in `packages/protocol/src/time-ledger.ts` make the card text and the ticket address; `WorklogCards.tsx` draws them on Activity > Time. The ticket key of a span is the chat's IDX-702 label (`labels.ticket`: its git branch, or a key the person typed in a title they set; never message text), else the key in its title (the app no longer writes a key into a title, IDX-1522). Copy and Open ticket only: no Jira client, no token, nothing posted. `trackerBaseUrl` (host setting) holds the ticket address (`{key}` = the ticket key, or the part before it); empty = the card asks once.
- **History (P5):** `time.insights` returns the turn timeline, needs-you response times, job history, release history and per-day coverage for the Diagnostics cards (`DiagnosticsHistory.tsx`). Migration v34: `job_history` (one row per background job: ids, kind, times, outcome, `stuck` = a wait loop on its own command line; never the command text, written from `BackgroundJobs` through `DiagHistory`, jobs a crash left open end at the last heartbeat as `interrupted`, watched-again detached jobs resume) and `release_events` (desktop main reports `release.event`: `started` on each host connect, kept only when the version changed and then also an `installed` row; update steps `found` / `ready` / `restart` / `failed` from the updater's status stream through `ReleaseEventTap`). Possibly-stuck turns are `agent` spans of 30 min or more that did not end `done` / `needs_you`, or are still running. Reset clears these too.

## Profiles, storage, lockfile

- Accounts (Settings ▸ Agents and accounts; stored as `profiles`) are env maps applied to a session's provider process. `personal` = Claude
  with no extra env (seeded). Account kinds include Claude, Gemini, `agy` (terminal-only unless a business account) and
  Custom endpoint (an AI gateway or local models such as Ollama).
- SQLite database: `<data>/idx.db` (projects, sessions, windows, profiles, message cache). Claude transcripts
  stay in `~/.claude/projects`.
- `<data>/host.json` is the host lockfile, mode `0600`: `{ pid, port, bridgeToken, version, protocol, startedAt, address, hostId }`. IDX-1334: it never holds the full token when the desktop started the host (main makes the token, passes it on stdin after the provider token, `IDX_HOST_TOKEN_STDIN=1`, and keeps a safeStorage-sealed copy in `host-token.sealed` only when the folder already has a sealed secrets key, so a relaunch after a crash can adopt the host). Agents get only their chat's scoped token (`IDX_CHAT_ID` + `IDX_CHAT_TOKEN`); `bridgeToken` is for a tool server with no chat. Both reach only `HOST_RPC_SCOPE.scopedMethods` (`mcp.call`, `toolbox.bridge`) and get no events. A headless host without `--token` writes its own token to `~/.config/idx-host/<data folder, %-encoded>.token` (0600, folder 0700), outside the data folder; the ssh flow reads it there (host.json only for an older host), and the risk rater rates reading it serious. Live checks get the token from the scratch app's window (`hostTokenOf` in scripts/live/lib.mjs).
  Clients connect to `ws://<address>:<port>/?token=<token>` (address 127.0.0.1 unless a headless host was given a
  Tailscale address). Never log the token. `<data>/host-id` is the data folder's stable host id (`host.info`, IDX-701).
- The desktop restarts a host that exits or misses three pings in a row (5 s interval, 3 s timeout).

## Referral manifest (IDX-485)

A manifest lists pointers (where docs, decisions, rules and tests live), never their content, so any CLI started in a project can find shared context on its own and read only what it needs. Two levels: one root manifest (owner level, lists the projects that opted in) and one per project. Types, the reader and the defaults are in `packages/protocol/src/intel-manifest.ts`; kinds, privacy tags, limits and the default pointers (first existing candidate path wins) are the `INTEL_MANIFEST` table in config.ts.

- Privacy tag on every pointer: `shareable` (any CLI may be told), `claude-only` (written for one CLI's own folders), `private` (never leaves the owner). `shareablePointers()` is the only filter a generator may use.
- `readIntelManifest(textOrObject)` never throws. It rejects a wrong shape, extra keys, an unknown or newer `version`, text over `limits.bytesMax`, a duplicate id, a non-https URL and any file path that is absolute, has `..`, starts with `~`, has a backslash or a control character. Tests: `packages/protocol/test/intel-manifest.test.ts`.
- A new kind, tag or limit is one edit in the table; a new default pointer is one more `projectPointers` entry. Nothing personal ships: `rootPointers` is empty and the owner adds their own.

## Context pointer files (IDX-487)

Opt-in, off by default: Settings > Shared context. Turning the switch on writes nothing; each project needs its own "Preview and write" click, and the preview lists every file with the exact lines that go in or out and a rough token count. `intel.preview` never writes; `intel.apply` refuses while the switch is off.

- Writes go to two places only: the project folder (one block in `AGENTS.md`) and the app's own data folder (`<data>/intel/`: the project manifest, `root.json`, and the `ROOT.md` stub). Nothing is ever written to another CLI's own settings or folders (a test snapshots a fake `.claude` and `.gemini` and checks them).
- Never overwrites: no `AGENTS.md` = create; an existing one = append a block between the two markers in `INTEL_POINTERS.markers`; the block already there = replace only that region. Unpaired markers, a link, a non-file or a file over `maxExistingBytes` = blocked, nothing written (the preview says why). The block holds `shareable` pointers only. The decision logic is pure (`packages/protocol/src/intel-render.ts`); the host (`apps/host/src/intel/intel-service.ts`) does the reads and writes, with a temp file and rename for an existing file and `wx` for a new one.
- Removal (per project, or all via "Turn off and remove everything added") takes out only the block, plus the file if the app created it and nothing else is in it, plus that project's manifest, and rebuilds or deletes the root files. `HostSettings.intelFiles` records what was added; turning the switch off alone only stops new writes.
- Wording lives in `INTEL_POINTERS` (config.ts). Where this differs from the ticket text: the ticket's "claude-only" pointers are kept out of the shared block; the data-folder manifest is written in the same step so the block can point at it; CLAUDE.md is never edited by the pointer write itself. Claude Code reads AGENTS.md only when no CLAUDE.md exists (docs: code.claude.com/docs/en/memory#agents-md, import syntax `@AGENTS.md`), so IDX-703 adds a separate question through Quiet files: for a project with pointers written, a root CLAUDE.md (regular file, not a link) and no `@AGENTS.md` line, `otherFiles.ask` returns an ask with `kind: 'claude-md-import'` (`before: []`, `after: ['@AGENTS.md']`). Add the line puts it first in CLAUDE.md (temp file + rename, permission bits kept), backs the original up into `<data>/files-changed/backups/`, and lists it in Settings > Trust and permissions > Files IDX changed; Undo removes only that line. Don't is remembered; there is no Always. The working-rules pack is not used for this: it carries rules, not pointers.
- Tests: `packages/protocol/test/intel-render.test.ts`, `apps/host/test/intel-service.test.ts` (real files in a temp folder), `apps/renderer/src/settings/IntelSettings.test.tsx`.

## Shared instructions: one brain for every CLI (IDX-736, slice 1)

Claude Code loads the person's own CLAUDE.md; the other CLIs do not. Settings ▸ Memory and instructions ▸ Shared instructions (`settings/SharedInstructions.tsx`) points them at it. Ships On, no Labs row: nothing acts by itself, every write is one click per CLI after a preview. How each CLI loads instructions (with source links and the date) is `docs/design/one-brain/inventory.md`; the table of what IDX writes is `SHARED_INSTRUCTIONS.targets` in `packages/protocol/src/config-shared-instructions.ts` (each row carries `confidence`: docs / third-party / unconfirmed).

- **Source** (`SHARED_INSTRUCTIONS.source`): user `~/.claude/CLAUDE.md`; project `CLAUDE.md`, then `.claude/CLAUDE.md`, then `AGENTS.md`. Only ever read, never written. A link is read through (a CLAUDE.md that links to AGENTS.md is fine); over `maxFileBytes` is refused. A source that looks like it holds a secret (`secretPatterns`: private key, AWS/API key shapes, `password = ...`) blocks Apply; only the kind and the line are reported, never the text.
- **Pointer, not a copy.** Gemini CLI (and Antigravity, reported to read the same file): one block between `<!-- idx-shared-instructions:begin/end -->` in `GEMINI.md` (project) or `~/.gemini/GEMINI.md` (user) holding `@./CLAUDE.md` (project) or `@/abs/path/.claude/CLAUDE.md` (user); text outside the block is kept byte for byte (`planBlockFile`, shared with the AGENTS.md pointer block of IDX-487). Cursor: its own file `.cursor/rules/idx-shared-instructions.mdc` (`alwaysApply: true`, `@CLAUDE.md`); a file of that name the person wrote (no owned mark) is never replaced. Grok reads CLAUDE.md and AGENTS.md itself: status in sync, nothing written, and nothing is written into `~/.grok`. Cursor has no user-level file, Grok's global file name is unconfirmed: both show Not available at user level with the reason.
- **Status per CLI** (`sharedStatus`, pure): In sync (our block/file is exactly what would be written now) · Out of date (block present but the source moved or the block points at a file that is gone) · Not set up · Not available (reason). `instructions.status` / `.preview` write nothing; `instructions.apply` (`apps/host/src/instructions/shared-instructions-service.ts`) writes one CLI's file, never through a link or a linked/odd parent folder, `wx` for a new file, temp file + rename for an existing one with its permission bits.
- **Undo reuses Files IDX changed** (`QuietFiles`, IDX-623): Apply backs the file up (`backupOf`), adds an entry of kind `shared-instructions` (`add`), and the kind's undoer (`registerUndo`) takes back only the block (or the file the app made, or the owned rule file), keeping a copy first; markers that no longer pair up make Undo refuse with a plain reason instead of guessing.
- **Not in slice 1:** Claude's auto memory, `.claude/rules/`, skills, commands, MCP servers; a Grok/Cursor/agy user-level file (needs the Mac check); a rewrite of a changed source into copies (by design there are none). The IDX-487 "Shared context" pointer block (AGENTS.md) is a different feature and stays.
- Tests: `packages/protocol/test/shared-instructions.test.ts`, `apps/host/test/shared-instructions-service.test.ts` (real files in a temp folder), `settings/SharedInstructions.test.tsx`. Live (written, **not yet run**; needs the Mac): `pnpm build && scripts/live/live-lock.sh onebrain pnpm live:onebrain [outDir]` with `scripts/live/fake-instructions-cli.mjs` (fake CLIs that load instructions only as the vendors' docs say).

## Context map (IDX-537)

"What fills this chat's context window" in the context meter's popover (`What fills it`, `chat/ContextMapView.tsx`). One RPC, `session.contextMap`, answers a `ContextMap` (`packages/protocol/src/schemas/entities.ts`); everything it says comes from `CONTEXT_MAP` in `config.ts` (labels, per-CLI level and sentence, drawing order, Claude category names). Levels are honest per CLI: Claude `breakdown` (SDK `getContextUsage({ detail: 'full' })`, the data behind `/context`, read **only when the map is opened**, never after a turn; `claudeContextMap` in `packages/protocol/src/context-map.ts` maps it and returns null for a wrong shape), Grok `total` (the meter's number; `/context` output not captured yet, see `docs/adapters/grok.md` "Context map"), Gemini and Cursor `none` ("Not reported", unverified), Antigravity `none` (terminal). A stopped Claude chat answers `waiting`: nothing is started to answer. Rows, not colours: a row per kind with tokens and share; the row `kind` from the CLI (free / buffer / deferred) decides, never the English name; an unknown category keeps the CLI's name under "Other". A new CLI = a `CONTEXT_MAP.cli` row (a test ties the keys to `CLI_FEATURES.clis`). Tests: `packages/protocol/test/context-map.test.ts`, `packages/adapter-claude/test/driver-contextmap.test.ts` (the fake refuses an unknown `detail` and a category without `kind`), `apps/host/test/router.test.ts`, `chat/ContextMapView.test.tsx`. Not run live: no `live:*` suite covers the popover yet; `live:gaps` is the natural home for a Claude section.

## End-of-turn summary card (IDX-402)

A finished turn that ran at least `END_OF_TURN.minDurationMs` (2 min) or took at least `END_OF_TURN.minSteps` (12) tool steps, and left something to say, ends with one collapsible card in the changed-files card's shape (`chat/TurnSummaryCard.tsx`). Both thresholds, the row caps and every word are `END_OF_TURN` in `packages/protocol/src/config.ts`; Settings ▸ Chats ▸ Reply summary edits the two thresholds (`prefs.endOfTurnSeconds` / `endOfTurnSteps`, null = default, Reset). `buildTimeline(messages, working, limits)` adds the `summary` item only when given the limits (Transcript does; copy, export and fold-all do not), and the per-turn memo is keyed on them.

`summariseTurn` (`chat/turnSummary.ts`) reads only what the CLI already reported, and a part with no data is left out; nothing is guessed and no model is called:

| Part | Source | CLIs |
|---|---|---|
| Files changed, +/- | **not in the card (IDX-577)**: the changed-files card just above lists each file once (and the work row's count reads the same report); the summary only adds what that card cannot | - |
| Failed, then passed on a retry / failed and not retried | tool results with an error, same rule as the work row ("fixed" = the same tool on the same command or file passed later; a call you stopped, a denied permission, a hook block and a call that never ran are not failures) | all CLIs (normalised tool steps) |
| Still running | the SDK's task events for this turn's tool calls (`status: running`) | Claude only; Grok maps no worker events yet |
| What is next | **not in the card**: it is the Next-step chips above the message box (below), behind Labs | Claude only |

Unit tests with turns shaped like Claude, Gemini, Grok and Cursor: `chat/turnSummary.test.tsx`.

## Next-step chips (IDX-401, IDX-241)

Behind Settings ▸ Labs ▸ Next-step chips (`chats.next-step-chips`, ships Off, Limited = chosen projects). Claude's SDK sends one `prompt_suggestion` after each turn's `result`, but only when the query was started with `promptSuggestions: true`; that makes the CLI run one extra model call that reuses the chat's prompt cache. So the option is read at chat start (`ClaudeDriverConfig.promptSuggestions`, wired in `main.ts` from `labs.state(...) !== 'off'`); a chat started with the switch Off asks for none, and turning it On applies to chats started afterwards. The mapper emits `suggestion`, the driver the `suggestions` event, `SessionService.noteSuggestions` re-checks the switch for the chat's project at that moment (so Off hides chips at once), keeps only a CLI in `NEXT_STEPS.clis`, at most `maxChips`, unique, none over `maxChars`, and broadcasts a transient `next_steps` session event (never stored; an empty list clears). The window keeps `nextSteps[sessionId]`; a status of `working` clears it. `composer/NextStepChips.tsx` shows the chips above the box only for an idle chat with an empty box; a click puts the text in the box and focuses it, Tab in the empty box does the same for the first (`composer.acceptNextStep`), and nothing ever sends. Gemini, Grok, Cursor and Antigravity report no suggestions, so they show nothing; a new CLI that does adds its id to `NEXT_STEPS.clis` and a driver `suggestions` event. Words and limits: `NEXT_STEPS`. Tests: `adapter-claude/test/next-steps.test.ts` (the fake CLI withholds a suggestion unless `initialize` asked), `apps/host/test/next-steps.test.ts`, `composer/NextStepChips.test.tsx`; live: `live:gaps` section 401 (not run in CI).

## What the CLI loaded (IDX-239)

A read-only panel in Details ("What the CLI loaded" toggle in the header, `details/CliLoadedView.tsx`): memory files, hooks, skills and custom commands, agents, built-in commands. One RPC, `session.cliLoaded`, answers a `CliLoaded` (`packages/protocol/src/schemas/entities.ts`); all words, caps and the per-CLI sentence are `CLI_LOADED` in `config.ts`. Read on demand when the panel opens or "Read again" is pressed, never after a turn; a stopped Claude chat answers `waiting` (nothing is started, no prompt is sent). A group is `listed` (empty = none) or `notReported`: a source that fails or is absent makes only its group "not reported", never an empty list that reads as "none loaded". Sources (SDK 0.3.302, read in `sdk.d.ts` / `sdk.mjs`): Claude `Query.supportedCommands()` (the `builtin` flag splits the CLI's own commands from skills and custom ones), `Query.supportedAgents()`, `getContextUsage({ detail: 'full' }).memoryFiles` (the files really in the window) and `get_hooks_listing`. The last is in `sdk.mjs` as `getHooksListing()` but NOT on the public `Query` type and its response type is not exported, so it is an optional `QueryRuntimeExtras` member and `cliLoaded` in `packages/protocol/src/cli-loaded.ts` validates the shape; re-check it on every SDK bump (`pnpm check:harness-versions`). Gemini, Grok and Cursor: the commands their ACP session advertised (`available_commands_update`, already kept by each driver); nothing else is reported because no source in `docs/adapters` shows what `/memory`, `/extensions`, `/hooks` print. Antigravity: terminal only, nothing is reported. The host (`sessions/loaded-paths.ts`) gives an item a `path` only when the file exists (`<project>/.claude` then the account's config folder: `skills/<n>/SKILL.md`, `commands/<n>.md`, `agents/<n>.md`); a plugin item has none, so Open in editor never opens a guess. Edit in terminal is the existing Chat | Terminal switch with its one-writer confirm; nothing is typed into the CLI. A new CLI = a `CLI_LOADED.cli` row (a test ties the keys to `CLI_FEATURES.clis`). Tests: `packages/protocol/test/cli-loaded.test.ts`, `packages/adapter-claude/test/driver-cliloaded.test.ts` (the fake refuses an agent without name and description and a hook row without event, source and type), `apps/host/test/loaded-paths.test.ts`, `apps/host/test/router.test.ts`, `details/CliLoadedView.test.tsx`. Not run live: no `live:*` suite covers the panel; `live:details` / `live:gaps` are the natural homes.

## Browser: Attach page to chat (IDX-559)

The paperclip in the Browser panel toolbar is one click: it adds this tab's address, title, console errors, selected text and a screenshot
to the next chat message. It works for every CLI because the context is plain Markdown text (inserted into the message box like Files ▸
Mention in chat, `composerInsert`) plus one PNG (the existing `composerAttach` image path). Nothing is sent by itself; the person reads
and edits the text first.

- The text is `formatPageContext` in `packages/protocol/src/config.ts` (pure, tested in `test/browser-attach.test.ts`): only `error`-level
  console entries, newest N, identical neighbours folded as `(x3)`, each message / source / the selection cut at `BROWSER_ATTACH` caps, a
  selection can never close the code fence. All words are `BROWSER_ATTACH.copy` / `.text`.
- The selection is read by main (`BrowserManager.selectionOf`, IPC `browser:selection`, checked against the window like `capture`) in an
  isolated world, so a page that replaces `window.getSelection` cannot change it. The console comes from the per-tab buffer
  (`consoleOf`); there is no network recorder and none was added.
- Setting: Settings ▸ Chats ▸ Browser ▸ "Console errors to attach" (`prefs.browserAttachErrors`, null = `BROWSER_ATTACH.defaultMaxErrors`,
  0 to `maxErrorsLimit`, Reset to default). The two screenshot-only options (visible, full page) moved to the More menu.
- A failed screenshot still adds the text and says so in a toast. A popped-out tab uses the same store actions as the old screenshot attach (unchanged behaviour, not re-checked live).
- Not covered by a live suite yet (renderer, desktop and protocol unit tests only); a `live:browsererrors` scenario that clicks it with a
  fixture page is the follow-up.

## Layered defaults (ticket 509)

Instruction-like text IDX ships (working rules, the hand-off template, the rules header) resolves **project > user > remote > built-in**, per item (`packages/protocol/src/layered-defaults.ts`, table `LAYERED_DEFAULTS` in `config-layered-defaults.ts`; items read the same constants the features read, never a copy). `remote` is a reserved slot (`RemoteLayerSource`) for signed bundles later; nothing fills it. The host `LayeredDefaultsService` (`apps/host/src/rules/`) keeps the user and project layers in IDX's own settings (`layeredDefaults`, `layeredDefaultsByProject`, never in a project folder); working-rule texts stay in `workingRules` / `workingRulesByProject` so the Working rules page and the new card agree. Behind Labs `defaults.layered` (ships Off): Off means templates and instructions read their built-in text and cannot be changed; rule text overrides keep working as before. RPC `defaults.get|set|texts`; the card is `settings/LayeredDefaults.tsx` under Settings > Memory and instructions > Working rules (source layer, Edit, Reset to default, diff against the default). A new item = one row in `LAYERED_DEFAULTS.items` plus the consumer reading its text (`defaults.texts`); never UI copy. Check: `live:rules` section 3b (RPC only).

## How to add a Labs feature (IDX-708)

Policy (IDX-706 roadmap §2): a feature that writes outside the IDX database (folders, CLAUDE.md, git, CLI configs, Jira), changes a chat's folder, starts processes or children, acts on its own (auto-park, snapshots, scanners) or talks to a new host ships behind ONE Settings ▸ Labs switch: Off / Limited / On. It ships Off or Limited, and moves to On in a later release.

| Step | What to do |
|---|---|
| Register | One `LabFeature` row in `LABS.features` (`packages/protocol/src/config.ts`), in the PR that builds the feature: stable `id` (`area.name`, never reused), `name` (the switch's words), `what`, `writes` (what it writes, starts or talks to), `since`, `ships` (`off` or `limited`), `limited` (`{ kind: 'projects' }` or `{ kind: 'cap', unit, default, min, max }`). No sample rows; a test fails on a `test.*` id or a missing field. Retire with `retired: true` (always Off), never by deleting the row. |
| Host side | `LabsService` (`apps/host/src/labs/labs-service.ts`): `labs.state(id)`, `labs.allows(id, { projectId, count })`, `labs.subscribe(cb)` to stop or start your own work the moment the switch moves. |
| Renderer side | `useLab(id)` (`apps/renderer/src/store/labs.ts`) gives `{ state, row, allows(ctx) }` and re-renders on a change; `labs.get(id)` / `labs.allows(id, ctx)` outside React. Until the host answers, or when it cannot be reached, every feature reads Off. |
| Rules | Off takes effect at once, without a restart, and never deletes what the feature made (the switch is a state, not a cleanup). Check `allows` at the moment you act, not once at start. Background writers follow the fault-isolation rule (try/catch, outside the send path, idempotent, failures logged and dropped). |
| Release notes | Put the switch's `name` in the changelog entry's `switches` field; the release notes then say `Switch: Settings ▸ Labs ▸ <name>` (`switchLine`). A test checks each name is registered. One Labs feature per release. |
| Storage | One row per switch in the host `settings` table, key `lab:<id>`, JSON `{ state, projects, cap }`; no migration (an older build opens the file unchanged and ignores the rows). Broadcast `labs.changed` to every window. |
| Tests | Unit tests pass their own registry (`startHost({ labsFeatures })`, `new LabsService({ features })`); the hidden live check uses `LAB_TEST_FIXTURE` (`IDX_TEST_LABS=1`), which no shipped registry contains. |

Status on 31 Oct 2026 (IDX-728 adds `chats.limit-card`, Limit card, ships On): `chats.auto-park` (Auto-park old chats) and `chats.reopen-cost` (Reopen cost hint) from IDX-705, and `projects.found-folders` (Found folders, Limited = the most recent N folders) from IDX-725; `chats.started-elsewhere` (IDX-716, Limited); `chats.memory-record` (Chat memory record, IDX-460, Limited); `files.turn-snapshots` (Turn snapshots, IDX-625, Limited); `chats.limit-card` (Limit card, IDX-728, On); `integrations.jira-pr` (Jira and PR beside the chat, IDX-726 / IDX-627, Limited); `chats.close-helpers` (Close helper pages with their chat, IDX-598, Off); `nav.frecency` (Frecency, IDX-539, Off). `chats.follow-mode` (Follow mode, IDX-400, renderer only: `chat/follow.ts`; while a turn works the running work block and its newest step open by default and older passing steps fold; a wheel, touch, scroll key or click in the transcript freezes it until the turn ends; the person's own fold clicks and failed steps always win; checked by `pnpm live:status` section 6). `look.new` (IDX-670 New look; it writes nothing, it is a switch so the old look stays one click away). Snooze (IDX-698) landed before this registry without a switch: it writes only to the IDX database (`chat_snoozes`) and acts only on the person's own pick, which the policy puts under "no flag needed" (decision for Rahul if he wants it switchable). A row can add a line under its switch and a confirm before it is first turned on: `apps/renderer/src/settings/labExtras.tsx` (`LAB_EXTRAS[id]`: `Detail`, `confirmFirst`, `Confirm`).

## Workflow rows (IDX-237)

Settings ▸ Labs ▸ Workflow rows (`chats.workflow-rows`, ships Off). A Claude `Workflow` run shows as one collapsed row under the thread (`chat/WorkflowRows.tsx`, words and limits `WORKFLOW_ROWS` in config.ts). Everything is read from what Claude Code reports, per the SDK 0.3.314 types (no live capture yet; replace the fixtures in `packages/adapter-claude/test/workflow.test.ts` with one when it exists):

| Field | Source | Reported? |
|---|---|---|
| Name, run id | `task_started.workflow_name` / `run_id`, the call's `name` or `meta.name`, the result's `workflowName` / `runId` | yes |
| Phases | the Workflow call's `meta.phases` literal (titles and details only, `parseWorkflowPhases`) | declared only |
| Tokens, steps, time | the task's `usage` on `task_progress` / `task_notification` | yes (left out when absent, never 0) |
| Transcripts folder, script path | the result's `transcriptDir` / `scriptPath` (Reveal in Finder; the host reads nothing) | yes |
| Current phase, per-agent progress, per-agent transcript, cost | no event carries them (agents inside a workflow have no task id) | shown as "Not reported by Claude Code" |

The facts ride on `TaskPart.workflow` (optional, no migration; an older build ignores it). A new field must come from a real event, never a guess. Live: `live:gaps` section 237 (not yet run on a Mac).

## Gemini ACP depth (IDX-238)

| Part | How |
|---|---|
| terminal/* | Labs ▸ Gemini runs commands through IDX (`chats.gemini-terminal`, ships Off; `GEMINI_TERMINAL` in config.ts). On: `initialize` says `clientCapabilities.terminal: true` and `AcpTerminals` (`packages/adapter-gemini/src/acp-terminals.ts`) answers `terminal/create`, `output`, `wait_for_exit`, `kill`, `release` for that chat's own session id: real child processes in their own group (`spawnGroup`), output kept in memory only (newest `outputByteLimit` bytes, cap `GEMINI_TERMINAL.maxOutputBytes`), at most `maxPerChat` per chat, the host's env (never the account's secrets) plus the request's `env`, a one-string command with shell characters runs through `/bin/sh -c`. The switch is read at launch (the capability) AND on every `terminal/create`, so Off refuses the next command out loud without a restart. Approval stays Gemini's own `session/request_permission` (Bypass held list included). A chat that stops or whose CLI dies ends every command. |
| Background shells | A command still running when its tool step finishes, or when the answer ends, gets a `task` row (`taskType` `local_bash`, `background: true`, message id `gemini-term:<id>`), so the existing Background work list, keep-awake count and end notice (`BackgroundJobs.observe`) pick it up. It ends there with Completed / Failed (exit code) / Stopped (IDX or the person ended it) and its last output line as the summary. |
| usage_update | `{ used, size }` is the context meter: one `context` part under the stable message id `gemini-context` (each update replaces the last; a malformed reading is skipped). `result.usage` (`thoughtTokens`, `cachedReadTokens`, `cachedWriteTokens`) adds reasoning and cache counts to the turn's usage line; `_meta.quota` still wins for input/output. |
| Updates after a turn | An update with no `session/prompt` running (a reply the CLI began itself, a late tool update, a command ending in the background) is shown: the chat turns Working, and settles to Done after `GEMINI_TERMINAL.afterTurnQuietMs` of silence (there is no prompt result to wait for). A late update for a tool of the last turn alone never changes the status. A message the person sends ends that reply first. Mode echoes outside a turn are still dropped. |
| Not captured | The 0.65.0 capture (IDX-750) declares `terminal: false` and holds no tool exchange, so the exact frames Gemini sends for `terminal/*` and for background shells are from the ACP schema, not a recording. The fake (`fake-gemini-acp.mjs`: `!term`, `!termargs`, `!bg`, `!late`, `!badusage`) rejects answers that break the schema. Record a real exchange with the ACP recorder (IDX-750) with the switch On and compare. |
| Tests | `acp-terminals.test.ts`, `acp-terminal-driver.test.ts` (the driver against the fake), `gemini-cli-verified.test.ts` (capture replay: context + reasoning), `pnpm drift:fakes`; live: `scripts/live/live-lock.sh geminiterm pnpm live:geminiterm`. |

## Close many at once and Open now (IDX-598)

| Part | How |
|---|---|
| Open now | One list per project (`openNow/OpenNowDialog.tsx`, store `openNow/state.ts`): Browser tabs (from main's tab list; age = last load, none = "age not reported"), panel terminals (no activity time exists, so no age), running dev servers (list and open only; stopping one stays in the Browser panel), chats (age = `lastEventAt`; Put away only on a finished chat). Reached from the project menu (More ▸ Open now…, `actions.openNow`) and ⌘K. Words and numbers: `CLOSE_MANY` in config.ts. |
| Close many | Browser tabs: the tab menu and All tabs list (ticket 657) already close others / right / all with a count in the toast and an Undo, so they get no extra confirm. Terminals: right-click a tab ▸ Close other / all terminals; the confirm (`openNow/closeMany.tsx`) names the count and how many run a command (`terminal.foreground`); Undo opens fresh shells (scrollback and running commands do not come back). Chats: project menu ▸ More ▸ Put away finished chats; "finished" = `finishedChats()` in `openNow/model.ts` (not working, not waiting on you, not pinned, not put away, not archived, not a plain shell, not the chat in front), re-checked at the click. It is Put away (the snooze engine, `putAwayMany`), never archive or delete; one toast, one Undo. |
| Helper pages | Labs ▸ Close helper pages with their chat (`chats.close-helpers`, ships Off). `openUrlInPanel(project, url, forChat)` (called with the chat by `openInApp`) records, in memory only, the tab id the app OPENED for that chat (`openNow/helpers.ts`); a tab that already existed (the app reused it) or one the person opened is never recorded. `usePutAwayOps.at` and `putAwayMany` call `closeHelpersFor(chat)` after the snooze is set: with the switch On, tabs still open close and the toast says how many; its Undo opens them again. The record is dropped on put away whatever the switch says. |
| Tests | `openNow/*.test.ts(x)`, `shell/placeMenuModel.test.ts`, `panel/TerminalPanel.test.tsx`; live: `scripts/live/live-lock.sh closemany pnpm live:closemany` (not yet run on a Mac). |

## Background agents (IDX-236)

Labs `agents.background` ("Background agents", ships On; Limited = only the chosen projects). One view per project, from the project menu (More ▸ Background agents…): name, started, status and last line of the sessions the Claude CLI itself lists (`claude --bg`), Peek (`claude logs <id>`, last lines only, no attach), Open (a terminal tab running `claude attach <id>`) and Stop (asks first, Cancel focused, same `StopConfirm` as the background-work panel, IDX-756). There is no Reply: Claude Code 2.1.295 has no send command (`docs/adapters/claude-background.md`). Words, argv, limits and the status word map: `BG_AGENTS` in `packages/protocol/src/config-bg-agents.ts`.

| Part | How |
|---|---|
| Source | `claude agents --json`, run by `BgAgentsService` (`apps/host/src/bgagents/`) only when the view asks (on open, a Refresh click, every `refreshMs` while open); never at host start, never while the switch is Off. **The output shape is UNVERIFIED**: no capture exists in the repo (only the agent-view docs, listed in docs/design/orchestration/plan.md). `parseBgAgents` (`packages/protocol/src/bg-agents.ts`) accepts a bare array or `{agents|sessions|items}`, several field spellings, ISO or epoch times, and drops what it cannot read (an unknown status reads "Not reported", an unknown time or last line is null, never 0). The stop and attach commands (`stopArgs`, `attachArgs`) are equally unverified. When Rahul has a real capture: fix `BG_AGENTS.cli` and the parser, then update `scripts/live/fake-claude-bgagents.mjs`. |
| Project | Each agent's `cwd` is matched to the longest project folder holding it (`projectFor`, plain path prefix). The view lists its own project's agents and only counts the rest. |
| Peek | `bgAgents.peek` re-reads the list and runs `claude logs <id>` only for an id that listing includes (one argv entry, no shell). The last `peekLines` are shown. A missing CLI, a bad id or a failed logs run is said, never an empty transcript that looks like silence from a live session when the call failed (`unreadable` vs `ok` with no lines). |
| Stop | `bgAgents.stop` re-reads the list and runs `claude stop <id>` only for an id the CLI just listed as running or waiting (and that passes `BG_AGENTS.idPattern`; the id is one argv entry, no shell). It then re-reads and says `stopped`, `failed` (the CLI still lists it running) or `not-listed`. Nothing is written to disk or the database. |
| Reply | Not built. `claude --help` on 2.1.295 lists `logs`, `attach`, `stop` and `rm`, and no reply, message or send. IDX does not use `claude -p --resume` as a stand-in. |
| Failure | A CLI that is missing, times out or prints something unreadable is "did not answer", never an empty list. |
| Limits | Not covered: other accounts' agents (the default CLI home only), ⌘K, Home, attention/Needs-you integration, a live stream of the last line (it is polled). |
| Tests | `packages/protocol/test/bg-agents.test.ts`, `apps/host/test/bg-agents.test.ts`, `apps/renderer/src/bgagents/bgAgents.test.tsx`, `shell/placeMenuModel.test.ts`; live (not run in the cloud): `scripts/live/live-lock.sh bgagents pnpm live:bgagents`. |

## Agents a chat started on its own (IDX-1399)

A lead chat often starts lanes as separate processes (`nohup claude -p "…" &`, a `node` job). They outlive the turn, are re-parented to launchd, and the CLI does not track them. Every program a chat's CLI starts inherits `IDX_CHAT_ID=<chat id>` (`ENV_CONTROL_CALLER`), so the host finds them by that id. Words and limits: `CHAT_AGENTS` (`packages/protocol/src/config-chat-agents.ts`). Labs `chats.started-agents` (ships On, Limited = chosen projects), read at every scan and before Stop.

| Part | How |
|---|---|
| Scan | `ChatAgentsService` (`apps/host/src/chat-agents/`): every `CHAT_AGENTS.pollMs` one `ps -ww -U <uid>` and one `ps -E -ww -U <uid>` (the person's own processes only), parsed by `@idx/protocol/chat-agents`. The environment is the part of the `-E` line after the arguments; only the chat id is taken, the rest is dropped at once (never stored, logged or sent). |
| Which | A known chat's id (this data folder), not IDX's own processes or below them (the host, each chat CLI and terminal, watched detached jobs, which keep their own rows), and top level only (a lane's own children are not listed). At most `maxPrograms`. |
| Shown | Program, CLI mark and model (from argv), the first words of `-p` (redacted with `redact`, cut), the working folder (`lsof -d cwd`, home as `~`). Never the full argv or any environment value. |
| Status lines | **A worker writes `STATUS.log` lines in its working folder; IDX shows the last one** and its time. `DONE` as the last line = Finished. A file not written for `quietAfterMs` = Quiet for N min. A process that is gone = Ended (exit code unknown), kept `keepEndedMs`. |
| Counts | An agent CLI, or a job that writes a `STATUS.log`, counts as the chat's work. A bare job with no status file (a dev server, a daemon that inherited the id) is listed in Details but never keeps the chat Working (`programCounts`). |
| Where | Details ▸ Agents in this chat (under the lead: name, state, time, last status line, Open log, Stop…), the Details top line ("3 agents working", never Ready while they run), the background strip and header chip count ("N running"), the sidebar row reads Working (`chatAttention` `agentsRunning`). |
| Stop | `chatAgents.stop`: a fresh scan must show the same pid with the same start time (`startToleranceMs`) and the same chat id; then one SIGTERM to that pid only (never its group, never by name), after the person's confirm (Cancel focused). |
| Limits | macOS only (`ps -E`). macOS shows no environment for system binaries (`/bin/sleep`, `/bin/zsh`), so a bare shell loop is found only through a non-system program it runs (node, the agent CLIs). A chat gets `IDX_CHAT_ID` only when the app's own server or a lead is on for it (`chatLaunch` in `start-host.ts`). |
| Tests | `packages/protocol/test/chat-agents.test.ts` (real `ps` line shapes, fake ids), `apps/host/test/chat-agents.test.ts`, `apps/renderer/src/chat/chatAgents.test.tsx`; live: `scripts/live/live-lock.sh chatagents node scripts/live/chatagents-check.mjs [outDir]`. |

## Work list (IDX-1587)

Pieces of work kept by the host outside any chat's memory, so a later "master" chat and its screens only read and write through this. Rules only (no model); Labs `master.chat` ships On (Off: reads answer empty, writes are NotEnabled, nothing is written, rows stay). Words, limits and the Labs id: `MASTER_CHAT` (`packages/protocol/src/config-master.ts`). Service: `apps/host/src/work/work-service.ts`; schemas `packages/protocol/src/schemas/work.ts`; tables `work_items`, `work_item_chats` (one owner per item, no foreign keys, a missing chat shows as `missing`) and `work_updates` (migration v64, additive).

| Part | How |
|---|---|
| State | Never stored. Derived on every read from the linked chats: needs_you (an attention item permission / question / error, the host's own source; `needs` says approve, answer or error) > stuck (working and silent for `ORCHESTRATION.stuckMs`, the board's rule) > working > open; a closed item is done. An archived or missing chat is ignored. |
| Row | Owner chat (title, agent kind, model as reported, null = not reported), every linked chat with its own state, last activity, `did` (the owner's latest finished answer, first sentences, from `ChatResultReader`), priority and who set it (`person` / `master`), ticket, `group` (an optional thread name; migration v66 column `grp`; `work.create` / `work.update` and `idx_work_add` / `idx_work_update` take it, null clears it). |
| Not opt-in | `work.list` / `work.counts` take `withChats` (the master's surfaces and `idx_work_list` always pass it) and `exceptChatId` (the asking master): the rows then also include every chat of the scope that is on no open item and is working, has helpers or background jobs running, waits on the person, holds a finished reply nobody looked at, or was active within `MASTER_CHAT.activeDays` (2). Such a row has `onList: false`, id `chat:<chat id>` (never an item id; `idx_work_list` hands `itemId: null`) and counts in the one counts function. Never a master chat, a shell, an archived chat or another project's chat. `running {helpers, jobs}` comes from the host's own per-chat counts (`ChatAgentsService.runningBySession` and `BackgroundJobs.runningBySession`, the sources of the Agents panel and the sidebar badge, plus `OrchestrationService.runningWorkers`); a chat with any of them is `working`, never idle. `newReply` = the owner chat finished and nobody looked (the host's `done` attention item): the tools hand `stateWord` "New reply" (`MASTER_CHAT.master.copy.newReply`, `ATTENTION_STATE`), never "Needs you"; `idx_status` counts only requests, questions and errors as needing the person and reports `newReplies` apart. |
| CEO (app-level master) | It keeps its own scope: `masterOf` hands `'all'` for it, so `idx_work_list`, `idx_work_find` and `idx_chats_list` read EVERY project (only a project master defaults to its own), and its own chat is left out like any master's. Its Work column and the Home cards count the chats on no work item too (`useWorkRows(key, on, true)`, `work.counts { withChats }`, `countsByProject` adds them per project). A project master's workers get an item; the app-level master's never do (`adoptMasterWorker`). |
| Cost | Nothing here works per event in proportion to the number of chats: `sync` (every attention or status event) reads work items only; the chat rows are built only when `work.list` / `work.counts` are asked (one session query, one lookup per chat in a once-a-second snapshot of the helper, job and worker counts, `start-host.ts` `busy`), `did` is read only for the rows returned, and a window showing them reads again every `MASTER_CHAT.refreshMs` (20 s) and on `work.changed`. Budget test: `work-list.test.ts` (3,000 chats). |
| Scope | A project master's tools default to its own project (`CliBridgeDeps.masterOf`): `idx_work_list`, `idx_work_find` and `idx_chats_list` without a project read its project; its standing instructions say to report only this project unless asked, to answer only from the tools' answers now ("not on record" otherwise), never "probably", never invented ticket, pull request or chat names. The master's name in `idx_chats_list` is the fixed `chatTitle`. Test: `apps/host/test/master-list.test.ts` (the 110-chat case). |
| RPC | `work.list {projectId? \| null \| all, includeDone?, limit?}`, `work.get {id}`, `work.counts {projectId?}` (`open` = not closed and includes `needsYou`; `done`), `work.create`, `work.update {title, priority, ticket, closed, by}`, `work.link {id, sessionId, role?}` (a new owner demotes the old one), `work.unlink`, `work.find {query, projectId?, limit?}` (item titles and tickets plus the chat full-text index; a chat with no item comes back as `kind: 'chat'`; text is old data), `work.updates {since, projectId?}`. Event `work.changed {itemIds, at}`, folded to one per `changedDebounceMs`. |
| Updates | One only when an item BECOMES needs_you, failed (a linked chat ended in error), review ("Ready for review": the owner chat finished its turn with nothing pending, read from the host's `done` attention item, the one behind the New reply mark and the phone's finished alert; it never closes the item) or done (closed, the person's or the master's explicit act). Working, stuck, idle, retrying, queued never record. What was already true at start, or when the switch comes back on, is not news; making, linking or editing an item records nothing. Returned in digest groups: updates closer than `digestWindowMs` to the one before share a group. Kept in the database (capped at `updatesKeep`) so a restart does not lose what happened while the person was away. |
| Tools | `idx_work_list`, `idx_work_find` (read; find needs "Chat titles and text"), `idx_work_add`, `idx_work_update` (switch "Let a lead agent start workers"; logged with Undo). A chat never changes an item it owns and never makes itself an owner; the master cannot override a priority the person set. |
| Tests | `apps/host/test/work-list.test.ts` (migration, derivation, counts, find, updates, switch, debounce), the tool cases in `apps/host/test/cli-bridge.test.ts`, the catalogue snapshot `packages/protocol/test/__snapshots__/control-tools.json`. |

## Project master chat, shown as the Team Lead (IDX-1587, slice 2)

**Role names (IDX-1587 rename, Owner decision 2 Dec 2026).** The words a person or an agent reads are Owner (the person; named only in a sentence about the roles), CEO (the one coordinator above all projects), Team Lead (a project's coordinator) and Workers (the chats they hand work to): `GLOSSARY.roles`, used by `MASTER_CHAT` copy and both standing instructions; `GLOSSARY.banned` fails the build on "Master chat", "Master ·", "Back to master" and "the master". Internal names stay `master` (`master.chat`, `master_chats`, `masterScope`, `MASTER_CHAT`, `master.*` RPC). Each coordinator can be renamed (⌘⇧E, the chat menu, the header): `master.rename {sessionId, name|null}` keeps the name in `master_chats.name` (migration v68, also rewrites the old default titles) and sets it as the chat's title; `Session.masterName` carries it to every surface (`sessionLabel`, the Team Lead row, the header, the CEO chip on Home); "Use the default name" (`CHAT_ACTIONS.useDefaultName`, only for a chat that has a name) clears it. The standing instructions keep the role words whatever the name.

One master chat per project: an ordinary agent chat that only delegates and tracks. The work happens in ordinary worker chats the person can open and type into. Labs `master.chat` (ships On; Off = today's UI: no Team Lead row, no Work column, the master chat is a plain chat). The app adds no model call. Words, the tool list and the standing instructions: `MASTER_CHAT.master` in `packages/protocol/src/config-master.ts`.

**Master chats and the Toolbox switches (IDX-1587).** A master chat (project or all-projects, verified caller) gets the groups in the tools in `MASTER_CHAT.toolNames` (send, start a chat or Worker, steer its own Workers, list, status, wait, the work tools, search, read) ON while the person never set their group switch (`CliBridge.switchesFor`, the one place a group switch is read); a switch the person set, on or off, still decides, and `chatText` (titles) is never overridden. Ordinary chats are unchanged.
**Coordinator lists and finds (IDX-1587).** `idx_work_find` answers 5 rows by default (`MASTER_CHAT.find`): working and waiting first, then newest; rows idle over 30 days only when nothing newer matches or with `includeOlder`; the answer says `moreCount`; the coordinator's own chat is never a row. `idx_chats_list`, `idx_projects_list` and `idx_overview` page with `cursor` / `nextCursor` and say "Showing a to b of n" (`idx_overview` is the first look for the CEO: one row per project with counts and top chats). Chat rows of a coordinator carry `role` and `roleName`; `idx_team_lead` returns a project's Team Lead chat id (and makes it only with `create`). `MasterService.fixDefaultNames` restores the role name of coordinator chats made before names were locked, at every start. The CEO is not listed again among Chats; its Work column groups by project and holds back chats nobody put on the list behind "Show all chats".

**Notes to chats that run without asking (IDX-1587, trade-off).** The mode ceiling stops a coordinator STARTING a chat or changing a mode above the person's default; it no longer stops a NOTE. A coordinator may send a note to any chat in its scope whatever that chat's mode, but only in a turn the person started with a message in a window (`SessionService.expectPerson` / `turnByPerson`: a host-internal send, a worker report, a scheduled wake or another chat's note is automatic and keeps the old refusal, `targetMorePermissiveAuto`).
The note is marked "From <role>, on the Owner's request" as a first line and as a quiet row in the target; it never changes the target's mode, and the target's own held list still holds there.
Risk accepted: a person's message can make the coordinator write to a chat that runs freely; the person asked for it, the project scope still applies, and nothing a held kind covers is skipped.

**Hand-off from a coordinator (IDX-1587, `MASTER_HANDOFF` in `config-master.ts`, helpers `apps/host/src/cli-bridge/handoff.ts`).** (1) Attachments: `idx_my_attachments` lists the pictures and files the person gave the coordinator's OWN chat (a picture is an `image` part of a user message; any other file is the trailing `@/path` line the composer adds); ids are `<message id>:p<n>` / `:f<n>`, derived again from the stored messages on every call, so a model never names a path and an id of another chat is "not found". `idx_chat_send`, `idx_worker_start` (one or a list) and `idx_worker_note` take `attachments` (ids); the host hands them on as the composer does (pictures as `images`, files as `@` lines under the text), refuses a missing or over-size file before anything is sent, and the target agent's own driver notice says when it cannot take a picture. (2) Choosing how a Worker runs: `idx_worker_start` and `idx_chat_create` take `model`, `effort` and `mode`. A model must be a `value` in `account.models` for that account (the remembered list; asking never starts an agent); no list = refused; a Cursor model that bills per token is refused (`needs_person`: the person confirms those once per project in the app); an effort must be one the model lists, and an agent with no effort setting (`MASTER_HANDOFF.effortAgents`) refuses it up front; a mode is clamped to the strictest of the coordinator's own mode (and the Act-for-me ceiling) and the person's default for new chats (`safety.get`), and the answer says `modeLowered`. The quota gate, metered ask and worker caps are unchanged. `idx_accounts_list` returns each account's agent, models (with effort levels) and `percentLeft` per plan window. (3) `idx_worker_set` changes model and/or effort of a Worker the caller started (same checks, the account never changes, logged with Undo, `undo.kind = chatSettings`); another chat's settings stay behind the person's switch. (4) A Worker's question or approval: the coordinator's chat draws the app's own card under "<Worker> · <work item> asks" (`master/MasterWorkerAsks.tsx`, from the one Needs you list); the person answers there and the answer goes to the Worker's chat. A coordinator can never call `idx_approval_answer` (refused in `callInner`, whatever the switches say); passing on what the person said is `idx_chat_send`, which queues behind the card and approves nothing. (5) The coordinator's chip for a chat shows the agent and model it runs on. Per-agent facts: `docs/adapters/README.md` "Workers on each agent". Tests: `apps/host/test/cli-bridge.test.ts` (hand-off), `apps/host/test/worker-agents.test.ts` (every agent on the fake drivers), `apps/host/test/orchestration.test.ts`, `apps/renderer/src/master/master.test.tsx`.
A project master sends to and starts chats only in its own project (`inOwnProject`, one check in the dispatcher: every chat, Worker, project or item a call names); the all-projects master may go anywhere. Every other guard (not on itself, idempotency, change log with Undo, held list, caps, quota) stays; Settings > Toolbox says so (`MASTER_CHAT.master.copy.toolboxNote`).

| Part | How |
|---|---|
| Link | Table `master_chats` (migration v65; `project_id` primary key, `session_id` unique; no column on `sessions`). `Session.role` is `'master'` or absent, read from that table by `SessionStore` (`getSession`, `listSessions`). |
| RPC | `master.get {projectId}` (the chat or null; never creates), `master.list`, `master.ensure {projectId, kind?, profileId?, model?, permissionMode?, chatOptions?, meteredConsent?, asPicked?}` (the first send: makes the chat from the window's picks, links it BEFORE its CLI starts via `CreateSessionInput.role`, returns the same chat on a second call; an archived or deleted master is replaced). `MasterService` in `apps/host/src/work/master-service.ts`. |
| Draft rule | Opening the Team Lead row makes no chat and no process. A project with no master opens a draft (`store.masterPending`); the first send calls `master.ensure` instead of `session.create` (`createSession` in `store/actions.ts`). Leaving the draft (`newSession`, `selectSession`) drops it. |
| Read and delegate only | Claude: the chat starts with SDK `disallowedTools` = `MASTER_CHAT.master.disallowedTools` (Edit, Write, MultiEdit, NotebookEdit, Bash, PowerShell, Monitor, Agent, Workflow; names checked against the SDK's `BUILTIN_TOOL_NAMES`) and keeps the app's own tool server. Other agents cannot be limited: they get the instructions as text and the box shows `notEnforced`. |
| Instructions | `MASTER_CHAT.master.instructions`: three routes (new work, follow-up, state question), `idx_work_find` before starting work, short answers, links as the tools return them. Claude: system prompt append (with the rules pack); others: hidden context of the first message. |
| Workers | Started with `idx_worker_start` (the orchestration link records the master as parent). The host adds the work item by itself the moment the worker's chat exists (`started` hook of `OrchestrationService`, `adoptMasterWorker` in `master-service.ts`, `WorkService.adoptWorker`): title = the task's first line (cut), the worker is the owner, made by the master, nothing recorded as an update. `idx_worker_start` takes an optional `itemId` (also per worker in a list). The bridge checks every named item BEFORE anything starts (`checkWorkItem`): it exists, is open, is in the calling chat's own project (an item with no project is refused) and is not one the caller owns; the host checks again when the worker's chat exists (`adoptWorker`) and a worker NEVER replaces an owner the item has: it joins as a helper, and takes the owner place only when the item has no owner (or the owner chat is gone). The item id is kept in `orch_children.work_item_id` so a queued worker or a rerun joins the same item. Only a master chat's workers get this; any other lead's workers are untouched. The master no longer calls `idx_work_add` for a worker (`work.create` / `idx_work_add` for a chat that already owns an open item is refused with a Conflict, so no second item is made and no Undo is recorded for one that existed). A worker nests under its lead in the sidebar only when the lead is not a master (`nest.ts`); a master's workers are ordinary rows. |
| Naming | The master is named `MASTER_CHAT.master.copy.chatTitle(project)` ("Team Lead · site") when it is made (`MasterService.ensure` passes the title, `SessionService.create` locks it with titleSource user), so every surface that names a chat (sidebar, Needs you, ⌘K, All chats, window title) shows it; `sessionLabel` also reads a coordinator chat stored before that as "Team Lead". `sidebar/pinned.ts` leaves a master chat out of Pinned while the switch is On (its place is the Team Lead row). |
| Screens | Sidebar: `master/MasterRow.tsx`, first under each open project (This project and Other projects), outside the chat list and its cap; "N open" is the host's `work.counts` (the one count). Chat: header "Team Lead" + project (`SessionHeader`), box placeholder, `master/MasterWorkPanel.tsx` as a fixed column right of the chat (`AppShell` `side`, windows from `panel.minWindowPx`; Details stays where it was, opened by the usual panel switch). Chat links in a master answer draw as `master/MasterChip.tsx` (live state from `useChatAttention`, mark and colour from `lookOf`). A worker started by a master shows "Team Lead › item" and Back to Team Lead (`useMasterCrumb`). |
| Work column | `master/workGroups.ts`: grouped by thread name (`group`) when any item has one (header rows, no folds; threads in the host's order, items without a name last under "Other"), else by state; closed items are cut to `panel.doneShown` in total. Below `panel.minWindow` the column is not drawn: the same list is the `work` pane of the right panel switch (`PanelTab` `work`, `shell/PanelToggles.tsx` `WorkToggle`, `MasterWorkPanel fill`). |
| Find by asking | `master/MasterResults.tsx`, drawn under the master's step in `chat/TranscriptRow.tsx` (master chats only, `MasterChatContext`): rows come from the tool result the chat already stores (`master/findRows.ts` reads `idx_work_find` / `idx_work_list` JSON, never the model's prose), and only from the app's OWN tool server (`CLI_BRIDGE.serverName` through `idxReadToolOf`: a tool of any other server with the same ending draws nothing). Controls act only on ids the host confirms for this project: the chat must be in the window's store and in the master's project, the item must be in `work.list` for it; anything else keeps its row, dimmed ("The chat is not here any more", "Not on the work list"). Each row: title, `did`, the owner chat's live state (`useChatAttention` + `lookOf`; the tool's snapshot only when the chat is not here), priority, last activity. Controls: Open chat, Send a note (an inline input, `session.send` as the person), Set priority (`work.update` by person; dimmed for a chat on no item), and Stop, Archive, Pin chat from `buildChatActions('sidebar', ...)` (its labels and reasons: a finished chat's Stop is dimmed with `CHAT_STOP.copy.menuAlready`). A quoted excerpt shows the quote and "from chat title · time", which calls `revealMessage` (`WorkFindRow.excerptMessageId`, added to the find tool's rows). The row says "Archive", not "Put away": that is the builder's word. |
| What reaches you | `master/MasterDigest.tsx` under the transcript of a master chat (`app/ChatView.tsx`): one card per burst of `work.updates({ since })` (updates within `digestWindowMs` share a card, "N updates"), rows Needs you (amber, Answer / Open chat), Failed (Open chat; the chat's `lastError` as the one line), Ready for review and Done (the item's `did`). Display only: no `session.send`, no model, no wake; interim states never appear (they change the Work column row only). No autofocus; a keyboard-made click on a button counts only after `APPROVALS.armMs` (`chat/cardFocus.ts`). `since` is kept per master chat on this Mac (`idx.master.digestSince`, `master/digestStore.ts`); the first look starts at now. There is no Retry: the only retry action (`retry` in the chat actions) works on the chat in front, so it is not offered from a card. |
| Tests | `apps/host/test/master-chat.test.ts`, `apps/host/test/work-list.test.ts`, `apps/host/test/orchestration.test.ts`, `packages/adapter-claude/test/options.test.ts`, `apps/renderer/src/master/master.test.tsx`, `apps/renderer/src/master/masterFinish.test.tsx`. Lab scenes `master-chat`, `master-find`, `master-digest` (Storybook Screens). |

## Coordinator memory: asks, decisions and fresh starts (IDX-1591, IDX-1608)

What a CEO or Team Lead chat keeps so a long chat does not rot, and so nothing the person said is lost. **Rules only: the app makes no model call; every row is written by the coordinator through its tools (or by the person from the window), and the brief is built from stored rows.** Words and numbers: `MASTER_CHAT.fresh`, `.asks`, `.decisions` (`packages/protocol/src/config-master-memory.ts`). Tables `asks`, `decision_notes`, `master_fresh` (one additive migration, no foreign keys, no column on a shipped table). Services: `apps/host/src/work/asks-service.ts`, `master-fresh.ts`; pure rules `packages/protocol/src/master-brief.ts` (`freshVerdict`, `buildBrief`, `pickExchanges`). Labs `master.fresh` ships On (Off = today's behaviour: no fresh start, no row deleted); the asks list and the decisions note follow `master.chat`.

| Part | How |
|---|---|
| Asks | One row per distinct ask: the person's own words (clipped to `MASTER_ASKS.textChars`; their whole message is already in the chat and the row links to it), state open / handed / answered / dropped, repeat count and last-asked time, the item and chat it was handed to, the message that answered it. Written by `idx_ask_note` (leave `text` out to keep the first words of the person's latest message; `sameAs` moves the repeat count and adds no row), `idx_ask_update` (handed with `itemId` / `chatId`; answered, default = this chat's latest answer, or `answeredChatId` + `answeredMessageId` for a Worker's; dropped; open), read with `idx_asks_list` (open and handed first, then answered). Only a verified CEO or Team Lead caller; an ordinary chat is `not_allowed`; a Team Lead files only under its own project and reads only its own list. Each change is logged with Undo (`undo.kind` `ask` / `decision`); Undo is refused when a later change touched the ask. |
| Linked state | Read on every list, never stored and never an answer: the item an ask was handed to shows `needs_you`, `working`, `open`, `review` ("Ready for review": its owner finished and nobody looked) or `done`. Opening the Worker's result does not mark anything; only the coordinator or the person does. |
| Decisions | `idx_decision_note {text, who: person_said \| inferred, scope?}`: short lines (clipped), per project (the CEO's are for all projects) or for all projects. Only `person_said` lines are rules in the brief; `inferred` lines are listed apart as "not rules". The person lists and removes them in the Work column's menu (`decisions.list`, `decisions.remove`). |
| Standing instructions | Both coordinator instruction texts carry four short rules (note each ask before acting; a repeat says when it was first asked and what changed; "what is open" is answered from `idx_asks_list` and `idx_work_list`; answered only when the person got the answer or saw a Worker's done; record rules with `idx_decision_note`). |
| Fresh start: when | `freshVerdict`, checked at the end of a coordinator's turn (after `settleMs`, the context figure arrives a moment later) and again before every message: context share at or over `fresh.contextShare` (0.4); or the person was away longer than `fresh.idleMs` (6 h) and the share is over `fresh.idleShare` (0.15); or "Start fresh now" (Work column menu, `master.fresh`). The share is the agent's own `context` report; not reported = no automatic start. Never in the middle of a turn, never while a question or approval of this chat or of one of its Workers waits (the answer says why), never for an ordinary chat, never for an agent outside `fresh.kinds` (Claude today), never twice before the first message after a fresh start. |
| Fresh start: what | `SessionService.startFresh`: stops the agent, forgets the transcript mark and clears the provider conversation id; the chat id, title, project, mode, model, account, Work column and every stored row stay. The next message starts the CLI anew (the driver reports its new id). It is not "Start over": that mints an id for a chat with nothing said, and a resume of a made-up id for a chat that has said things would find nothing. |
| The brief | `MasterFresh.brief` -> `buildBrief`: the intro, today's date, the open work rows with the app's state words and owners (capped), what waits on the person, open and handed asks, the person's rules (then the inferred lines, marked), and the last `brief.exchanges` exchanges word for word: the person's messages whole (cut only past `userMessageMaxChars`, marked), the coordinator's answers cut from the end (`answerChars`), older exchanges dropped past `exchangeChars`. Standing instructions are not repeated: Claude gets them in its system prompt at every launch. Handed once, hidden, as the first `context` of the next message (`SessionService.send`); the chat shows only what the person typed. |
| Divider | One quiet notice row (`NoticePart.fresh`): "Fresh start · the earlier conversation stays here". It opens to the brief exactly as handed (it is rebuilt when the message goes out, so the row and the hand-over are the same text) and says why. The transcript stays one chat; search and scroll-back cover everything. The context meter treats the divider like a compaction: the old share is dropped and the meter says updating until the new conversation reports (`timeline.ts` `contextRead`). |
| Window | `master/AsksGroup.tsx` ("Your asks" above the work rows of the Team Lead's and the CEO's Work column: open and handed, one line each with age, repeat count over 1 and the linked state; click goes to where it was handed or answered; answered behind "Show answered (N)"), `master/WorkMenu.tsx` (Start fresh now, the decisions), `chat/FreshStartRow.tsx`. Refreshed on `work.changed` (the host sends one when an ask or decision changes). |
| Other agents | Gemini, Grok, Cursor, Antigravity, Codex and the rest cannot start a new conversation inside the same chat this way (no verified equivalent of a fresh Claude session id); their coordinators are left as they are and "Start fresh now" says so. |
| Tests | `packages/protocol/test/master-brief.test.ts`, `apps/host/test/coord-memory.test.ts` (migration, asks, decisions, trigger rules), `apps/host/test/coord-fresh.test.ts` (same chat before and after, divider, hidden hand-over, ordinary chat untouched), the tool cases in `apps/host/test/cli-bridge.test.ts`, `apps/renderer/src/master/asks.test.tsx`, `apps/renderer/src/chat/freshContext.test.ts`; lab scenes `apps/renderer/lab/coordMemory.stories.tsx`. |

## Frecency (IDX-539)

"The things I open most come first." Settings ▸ Labs ▸ Frecency (`nav.frecency`, ships Off; Limited = only opens inside the chosen projects). No new screens: it only reorders lists that exist. Constants and words: `FRECENCY` in `packages/protocol/src/config-frecency.ts`.

| Part | How |
|---|---|
| Store | Host table `frecency` (migration v43): `kind` (project / chat / file / url), `key` (id, file path, or page address cut at `?` and `#`; `file:` and other schemes are never kept), `score`, `hits`, first and last time. A score halves every 14 days and gains 1 per open (`frecencyNow`); opens of the same thing within 3 s count once; 1,000 rows per kind, lowest decayed score dropped first. Ids, paths and addresses only, never titles or content. |
| Switch | `FrecencyService` (`apps/host/src/frecency/`): `frecency.record` writes and `frecency.scores` answers only while the switch allows (Off: nothing written, empty answer, saved rows kept; Limited: the open's project must be chosen). `frecency.forget` (Settings ▸ Labs ▸ Frecency, press twice) is the one deletion and works while Off. Not tied to the usage ledger switch (it has its own rows). |
| Recording | `sidebar/FrecencyEngine.tsx` notes the project and chat that come to the front of a window; `openFile` (the one file opener) notes a file; `BrowserView` notes a page that loaded. All through `store/frecency.ts` `noteOpen`, a no-op while Off. |
| Ranking | `useFrecencyScores()` is null while Off (lists keep their order). ⌘K (`palette.ts`): no query = running first, then frecency, then recency; with a query a small capped boost (`FRECENCY.rank`) on top of the fuzzy score, so a better typed match still wins. The New chat "In:" row (`newchat/InRow.tsx`) orders by frecency, then last opened. Scores are read when the switch moves, on window focus and when ⌘K opens, never while the pointer is on a list. Files and page addresses are recorded but no list ranks by them yet. |
| Tests | `apps/host/test/frecency.test.ts` (real migrations: decay, order, gap, Off, Limited, URL privacy, prune), `palette.test.ts`, `pnpm live:frecency`. |

## Usage timeline, "How I use IDX" (ticket 540)

Labs `usage.timeline` ("Usage timeline", ships Off). Read-only over the usage ledger's feature events (`usage_events` rows with a `feature_id`, ticket 496) and the time ledger's spans (`time_spans`, ticket 732); no table, no migration, an older build opens the file unchanged. Words and numbers: `USAGE_TIMELINE` in `packages/protocol/src/config-usage-timeline.ts`; pure counting in `packages/protocol/src/usage-timeline.ts`; host `apps/host/src/usage/usage-timeline.ts` (`usage.timeline`); renderer `settings/HowIUse.tsx` under the Time view.

| Part | How |
|---|---|
| Feature registry | `USAGE_TIMELINE.features`: panels, pages and Settings pages by hand, every `SHORTCUTS` row as `shortcut.<id>` and each one with a menu-bar entry as `menu.<id>`, so a new shortcut joins by itself. Ids are stable, never renamed or reused, and match `USAGE_LEDGER.featureIdPattern` (a test checks all of them). |
| Counting | The window notes a use by name only: `usage/featureEvents.ts` `noteFeature` (panel, Settings page, Projects / Home, palette from `UsageTimelineRecorder`, which watches the store; shortcuts and menu commands where `keys/hints.ts` already recognises them). Only while the switch is on: the renderer skips the call and the host router drops a registry id while Off (ids outside the registry, the frecency ones, are unaffected). Off takes effect at once and keeps what was counted. Counting starts with the switch, nothing before it is guessed. |
| Coverage | Used = `coverage.usedMin` or more uses in the last `coverage.windowDays`; Rarely = fewer (or only older); Never opened = not once. |
| Rollups | Worked out per request from the spans (your focus time, agent time) by local hour and day, a weekday x hour heatmap of your own time, by project and CLI, and uses by part of the app. Not stored: they are cheap and the spans stay the one source. |
| Hurdles and wins | Spans only, no new recording: a turn that ended in an error; a retry (the same chat started again within `hurdles.retryWithinMs`); a stall (`hurdles.stallMs` without finishing normally; a long step and a hang look alike); a wait on you of `hurdles.longWaitMs`. A win is a turn finished in `wins.minMs` to `wins.maxMs` while nothing in that chat waited on you. |
| Tests | `packages/protocol/test/usage-timeline.test.ts`, `apps/host/test/usage-timeline.test.ts` (including over RPC, Off and On), `apps/renderer/src/settings/HowIUse.test.tsx`. Live: section 9 of `scripts/live/time-check.mjs` (`scripts/live/live-lock.sh time pnpm live:time`). |

## Jira and PR beside the chat (IDX-726, IDX-627)

Read-only. Labs `integrations.jira-pr` ("Jira and PR beside the chat", ships Limited = chosen projects). Words and numbers: `JIRA_LINKS` in `packages/protocol/src/config-jira.ts`; pure helpers (ADF to text, site check, check roll-up) in `jira-links.ts`.

| Part | How |
|---|---|
| Where each credential lives | Jira site and email: host `settings` row `jira:config`. API token: sealed (AES-256-GCM, the IDX-34 `SecretStore`, key in the Keychain) in `secrets`; the row holds only its ref; the window gets a masked hint, never the token; it is never logged. GitHub: nothing stored; the person's own `gh` is run and keeps its own sign-in. Settings ▸ Toolbox ▸ Jira says both in `JIRA_LINKS.copy.whereLines`. |
| Host (`apps/host/src/links/links-service.ts`) | `jira.status|save|clear|issue|tag|chat`, `pr.status`. `jira.issue` is one GET of `<site>/rest/api/3/issue/<key>?fields=summary,description`, Basic auth, `redirect: 'manual'` (a redirect is an error, so the token can never be handed to another host), 10 s timeout, site must be https (loopback http only for fixtures). The key must match `JIRA_LINKS.keyPattern` before it goes in a URL. `pr.status` runs `gh pr view --json number,state,statusCheckRollup,url,isDraft` in `cwdFor(session)`, 8 s timeout, answers cached 60 s per chat; any failure (no gh, signed out, no PR) is `null` and shows nothing. Off (or Limited to other projects) = no request and no process; saving credentials is IDX's own database so it still works. |
| A chat's ticket | Settings row `jira:chat:<session id>` (no migration; an older build ignores it). Set by `jira.tag` right after the first send creates the chat (`ticketPending` in the store, like `forkPending`). |
| Window | `newchat/TicketStart.tsx` (box holds exactly a key: a Load button; nothing is fetched or sent by itself; the loaded text replaces the key), `settings/JiraCard.tsx`, `chat/LinkChips.tsx` (`useChatLinks`: ticket chip and PR chip with the check state as a word; polls every `gh.pollMs` while visible). The rule-read ticket chip of ticket 702 is hidden when the tag has its own. |
| Tests | `apps/host/test/links-service.test.ts` (fake Jira and fake gh that reject wrong shapes), `packages/protocol/test/jira-links.test.ts`, `TicketStart.test.tsx`, `JiraCard.test.tsx`, `LinkChips.test.tsx`, `store/actions.test.ts`. Live: `scripts/live/live-lock.sh jira pnpm live:jira` (fixture Jira on loopback, fake `gh` on PATH). |
| Not built | Writing to Jira or GitHub, Jira OAuth, searching tickets, a PR for a branch other than the chat folder's current one. |

## Ready for other users (IDX-517)

| Part | How |
|---|---|
| Personal strings | `node scripts/check-personal-strings.mjs` (CI step "No personal strings in shipped source"; unit test `packages/protocol/test/personal-strings.test.ts`). Scans the code lines (not comments) of tracked files under `apps/` and `packages/` except tests, fixtures, notices and the changelog, for names, personal domains, the publisher handle, real `/Users/<name>` and `/home/<name>` paths and e-mail addresses. A legitimate publisher identity (bundle id, copyright holder, release feed, site URLs) goes in `scripts/personal-strings.allow.json` with a `file`, the exact `text` and a `why`. |
| First-run setup | Labs `setup.first-run` (ships Off). `apps/renderer/src/setup/`: `FirstRunSetup` shows once on a brand-new data folder (no project, no chat, window booted, `prefs.firstRunSeen` false). It reads `claude.check`, `gemini.check`, `grok.check` and `cursor.check` only (the same read-only checks the New chat page uses); `cliStates` maps them to ok / missing / signed-out / old-build / unknown (a failed check is unknown, never missing). It lists only ready CLIs as the default for New chats start with, shows that the theme follows the system and the data folder, and is skippable. The macOS permissions walk waits for it. Words: `FIRST_RUN`. |
| Fine tuning | Settings > Chats. `TUNING.rows` in config.ts: a fixed number becomes a row (id, label, help, unit, default, min, max); `prefs.tuning` keeps only values that differ; `tuned(id)` (theme/prefs.ts) reads the value in force from non-React code; Reset per row and in the section Reset. Wired: notice time, error notice time, notices at once, Undo time after closing a project and after archiving, hover-text delay, tool output lines, edit lines, prompts remembered, ⌘K results. Safety timings (approval arming, the quit guard) are never rows. |
| Hard-coded choices still open | See the PR description of IDX-517 for the list found and not yet done. |

## Sync check (IDX-520, layer sync first slice)

"Where have git, my chats, Jira and the docs drifted apart?" Read-only, rules only, behind Settings ▸ Labs ▸ Sync check (`diagnostics.sync-check`, ships Limited = the chosen projects). The list is Settings ▸ About and updates ▸ Diagnostics ▸ Sync check; a check starts only when Check now is clicked. Words, caps and patterns: `SYNC_CHECK` in `packages/protocol/src/config-sync-check.ts`; the pure rules in `packages/protocol/src/sync-check.ts`; the host service `apps/host/src/sync/sync-check-service.ts` (`syncCheck.run`).

| Rule | Reads | Fires when |
|---|---|---|
| `commit-no-key` | `git log <default branch> --first-parent` of the last 14 days (candidates `origin/main`, `origin/master`, `main`, `master`, `HEAD`) | the squash or merge subject names no ticket key (branch syncs and the first commit are left alone) |
| `chat-no-pr` | IDX's own database (`ChatRecapReader.recap`): chats with a key in the title or a `jira:chat:<id>` tag | the chat changed files, is idle for 1 h or more, and no pull request link is in it |
| `merged-not-done` | one read-only Jira GET per distinct key in merged work (`LinksService.issueStatus`, `fields=status`; Jira's own status category `done`, never a status name) | the key is not Done. Runs only when the IDX-726 connector is configured and its Labs switch allows the project; otherwise one note says so. Stops at the first failure that would repeat (auth, site, locked); a key Jira does not know is skipped |
| `docs-missing` | the same log, `--name-only` | code under `apps/` (not tests, not Markdown) changed and no `docs/` file, changelog fragment, `changelog.ts`, README or CLAUDE.md did. A heuristic, said so on the line; `docs`, `test`, `ci`, `chore`, `style`, `build`, `revert` subjects are exempt |

Each line opens one thing: the chat (in IDX), the pull request or commit (GitHub, from the `origin` address; nothing is opened for a remote that is not GitHub), or the Jira ticket. Nothing writes: git is asked to `log` and `remote get-url origin` only, Jira gets GETs, the answer lives in memory for 2 minutes. Not in this slice: writing to Jira, a tracker other than Jira (the Jira status reader is the one place to add another), a periodic or background run, a chat-to-PR link through `gh`.

## Phone Chat v2 (IDX-746 P6, Labs `phone.chat-v2`, ships Off)

The native app's Chat screen v2 (`apps/mobile/src/screens/ChatV2.tsx`, parts in `apps/mobile/src/chat/`, pure helpers in `packages/phone-core/src/chatv2.ts`, words and numbers in `PHONE_CHAT_V2`). The phone reads the switch with the read-only `labs.get` (on the phone allow-list; `labs.set` never) in `loadHome`; The native app no longer has the old v1 Inbox and Chat screens (IDX-1243); the switch only matters to the phone web app now. Risk is the Mac's judge: safe = Low, caution = Medium, serious = High, no level = Medium (one tap, never called Low). Low and Medium: the oldest waiting request is pinned above the message box, Allow once / Deny. High: a pinned stand-in opens a sheet with Deny and Hold to allow (`PHONE_CHAT_V2.holdMs`, a short press does nothing, VoiceOver gets a named action). No level offers "always allow" (it stays on the Mac). The model is shown as the Mac reports it (`session.setModel` is not a phone call); mode uses `session.setMode` and the same Bypass confirmation as the web phone app. Tests: `apps/mobile/test/chatv2.test.tsx`, `packages/phone-core/test/chatv2.test.ts`. No live harness drives the native app yet (the simulator smoke covers pairing only).

## Found folders (IDX-725, IDX-706 phase 2)

"Which folders have I worked in that IDX does not know?" Rules only, read-only, behind Settings ▸ Labs ▸ Found folders (ships Off; Limited = show the N most recent). Words and numbers: `FOUND_FOLDERS` in `packages/protocol/src/config-found-folders.ts`.

| Part | How |
|---|---|
| When it runs | Only when the Projects page Found folders tab is open (`found.list` with `kick`, and only if the last pass is over 30 min old), on Scan now (`found.scan`), or on a 6 h timer that the first ask arms. Never at host start, never while Off (Off aborts the pass and the card reads at once, keeps the saved list). |
| The walk (`found/found-scan.ts`) | Roots (default `~`) to `depth` levels (default 4, 1 to 6). 40 directories per tick, then a pause; 25,000 directories and 1,500 folders at most (`partial` says it stopped). Never follows a symlink, so loops end; never enters a dot-folder, a name in the excludes (default: Library, node_modules, caches, build output, Movies, Music, Pictures, Applications...), a path in the excludes, or a folder with over 2,000 entries (counted as skipped). A folder with `.git` (a folder) is a repo; with a `.git` FILE it is a linked worktree (its main repo and branch are read from that file and the worktree's `HEAD`); a submodule is skipped; a project manifest alone makes a plain folder. A candidate is not entered further. |
| The CLIs' history (`found/found-cli-stores.ts`) | Claude `~/.claude/projects/*/*.jsonl` (the `cwd` in the newest file), Gemini `~/.gemini/projects.json`, Grok `~/.grok/sessions/<encoded cwd>`, Cursor `~/.cursor/chats/<md5>/<id>/meta.json`, Antigravity `~/.gemini/antigravity-cli/cache/last_conversations.json`. Opened read-only, bounded reads, a broken file contributes nothing. A CLI started in a subfolder of a repo counts for the repo. The home folder, scratch folders (`/tmp`, `/var/folders` outside home) and folders that are gone are left out. |
| Cards | The IDX-706 card builder (`readCardFacts` + `composeCard`), 3 folders per tick, 2 git calls at once; a folder is read again only when its signature (folder, `.git/HEAD`, `.git/index` mtimes) moved or the card is a day old. A worktree has no card of its own. Last activity = newest of commit, file sample and every CLI's last time (worktrees included). |
| List | Worktrees grouped under their main repo; a folder that is already a project (archived too), and its worktrees, is not offered; two folders (or a folder and a project) with the same remote are flagged "Same repo as ..."; Ignore hides a folder, Ignore parent hides everything under its parent, Restore brings all back (`found_ignores`). Sorted by last activity. |
| Writes | Only `found_folders`, `found_ignores` (migration v34) and the settings rows `found:config`, `found:scan`. Never a folder, never a project (Add as project is the ordinary `project.create` the Add folder button uses). |
| Tests | `apps/host/test/found-folders.test.ts` (real git fixtures: worktrees, duplicate clones, symlink loops, a huge folder, hidden/excluded folders, every CLI store, per-tick cap, Off mid-pass, no file changed), `apps/renderer/src/projects/FoundFolders.test.tsx`, `pnpm live:foundfolders`. |

## Chat recap, New chat suggestions, auto-park (IDX-705)

"What was this chat? Reuse it or start fresh?" Rules only, quotes only, no model call. Words and numbers: `RECAP`, `SUGGEST`, `AUTO_PARK`, `REOPEN_COST` in config.ts.

| Part | How |
|---|---|
| Recap card (on; Settings ▸ Chats ▸ Chat recap + idle minutes, default 30) | `chat/RecapCard.tsx` at the end of the transcript of a chat opened idle past the threshold (open time fixed per mount). Host `session.recap` (`apps/host/src/recap/chat-recap.ts`, read-only SQL over `messages`): first and last user texts, last reply text, `files_changed` summed per path, ticket key (title, then messages), newest PR link, merged = the chat ran `gh pr merge` (not `--auto`) and its result was not an error (gh prints nothing off a TTY, cli/cli `merge.go`), last usage `lastInputTokens` (0 or none = not reported), compacted, the Claude transcript path when the file exists. The renderer drops replies like "ok" (`aboutLine.ts`), cuts lines and adds whose turn (`useTurn`) and idle time. Hides on Continue, Done with this (park) or any new activity. |
| Fresh with hand-off | `startHandoff`: `newSession()` in the same project, the old chat's account (same CLI), the hand-off text (`handoffMessage`: quotes, ticket, PR, files, transcript path, chat id) put in the box via `composerPut`. Nothing is created or sent until Enter (ticket 423 draft rule). |
| New chat suggestions (on; Settings ▸ Chats) | `newchat/ChatSuggestions.tsx` under a draft's composer; the composer publishes the draft text (`store/newChatText.ts`). Host `session.suggest`: chats of the project (all projects on the no-project page), not archived, not shells, active in the last 14 days; ticket key (title/first prompt or FTS phrase) > branch name (`feat/…` style token, FTS phrase) > at least 2 shared words (stop words out; FTS when the IDX-700 index is ready, else titles and first prompts). Up to 3 chips; words tier dimmer. A chip empties the New chat box (`COMPOSER_CLEAR_EVENT`), opens the chat and sends the text there; disabled while attachments are in the box. |
| Labs ▸ Auto-park old chats (`chats.auto-park`, Off, Limited = projects) | `sidebar/autoPark.ts`, one per window: parks into the existing `prefs.parked` fold chats idle 7 days, or quiet 1 h after merging their own PR (`session.mergedPrs`, re-read every 10 min while the switch is not Off). Never working, waiting on you (`needsYou.ts`), flagged, pinned, snoozed, archived, shells or the chat in front. `prefs.autoParkStamps` (id -> park time) keeps a chat brought back (Undo, a click) from being parked again until it has new activity, and lets activity after the park bring it back. The first move off Off shows the preview dialog; the row always shows "Would park N". Off stops at once and never unparks or deletes. |
| Labs ▸ Reopen cost hint (`chats.reopen-cost`, Off) | On the recap only: "≈N tokens re-read to continue, cache cold" when idle > 1 h; Fresh with hand-off becomes primary at ≥ 200k tokens. A CLI with no usage row says "Size not reported by <CLI>". |

Tests: `apps/host/test/chat-recap.test.ts`, `chat/recap.test.tsx`, `newchat/ChatSuggestions.test.tsx`, `sidebar/autoPark.test.ts`, `settings/LabsSettings.test.tsx` (preview + confirm). Live: `pnpm build && scripts/live/live-lock.sh recap pnpm live:recap [outDir]` (hidden scratch app, seeded old chats: recap on reopen, cost hint, hand-off draft, suggestions while typing and the chip send, auto-park preview, confirm, park, activity brings back, Undo, needs-you and pinned never parked). Not covered: a PR merged outside the chat (IDX reads no GitHub state), and the branch tier only matches a branch written in the chat (sessions store no git branch).

## Turn snapshots and `cwdFor` (IDX-625 P1)

| What | Where / rule |
|---|---|
| Where a chat works | `SessionService.cwdFor(session)` / `workspaceFor(session)` (`{ host: 'local', path }`). Every launch, terminal line, transcript lookup, shell run, job, diff and snapshot of a chat asks it; never `projects.get(...).path` for a chat's folder (project-wide code such as intel files, trust or the terminal-chat list keeps the project path). A per-chat copy is checked first (`chat_copies`), then a Try it N ways lane, then the project folder. |
| Store | `apps/host/src/snapshots/shadow-store.ts`: one git store per project at `<data>/snapshots/<project>.git`, always run with `GIT_DIR` there and `GIT_WORK_TREE` = the folder, `GIT_CONFIG_GLOBAL=/dev/null` (no user hooks, filters, signing). Root commits kept by `refs/idx/s/<id>`; records in `idx/snapshots.jsonl` and `idx/turns.jsonl`. Files over `SNAPSHOTS.maxFileBytes` (50 MB) are seen by `ls-files` first and never read in; the folder's .gitignore plus `SNAPSHOTS.defaultExcludes` (.env, node_modules …) apply; nested repos are left out. One queue per project. |
| Turn edges | `SnapshotService` (`snapshot-service.ts`), driven by the session service for every driver: the user message opens a turn (turn-start snapshot, never awaited), status idle/done/error ends it (turn-end), a CLI launch takes a baseline. "Before this turn" = the newest snapshot stored before the turn's start snapshot (a CLI can change files before it says anything, so the start snapshot itself is only a fallback for a first turn); hand edits between turns show in the restore list and are in its undo. |
| Before IDX changes files | Diff revert, Rewind (code), a restore and a removed sandbox await `turnSnaps.before(...)` (capped at `SNAPSHOTS.beforeActionWaitMs`; off or failed = go ahead). A restore itself refuses to run without its pre-restore snapshot (its undo). |
| Faults | Never on the send path; failures are logged and dropped; `SNAPSHOTS.maxFailuresPerDay` (3) failures stop a project until the next day. A stale `index.lock` is removed. |
| One writer | `noteEdit` (an Edit/Write tool step or Claude's pre-edit hook): a second chat that starts editing the same folder while another chat's running turn has edited it gets one quiet notice per turn; recorded in `<data>/snapshots/one-writer.jsonl`. |
| UI | Rewind panel ▸ `SnapshotRestore` ("Undo this turn", IDX-684; only while the Labs row allows the chat's project): EVERY file the turn changed, each with Show changes (`session.snapshotFileDiff`: the turn's own diff turned around) and a box to leave it out; a second press to confirm; then "Undo the undo". RPC `session.snapshotPlan / snapshotRestore(paths) / snapshotUndo / snapshotFileDiff`. |
| Undo this turn (IDX-684) | "The turn's files" = the turn's before snapshot against its own END snapshot (`turns.jsonl` `end`; a turn still running has none: "no saved end yet"). Not "the whole folder to before": a later turn's work, and files the turn never touched, stay. A file whose content now differs from the turn's end was changed again and is refused, never written: the plan names it (a later turn by number and the start of its prompt, a turn in another chat by chat name, else "by hand or by another tool"; `whoChangedSince` walks the later turn-end snapshots, split at each valid start snapshot, so a hand edit between two turns is not blamed on the second). The host re-checks at click time against the pre-undo snapshot (`ShadowStore.restore(..., { only, expect })`), so a file edited between the preview and the click is refused too (`refused` in the result). Hand edits made between turns count as part of the turn (the start snapshot races a CLI that edits before it speaks, so it cannot tell them apart); the preview lists them. |
| Undo is undoable | Every undo first saves the folder (`before-restore`) and saves it again right after (`after-restore`); the restore record keeps both ids and the files touched. "Undo the undo" puts back only those files from the pre-undo snapshot and refuses any file edited since (it compares with the `after-restore` snapshot). Older records without `afterId` are not offered an undo. |
| Why did this line change (IDX-684) | `session.lineWhy` (read-only; `LINE_WHY` in config.ts). Diff panel: click a row (Enter / Space on a focused row): added and context lines are read on the new side, deleted lines on the old side; `LineWhyBar` shows the answer under the list. The host builds a throw-away chain of commits from the folder's snapshots whose copy of the file differs (parent = the one before; objects only, no ref, nothing in the folder) and runs plain `git blame` on it (`ShadowStore.chainBlame`); snapshots taken inside a running turn by something else (`check`, `before-*`) and racing start snapshots are left out, so a hand edit between turns reads "changed outside a turn". A line blamed to the oldest snapshot that holds the file (and not created by that turn) is older than the snapshots: the project's own `git blame --contents -` answers (`committed-blame.ts`, `GIT_OPTIONAL_LOCKS=0`, nothing written; not a git folder = "nothing recorded"). The turn answer carries the turn number (the chat's prompts counted from 1), the person's message, the agent's first sentences of its last reply in that turn (`spokenSummary`, rules only), the time, and a jump (`revealMessage`). No model, nothing leaves the Mac. The click path needs a turn summary row with `diff: true` (not every CLI makes one); the host method works for any turn. |
| Perf | 30,000 files (opt-in test `IDX_SNAPSHOT_PERF=1 … shadow-store-perf.test.ts`, load average ~28): first snapshot 34 s, then 0.3 s unchanged or one file changed. |
| Check | `pnpm build && scripts/live/live-lock.sh snapshots pnpm live:snapshots` (fake Gemini-kind CLI with no hooks: turn → undo → undo the undo through the UI; the folder gets no new files). IDX-684: `scripts/live/live-lock.sh undoturn pnpm live:undoturn` (a real git repo: changed-again files named and refused, per-file skip, diff, undo of the undo, `session.lineWhy` for a turn line and a committed line, nothing written to the project's git; Labs Off). Host tests: `apps/host/test/turn-snapshots-lab.test.ts` (real temp git repos). |

## A copy per chat (IDX-625)

Labs `chats.worktree-per-task` (`A copy per chat`) ships On. Words and limits are `WORKTREE_TASK` in `packages/protocol/src/config-worktree.ts`. Host `apps/host/src/worktree/worktree-service.ts`. Migration v47 adds `chat_copies`, `project_setup`, and `worktree_setup_ran` (additive, no foreign keys).

| What | Rule |
|---|---|
| Copy | A new chat in a git project gets `git worktree add -b idx/<id>` under `<data>/chat-copies/<sessionId>`. Non-git projects stay on the project folder. Shell chats and `deferStart` (Try it N ways) do not make a second copy. |
| Badge | Header and sidebar: branch name, clean or unsaved, ahead and behind. Shown for a worktree or any non-default branch. Read with git, cached `WORKTREE_TASK.cacheMs` (5 s). The badge still reads if the switch is later turned off. |
| Setup | Project settings ▸ Setup command…, one line, stored in `project_setup` (empty clears it; Reset deletes the row). Runs once per copy when the chat's CLI has launched, through the default shell. Output is a collapsed Worked row (`Setup`). A failure is noted and does not block the chat. |
| Safe delete | Preview lists unsaved and unpushed work. Remove refuses while any chat in that folder is working or waiting. Unsaved work is committed onto the branch (`--no-verify`), then `git worktree remove` with no `--force`. The branch is never deleted. Undo for 10 minutes is in memory (a host restart within that window cannot undo; `removed_at` stays). `reset`, `clean`, `push`, `rebase`, and `branch -D`/`-d` are refused in this service. Try it N ways discard is unchanged. |
| Check | `pnpm build && scripts/live/live-lock.sh worktrees pnpm live:worktrees`. Unit: `apps/host/test/worktree-task.test.ts` on real temp git repos. |

## Home (IDX-727)

Home is where a main window lands with nothing in front (`view: 'home'`, `store/hydrate.ts`), and opens from the Inbox foot icon in the sidebar and from ⌘K. Projects keeps ⌘0. Read-only, so no Labs switch (IDX-737 simplicity review: a display needs no flag; the Focus switch was cut).

| Part | Where |
|---|---|
| Lists (pure) | `apps/renderer/src/home/homeSections.ts`: one chat in at most one of Needs you (`needsYouList`) > Working > Ready for review (unread `done` item, or a `labels.pr` within `HOME_PAGE.prSeenMs`) > Pick up where you left (last `pickUpMax` touched; parked and snoozed left out). Unsaved work = project cards Quiet/Dormant with `unsaved`. My tickets = chats grouped by `labels.ticket` (no Jira call), loudest state of its chats |
| Page | `home/HomePage.tsx`: fixed section order, 1 / 2 / 3 columns by page width (`HOME_PAGE.columns`); rows held in place while the pointer or focus is on the page (`useSidebarHold` + `useStableOrder`); amber only through `lookOf` on Needs you |
| Recap line | `home/recapLine.ts`: `session.recap` once per chat per last event, quoted last (else first) ask |
| Words | `HOME_PAGE` in `packages/protocol/src/config-home.ts`; state words are `ATTENTION_STATE` (no new vocabulary) |
| CEO, the app-level master (IDX-1587 slice 4, Labs `master.chat`; Off = the page above exactly) | `home/HomeMaster.tsx` at the top of the page (`InboxPage`): a box "Ask the CEO across all projects, or hand out work" with the draft's Account and Model chips, and one row of per-project cards ("N working · N need you · Done N of M", plus "Chats with no project"). Figures are the host's `work.countsByProject` (one function, `countOf` in `work-service.ts`; chats of a quick sandbox fold into the no-project row; `working` = working or stuck); the window never counts. A card opens that project's master (`openMaster`, a draft when none) or the Chats side. The first send is `askAppMaster`: `master.ensure({projectId: null})`, open the chat, send the text; later sends reuse it. |
| CEO (host) | At most one: `master_chats` row under `MASTER_CHAT.appMaster.key` (`*`; no migration). `master.get/ensure({projectId: null})`, same draft rule; made through `quickStart` (the throwaway sandbox a chat with no project uses, never a project folder) with `role: 'master', masterAll: true`. Session carries `role: 'master'` + `masterScope: 'all'`. Same Claude tool removal; its own instructions `MASTER_CHAT.appMaster.instructions`. Named `MASTER_CHAT.appMaster.title` wherever a chat is named (`sessionLabel`, chat header). Its Work column is `master/AppMasterWorkPanel.tsx` (all projects, project name per row). Tests: `apps/host/test/master-all.test.ts`, `home/HomeMaster.test.tsx`; Lab scene `home-master`. |

Tests: `home/HomePage.test.tsx`. Live: `pnpm build && scripts/live/live-lock.sh home pnpm live:home [outDir]` (lands on Home, sections and rows, recap quote, amber only on Needs you, held order under the pointer, a row opens its chat, layout audit at 1440 / 3840 / 720 with pictures). Harness launch waits accept `[data-home-page]` beside `[data-projects-page]`.

## Browser: Annotate (ticket 516)

Labs ▸ Annotate (`browser.annotate`, ships On). A mode of the Browser panel: the crosshair button (⌥⌘A, `browser.annotate`) turns it on for the tab in front. Words, limits and the text format are the `ANNOTATE` table in config.ts; nothing is spelled in a component.

| Part | Where |
|---|---|
| Page script | `packages/protocol/src/annotate-page.ts` (plain-JS string, tested in a DOM by `panel/annotatePage.test.tsx`). Main runs it in its own isolated world (`ANNOTATE.worldId`) through `ViewHandle.annotate`. A closed shadow root on the document element holds the highlight (`pointer-events: none`); window capture listeners swallow mouse, pointer, touch and submit events so the page never sees the pick. Click = element (selector, trimmed HTML without `style`/`value`/`srcset` attributes and script bodies, text, computed styles from `ANNOTATE.styleProps`), drag over `ANNOTATE.limits.minDragPx` = area (the smallest element holding it is named). A pick freezes the highlight until `resume`. |
| Polling | `useAnnotate` asks `take` every `ANNOTATE.limits.pollMs` while the mode is on. `alive: false` means a new document replaced the script: the mode starts it again. Esc in the page: cancels a pick, else ends the mode. |
| Screenshot | `annotateShot` hides the overlay, captures the page (`ViewHandle.capture`, so device mode and zoom fold in), crops the pick plus `cropPadPx` in image pixels (scale = image width / viewport width), caps the longest side at `cropMaxPx`, and shows the overlay again even when the capture fails. Saved like the other captures (attachable). |
| Send | Ask and Request change: `formatAnnotation` (Markdown, any CLI) into the message box through `mentionInComposer` + the PNG through `attachToComposer`. It never sends. A failed shot still adds the text and says so. |
| Comments | Host table `page_annotations` (migration v44), `AnnotationService`, RPC `annotate.list|add|resolve|remove`. Keyed by `annotationPageKey(url)` (scheme, host, path, query; no fragment, no trailing slash). Only http(s) and file pages; `ANNOTATE.limits.perPage` per page. Adding follows the Labs switch; reading, resolving and deleting keep working when it is Off (a switch is a state, not a cleanup). |
| UI | `panel/BrowserAnnotate.tsx`: the bar is docked above the page and the list below it, because a floating popover would sit behind the native page view. The list is also in the ⋯ menu ("Comments on this page"); resolved comments fold until asked for. |
| Not built | No network recorder, no screenshot of the whole page, no comment pins drawn on the page (a comment is found again by its selector in the list), no event to other windows (a pop-out window reads the list when it opens). |

Tests: `annotate.test.ts` (protocol), `annotations.test.ts` (host), `browser-manager.test.ts` / `register.test.ts` (main), `BrowserAnnotate.test.tsx`, `annotatePage.test.tsx`. Live: `pnpm build && scripts/live/live-lock.sh annotate pnpm live:annotate [outDir]` (real pointer and keys into a fixture page).

## Chat memory record: What IDX knows (IDX-460 A1/A2)

IDX's own record of what a chat is about, built ONLY from rows the host already stores. No model, no network. Words and caps: `CHAT_MEMORY` in config.ts. Labs ▸ Chat memory record (`chats.memory-record`, ships Limited = projects).

| Part | How |
|---|---|
| Rules | `apps/host/src/context/context-extract.ts` (pure): goal = first real ask + the latest (verbatim; "ok", slash commands skipped), decisions = answered approvals (plan accepted/rejected, allowed/denied; never cancelled, questions or forms), open = unfinished checklist (`@idx/protocol/checklist`, the same reader as the chat), running tasks, waiting approvals/questions, a failed last step, a rejected limit; files = `files_changed` summed per path; commands = `CHAT_MEMORY.notableCommand` Bash calls with ok/failed/no result; links = ticket keys, PR URLs, the IDX-702 branch label; state = the last reply's tail. One set of rules for every CLI (their drivers write Claude-shaped parts). |
| Sources | Every line has `source {kind, id, messageId?, role?, ts}`: a message, a tool call, an approval, a label (git branch / title ticket) or `you`. A line without a source is never built. |
| Store | Table `context_entries` (migration v34); `key` per fact per chat makes a rebuild idempotent. `origin` observed / user / edited; an edited, typed or deleted (`deleted = 1` tombstone) line is never rewritten or brought back; a pinned one stays when the chat no longer shows it. |
| When | `ContextLedger.schedule` after a turn ends (status leaves working), debounced `CHAT_MEMORY.debounceMs`; `labs.allows` checked at the moment of each rebuild. One transaction; any failure is logged and dropped (`dropped` counter), the chat never sees it. |
| API (IDX-625 interface) | `context.read {chatId}` or `{projectId}` (roll-up: newest first, a file / link / open item once), `context.append` (origin user, optional `messageId` of that chat), `context.update` (text or pin), `context.remove`, `context.refresh`; event `context.changed`. |
| View | Details ▸ What IDX knows (`details/MemoryView.tsx`, only while the switch allows the project): groups in `CHAT_MEMORY.kinds` order, source words, age, Show in chat (`revealMessage`), pin / edit ("edited by you") / delete; This chat / Project. |
| Fork to another CLI (A3) | `CHAT_ACTIONS.forkTo` (header, sidebar, ⌘K; only while the switch allows the project) opens `chat/ForkToCli.tsx`: an account (every chat-view CLI; Antigravity is terminal-only) and a model. `context.pack` (`apps/host/src/context/fork-pack.ts`, pure) = heading with the parent's CLI, title and id, transcript path (Claude; others say it is not readable), record lines per kind with their source words and UTC time, then the newest `CHAT_FORK.turns` turns verbatim that fit in `CHAT_FORK.budgetChars` (left-out turns are counted). The renderer opens a New chat draft on that account and model with the pack in the box (`composerPut`) and sets `forkPending`; the first send creates the chat and calls `context.linkFork` (table `chat_forks`, v35, plus a "Forked to / from" line in both records). `context.forks` lists both directions; What IDX knows shows them as links. Claude to Claude offers the native Fork chat instead. Live: `pnpm live:fork`. |

Tests: `apps/host/test/context-extract.test.ts` (one transcript per CLI shape, Gemini/Grok/Cursor parts made by each adapter's own mapping functions), `context-ledger.test.ts` (after the turn, idempotent, edits win, roll-up, Labs Off, failing writes), `details/memory.test.tsx`. Live: `pnpm build && scripts/live/live-lock.sh memory pnpm live:memory [outDir]`.

## Rollback kit: Install previous version (IDX-708)

Settings ▸ About ▸ Install previous version goes back one release. Code: `apps/desktop/src/main/updater/rollback.ts` (controller), `rollback-feed.ts` (pure), `apps/renderer/src/settings/PreviousVersion.tsx`, words `ROLLBACK` in config.ts.

| Question | Answer |
|---|---|
| Which release | The feed the updater uses: `github.com/emberyard/idx-releases/releases.atom` (published releases only), the newest version below the running one and not below `ROLLBACK.minTarget` (0.1.43, the first with pre-migration backups); then that tag's `latest-mac.yml` for the zip and DMG. Nothing is downloaded until the person confirms. |
| Does an older build open a newer DB | **No.** Measured 31 Oct 2026: the v0.1.55 host (schema 28) on a file migrated to schema 29 by this build: `preflightDatabase` refuses with `newer` (Recovery screen) and `openDatabase` throws. So when the target's schema is lower, the restore is mandatory. |
| Which backup | Backups are named `idx-<UTC stamp>-<reason>-v<schema>.db`; the schema is the link to a version. The target's schema comes from `<data>/version-schemas.json` (the host records `{version: schema}` at every start since 0.1.56), else the frozen table `ROLLBACK.knownSchemas` (0.1.43 to 0.1.55, read from each tag's migrations). The newest usable backup with that schema is put back (normally the `pre-migration` one). Same schema: no restore. No matching backup or an unknown schema: the install is not offered (the row says why). |
| The confirm | Danger dialog, Cancel focused: says whether the backup is put back, and lists what is lost from the host's `rollback.losses` (chats started since the backup, chats written to since, their titles, settings changed since). |
| How it installs | The same electron-updater singleton, with the UpdaterController paused: `allowDowngrade = true`, a `generic` feed at the tag's download folder, `checkForUpdates` must offer exactly that version, `downloadUpdate` (sha512 checked against the feed). Only then: stop windows and host, `restoreBackup` (atomic; the current file is kept as `idx.db.replaced-<time>`, never deleted), `quitAndInstall(true, true)`. macOS checks the signature and notarisation as for any update. A failed download changes nothing and gives the updater back (github feed, downgrade off). A failed restore relaunches this version on the data as it was. |
| Fallback | If the updater cannot do it (dev build, no zip, any error before the switch), the row shows the DMG (opened in the browser) and "Restore and quit": it stops, puts the backup back and quits, and the person drags the older app into Applications. Not verified end to end on a real signed release: tests never download releases; the downgrade path through Squirrel.Mac is unproven until the first real use. |
| Tests | `rollback.test.ts` (feed parsing, previous pick, restore decision, the install order, every failure), `updater.test.ts` (pause), `LabsSettings.test.tsx` (the confirm), host `labs-service.test.ts` (`rollbackLosses`, `version-schemas.json`); live: `live:labsrollback` (fake feed, up to the confirm). |

## Database backups and recovery (IDX-549)

- **Where backups live:** `<data>/backups/idx-<UTC stamp>-<reason>-v<schema>.db` (on a Mac: `~/Library/Application Support/IDX/backups`, `IDX-dev` for dev builds). Reason is `pre-migration`, `daily`, `manual` or `before-restore`. Owner-only files, one plain database each (no `-wal`).
- **When:** before any migration (the host asks "is `user_version` below `migrations.length`?", so a new migration needs no change), at most once a day while the host runs (checked at start and hourly, counted from the newest backup of any kind), and on Settings ▸ Data and privacy ▸ Back up now. Taken with SQLite's online backup API, written as `.partial`, checked (`integrity_check`, schema version) and only then renamed. Never a raw copy of a live file. A backup that cannot be made before a migration stops the start (Recovery screen, kind `backup-failed`).
- **Keep:** the newest N (default 7, Settings ▸ Data and privacy, Reset). The number lives in `<data>/db-backup.json`, so it is readable before the database opens. Pruning backups beyond N (and our own stale `.partial` files) is the only automatic delete.
- **Startup check:** `preflightDatabase` (`apps/host/src/db/safety.ts`) runs before `openDatabase`: applies a restore asked for in Settings (`db-restore-request.json`), then opens the file read-only and runs `integrity_check` (`quick_check` above 128 MB). Found: zero-byte, missing after a clean start (`db-marker.json`), not SQLite, damaged, newer schema than the build, much smaller than at the last clean start, not writable, locked. The host then exits with code 78, prints one `db-problem` line and writes `db-problem.json`; the supervisor does not restart it blindly. A zero-byte file is never a clean install.
- **Recovery screen** (`apps/renderer/src/startfailure/RecoveryScreen.tsx`, built on the shared `StartFailureView` of IDX-531 with its own words from `DB_RECOVERY`, state in `apps/desktop/src/main/recovery.ts`): Restore latest backup, Choose a backup, Start fresh, Open it anyway (warnings only), Retry (only where it can help), Open data folder, Copy details, Quit. Exits are file moves in the data folder (`recovery-files.ts`, no SQLite in the desktop): the file in the way is kept as `idx.db.broken-<time>` or `idx.db.replaced-<time>` together with its `-wal`/`-shm`, never deleted. Wording: `DB_RECOVERY` in `packages/protocol/src/config-db-safety.ts`.
- **Testing rule:** fault injection runs on COPIES in a scratch data dir (`apps/host/test/db-safety.test.ts`, `startup-exit.test.ts`); never point a test or live run at the real data folder.

## Chat-text search (IDX-700)

⌘K finds anything said in any IDX chat (all CLIs, archived chats too). One SQLite FTS5 index inside `idx.db` (migration v30: `chat_fts`, `chat_fts_map`, `search_state`), so it never leaves the Mac and rides the normal pre-migration and daily backups.
- **What is indexed:** user and assistant TEXT parts of messages with no `parent_tool_use_id`. Never tool output, tool results, sub-agent rows or shell runs.
- **Kept current by triggers on `messages`** (insert, update, delete, session cascade), so no write path can forget it. They do nothing while `search_state.enabled = 0`. A new way of writing messages needs no index code.
- **Backfill:** the migration creates structure only. After the host is up (`SEARCH.index.startDelayMs`), `ChatSearchIndex.startBackfill` fills past messages in chunks of `SEARCH.index.chunkRows` (one short transaction each, `chunkPauseMs` between, so RPC and the UI never wait); `search_state.cursor` / `backfilled` make it resumable and idempotent (rows already in `chat_fts_map` are skipped).
- **Query:** `session.search` uses the index once it is on and filled (bm25 rank, `snippet()` with every match marked, prefix on the last word). While it is off or still building it falls back to the old LIKE scan on the words alone, and ⌘K says the index is still being built. Prefixes `in:<project name>` and `cli:<kind>` are parsed by `parseSearchQuery` (config.ts) in the renderer and the host.
- **Settings > Data and privacy:** "Index chat text for search" (default on; off empties the index and stops the triggers) and Rebuild index (`search.status`, `search.setEnabled`, `search.rebuild`). All words are `SEARCH.copy`.
- **Budget:** a query under `SEARCH.index.queryBudgetMs` (100 ms) on 50,000 messages: `apps/host/test/chat-search-index.test.ts` seeds that many rows and asserts it, plus the backfill's event-loop gap.
- **Chats started elsewhere (IDX-716):** their text goes into the same `chat_fts` under `session_id = outside|<projectId>|<cli>|<id>` (rows mapped as `<key>|<n>` in `chat_fts_map`), only for projects the Labs switch allows. They join no IDX session, so the normal query never returns them; `OutsideChatsService.withHits` adds them with an `outside` tag. They do not count toward "N of M indexed".
- Live check: `pnpm build && scripts/live/live-lock.sh search pnpm live:search [outDir]`.

## Chats started elsewhere (IDX-716)

Each project lists the conversations its CLIs saved for its folder outside IDX (terminal, Orca, Cursor, other apps). Host: `apps/host/src/outside/` (`stores.ts` readers, `outside-service.ts`), RPC `outside.list` / `outside.preview` / `outside.open` / `outside.hide`; renderer `shell/StartedElsewhere.tsx` (dialog, project menu ▸ Chats started elsewhere…), `sidebar/StartedElsewhereRow.tsx` ("N started elsewhere" under This project), ⌘K hits. Words and limits: `OUTSIDE_CHATS` in config.ts. Labs switch `chats.started-elsewhere` (ships Limited by project); not allowed = only Claude Code chats are listed (the old Import from terminal) and nothing is indexed.

| CLI | Read from (verified 31 Oct 2026) | Text | Open in IDX |
|---|---|---|---|
| Claude Code 2.1.295 | Agent SDK `listSessions({dir})` / `getSessionMessages` (`$CLAUDE_CONFIG_DIR` or `~/.claude/projects/<dir>/<id>.jsonl`) | yes | `session.importTerminal` (SDK resume) |
| Gemini CLI 0.65.0 | `~/.gemini/projects.json` slug or `.project_root`, `tmp/<slug>/chats/session-*.json(l)` | yes | `gemini:<id>`, ACP `session/load` |
| Grok 1.0.70 | `~/.grok/sessions/<encodeURIComponent(cwd)>/<id>/summary.json` + `chat_history.jsonl` | yes | `<id>`, ACP `session/load` |
| cursor-agent 2026.10.22 | `~/.cursor/chats/<md5(cwd)>/<id>/meta.json` + `store.db` (`meta` key `0`, name only); `projects/<slug>/agent-transcripts/<id>/<id>.jsonl` | yes when the transcript exists | `<id>`, `--resume` |
| agy 1.4.7 | `~/.gemini/antigravity-cli/conversation_summaries.db` (title, preview, step_count, workspace_uris) | no (protobuf steps): title + preview only | `agy:<id>`, terminal `agy --conversation` |
| Codex | not an IDX CLI (no driver); not read | | |

Rules: read-only (`readFile`, SQLite `readonly` + `fileMustExist`), never at startup (first background pass after `background.firstMs`, then every `everyMs`, one project at a time), lists cached `cacheMs`, parses cached by mtime + size, files over `maxParseBytes` listed but not parsed, `scanLimit` files per CLI. A chat IDX holds (any id form) is never listed. Hidden ids: host settings key `outside.hidden:<projectId>`. No migration. Tests: `apps/host/test/outside-chats.test.ts` on the hand-written fixture `scripts/live/outside-fixture.mjs` (never real transcripts); live: `pnpm live:outside`.


### Whole-Mac Activity (ticket 1526, IDX-1559)

Activity has a "This app | Whole Mac" switch (default Whole Mac, kept in the page's stored filters). `usage.activity` takes `scope: 'app' | 'mac'`; `mac` = the usage ledger plus the saved chats the agents wrote outside the app, counted once. Host: `apps/host/src/usage/mac-index.ts` (the index, tables `mac_files` + `mac_days`, migration v64: ids, folders, counts, tokens, times only, never text or a title), `mac-activity.ts` (the merge), RPC `usage.macStatus` (progress; the first ask starts the index, never host start). It lists chat files with the Past chats listing (`listChatFiles(h, skip)`), re-reads a file only when its mtime or size changed, reads at most `MAC_ACTIVITY.perTick` files per tick, waits out a busy Mac and stops at the next file. An agent that is off or not on this Mac is never listed; Cursor is never read (`MAC_ACTIVITY.neverRead`). Labs `chats.started-elsewhere` must be On (not Limited) or nothing is read and the page says so. A saved chat an app chat holds (provider session id) is marked `held` at query time and left to the ledger. Recorded by the stores themselves only: Claude (prompts, replies, input, cache, output by day and model; sub-agent files fold into their chat) and Gemini (prompts, replies, tokens by model); Codex, Grok, Kimi and OpenCode give counts and times only; Antigravity gives the chat only. No saved store records a price, so cost stays the ledger's. A store with no per-message time puts its prompts on the chat's last day. A new agent store = a reader in `mac-index.ts` that only reads fields its own fixture shows, plus a row in `MAC_ACTIVITY.records`. Tests: `apps/host/test/mac-activity.test.ts`, `activityPage.test.tsx`.

## Where secrets live

Account env values (e.g. `GEMINI_API_KEY` from Settings ▸ Agents and accounts) are never stored as plaintext in `idx.db` (IDX-34).

- **In `idx.db`:** `profiles.env` holds `{ "NAME": { "kind": "secret", "ref": "<uuid>" } }`. The value is AES-256-GCM
  ciphertext in the `secrets` table (the row id is the AAD), plus the masked hint the UI already shows (`••••56`). The hint is kept in clear in the `secrets` table on purpose, so Settings can tell keys apart: it is the last 2 characters of a value of 8 or more characters, and nothing for a shorter one (`maskEnvValue`, `apps/host/src/profiles/profile-service.ts`).
  `secret_meta.check` (a sealed constant) proves a later key is the same key. `secure_delete` is on, so replaced
  values do not linger in freed pages.
- **The data key:** 32 random bytes, generated by the desktop main process and kept only as Electron `safeStorage`
  ciphertext in `<data>/secrets.key` (mode `0600`). On macOS `safeStorage` encrypts with a key stored in your login
  Keychain ("IDX Safe Storage"), so copying the data folder to another Mac or user does not expose the keys.
- **Why the desktop hands the key over:** the host is a plain Node process (`ELECTRON_RUN_AS_NODE`) and cannot call
  `safeStorage`, and it starts and resumes sessions on its own (eager resume, a message to an idle session), so asking
  the desktop to decrypt per spawn would need host→client requests and would fail whenever no window is open. Instead
  main unwraps the key at most once per app run and sends it with `secrets.provide` over the token-protected loopback
  socket. The host keeps it in memory only and never sends it back; decryption happens only at driver spawn.
- **Lazy Keychain access:** main touches `safeStorage` only when the host reports `keyRequested`: a saved key is needed
  (a session starts), a key is being saved, or pre-IDX-34 plaintext waits to be migrated. A data folder with no saved
  keys never touches the Keychain (an ad-hoc or unsigned build may prompt on each access after an update). Every access
  is logged in `logs/main.log` as `keychain access: safeStorage.<method>`. A restarted host gets the cached key.
- **Only main may provide or reset:** main writes a random one-time provider token (new per spawn) as the first line
  of the host's stdin (`IDX_SECRETS_PROVIDER_STDIN=1` says it is coming). It is never in any process env (`ps eww`
  shows launch environments), `host.json` or a log. `secrets.provide`
  and `secrets.reset` must carry it, so a window, which holds the host token, cannot install or wipe the key. Main
  also keeps it in `<data>/secrets.provider` (`0600`) so it can provide to a host it adopts after a crash.
- **Locked host:** until the key arrives the host is `locked`. A session start waits up to 15 s, a save up to 2 min (a
  Keychain prompt may be showing), then fails with a clear error.
- **Fail closed:** if `safeStorage` is unavailable (or on Linux it would use the `basic_text` backend, i.e. a hard-coded
  password), the host refuses to save secrets and Settings shows why. Nothing falls back to plaintext.
- **Lost or foreign key:** if `secrets.key` was deleted, comes from another Mac or user, or the Keychain item is gone,
  the host stays `unavailable` and never adopts a newly made key over the keys it already holds. Settings ▸ Agents and accounts
  shows **Reset saved keys…**: after a confirmation, main calls `secrets.reset` (the host deletes every sealed value,
  the key check and every profile env ref) and deletes `secrets.key`; the next save makes a new key. The old keys
  cannot be recovered without their key, so you enter them again.
- **Gemini Google sign-in is not in this store:** for a `gemini-google` account IDX sets `GEMINI_FORCE_FILE_STORAGE=true`
  (`apps/host/src/accounts/account-env.ts`), so the `gemini` CLI writes its Google token to a file in that account's own
  IDX folder (by default; a custom Gemini home overrides it) instead of the one shared Keychain entry every `gemini` uses. IDX never opens that file. Whether to move it
  to the Keychain is Rahul's open decision (IDX-483); this section describes today's behaviour.
- **Upgrade:** values saved before IDX-34 were plaintext. On the first unlock the host seals them, overwrites the rows
  and truncates the WAL, so the old bytes leave the file. Unverified: pages freed by plaintext rows deleted before `secure_delete` existed may still hold old bytes in `idx.db` (IDX-483 open question). This is the one case that opens the Keychain at launch.
- **Tests / CLI without the desktop:** `IDX_INSECURE_SECRETS=1` makes the host use a raw key in
  `<data>/secrets.insecure.key` (`0600`). Anyone who can read the data folder can read the secrets; the app never sets it.
  A host started without a provider token (and without this flag) can read no secrets and save none.

## Screen lab

`pnpm --filter @idx/renderer lab` opens Storybook on port 6016 (`apps/renderer`: `storybook dev -p 6016 --no-open`). Stories are `apps/renderer/lab/kit.stories.tsx` (one story per kit part) and `apps/renderer/lab/screens.stories.tsx`. `apps/renderer/lab/screen.tsx` builds a fake host with `createFakeHost`. The lab is a development tool. It is not part of the installed app, and it is not the renderer dev server on port 5733. `pnpm --filter @idx/renderer lab:build` writes `storybook-static`. `pnpm --filter @idx/renderer lab:shots` serves that build on port 6017 and exits 1 until `storybook-static/index.json` exists.

## Use anywhere relay

`services/relay` is the Cloudflare Worker (`@idx/relay`). `pnpm --dir services/relay deploy` runs `services/relay/scripts/deploy.mjs`. It refuses a dirty tree, runs the relay tests and `wrangler deploy --dry-run`, and uploads only with `--yes`. Production wants the exact git tag. `--staging` targets `idx-relay-staging` from a clean untagged commit. CI does not deploy it. The host does not import `@idx/link`. Crypto is `packages/link`. The worker forwards opaque frames. Full steps: `services/relay/README.md` and `services/relay/DEPLOY.md`.

## Headless host (IDX-701)

`node apps/host/dist/main.js --headless --data <dir> --bind <addr>` runs the host with no app window (Linux first). Binds
loopback or a Tailscale address only; keys go to the Secret Service (`secret-tool`) or, loudly labelled, an owner-only key
file; a systemd user unit is in `apps/host/deploy/`. CI on main runs `scripts/headless/smoke.mjs` on the owner's Mac runner;
`scripts/headless/docker-smoke.sh [keyring]` is the same proof in a container. Full guide: `docs/headless-host.md`.

## Licence status

IDX is open source under the MIT License (see `LICENSE`; every `package.json` says `"license": "MIT"`, checked by
`apps/desktop/src/main/packaging.test.ts`). Contributions need a DCO sign-off: see `CONTRIBUTING.md`.

## Uninstall

Help ▸ **Uninstall IDX…** opens Settings ▸ Data and privacy, which lists every place IDX writes and offers
**Remove all IDX data…** (quits, then deletes the data folder, Library items and the "IDX Safe Storage" Keychain item;
the app bundle stays). Full list, sources and the by-hand commands: `docs/uninstall.md`.

## Docs

- Processes, packages, data flow, where state lives: `docs/ARCHITECTURE.md`
- Release as the scripts do it: `docs/RUNBOOK.md`
- Live suite selection, slots, load, batch, stale sweep, Linux, failures: `docs/LIVE-SUITES.md`
- Spec (the contract): `docs/superpowers/specs/2026-10-11-idx-spec.md`
- Design language and tokens: `docs/design/design-language.md`, `docs/design/reference-tokens.dtcg.json`
- Plans, deviations, integration checklists: `docs/superpowers/plans/`
- Uninstall and every on-disk location: `docs/uninstall.md`
- Headless host on Linux (flags, secrets, systemd): `docs/headless-host.md`
- Agent rules: `CLAUDE.md`

## A chat never stays Working for ever (IDX-561)

A chat's Working state must always have something behind it. Stop returns any chat to idle (`SessionService.interrupt` + `WORKING_WATCHDOG` in config.ts: no process, or a CLI still Working after the grace, ends it), and `sweepWorking` (host timer `startWorkingWatchdog`) sets a Grok / Gemini / Cursor chat idle when its process is gone, paused or idle while the chat says Working. A driver ends a turn from every end signal its CLI gives, not only the request's answer (Grok: `docs/adapters/grok.md` "A turn that never ends"). A new driver needs the same safety: Stop with no answer must still end the turn.

## The failing line and the retried count (IDX-405)

The "Open full output" chip quotes `firstFailingLine` (`apps/renderer/src/details/outputFacts.ts`): the first line that says why a command failed. A bare `Exit code 1`, an npm / pnpm wrapper line (`npm error code ELIFECYCLE`), a pytest banner or a runner's tally never wins over a real error line; one is quoted only when nothing else is there. The patterns are `DETAILS.failingLineSkip` in `packages/protocol/src/config.ts`. The closed work row counts `N failed` (nobody fixed it) and `N retried` (a failed call that the same call later passed) side by side; wording is `WORK_ROW`. Tests use real-looking output from tsc, pytest, npm and git.

## Dialog severity (ticket 586, standing)

`ui/Dialog.tsx` is the one dialog skeleton; `severity` is `normal` (default), `important` (same look) or `danger`. A confirm that loses something is `danger` (shield, heavy left bar, square corners, Cancel focused first: pass `initialFocusRef` or mark the button `data-dialog-cancel`; a backdrop click still cancels). The look is the `DIALOG_SEVERITY` table and the words are `DANGER_DIALOGS` in config.ts: title = verb + object, body = what is lost, confirm repeats the verb. The same decision uses the same words on every surface (Bypass: composer, Settings and the project Trust dialog all use `BypassConfirm`). A dialog with a `variant="destructive"` button must be `severity="danger"` (`ui/dangerDialogs.test.ts`). A tab that is risky to pick sets `danger` on its `TabItem` (red outline before it is chosen, filled and checked after).

## Mid-run guarantee, wait guard and reply shape (IDX-739 P2)

- **Delivered chip.** A message that waited (queued by the CLI, or held by IDX for Gemini / Cursor) is stored with `delivered = 1` (migration v34, `messages.delivered`) the moment the agent has it: the host sets it in `SessionService.onMessage` (the outbox row proves it waited) and in `markDelivered` after `dispatchHeld`. The renderer shows a quiet "Delivered" chip under the bubble (`data-delivered`; `MID_RUN` in config.ts). Survives a reload.
- **Stop-time ask (Claude only).** `packages/adapter-claude/src/midrun.ts`: `MidRunTracker` + a Stop hook (`options.hooks.Stop`). Rule, no model and no regex on the message: the CLI replayed (read) a queued message, and the main thread wrote no reply text since. At Stop the hook returns `decision: 'block'` with `MID_RUN.reask(quotes)` once per turn (`stop_hook_active` and the per-turn flag stop a second block; `result` resets), and the driver adds one quiet notice row. The hook compares `last_assistant_message` with the last text the driver saw, because the CLI's output is read on the driver's own schedule. Other CLIs: nothing to enforce (the host holds or the CLI queues, and the chip shows delivery).
- **Wait guard (Claude, PreToolUse on Bash).** `wait-guard.ts` `judgeWait`: a foreground `sleep` over `WAIT_GUARD.maxSleepSeconds` (90), a `until|while` poll loop with no cap word (`WAIT_GUARD.capPattern`; waits on a PID with `kill -0`/`wait` and `read` loops are exempt), `pgrep -f` inside a wait loop or whose pattern also sits elsewhere in the command. `run_in_background` is never judged. Deny reason = one line + a capped form (`WAIT_GUARD.suggest`). It runs in every mode, Bypass included. `BuildOptionsInput.waitGuard = false` turns it off.
- **Reply shape.** Working rule `short-answer-first` (default on; the shipped default file `packages/protocol/rules/working-rules.default.md` is regenerated with `UPDATE_RULES_MD=1`). It owns the form of a reply only; question order stays with `answer-every-question` and time/cost lines with `expected-vs-actual`. Display only, never a rewrite: `withoutExpectation` hides the agent's "Expected: ..." line from the reply and the Worked line shows it as a chip (also while the turn runs); `splitLongReply` (renderer `chat/longReply.ts`, `LONG_REPLY`) folds the part of a finished answer over 40 lines after its first block (up to the first heading or the end of the first table). Copy answer and the stored text keep everything.

## Phone app v2 shell (IDX-746 P4/P5)

Behind Settings ▸ Labs ▸ Phone app v2 (`phone.v2`, ships Off; the phone reads it through the read-only `labs.get`, an older Mac or any failure reads Off and the app keeps the single Inbox screen). Words and numbers: `PHONE_V2` (`packages/protocol/src/config-phone-v2.ts`); pure logic in `packages/phone-core/src/v2.ts` (risk word from `Permission.risk`, `swipeApprovable`, the Inbox sections, the Activity feed); screens in `apps/mobile/src` (`tabs.tsx`, `screens/InboxV2.tsx`, `screens/Activity.tsx`). A swipe or the Allow button allows only a plain low or medium risk request, read again from the Mac first; high risk, questions, plans, held (Bypass) requests and a request with no verdict open the chat. Maestro flows by testID: `apps/mobile/scripts/maestro/`.

Projects and Search (P5): the Projects tab and its detail read `project.cards` (the Mac's cached card: branch, changed files, unpushed commits; the guard drops `refresh`) and `session.results`; the host reports no worktrees to a phone yet, so the detail says so. Search: the host's `session.search` searches message TEXT (FTS index of user and assistant messages, never tool output; `search.status` says if the index is off or still building); chat titles and project names are matched on the phone from the lists it holds; hits in chats started elsewhere are dropped (a phone cannot open them). Filters CLI, project, state and date are applied on the phone (`packages/phone-core/src/v2-search.ts`).

## Log signal vs noise, Log health and the chat timeline (ticket 521)

Words and numbers: `HEALTH` in `packages/protocol/src/config.ts`. Labs `diagnostics.health` ("Health panel and chat timeline", ships Off) gates the panel, the notice and the timeline; the de-duplication itself is always on because it only writes fewer lines. No migration, no new file, log locations unchanged.

| Part | How |
|---|---|
| De-duplication (`packages/protocol/src/log-dedupe.ts`) | `hostObservability` wraps the JSON logger. The same message (numbers, ids and paths ignored, the error text included) inside `HEALTH.dedupe.windowMs` is written once and counted; when the window ends (`sweep` every `sweepMs`, or a new line after it) one count line follows: same `msg` plus ` [×N in Ss]`, field `repeats: N`, the error's words without its stack. A crash can lose the count of a window still open. |
| Levels | `Log` has an optional `.debug`; `logDebug(log, msg)` (context.ts) falls back to a plain line for test loggers. Demoted: "N message(s) added outside" and "chat budget". Debug lines are still written (and de-duplicated), never echoed to stderr, never counted as a warning. |
| Notice | A warn or error seen `HEALTH.notice.afterRepeats` times in one window calls `onRepeat` once per `cooldownMs`; `HealthService.notice` checks the Labs switch at that moment and broadcasts `health.notice`; the window in use shows one toast with the plain explanation and a link to Diagnostics. |
| Log health (`health/health-service.ts`, `log-health.ts`) | `health.summary` reads the newest bytes of `host.jsonl`, `main.jsonl` and their rotated files plus the error records, never writes, and returns warn/error groups for the hour or day: count (count lines add their `repeats`), first and last seen, explanation from `HEALTH.explanations` (first match). |
| Timeline (`health/chat-timeline.ts`) | `session.timeline` reads `messages`, `permissions` and `time_spans` for one chat: start, turn, turn finished (the `worked` duration), tool failure (tool name only), approval (tool and outcome) and wait (length, how it ended; under `minWaitMs` left out). Names and times only, never prompt, command, path or output text. Details > Timeline. |
| Tests | `packages/protocol/test/log-dedupe.test.ts`, `log-health.test.ts`, `apps/host/test/health.test.ts` (700 EMFILE warnings become a few lines and the panel still counts them), `apps/renderer/src/settings/LogHealth.test.tsx`. Live: `live:gaps` section 521 (not run in cloud). |

## Lessons ledger (IDX-522, Labs ▸ Lessons, ships Off)

A local, CLI-independent ledger of issues, errors and fixes the person chose to keep. Table `lessons` (migration v41, additive, no foreign keys): title, symptom, fix, project, CLI, status (`active` / `disputed` / `superseded` / `false`), evidence (JSON list of message / file / link / commit / note), the chat it came from, `by_id` (the newer lesson that disputes or replaces it), dates. **Rows are never deleted**: there is no delete method; a wrong lesson is marked `false`, an outdated one `superseded`. Adding a lesson with `contradicts: [ids]` marks each of those that is `active` as `disputed` (pointing at the new one) in the same transaction; settled ones are left alone. Host `apps/host/src/lessons/lessons-service.ts`; RPC `lesson.search` (BM25 ranking, below; filters project / CLI / status), `lesson.add` (with `contradicts` or `supersedes`), `lesson.update` (text, tags, evidence), `lesson.setStatus`, `lesson.check`, `lesson.context`; event `lessons.changed`. Every call checks Labs `lessons.ledger` at the moment it acts (Off = a Conflict with `LESSONS.copy.off`, data kept). **On demand only**: nothing is injected into a chat, no model is called, no search runs until the person opens ⌘K ▸ Lessons… or an agent calls `lesson.search`. There is no agent-facing IDX tool/MCP server today (`idx-mcp.json` only shares the user's own MCP servers), so the host RPC is the surface; exposing it to agents is a later ticket. Renderer: `lessons/Lessons.tsx` (list and save dialogs), "Save as lesson" under an answer (`AnswerActions`). Words and limits: `LESSONS` in config.ts. **Ranking, contradictions, evidence, context (IDX-522 remainder).** All rules, no model, nothing leaves the Mac; the pure code is `packages/protocol/src/lessons-rank.ts` (`@idx/protocol/lessons-rank`), every number and word list is in `LESSONS` (`rank`, `contradiction`, `picker`, `context`, `tags`). *Search*: BM25 over title (weight 3), text (1) and tags (2), a word that begins another counts at half weight, a bounded recency boost that halves every 90 days, a status factor (disputed / superseded / false rank lower); no words = active first, newest first; words with nothing usable = nothing. A word is lower-cased and lightly stemmed (`stem`); stop words are dropped. *Contradiction check*: when "Save as lesson" is pressed the window calls `lesson.check` (read-only); lessons of the same project (or tied to none), active or disputed, count as the same subject when their title + symptom + tag words overlap (`minSharedSubject`, `minSubjectOverlap`, opposite and negation words are left out of the subject) and as opposite when their titles/fixes use a pair from `LESSONS.contradiction.opposites` or one fix has an odd number of negations and the other an even one while sharing fix words. Hits show side by side (`lessons/ConflictCompare.tsx`): Keep both (default) or Replace it with the new one (`lesson.add` with `supersedes`: the earlier lesson is kept, status superseded, `by_id` = the new one). If the check cannot run the lesson is still saved. *Tags*: migration v47 adds a JSON `tags` column. *Evidence picker*: `lessons/EvidencePicker.tsx` lists, from the messages the window already holds for the chat in front (`lessons/evidenceSources.ts`), its messages, the files its tools touched (`file_path` / `notebook_path` / `path`) and its commands (Bash-like tools and `!` shell runs) with a quote of the output; an attached item is a `LessonEvidence` with `sessionId`, `messageId` and `at`, and "Open in the chat" calls `revealMessage`. The output text itself is not copied into the ledger. *Copy as context*: `lesson.context` ranks the ACTIVE lessons of the project (and those tied to none) for the typed words, else the last thing said in the chat, and the Lessons list puts `formatLessonsContext` text in the message box (`mentionInComposer`); nothing is sent and nothing is ever added to a prompt by itself. Not built on purpose: a "lessons for this project" strip in New chat hints (it would inject lessons by default). Not built yet: phone access. Tests: `packages/protocol/test/lessons-rank.test.ts`, `apps/host/test/lessons.test.ts`, `apps/renderer/src/lessons/`; live `live:lessons` section 5 (not run on Linux).

## Report kit (IDX-508)

One template for HTML reports (research, usage reviews, release readiness). A builder turns a JSON spec into ONE self-contained `.html` file. No app UI is touched and nothing runs at app start; it is a script.

```bash
node scripts/report-kit/build.mjs scripts/report-kit/examples/weekly-usage.json /tmp/weekly-usage.html
```

Two examples live in `scripts/report-kit/examples/` (made-up numbers; copy one as the start of a real report). Files: `build.mjs` (spec check, markup, CLI), `report.css`, `report.js` (inlined into the output), `validate.mjs` (HTML validity and external-reference checks). Same spec gives the same bytes: no clock is read, so put the date in `generated` / `footer`.

**What every report has.** A sticky bar with one link per section (the current one is marked) and a Light / Balanced / Dark switcher (Balanced is the default; the choice is kept in the page's own `localStorage`, nothing else is stored). First section "Summary": the TL;DR list, then KPI tiles. Then your sections. Tables sort by clicking a column button (real `<button>`s, `aria-sort`, numbers sort by value). Charts are inline SVG (`bar`, `line`), each with a title, a text description and a "Chart data" table for screen readers. Phone width works down to 360 px (tables scroll sideways inside their own box, charts scale). Smooth scrolling and colour transitions apply only under `prefers-reduced-motion: no-preference`; nothing animates otherwise.

**Spec shape.**

| Field | Meaning |
|---|---|
| `title`, `subtitle?`, `lang?`, `footer?` / `generated?` | Page text. |
| `tldr` | 1 or more short sentences. |
| `kpis` | 1 to `REPORT_KIT.limits.kpis` (8): `label`, `value` (string), optional `trend` (`up` / `down` / `flat`, shown as words and a shape, never colour alone), `note`, `good` (`true` / `false` colours the note). |
| `sections[]` | `title`, optional `id`, `blocks[]`. |
| block `text` | `body`; a blank line starts a new paragraph. |
| block `list` / `callout` | `items[]` / `body` and optional `title`. |
| block `table` | `title`, `columns[]` (`key`, `label`, `type: "number"` for numeric), `rows[]` (objects; `null` or missing = empty cell, sorted first), **`source`** and **`confidence`** (`high`, `medium`, `low`). |
| block `chart` | `title`, **`source`**, **`confidence`**, and either `kind: "bar"` with `points[]` (`label`, `value` of 0 or more) and optional `unit`, or `kind: "line"` with `labels[]` and up to 3 `series[]` (`name`, one number per label; series differ by line style as well as colour). |

**Rules (standing).** Every table and chart names its source and says how sure it is: the builder refuses a spec without them. A number nobody measured is left out or written "Not reported", never 0. Spec text is escaped; a URL anywhere in a spec is refused (name the source in words), so the file never links, loads or fetches anything: no `<link>`, `<img>`, `@import`, `src=` or `http(s)://`. `buildChecked` runs `validateHtml` (skeleton, balanced tags, unique ids, in-page links resolve) and `externalReferences` on the output and throws on any finding. Colours are the report's own CSS variables per theme (the file cannot read `packages/tokens`); the three themes are the only place a colour is written. Words of the page itself (Summary, TL;DR, Source, confidence…) are the `REPORT_KIT` table at the top of `build.mjs`. A new block type = one `case` in `block()`, a check in `validateSpec`, a CSS rule, and a test.

**Tests.** `packages/protocol/test/report-kit.test.ts` builds every example in `examples/` and checks: valid HTML, no external URL or load, TL;DR and tiles before the first section, nav link per section, Balanced default, tags on every table and chart, sortable buttons, phone and reduced-motion rules, deterministic output, escaping, and that bad specs and broken HTML are caught. A new example is picked up by the test automatically. Not checked here: how the page looks. Open the example in a browser at 360 and 1280 px in each theme before changing the CSS.

**Delivery gate, catalogue, Confluence helper (IDX-508, same folder).** `gate.mjs` (`staticChecks` for the Sources / Unknowns sections and `node --check` of every inline script; `runGate` draws the report inside an iframe of the exact width in a headless Chrome and reads a result the page writes into itself with `--dump-dom`, so there is no dependency; the 390 view is an iframe because headless Chrome has a 500 px minimum window width; the page waits for load, fonts and two animation frames before it writes numbers, and writes `ready: false` when the frame has not settled (the gate launches Chrome once more only in that case, never to turn a real failure into a pass); every launch gets a fresh `--user-data-dir`; `judge` turns the measurements into PASS / FAIL rows: sideways overflow, clipped text, an empty first screen, an empty `main`, and console errors captured by a hook inserted before the report's own scripts; the command prints those rows and one `VERDICT` line, and writes a screenshot per size). `catalogue.mjs` (`scanFolder`, `renderIndex`, `checkpoint`: a time of a checkpoint is its file name, else the report's `generatedAt` meta, else the file time and the page says so). Reports may carry `generatedAt` (ISO) and `changed` (one line) in the spec; the builder writes them as `<meta name="report-time">` / `report-changed`. `publish-confluence.mjs` is never called by the app, a script or a test (a test fails if any file names it); dry run by default, token only in the Authorization header and scrubbed from errors. The numbers are `REPORT_TOOLS` in config.ts and each script holds a mirror that `packages/protocol/test/report-tools.test.ts` keeps equal; the same test runs the gate in Chrome when Chrome is installed (skipped otherwise). Words: docs/report-kit.md, docs/skills/report-kit/SKILL.md. Not run here: a real Confluence write (needs a token and a page).

## Several projects in one window (IDX-519)

Several projects in one window is always on (`windows.project-tiles` is a finished Labs id, so Settings has no switch). Up to `TILE_LIMITS.max` (6) open projects lay out as tiles. Pure model: `packages/protocol/src/tiles.ts` (reconcile, add / remove / move, density, focus, `planGrid`, `displaySlot`, `paintsStream`). Numbers: `TILE_LIMITS` in `config.ts`. Words: `TILES` in `config-tiles.ts`. Renderer: `store/tiles.ts` (arrangement per display id and size, density per project, local storage, no DB migration) and `shell/TilesView.tsx`. The top-bar button shows with two or more projects. Glance is a name, a status dot and one line (no stream). Compact is the last `compactLines` lines, read only, still live. Full paints the chat only while that tile is focused; other tiles drop streaming deltas (`store/tileStream.ts`) and load the latest page the moment they are focused. Reorder by dragging a header or Option+Left / Right. Nothing opens, closes or moves a project or chat. Check: `scripts/live/live-lock.sh tiles pnpm live:tiles` (hidden windows only).

## Where things open in the right panel (IDX-523, IDX-526)

One table, `OPEN_PLACE` in `packages/protocol/src/config.ts`, says which right-panel tab each kind of thing opens in: a file, plan, to-do and tool output in Details, a web page in Browser, a diff in Diff. `openPlace(kind, pins)` (`apps/renderer/src/files/openPlace.ts`) is the only reader; `openFile` / `openInApp` call it. The person may pin a kind to another tab only where `allowed` lists one (today: files, to Files; Settings > Chats > Links and files > Files open in; `prefs.openPins`). A stored pin the table does not allow reads as no pin. The one stated exception: with no chat to hold it, a project file shows in the Files tab.

There is one file viewer, `details/FileView.tsx`. Details shows it for a chat's file (with that chat's edits as a Changes tab), the Files tab and a popped-out file window show it with no timeline. `details/fileKinds.ts` holds the kind and highlight-language tables. Do not add a second preview component. Check: `scripts/live/live-lock.sh rightpanel pnpm live:rightpanel` (written without a Mac; run it on the Mac).

## Sidebar foot, search palette, limit bars, focus and request cards (27 Nov 2026)

- **Sidebar rows and foot (IDX-1537).** The top rows are exactly New chat, Search and Projects. The foot is five icons in this order: Inbox (⌘⇧I, the Needs you count as a badge; red with the alert mark when every item failed), Activity (⌘⇧Y, the amber limit dot), Memory, Settings, phone. Same kit button, size and hover as the others; each tooltip comes from config words with its key. One entry per destination: there are no Inbox or Activity rows. The foot icons are ordinary Tab stops after the chat list; the arrow keys walk the nav rows.
- **Search palette, ⌘K (IDX-1538).** An empty box is a short start: Needs you, Recent chats (6), Projects (4, open tabs first), top Commands (6), each with "Show N more" (it opens that kind's filter). Filters under the box: All, Chats, Projects, Commands, plus Started elsewhere only while its Labs switch is on; Tab and Shift+Tab move through them (⌘1-9 stay project tabs). One Chats group with state, title, project, CLI mark (the default CLI unmarked) and age; the second line appears only for a message-text match (the snippet with the match marked); hits in a chat are that chat's row, "N matches" past one. No match is `ACTION_COPY.noMatch`; the footer counts by kind. Closing clears the box and the filter. Live: `live:search`, `live:consistency`, `live:climark`.
- **One rule for every limit bar (IDX-1534, IDX-1510, IDX-1512).** `limitBar()` in `packages/protocol/src/limit-view.ts`, numbers and words in `config-limits.ts`, drawn by `LimitMeter` / `LimitRow` (`apps/renderer/src/ui/Meter.tsx`) and a `LimitBar.tsx` kit file in `apps/phone` and `apps/mobile`. IDX-1549: the fill is what is USED, left to right, like the context meter; the words beside a bar give both ("20% used · 80% left", `LIMIT_VIEW.copy.figure`; `LimitBar.short` = "80% left" for a chip or a sentence). States: OK (more than 20% left), Low (20% left or less, or the agent's own warning; amber, "Running low"), nothing left (a full reading, no refusal; full red bar, "100% used · 0% left"), Reached (only on the agent's real refusal; full red bar, "Limit reached"), Not reported (no bar). IDX-1548: Details lists every window of the chat's own account open; other accounts keep "N more limits" folded. A bar on every window; exactly one state word per row; the even-pace tick only on Activity. There is no "Near" tag and no "Weekly limit ·" label. Window names come from `limitWindowName` / `limitWindowIdentity` on every surface (`windowInfo` in `accounts/meta.ts` reads it). Guards: `usage/limitSites.test.ts` and `phone-core/test/limitSiteRules.ts` fail on a surface that draws its own limit bar, picks its own limit colour, reads `usageLimitLabel` for words or spells a window name.
- **Context meter (IDX-1534, IDX-1541).** The bar fills with what is used; ink below 80%, amber from 80% ("Close to full"), red from 95% ("Almost full"); it never uses the plan-limit words (`contextLevel`, tones in `ui/Meter.tsx`). The by-kind hues (`CONTEXT_HUES` in `packages/tokens`) stay out of the amber and red band; `tokens.test.ts` guards it.
- **When a refusal ends (IDX-1541).** `chatReach` (`apps/renderer/src/accounts/limit.ts`) is the one answer for a chat: a refusal ends when its reset time has passed, when a newer reading of the window shows room, or when the chat got a later real reply. A refusal is one short sentence: text over `LIMIT_SENTENCE.maxChars` (600) is never read as one (`detectLimitMessage` in the host, `isLimitText` in the window). A sub-agent's text is not the chat answering. A full reading with no reset time, read long ago, counts as not read.
- **Focus ring for the keyboard only (IDX-1542, IDX-1546).** The page mark `data-focus-kbd` (`ui/focus.ts`) is on `<html>` after Tab or a list key and off after a pointer press. Sidebar rows, request cards and thread fold rows draw the ring only while it is on; a click or a scripted focus shows only the quiet fill. The chat or row in front uses the kit's one selected fill, never an outline or inset ring.
- **Question, plan and approval card (IDX-1543).** Header, a scrolling middle and a footer with Skip and Submit that is always visible. The card's cap is the larger of `APPROVAL_CARD.maxShare` (0.55 of the thread) and `minPx`; when it appears the thread scrolls so the end of the agent's text sits above it. An option's `preview` is shown in a read-only box for the option you point at or focus. Words and numbers: `config-approval-card.ts`.
- **Decision record row (IDX-1546).** Every question, plan, form and approval leaves one stored row (`SessionService.noteDecision`, called from `onPermissionResolved`) with what was asked, every option, what was answered or skipped, and who and when in plain words; the window draws it with `chat/DecisionRow.tsx` (words `DECISION_RECORD`). `detectDetached` (`packages/protocol/src/jobs.ts`) ignores a background piece the same call kills (`du … & sleep 20; kill %1` is not a job).
- **Code Mode (IDX-1540).** Labs `claude.code-mode`, ships Off. With it On a new Claude terminal start sets `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1`; a chat or tab that began in Code Mode keeps it on every resume, also after the switch goes Off. Claude terminal chats only: chat view cannot use it today (the Agent SDK settings-env route did not add the REPL tool on Claude Code 2.1.332). Claude Code asks its own question; the app never answers it.
- **A New chat draft keeps Details (IDX-1544).** A draft's panes are kept per project; `PanesFollowChat` (`panel/RightPanel.tsx`) skips a draft-to-draft change, so changing the project on a draft never opens, closes or flickers Details. A switch between real chats works as before.

## Anonymous usage counts (ticket 1583)

`apps/host/src/signals/signals-service.ts` keeps day counters (chats started and replies finished per agent, feature opens, error kinds, minutes in front from the presence samples) in memory and in `<data>/signals.json` (random install id, at most 7 days). Once a day `tick()` posts each finished day, oldest first, through the injected sender (`signals-send.ts` is the only real network call) to `SIGNALS.endpoint`; a failed day stays until it is 7 days old. The document is built only by `buildSignalsDoc` into the strict `SIGNALS_DOC` (`packages/protocol/src/signals.ts`); every id is an enum in `config-signals.ts`. `TELEMETRY.md` is the public list of fields and `packages/protocol/test/signals.test.ts` fails when it and the schema disagree. Gate: `enabled()` (host setting `usageSignals`, Labs `app.signals`, `DO_NOT_TRACK`, `IDX_SIGNALS`, fake driver, non-macOS, unpackaged unless `IDX_SIGNALS=1`) is checked at count time, at send time and again when a send returns. A shipped build is told its channel by desktop main (`IDX_SIGNALS_CHANNEL`, `shippedHostEnv`). Producers: `SessionStore.onCreated` (chats), the host's own `session.event` broadcasts (replies, start failures), `usage.event` and `signals.feature` (features), `release.event` (update failures), `time.presence` (minutes), host start (a hard restart). A new field or id needs the owner's yes and a `TELEMETRY.md` row. Tests: `packages/protocol/test/signals.test.ts`, `apps/host/test/signals-service.test.ts`, `apps/host/test/signals-host.test.ts`, `apps/renderer/src/shell/SignalsNotice.test.tsx`, `apps/renderer/src/settings/pagesAData.test.tsx`.
