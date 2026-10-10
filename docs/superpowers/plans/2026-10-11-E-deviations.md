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
