# Subsystem A (protocol + host): deviations from the plan

Plan: `2026-10-11-A-protocol-host.md`. Every place the build differs from the plan is listed here, with why.

## Task 1: config
- `APP_NAME` is `PRODUCT_NAME` (value `"IDX"`), per the IDX rename. Everything user-visible reads `PRODUCT_NAME`.
- Added `DATA_DIR_NAME = 'IDX'`. `idxPaths()` uses it instead of the display name, so renaming the product never moves the user's data folder.
- Added `HOST_TOKEN_BYTES = 32` (was a literal in `start-host.ts`).
- `package.json` keeps the pre-existing `./driver` export; `src/index.ts` keeps `export * from './driver.js'`.
- `test` script is `vitest run` (was `vitest run --passWithNoTests` in the scaffold).

## Task 2: entities (aligned with the committed `@idx/protocol/driver` contract)
- `ToolResultPart.output` is `z.string()` (plan: `z.unknown()`), matching the contract's `Part`.
- `Message.checkpointId?` added: host obligation from plan B ("attach `checkpoint` events to the user message they name").
- `PermissionResolution = allow | deny | always | cancelled` added; `Permission.resolvedAs` uses it (the contract's `permissionResolved` can be `cancelled`). `PermissionDecision` (what a user answers) stays `allow | deny | always`.
- `Permission` gains optional contract detail: `toolUseId, title, description, displayName, blockedPath, decisionReason, allowAlways, defaultToNo, isQuestion` (the renderer needs these for the card and for question-style prompts).
- `FileChange` type exported.
- Test adds a type-level check that contract `Part`/`DriverMessage`/`DriverPermission` fit the zod entities.

## Task 3: RPC/event contract
- `SessionEvent` gains `{ type: 'delta', messageId, kind: 'text'|'thinking', text }` so the contract's `delta` stream reaches the renderer.
- `SessionEvent` `status` gains optional `attention` (straight from the contract's `StatusEvent.attention`).

## Task 6: RPC client
- `WebSocketLike.addEventListener` listener takes `(event: unknown)` (plan: `(event: { data?: unknown })`). TS 7 rejects the plan's all-optional "weak type" against `ws`'s `CloseEvent`, so `ws.WebSocket` did not satisfy `WebSocketLike`. `data` is read through a small type guard (`eventData`). Behaviour unchanged.

## Task 7: public surface
- Root keeps `export * from './driver.js'` and adds the `driver` namespace. `AttentionKind, FileChange, Part, PermissionResolution, SessionStatus` are declared by both the schemas and the contract (structurally identical); an explicit re-export from the schemas resolves the TS2308 star-export ambiguity (root gets the zod value + type).
- Browser-safety guard now covers `src/driver.ts` and only rejects *runtime* imports of `node:*`/`ws`; `import type` is erased and allowed (the contract imports `EventEmitter` as a type). The guard regex has its own test.

## Task 8: SQLite
- `messages.checkpoint_id` column (for `Message.checkpointId`).
- `permissions.resolved_as` CHECK also allows `'cancelled'`; `permissions.meta` JSON column holds the optional contract detail (title, toolUseId, isQuestion, …).
- `pnpm approve-builds esbuild better-sqlite3`: better-sqlite3 13.0.3 ships prebuilds and was not pending; esbuild (via tsx) was. Both are recorded under `allowBuilds` in `pnpm-workspace.yaml`.

## Task 14: attention
- `AttentionService.sync(session, hasPending, reported?)`: the third argument is the contract's `StatusEvent.attention` and wins over the derived kind (plan B: "derive Attention from `StatusEvent.attention`"). idle/working always clear. Extra test added.

## Task 15: driver contract (binding reconciliation)
- **No `apps/host/src/sessions/driver.ts`, no host `DriverEvent`.** The host imports `SessionDriver`, `DriverRegistry`, `DriverFactory`, `DriverEvents`, `StartOptions`, `ResumeOptions`, `SendInput`, `PermissionAnswer`, … from `@idx/protocol/driver` (the committed plan-B contract).
- **No `Emitter` util.** The contract uses `node:events` `EventEmitter<DriverEvents>`; `@idx/host/testing` exports only `FakeDriver`.
- `FakeDriver(sessionId, { kind?, autoReply?, now? })` implements the contract (`DriverFactory = (sessionId) => SessionDriver`). Like the real driver it emits the **user message itself** from `send()` and returns `{ messageId }`, de-duplicates status events, and reports failures via `failure`. Test controls: `requestPermission()`, `crash()`, `setStatus()`, `failStart`, `failResume`, `calls`, `started`, `resumedFrom`.

## Task 16: SessionStore
- `setCheckpoint(messageId, checkpointId)` added; `upsertMessage` keeps an existing checkpoint; `copyMessages` does not copy checkpoints (they belong to the source provider session).
- `insertPermission`/`getPermission` round-trip the contract detail via `permissions.meta`.
- `resolvePermission(id, resolution: PermissionResolution)` (accepts `cancelled`).

## Coordinator additions (binding, from plan B's contract)
- `config.ts`: `CLAUDE_EXECUTABLE_HOME_RELATIVE = '.local/bin/claude'`, `ENV_CLAUDE_PATH = 'IDX_CLAUDE_PATH'`, `claudeExecutable(home, env)`, `CLAUDE_TERMINAL_ONLY_COMMANDS` (19 names, no slash), `CLAUDE_PAUSE_GRACE_MS = 5000`, `claudeClientApp(version)` → `idx/<version>`. `config.ts` must stay browser-safe, so `~` expansion is a pure helper; the host calls `claudeExecutable(os.homedir(), process.env)` and `claudeClientApp(<host package version>)` (see `claudeDriverConfig()` in the host, Task 23).
- Attention: a status event with `attention: 'error'` always raises an `error` attention item (needs-you), whatever the status.
- SessionService (Tasks 17–20): a session whose driver is dead (status `error`) or paused is resumed again on the **same driver instance**; a Claude session that was never prompted (no user message) is `start()`ed fresh on resume/restart instead of `resume()`d (it has no transcript summary yet).
- Lockfile/ready-line/`IDX_DATA_DIR`/ws-URL contract kept exactly as planned (builder C codes against it).

## Tasks 17–18: SessionService core + driver events (rewritten for the contract)
- Driver options: `StartOptions { cwd, mode: session.permissionMode ?? 'ask', model? (omitted when unset), profileEnv }`; resume/fork use `ResumeOptions { …, providerSessionId, fork }`. The factory receives the IDX session id.
- Event mapping (replaces the plan's `DriverEvent` switch): `message` → upsert (partials broadcast only, never persisted); `delta` → `session.event{type:'delta'}`; `permission` → Permission row (with contract detail) + `needs_you`/`permission`; `permissionResolved` → resolve the row once + broadcast; `status` → `Session.status` straight, with `attention` passed to `AttentionService.sync` and `detail` as `lastError` on error; `providerSession` → persist; `checkpoint` → `messages.checkpoint_id` + re-broadcast the message; `paused` → `idle`; `failure` → `error` with `lastError = message`; `init` → logged; `commands` → not consumed yet (no RPC carries them; follow-up).
- There is no `exit` event. A failure keeps the live entry so `resume()` can retry on the **same instance** (coordinator rule). The plan's "exit drops the live driver" behaviour is gone.
- Listeners are attached per driver and removed on stop (`detach`); a stopped driver's late events are ignored. `as never` is used at the two `EventEmitter.on/off` calls inside the generic helper because Node's `EventEmitter<T>` listener type is a deferred conditional for a generic key (no `any`).
- `setStatus` always re-syncs attention (idempotent) so an attention-kind change under the same status (e.g. permission → question) is reflected.

## Task 19: commands
- `send()` does **not** persist a user message itself: the contract driver emits it from `send()` (id = returned `messageId`) and the host persists it from that event. The host no longer forces `working` on send; the driver's status events drive status.
- `UserInput` → `SendInput`: `images` → `imagePaths` (omitted when empty), `delivery: 'redirect'` → `redirect: true`.
- `answerPermission(id, permissionId, decision)` calls `driver.answerPermission(permissionId, { decision })` (contract `PermissionAnswer`), then resolves the row if the driver did not echo `permissionResolved`. The host no longer sets `working` itself; the driver does.
- Follow-up (not built, RPC unchanged by instruction): question-style permissions (`isQuestion`) will need `answers`/`message` on `session.answerPermission` to be useful.

## Planner refinements (revised pass)
- §5 `Window` entity is exported as **`AppWindow`** (schema + type) so it never shadows the DOM `Window` in the renderer. RPC names `window.*` are unchanged. Surface test asserts no `Window` export.
- `DATA_DIR_NAME = 'IDX'` (already added in Task 1).
- Ready line includes pid: `{"type":"ready","port":N,"pid":P}` (Task 23). Token never printed.
- `HOST_VERSION` exported from `@idx/host` (read from `apps/host/package.json`), used in the lockfile and `host.version` (Task 23).
- `resume()` expires still-pending permissions as **`deny`** (broadcast), per the coordinator rather than `cancelled`; stale `working`/`error`/needs_you(permission) → `idle`; needs_you(question) and `done` are kept (Task 20).

## Task 20: resume / fork / eager resume
- `resume()` re-launches when the session is not live, **paused** (contract `paused`), or **dead** (live driver reports status `error`). Paused/dead drivers are resumed on the **same instance**.
- A never-prompted session (no user message) is `start()`ed fresh instead of `resume()`d (no transcript summary yet). That covers eager resume on host restart too.
- Still-pending permissions are expired as `deny` and broadcast **before** relaunching.
- `fork()` also refuses never-prompted sessions (Conflict).
- `send()` auto-resumes when not live/paused/dead. `interrupt/setModel/setMode` skip a paused or dead driver but still update the row; `answerPermission` needs a usable driver (Conflict otherwise).
- `SessionStore.hasUserMessage()` added.

## Task 23: startHost / main / exports
- `HOST_VERSION` lives in `src/version.ts`, is exported from `@idx/host`, and feeds the lockfile and `host.version`.
- `claudeDriverConfig({ home?, env? })` (new, `src/claude-config.ts`) builds what the Claude driver constructor receives: `{ claudeExecutable, terminalOnlyCommands, pauseGraceMs, clientApp: 'idx/<HOST_VERSION>' }`. `main.ts` leaves the Claude registration to the adapter merge.
- Token entropy is `HOST_TOKEN_BYTES` from config.
- Ready line: `{"type":"ready","port":N,"pid":P}`. Lockfile `<dataRoot>/host.json` 0600 `{ pid, port, token, version, protocol, startedAt }`, `IDX_DATA_DIR`, `ws://127.0.0.1:<port>/?token=<token>`, all unchanged from the plan.
- `@idx/host` re-exports the contract **types** from `@idx/protocol/driver` instead of defining its own; `@idx/host/testing` exports `FakeDriver` (+ `FakeDriverOptions`), no `Emitter`.
- e2e: the restart test now prompts one session (resumed from its transcript) and leaves one unprompted (started fresh). Two tests were added: `HOST_VERSION` over RPC and in the lockfile, and `claudeDriverConfig`.
- Smoke test of `dist/main.js` passed: ready line with pid, 0600 lockfile, removed on SIGTERM, data left in place.

## Verifier fixes
- Lockfile: a same-pid lock no longer counts as stale by default. An in-process registry (`held`: lockfile path → token written, or a reservation) means any lock this process holds is live. `startHost` calls `reserveLock()` before opening the DB, so a second `startHost` on the same data dir in one process throws `HostAlreadyRunningError` and leaves host.json untouched. `releaseLock` removes host.json only if it still holds the exact token we wrote. Every startup failure path releases the reservation. `HostAlreadyRunningError.lock` is `HostLock | null`; null means reserved but not yet written.
- `session.resume` on an archived session throws Conflict (-32005), matching `session.send`, and launches no driver.
