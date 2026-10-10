# Subsystem E — deviations from the plan (builder log, 2026-10-11)

Plan: `2026-10-11-E-terminal-files-gemini.md`. Coordinator reconciliation rules (binding) were applied on top of it.

## Contract / ownership
1. **SessionDriver:** no plan-local `SessionDriver`/`DriverStatus`/`DriverEvent`. `GeminiDriver` implements
   `@idx/protocol/driver`'s `SessionDriver` directly (EventEmitter<DriverEvents>, start/resume/send/interrupt/
   answerPermission/setModel/setMode/stop). Status uses the contract's `SessionStatus`; attention is mapped
   needs_you→`permission`, done→`done`, error→`error`. Plan Task 20's bridge file `apps/host/src/drivers/gemini.ts`
   was dropped; the host gets `createGeminiDriverFactory()` (`apps/host/src/terminal/gemini-driver-factory.ts`).
2. **Gemini driver specifics:** constructor is `(sessionId, deps)` to match `DriverFactory`. The PTY id is
   deterministic, `GEMINI.terminalIdPrefix + sessionId` (`gemini-<sessionId>`), so any window attaches a
   `TerminalView` to it (the contract has no `terminal` event). `projectIdFor(sessionId)` is an optional dep because
   the factory only receives a session id. `send()` emits a user `message`; `resume({fork:true})` emits `failure`
   and throws (neither CLI forks). `answerPermission` is a no-op (prompts are answered in the terminal; the driver
   never emits `permission`). `setModel` applies on the next launch; `StartOptions.mode` maps to
   `--approval-mode plan|auto_edit` (gemini) or `--mode plan|accept-edits` (agy); a user-picked model is passed as
   `--model`; nothing is defaulted (no model IDs).
3. **TerminalService.openHandle/open take `{ env }`** so a driver can pass `StartOptions.profileEnv` directly instead of
   a profileId lookup (host-internal, not on the wire).
4. **Protocol:** constants live in new `packages/protocol/src/config-e.ts` (fold into `config.ts` at merge) and
   schemas in `src/subsystem-e.ts`; two `export *` lines appended to `src/index.ts`; package exports `./subsystem-e`
   and `./config-e` added. Renames to avoid `export *` collisions: `FileChange` → **`FsChange`** (driver.ts already
   exports `FileChange`), `OkSchema` → **`SubsystemEOkSchema`**. `ProfileSchema`/`Profile`/`ProfilesFileSchema` keep
   their names: **if builder A also defines `ProfileSchema`, delete ours at merge and make sure A's has optional
   `model`.** Protocol test lives in `packages/protocol/test/` (build tsconfig only includes `src`). Added
   `GEMINI.terminalIdPrefix`.
5. **Host layout:** code confined to `apps/host/src/{terminal,files,profiles}/**` plus `apps/host/src/subsystem-e.ts`
   exporting `registerSubsystemE(ctx)` (plan's `createSubsystemE` in `rpc/`). It returns
   `{ terminals, files, watcher, profiles, drivers: { gemini }, dispose }`; A merges `drivers` into its
   `DriverRegistry`. No `main.ts` edits. `ProfileService` → **`ProfileStore`** in `profiles/profile-store.ts`.
   `apps/host/package.json` was created minimal (name `@idx/host`, export `./subsystem-e`); merge reconciles with A's.
6. **Renderer:** confined to `apps/renderer/src/terminal/**`. `apps/renderer/package.json` created minimal (React 19.3,
   Vite 8.3.4, Vitest 5 + jsdom 30, Testing Library 16.3.3/dom 10.4.2, xterm 6.0.0, addon-webgl 0.19.0,
   addon-fit 0.11.0). Its `build` script is `tsc` (no Vite app entry exists here; D owns that). RTL cleanup is wired
   via `src/terminal/test-setup.ts` in `vitest.config.ts` (vitest globals are off). `lucide-react` pinned to
   **1.54.0**: 1.55.0 is <24h old and fails pnpm 12's default minimumReleaseAge check.
7. **Tokens (rule e):** component classes use only `var(--…)` values. Variables assumed (packages/tokens does not exist
   in this worktree): `--code-background --foreground --muted-foreground --border --accent --control-radius
   --control-height --control-padding-x --space-2 --text-xs --text-sm --icon-size --disabled-opacity`, and for the
   xterm theme `--code-foreground --terminal-selection --error --success --warning --info --font-mono --text-code`.
   Align names with D/tokens at merge.

## Package naming
8. PTY package is **`@idx/salvage-pty`** (dir `packages/salvage/pty`, testing export `@idx/salvage-pty/testing`) per the
   coordinator's rename table (plan text updated). Packages follow the protocol package's export pattern
   (`@idx/source` → src, `types` → dist).

## Behaviour fixes vs plan
9. **Fix A (coordinator):** quick-death retry only on a non-zero exit; test "a quick clean exit (code 0) is not retried".
10. **Fix B (coordinator):** renderer-loader context-loss test reuses one loader instance.
11. **Claude capture:** kept polling; TODO comment notes Claude Code's `--session-id <uuid>` pre-assign option.
12. **files.watch flake (root-caused):** the watcher test failed 2/~20 full runs. Stress runs showed bare chokidar 5
    under vitest also drops a write made right after `'ready'` (~1/120) on macOS, so it is platform watcher
    startup latency, not FilesWatcher. The test now keeps creating fresh files until one is reported; the class doc
    says callers must load the tree with `files.tree` after watching.
13. **Gemini images:** `send({ imagePaths })` appends `@path` references for the gemini CLI only (spaces
    backslash-escaped, unverified); agy gets text only.
14. **Live test** also runs `agy --version` through the PTY exec path (agy was installed per rule f).

## Not done / for merge
- `apps/host/src/main.ts` wiring (A's `startHost({ register })` calls `registerSubsystemE`; pass `pauseChatForHandoff`
  from A's session registry and `projectIdFor` from A's session store).
- Manual Claude-terminal check (Task 24 step 3) and agy TUI status strings need a signed-in, prompted session.
- Packages that do not exist in this worktree (desktop, tokens, adapter-claude) are not built here.

---

## Reconciliation with main (builder A merged at 8d68df6), 2026-10-11 — SUPERSEDES items 3–7 above

Verifier result on the first build: gate-clean, Gemini claims confirmed, **refuted** on the multi-window resize
invariant, and not mergeable with main. All fixed in merge commit `dec6cb2`:

1. **One wire protocol.** E's shapes moved into A's `packages/protocol/src/schemas/{methods,events,entities}.ts`;
   `subsystem-e.ts` and `config-e.ts` are deleted and their constants (`TERMINAL`, `CLAUDE_SESSION_POLL`, `FILES`,
   `GEMINI`) live in `config.ts`. A's `Ok`, `Profile` and `FileEntry` are reused (`Profile.model?` and
   `FileEntry.mtimeMs?` added). Exit stays A's separate `terminal.exit` (with optional `signal`), not inside
   `terminal.data`; `terminal.data` is `{ terminalId, offset, data }` (offset required). The handler params are
   parsed by A's RPC server, so E no longer parses by hand. Test: `packages/protocol/test/subsystem-e-wire.test.ts`
   (adapted from the verifier's scratch test) round-trips every E method and event.
2. **One profile store.** `profile-store.ts` (profiles.json) deleted. A's SQLite `profiles` gets migration v2:
   `model TEXT` column + seeded `gemini` (provider gemini, env `{}`). Seeds are exactly `personal` and `gemini`
   (no bedrock). `profile.list` is registered once, by A's router, and now returns `listPublic()` (secret-looking env
   values shown as `••••`). The Gemini driver gets its env through `StartOptions.profileEnv` (A's SessionService reads
   the store) and its default model alias through `profileModelFor(sessionId)` in the subsystem-E context.
3. **Multi-window PTY size.** Host `TerminalService.resize` broadcasts `terminal.resized { terminalId, cols, rows }` on
   every resize. Each window's registry keeps `hostSize` (open result + every `terminal.resized`, applied even before
   the open resolves) instead of a per-window `lastSent`, and `#syncPtySize` resizes whenever the xterm size differs
   from the host-known size. The verifier's two-window scenario is a test (fails on the old code); the source guard
   now fails if `#syncPtySize` has any skip other than `!e.ready` / "equals host-known size", if `lastSent` returns,
   or if a view calls fit/resize directly.
4. **Watcher errors.** `FilesWatcher` attaches `w.on('error')`, logs via the host log and broadcasts
   `files.changed { root, changes: [], error }`. Verified with the verifier's `watch-eacces.mjs` (event emitted,
   `no crash`) and two tests that fail without the listener.
5. **Wiring.** `registerSubsystemE(ctx: SubsystemEContext): SubsystemE` keeps its signature; ctx is now
   `{ server (A's RpcServer), pauseChatForHandoff, profileEnv, profileModelFor, projectIdFor, log, spawn?, exec? }`
   built by `subsystemEContextFrom(host)`. `startHost` calls it unconditionally (so `main.ts` with no env flags serves
   terminal.*/files.* and runs Gemini sessions), merges `drivers.gemini` into the mutable registry SessionService
   holds (an explicitly passed driver wins), exposes it as `context.subsystemE`, and disposes it on close.
   `StartHostOptions.subsystemE` lets tests inject a fake PTY spawner. New public
   `SessionService.pauseForHandoff(id)` pauses a live `ClaudeSessionDriver` (or uses the stored provider id when no
   driver is live) and returns `{ providerSessionId, cwd, profileId }`. `claude-config.ts` untouched.
6. **Fork wording.** Gemini resume with `fork` now says neither CLI has a fork launch flag and points at agy's
   in-app `/fork`.
7. Host tests: E's host tests stay in `src/**`, A's in `test/**`; vitest includes both and the build tsconfig
   excludes `src/**/*.test.ts`. A's e2e "other subsystems register handlers" test now overrides `files.reveal`
   (its old `terminal.open` stub no longer matches the real schema). Renderer imports only browser-safe protocol
   subpaths (`@idx/protocol/config`, `/schemas`, `/rpc`) and uses A's `RpcClient` (`call`/`on`).

### Methods and events E registers / emits
- Methods (registered by `registerSubsystemE`): `terminal.open`, `terminal.write`, `terminal.resize`,
  `terminal.close`, `files.tree`, `files.read`, `files.watch`, `files.reveal`. (`profile.list` is A's.)
- Events (broadcast): `terminal.data`, `terminal.exit`, `terminal.resized`, `terminal.claudeSession`,
  `files.changed`.

---

## Verifier round 2 on 7c6afd0 (fixed in fc477dd; main with builder C merged in bcd987e)

Confirmed by the verifier: protocol, profile store, multi-window resize, wiring and real PTY. Fixed what was refuted:

1. **Host crash on files.watch.** A missing, relative or unreadable root made chokidar watch the parent, and the
   `ignore` library threw `RangeError ... got ".."` inside chokidar's callback, which killed the host. Now:
   `FilesWatcher.set` checks the root first (absolute, exists, is a directory, readable) and throws `WatchRootError`,
   which reaches the client as InvalidParams. `isIgnored` treats `..`, `../x` and absolute paths as ignored instead of
   throwing. `main.ts` installs last-resort `unhandledRejection`/`uncaughtException` loggers
   (`src/last-resort.ts`), so the host keeps running if a subsystem bug escapes. These handlers live only in the
   process entry, never in `startHost` or in tests. The verifier's `watch-crash.mjs` now returns an error in all three
   modes and the host still answers `host.ping`.
2. **Path jail.** `ProjectRootGuard` (`apps/host/src/files/project-roots.ts`): a `root` for `files.tree`, `files.read`
   or `files.watch` must name a registered project's path (lexically or by realpath). `files.reveal` and every read or
   tree directory must realpath inside a project, so symlinks escaping it are refused. Expected failures come back as
   InvalidParams. The wire shape is unchanged (still `root`); the project list comes from A's `ProjectService.list()`,
   so archived projects are excluded.
3. **profile.list masking.** Every env value is masked: values of 8+ chars show `••••` plus their last 2 chars, shorter
   ones only `••••`. There is no name heuristic. Tested with DB_PASS, DATABASE_URL, GITHUB_PAT, HTTP_PROXY_AUTH and
   GOOGLE_APPLICATION_CREDENTIALS_JSON.
4. **Guard gap.** New `apps/renderer/src/terminal/transport-registry.wire.test.ts` drives the real
   `createRpcClient` and `createRpcTransport` against a scripted socket: a `terminal.resized` broadcast followed by a
   focus refit must send `terminal.resize`. It fails when the transport drops the event (checked).
5. **Close, caps, temp dirs.** `terminal.close` broadcasts `terminal.exit { exitCode: null, closed: true }`; other
   windows' registries drop the terminal. Size caps raised to 2000 cols / 1000 rows. E's test files remove every temp
   dir they create (in `afterAll`, because some files share dirs across tests). 1870 leftover E dirs (idx-agy*,
   idx-env, idx-h, idx-prof, idx-sessions, idx-watch*, idx-ws, …) were deleted; idx-lock, idx-spawn, idx-live and
   idx-gate belong to other builders and were left alone.
6. **Merge of main at ebb5c59 (builder C).** Only `pnpm-workspace.yaml` and `pnpm-lock.yaml` conflicted. The workspace
   file keeps both sides' build-script allowances (`node-pty: true` plus C's `electron-winstaller: false` and its
   peer rule), and the lockfile was regenerated with `pnpm install`.

Live runs are now per package only (`IDX_LIVE=1 pnpm --filter @idx/host test`): at the root, IDX_LIVE also runs B's
Claude smoke test, which sends a prompt.

## Verifier round 3: FIFO hang

On Node 22/macOS, `fs.watch` on a FIFO that has no writer never returns, so `files.watch` on a project containing a
FIFO blocked the host's main thread forever. Fixes:
- **Watcher.** The chokidar `ignored(path, stats)` callback skips any entry that is neither a regular file nor a
  directory (FIFO, socket, char or block device, including symlinks to them). This covers both the initial scan and
  entries added later. When chokidar gives no stats, the watcher calls `statSync` itself, which never opens the entry.
- **Tree.** `files.tree` uses `lstat` and lists such entries as `kind: 'other'` (`FileEntry.kind` gains `'other'`),
  so the tree never offers them for reading. Symlinks are still skipped.
- **Errors.** `files.read` on a FIFO or a directory throws `NotAFileError`. Together with Node argument errors such as
  a NUL byte in a path (`ERR_INVALID_ARG_*`), these now map to InvalidParams (-32602) instead of -32603.
- **Checks.** Verifier repros `watch-hang.mjs fifo|zero|linkdir` and `watch-hang2.mjs fifo` return in under 10 ms and
  the host closes cleanly. The e2e test "contains a FIFO" hangs without the filter (checked).
