# IDX

A macOS desktop app that hosts every AI coding session (Claude Code first) per project, chat-first,
and survives restarts. Successor to Yantra. The display name is the `PRODUCT_NAME` constant in
`packages/protocol/src/config.ts`; the codename `idx` is fixed (`@idx/*`, `dev.emberyard.idx`).

## Repo layout

pnpm workspace (`apps/*`, `packages/*`, `packages/salvage/*`). Not every package exists on `main` yet.

| Path | What it is |
|---|---|
| `apps/host` | Long-lived Node daemon: projects, sessions, windows, attention, SQLite; JSON-RPC over a local WebSocket. |
| `apps/desktop` | Electron main + preload: supervises the host, windows/restore, browser views, menus, updater, packaging. |
| `apps/renderer` | React UI loaded by every window (subsystem D; not merged yet). |
| `packages/protocol` | zod schemas, RPC methods/events, RPC client/server, and all config constants (`config.ts`). |
| `packages/adapter-claude` | Claude Code driver via the Agent SDK, using the installed `claude` CLI. |
| `packages/adapter-gemini` | Gemini driver, PTY-backed (subsystem E; not merged yet). |
| `packages/tokens` | Design tokens (currently a stub exporting `windowBackground`; D replaces it). |
| `packages/salvage/pty` | PTY manager ported from Yantra (subsystem E; not merged yet). |

## Prerequisites

- macOS on Apple Silicon.
- Node 22 (`.nvmrc`). With nvm: `export PATH="$HOME/.nvm/versions/node/v22.22.2/bin:$PATH"`.
- pnpm 12. The exact version is in the root `package.json` `packageManager` field (`corepack enable` picks it up).
- Claude Code CLI at `~/.local/bin/claude`, already logged in (`claude` once in a terminal).
- Optional: `agy` (Antigravity) or `gemini` CLI for the Gemini profile.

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

The desktop starts the host itself (`@idx/host/dist/main.js` under Electron-as-Node), so build it first:
`pnpm build`, or at least `pnpm --filter @idx/protocol --filter @idx/host build`.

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

## Release

1. Bump `apps/desktop/package.json` `version`.
2. Push a tag `v<that version>`.
3. `.github/workflows/release.yml` runs on the self-hosted macOS ARM64 runner: gate, then
   `package:release --publish always`. That signs, notarizes and publishes to the public `emberyard/idx-releases`
   repo, which installed apps poll through electron-updater.

Secrets on the repo, by name: `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `CSC_LINK`, `CSC_KEY_PASSWORD`,
`GH_PAT` (write access to `emberyard/idx-releases`).

Updater rule (from Yantra): `autoInstallOnAppQuit = false`, and install only via `quitAndInstall(true, true)`.

## The gate

```sh
pnpm typecheck && pnpm test && pnpm build
```

Run it before every commit. CI (`.github/workflows/ci.yml`) runs the same on ubuntu-latest for pushes to
`main` and for pull requests.

## Live tests

Tests that talk to real services are skipped unless `IDX_LIVE=1`. Run them per package, for example:

```sh
IDX_LIVE=1 pnpm --filter @idx/adapter-claude exec vitest run test/live.smoke.test.ts
```

`IDX_LIVE=1 pnpm test` at the root runs every live test. That includes sending a real prompt to Claude with
your logged-in account, which spends tokens.

## Profiles, storage, lockfile

- Profiles are env maps applied to a session's provider process. `personal` = Claude with no extra env (seeded).
  A Gemini profile uses `agy` / `gemini`.
- SQLite database: `<data>/idx.db` (projects, sessions, windows, profiles, message cache). Claude transcripts
  stay in `~/.claude/projects`.
- `<data>/host.json` is the host lockfile, mode `0600`: `{ pid, port, token, version, protocol, startedAt }`.
  Clients connect to `ws://127.0.0.1:<port>/?token=<token>`. Never log the token.
- The desktop restarts a host that exits or misses three pings in a row (5 s interval, 3 s timeout).

## Docs

- Spec (the contract): `docs/superpowers/specs/2026-10-11-idx-spec.md`
- Design language and tokens: `docs/design/design-language.md`, `docs/design/reference-tokens.dtcg.json`
- Plans, deviations, integration checklists: `docs/superpowers/plans/`
- Agent rules: `CLAUDE.md`
