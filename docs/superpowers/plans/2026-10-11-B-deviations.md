# Subsystem B — deviations from the plan

Plan: `2026-10-11-B-adapter-claude.md`. Each entry: what the plan said, what was built, why.

## Reconciliation (binding, from the orchestrator)

1. **Contract location.** Plan Task 1 creates `src/contract.ts`. The contract is already committed as
   `packages/protocol/src/driver.ts` (`@idx/protocol/driver`). No `src/contract.ts` exists; every contract
   type is imported from `@idx/protocol/driver`. Plan Task 1's `contract.test.ts` is skipped; a small
   `test/contract-import.test.ts` checks the re-export instead.
2. **`DriverMessage.partial`.** The protocol contract adds `partial?: boolean`. Streamed upserts set it.
3. **Source imports without a build.** `@idx/protocol` is a `workspace:*` dependency. `tsconfig.json` sets
   `customConditions: ["@idx/source"]` and `vitest.config.ts` sets `resolve.conditions: ['@idx/source']`.
   `tsconfig.build.json` resolves the built `dist` (root `pnpm build` is topological).

## Scaffold (Task 1)

- Peer deps pinned exactly (verified on npm 2026-10-11): `@anthropic-ai/sdk` 0.133.0,
  `@modelcontextprotocol/sdk` 1.32.1, `zod` 4.6.5 (matches `@idx/protocol`), `@types/node` 22.20.5.
  The plan used ranges.
- `typecheck` is `tsc -p tsconfig.json` with `noEmit` in the tsconfig (matches `@idx/protocol`).
- The package exports an `@idx/source` condition too, so the host can consume source without a build.

## Mapper (Tasks 6–7)

- **`partial` on streamed upserts.** Assistant upserts carry `partial: true` while the message can still
  grow. The mapper tracks the one open assistant message and re-emits it with `partial: false` when the
  next top-level assistant message id, a tool result, a replay or the turn `result` arrives (also exposed
  as `TranscriptMapper.flush()`). The plan's Task 6 test expectations gained `partial: true`, plus two new
  tests for the close-on-next-message and close-on-result paths. The plan kept a `Map` of every assistant
  message per turn; only the open one is needed.

## Permissions (Tasks 10–11)

- **AskUserQuestion answers.** `sdk-tools.d.ts` (0.3.296) types `AskUserQuestionInput.answers` as
  `{ [question]: string }`; the docs allow arrays or `", "`-joined labels. `normalizeAnswers()` joins
  `string[]` answers with `", "` so the value satisfies both. `response` is kept (documented as the
  free-form dismiss reply). Extra test added.

## Driver (Tasks 12–18)

- **Final upsert on pause/stop/crash.** `ClaudeDriver` calls `TranscriptMapper.flush()` after the pump
  ends in `pause()`, `stop()` and on process exit, so a message that never reached a `result` still gets
  a `partial: false` upsert the host can persist. Extra test in `driver-pause.test.ts`.

## Exports, recorder, smoke test (Task 20)

- `src/index.ts` re-exports the contract with `export type * from '@idx/protocol/driver'` instead of
  `./contract.js`.
- The `record` script runs with `--conditions=@idx/source`. Checked only on its no-argument usage path
  (no API call).
- `test/live.smoke.test.ts` is committed but was **not run** (it spends the user's quota). It stays gated
  on `IDX_LIVE=1`.

## Plan text

- The recovered plan keeps the planner's closing "Summary" (it sits before `### Critical Files`). Its
  item 1 ("couldn't write the plan") and its `src/contract.ts` notes are superseded by this file.

## Coordinator refinements (planner's revised pass)

- **Retry after a failed resume.** `resume()` is allowed from `new`, `paused` and `dead`. A failed
  start/resume (init error, or unknown session) leaves the driver `dead` and emits
  `status: 'error', attention: 'error'` (with `detail`), so the rail treats it as needs-you. A later
  successful resume on the same driver sets `idle`. Tests in `driver-resume.test.ts`.
- **Never-prompted sessions.** `getSessionInfo()` returns `undefined` for a session that exists but was
  never prompted (no summary yet), so `resume()` rejects it with `DriverStartError`. The host must call
  `start()` for never-prompted sessions, and should only resume ids that produced a `checkpoint` event.
  (Also written as a comment on `ClaudeDriver.resume`.)
- **Config.** `claudeExecutable`, `terminalOnlyCommands`, `pauseGraceMs` and `clientApp` are read only
  from `ClaudeDriverConfig`; the adapter bakes in no defaults (`clientApp` omitted = env var not set).
  The host wires them from `@idx/protocol` config.
