# Subsystem E — Terminal Driver, Files Service, Gemini Adapter, Profiles — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give IDX host-owned PTY terminals (shell, Claude resume/handoff, Gemini) that survive window close, an xterm 6 TerminalView that always keeps the PTY's size in sync, a project files service with watch events, JSON-backed profiles, and a PTY-backed Gemini `SessionDriver`.

**Architecture:** `packages/salvage/pty` (`@idx/salvage-pty`) holds the pure, tested behaviour ported from Yantra (`../desktop/src/main/terminal/manager.ts` + `pty-host.ts`): env, scrollback, Claude launch/session-id capture, node-pty wrapper. The host (`apps/host`, a plain Node 22 daemon, so no Electron SIGCHLD isolation process is needed) owns `TerminalService`, `FilesService`/`FilesWatcher`, `ProfileService`, and wires them to JSON-RPC via one `createSubsystemE()` function. `packages/adapter-gemini` implements a `GeminiDriver` that opens its PTY through `TerminalService` and derives status from output heuristics. The renderer keeps one xterm instance per terminal id in a module registry, moves its root element between containers, and routes every `fit()` through one `fitAndSync()` that tells the host the new size.

**Tech Stack:** Node 22, TypeScript 7.0.2, ESM, pnpm, Vitest 5.0.3, zod 4, node-pty 1.1.0, chokidar 5.0.0, ignore 7.0.12, @xterm/xterm 6.0.0, @xterm/addon-webgl 0.19.0, @xterm/addon-fit 0.11.0, React 19.

**Spec:** `docs/superpowers/specs/2026-10-11-idx-spec.md` (§5 RPC/event names, §6 handoff + Remote Control, §7 Shell/Gemini drivers, §9 Files/Profiles, §11 salvage, §12–13 gates/constraints). Yantra sources: `../desktop/src/main/terminal/manager.ts`, `../desktop/src/main/terminal/pty-host.ts`, `../desktop/docs/core/known-bugs.md`, `../desktop/src/renderer/src/components/terminal/__tests__/pty-resize-invariant.test.ts`.

## Global Constraints

- Node 22, pnpm, TypeScript 7, ESM everywhere. Electron 44.7, electron-vite 5, Vite 8, Vitest 5.
- No hardcoded model IDs, prices or API endpoints; read from the SDK/CLI at runtime.
- No secrets in the repo. No generated dumps, screenshots or data in the repo.
- All config constants through one `packages/protocol/src/config.ts`.
- App id `dev.emberyard.idx`. Name "IDX". Never use T3/Anthropic names or logos in UI.
- Design values come from `docs/design/design-language.md` + `packages/tokens`. Never hardcode colours/sizes in components.
- Gate before every commit: `pnpm typecheck && pnpm test && pnpm build`. Conventional commits. Small commits.
- Shell (`node-pty` 1.1): PTY per terminal; **the PTY is told the size on every fit**. xterm 6.0 with WebGL addon, DOM fallback. **No canvas addon** (unsupported on xterm 6).
- Terminal-only work opens `claude --resume <providerSessionId>` **after the chat driver is paused** (one writer rule). Terminal sessions may be started with `claude --remote-control`.
- Yantra salvage: port behaviour + tests, not UI, not file layout.
- tsconfig.base has `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `module: NodeNext` → relative imports end in `.js`, type-only imports use `import type`, optional props are declared `?: T | undefined` where `undefined` may be passed. Avoid TS constructor parameter properties and enums in `src/` (keep syntax erasable).

## Verified external facts (2026-10-11)

| Fact | Evidence |
|---|---|
| Gemini CLI stopped serving Google AI Pro/Ultra + free users on 2026-06-18; remains for paid Gemini API keys, Vertex, Code Assist Standard/Enterprise | https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/ ; https://github.com/google-gemini/gemini-cli/discussions/27274 ; banner on https://geminicli.com/docs/get-started/authentication/ |
| Antigravity CLI binary `agy`; login = Google OAuth or Gemini API key; install `curl -fsSL https://antigravity.google/cli/install.sh \| bash` | https://antigravity.google/docs/cli/install/ |
| `agy --conversation <id>` resumes by id; `agy -c` resumes latest; cache `~/.gemini/antigravity-cli/cache/last_conversations.json` = `{ "<abs cwd>": "<uuid>" }` | https://antigravity.google/docs/cli/commands/resume/ |
| Installed `gemini` = 0.62.0; flags `--session-id <uuid>`, `-r/--resume <latest\|index\|uuid>` (UUID lookup confirmed in bundle `SessionSelector.findSession`) | `gemini --version`, `gemini --help`, `bundle/chunk-3VMO3WD7.js` |
| gemini 0.62 TUI strings present in the bundle: `esc to cancel`, `Type your message`, `Waiting for user confirmation`, `Allow execution`, `Apply this change`, `Do you want to proceed` | grep of the installed bundle |
| Claude Code 2.1.295 has `--resume <id>`, `--remote-control [name]`, `--session-id <uuid>`; `~/.claude/sessions/<pid>.json` has `sessionId`, `cwd`, `startedAt` (ms), `pid` | `claude --help`, inspected a session file |
| `~/.gemini/settings.json` currently has `auth.selectedType = "gemini-api-key"` | local file |

## Assumed interfaces from other plans (coordinate before executing)

These are the only places this plan touches code owned by other subsystems. If the owning plan landed with different names, change **only** the noted adapter file.

1. **`@idx/protocol` package (plan A)** exists at `packages/protocol`, exports from `src/index.ts`, depends on `zod@4`. This plan **adds** `src/config.ts` constants (append if file exists) and `src/subsystem-e.ts` schemas, re-exported from `src/index.ts`. If plan A already defines `ProfileSchema`, delete ours in Task 1 and re-export theirs (field `model?` must exist or be added).
2. **Workspace package template.** If plan A defined one, use it. Otherwise use the one in Task 2: `exports` with a custom `"@idx/source"` condition pointing at `src/index.ts` (used by Vitest), `types` → `src/index.ts`, `default` → `dist/index.js` (runtime).
3. **Host RPC server (plan A/B)** can be adapted to:
   ```ts
   interface RpcRegistrar {
     handle(method: string, handler: (params: unknown) => Promise<unknown>): void
     emit(event: string, payload: unknown): void
   }
   ```
   The host `main.ts` calls `createSubsystemE({ rpc, pauseChatForHandoff, onClaudeSession, onDimsChanged })` (Task 14).
4. **Session registry (plan B)** provides `pauseForHandoff(sessionId): Promise<{ providerSessionId: string; cwd: string; profileId?: string | undefined }>`. It pauses the SDK chat driver (one-writer rule) and rejects if the session has no `providerSessionId`.
5. **`SessionDriver` (plan B)** lives at `apps/host/src/drivers/types.ts`, assumed to be:
   ```ts
   export type SessionStatus = 'idle' | 'working' | 'needs_you' | 'done' | 'error'
   export interface DriverStartOptions { sessionId: string; projectId: string; cwd: string; env: Record<string, string>;
     profileId?: string | undefined; providerSessionId?: string | undefined; cols?: number | undefined; rows?: number | undefined }
   export type DriverEvent =
     | { type: 'status'; status: SessionStatus }
     | { type: 'providerSessionId'; providerSessionId: string }
     | { type: 'terminal'; terminalId: string }
   export interface SessionDriver {
     readonly kind: 'claude' | 'gemini' | 'shell'
     start(o: DriverStartOptions): Promise<void>
     send(text: string): Promise<void>
     interrupt(): Promise<void>
     pause(): Promise<void>
     stop(): Promise<void>
     onEvent(cb: (e: DriverEvent) => void): () => void
   }
   ```
   `packages/adapter-gemini` does **not** import `@idx/host` (that would be a workspace cycle). It is structurally typed and checked against `SessionDriver` with `satisfies` in `apps/host/src/drivers/gemini.ts` (Task 20), which is the only file to edit if plan B differs.
6. **Renderer host client (plan C)** can be adapted to `{ call(method: string, params: unknown): Promise<unknown>; on(event: string, cb: (payload: unknown) => void): () => void }`. Renderer Vitest uses jsdom (Task 21 adds it if missing).
7. **Tokens (packages/tokens)** expose CSS custom properties on `:root`: `--background`, `--foreground`, `--primary`, `--error`, `--success`, `--warning`, `--info`, plus terminal/code ones `--code-background`, `--code-foreground`, `--terminal-selection`, `--font-mono`, `--text-code`. Missing variables fall back to xterm defaults; no literal colours are introduced.
8. **Protocol deviations to approve:** (a) `files.reveal` is a new method for "Open in Finder/Cursor" (not in §5). (b) Terminal exit and captured Claude session ids travel inside the existing `terminal.data` event (`exit?`, `providerSessionId?`) instead of new events. (c) `files.watch` takes `{ root, on }` (refcounted).

## File Structure

```
packages/protocol/src/config.ts                 (modify/append) TERMINAL, CLAUDE_SESSION_POLL, FILES, PROFILES, GEMINI
packages/protocol/src/subsystem-e.ts            zod schemas: terminal.*, files.*, profile.list, events
packages/protocol/src/subsystem-e.test.ts
packages/salvage/pty/                           @idx/salvage-pty
  package.json tsconfig.json tsconfig.build.json vitest.config.ts scripts/fix-spawn-helper.mjs
  src/index.ts
  src/env.ts (+test)            loadEnvFile, buildPtyEnv, resolveCwd
  src/scrollback.ts (+test)     ScrollbackBuffer (5000 lines, raw ANSI kept)
  src/claude.ts (+test)         buildClaudeLaunchCommand, buildExecLine
  src/claude-session.ts (+test) findClaudeSession, watchClaudeSessionId
  src/spawn.ts (+test)          PtyLike, SpawnFn, nodePtySpawn, TerminalHandle types
  src/testing.ts                FakePty (exported as @idx/salvage-pty/testing)
apps/host/src/terminal/launch-plan.ts (+test)   planLaunch (shell / claude / claude-handoff / command)
apps/host/src/terminal/terminal-service.ts (+test)
apps/host/src/terminal/live.test.ts             IDX_LIVE=1 only
apps/host/src/profiles/profile-service.ts (+test)
apps/host/src/files/ignore.ts                   loadIgnore, isIgnored
apps/host/src/files/files-service.ts (+tests)   tree, read, resolveInside
apps/host/src/files/files-watcher.ts (+test)
apps/host/src/files/reveal.ts (+test)
apps/host/src/rpc/subsystem-e.ts (+test)        createSubsystemE
apps/host/src/drivers/gemini.ts (+test)         SessionDriver bridge
packages/adapter-gemini/                        @idx/adapter-gemini
  src/strip-ansi.ts src/backends.ts src/resolve-backend.ts src/status.ts
  src/agy-session.ts src/gemini-driver.ts src/index.ts (+tests)
apps/renderer/src/terminal/
  fonts-gate.ts renderer-addon.ts xterm-appearance.ts (+tests)
  transport.ts terminal-registry.ts default-registry.ts (+tests)
  TerminalRegistryContext.tsx TerminalView.tsx OpenInTerminalButton.tsx (+tests)
  pty-resize-invariant.test.ts
```

---

### Task 1: Protocol constants and subsystem-E schemas

**Files:**
- Modify (append; create if absent): `packages/protocol/src/config.ts`
- Create: `packages/protocol/src/subsystem-e.ts`
- Modify: `packages/protocol/src/index.ts` (add two `export *` lines)
- Test: `packages/protocol/src/subsystem-e.test.ts`

**Interfaces:**
- Produces: `TERMINAL`, `CLAUDE_SESSION_POLL`, `FILES`, `PROFILES`, `GEMINI` constants. Schemas `TerminalLaunchSchema`, `TerminalOpenParamsSchema`, `TerminalOpenResultSchema`, `TerminalWriteParamsSchema`, `TerminalResizeParamsSchema`, `TerminalCloseParamsSchema`, `TerminalDataEventSchema`, `FileEntrySchema`, `FilesTreeParamsSchema`, `FilesTreeResultSchema`, `FilesReadParamsSchema`, `FilesReadResultSchema`, `FilesWatchParamsSchema`, `FilesChangedEventSchema`, `FilesRevealParamsSchema`, `ProfileSchema`, `ProfilesFileSchema`, `ProfileListResultSchema`, `OkSchema`. Types `TerminalOpenParams` (output), `TerminalOpenParamsInput` (input), `TerminalOpenResult`, `TerminalDataEvent`, `TerminalExit`, `FileEntry`, `FilesTreeParams`, `FilesTreeResult`, `FilesReadParams`, `FilesReadResult`, `FilesChangedEvent`, `FileChange`, `FilesRevealParams`, `Profile`, `ProfilesFile`. Maps `SUBSYSTEM_E_METHODS` and `SUBSYSTEM_E_EVENTS`.

- [ ] **Step 1: Write the failing test**

```ts
// packages/protocol/src/subsystem-e.test.ts
import { describe, expect, it } from 'vitest'
import {
  CLAUDE_SESSION_POLL, FILES, GEMINI, PROFILES, TERMINAL,
  FilesReadParamsSchema, FilesTreeParamsSchema, ProfilesFileSchema,
  SUBSYSTEM_E_EVENTS, SUBSYSTEM_E_METHODS, TerminalDataEventSchema, TerminalOpenParamsSchema,
} from './index.js'

const base = { terminalId: 't1', projectId: 'p1', cwd: '/tmp', cols: 120, rows: 40 }

describe('subsystem E protocol', () => {
  it('pins contract constants', () => {
    expect(TERMINAL.scrollbackLines).toBe(5000)
    expect(TERMINAL.flushMs).toBe(16)
    expect(CLAUDE_SESSION_POLL.maxAttempts).toBe(15)
    expect(FILES.readMaxBytes).toBe(2 * 1024 * 1024)
    expect(PROFILES.fileName).toBe('profiles.json')
    expect(GEMINI.agyLastConversations).toBe('.gemini/antigravity-cli/cache/last_conversations.json')
  })
  it('accepts a claude handoff with remote control', () => {
    const p = TerminalOpenParamsSchema.parse({ ...base, launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: true } })
    expect(p.launch?.type).toBe('claude-handoff')
  })
  it('rejects a shell-unsafe resume id', () => {
    expect(() => TerminalOpenParamsSchema.parse({ ...base, launch: { type: 'claude', resumeId: 'x; rm -rf ~' } })).toThrow()
  })
  it('rejects zero-size terminals', () => {
    expect(() => TerminalOpenParamsSchema.parse({ ...base, cols: 0 })).toThrow()
  })
  it('carries offset, exit and provider id on terminal.data', () => {
    expect(TerminalDataEventSchema.parse({ terminalId: 't', offset: 0, data: 'x' }).data).toBe('x')
    expect(TerminalDataEventSchema.parse({ terminalId: 't', exit: { exitCode: 1 } }).exit?.exitCode).toBe(1)
    expect(TerminalDataEventSchema.parse({ terminalId: 't', providerSessionId: 'abc' }).providerSessionId).toBe('abc')
  })
  it('defaults files params', () => {
    expect(FilesTreeParamsSchema.parse({ root: '/r' })).toEqual({ root: '/r', dir: '', depth: 1 })
    expect(FilesReadParamsSchema.parse({ root: '/r', path: 'a' }).as).toBe('text')
  })
  it('requires at least one profile', () => {
    expect(() => ProfilesFileSchema.parse({ version: 1, profiles: [] })).toThrow()
  })
  it('lists every subsystem E method and event', () => {
    expect(Object.keys(SUBSYSTEM_E_METHODS).sort()).toEqual([
      'files.read', 'files.reveal', 'files.tree', 'files.watch', 'profile.list',
      'terminal.close', 'terminal.open', 'terminal.resize', 'terminal.write',
    ])
    expect(Object.keys(SUBSYSTEM_E_EVENTS).sort()).toEqual(['files.changed', 'terminal.data'])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/protocol exec vitest run src/subsystem-e.test.ts`
Expected: FAIL, cannot resolve `TERMINAL` / `TerminalOpenParamsSchema` exports.

- [ ] **Step 3: Write minimal implementation**

Append to `packages/protocol/src/config.ts`:

```ts
// ── Subsystem E: terminals, files, profiles, gemini ─────────────────────────
export const TERMINAL = {
  scrollbackLines: 5000,
  flushMs: 16,
  quickDeathMs: 3000,
  launchDelayMs: 500,
  defaultCols: 80,
  defaultRows: 24,
  defaultShell: '/bin/zsh',
  maxWebglContexts: 8,
  fontsGateTimeoutMs: 2000,
  maxPartialLineChars: 1_000_000,
} as const

export const CLAUDE_SESSION_POLL = {
  sessionsSubdir: '.claude/sessions',
  initialDelayMs: 3000,
  intervalMs: 2000,
  maxAttempts: 15,
  startSkewMs: 15_000,
} as const

export const FILES = {
  readMaxBytes: 2 * 1024 * 1024,
  treeMaxEntries: 5000,
  watchDebounceMs: 100,
  binarySniffBytes: 8192,
  editorAppName: 'Cursor',
  defaultIgnores: ['.git', 'node_modules', 'dist', 'out', 'build', '.next', '.turbo', 'coverage', '.cache', '.DS_Store'],
} as const

export const PROFILES = {
  supportDirSegments: ['Library', 'Application Support', 'IDX'],
  fileName: 'profiles.json',
} as const

export const GEMINI = {
  idleMs: 1500,
  tickMs: 250,
  windowChars: 2048,
  agyLastConversations: '.gemini/antigravity-cli/cache/last_conversations.json',
  agyPollIntervalMs: 1000,
  agyPollMaxAttempts: 30,
} as const
```

Create `packages/protocol/src/subsystem-e.ts`:

```ts
import { z } from 'zod'

const id = z.string().min(1)
const cols = z.number().int().min(1).max(1000)
const rows = z.number().int().min(1).max(500)
const safeSessionId = z.string().regex(/^[A-Za-z0-9-]+$/)

export const OkSchema = z.object({ ok: z.literal(true) })

export const TerminalLaunchSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('shell') }),
  z.object({ type: z.literal('claude'), resumeId: safeSessionId.optional(), remoteControl: z.boolean().optional() }),
  z.object({ type: z.literal('claude-handoff'), sessionId: id, remoteControl: z.boolean().optional() }),
  z.object({ type: z.literal('command'), file: id, args: z.array(z.string()) }),
])
export const TerminalOpenParamsSchema = z.object({
  terminalId: id.optional(),
  projectId: id,
  cwd: id,
  cols,
  rows,
  profileId: id.optional(),
  launch: TerminalLaunchSchema.optional(),
})
export const TerminalOpenResultSchema = z.object({
  terminalId: id,
  replay: z.string(),
  replayEnd: z.number().int().nonnegative(),
  cols,
  rows,
  reattached: z.boolean(),
})
export const TerminalWriteParamsSchema = z.object({ terminalId: id, data: z.string() })
export const TerminalResizeParamsSchema = z.object({ terminalId: id, cols, rows })
export const TerminalCloseParamsSchema = z.object({ terminalId: id })
export const TerminalExitSchema = z.object({ exitCode: z.number().int(), signal: z.number().int().optional() })
export const TerminalDataEventSchema = z.object({
  terminalId: id,
  offset: z.number().int().nonnegative().optional(),
  data: z.string().optional(),
  exit: TerminalExitSchema.optional(),
  providerSessionId: z.string().optional(),
})

export const FileEntrySchema = z.object({
  path: z.string(), name: z.string(), kind: z.enum(['file', 'dir']),
  size: z.number().int().nonnegative(), mtimeMs: z.number(),
})
export const FilesTreeParamsSchema = z.object({ root: id, dir: z.string().default(''), depth: z.number().int().min(1).max(8).default(1) })
export const FilesTreeResultSchema = z.object({ root: z.string(), dir: z.string(), entries: z.array(FileEntrySchema), truncated: z.boolean() })
export const FilesReadParamsSchema = z.object({ root: id, path: id, as: z.enum(['text', 'base64']).default('text') })
export const FilesReadResultSchema = z.object({
  path: z.string(), size: z.number().int().nonnegative(),
  kind: z.enum(['text', 'binary', 'too_large']),
  encoding: z.enum(['utf8', 'base64']).optional(),
  content: z.string().optional(),
})
export const FilesWatchParamsSchema = z.object({ root: id, on: z.boolean() })
export const FileChangeSchema = z.object({ type: z.enum(['add', 'change', 'unlink', 'addDir', 'unlinkDir']), path: z.string() })
export const FilesChangedEventSchema = z.object({ root: z.string(), changes: z.array(FileChangeSchema) })
export const FilesRevealParamsSchema = z.object({ path: id, app: z.enum(['finder', 'cursor']) })

export const ProfileSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  label: z.string().min(1),
  provider: z.enum(['claude', 'gemini']),
  env: z.record(z.string(), z.string()),
  model: z.string().min(1).optional(), // an alias chosen from supportedModels() at runtime; never seeded
})
export const ProfilesFileSchema = z.object({ version: z.literal(1), profiles: z.array(ProfileSchema).min(1) })
export const ProfileListResultSchema = z.object({ profiles: z.array(ProfileSchema) })

export const SUBSYSTEM_E_METHODS = {
  'terminal.open': { params: TerminalOpenParamsSchema, result: TerminalOpenResultSchema },
  'terminal.write': { params: TerminalWriteParamsSchema, result: OkSchema },
  'terminal.resize': { params: TerminalResizeParamsSchema, result: OkSchema },
  'terminal.close': { params: TerminalCloseParamsSchema, result: OkSchema },
  'files.tree': { params: FilesTreeParamsSchema, result: FilesTreeResultSchema },
  'files.read': { params: FilesReadParamsSchema, result: FilesReadResultSchema },
  'files.watch': { params: FilesWatchParamsSchema, result: z.object({ watching: z.boolean() }) },
  'files.reveal': { params: FilesRevealParamsSchema, result: OkSchema },
  'profile.list': { params: z.object({}).optional(), result: ProfileListResultSchema },
} as const
export const SUBSYSTEM_E_EVENTS = {
  'terminal.data': TerminalDataEventSchema,
  'files.changed': FilesChangedEventSchema,
} as const

export type TerminalLaunch = z.infer<typeof TerminalLaunchSchema>
export type TerminalOpenParams = z.infer<typeof TerminalOpenParamsSchema>
export type TerminalOpenParamsInput = z.input<typeof TerminalOpenParamsSchema>
export type TerminalOpenResult = z.infer<typeof TerminalOpenResultSchema>
export type TerminalExit = z.infer<typeof TerminalExitSchema>
export type TerminalDataEvent = z.infer<typeof TerminalDataEventSchema>
export type FileEntry = z.infer<typeof FileEntrySchema>
export type FilesTreeParams = z.infer<typeof FilesTreeParamsSchema>
export type FilesTreeResult = z.infer<typeof FilesTreeResultSchema>
export type FilesReadParams = z.infer<typeof FilesReadParamsSchema>
export type FilesReadResult = z.infer<typeof FilesReadResultSchema>
export type FileChange = z.infer<typeof FileChangeSchema>
export type FilesChangedEvent = z.infer<typeof FilesChangedEventSchema>
export type FilesRevealParams = z.infer<typeof FilesRevealParamsSchema>
export type Profile = z.infer<typeof ProfileSchema>
export type ProfilesFile = z.infer<typeof ProfilesFileSchema>
```

Add to `packages/protocol/src/index.ts`:

```ts
export * from './config.js'
export * from './subsystem-e.js'
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/protocol exec vitest run src/subsystem-e.test.ts`
Expected: PASS (8 tests)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add packages/protocol/src
git commit -m "feat(protocol): terminal, files and profile schemas + subsystem E constants"
```

---

### Task 2: `@idx/salvage-pty` scaffold + env and cwd resolution

**Files:**
- Create: `packages/salvage/pty/package.json`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `scripts/fix-spawn-helper.mjs`, `src/index.ts`, `src/env.ts`
- Test: `packages/salvage/pty/src/env.test.ts`

**Interfaces:**
- Produces: `loadEnvFile(dir: string): Record<string,string>`; `buildPtyEnv(i: PtyEnvInput): Record<string,string>` with `PtyEnvInput = { base: NodeJS.ProcessEnv; projectEnv: Record<string,string>; profileEnv: Record<string,string>; projectPath: string; terminalId: string }`; `resolveCwd(cwd: string, home: string, exists?: (p: string) => boolean): { cwd: string; missing: boolean }`.

- [ ] **Step 1: Scaffold the package**

`packages/salvage/pty/package.json`:

```json
{
  "name": "@idx/salvage-pty",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": { "@idx/source": "./src/index.ts", "types": "./src/index.ts", "default": "./dist/index.js" },
    "./testing": { "@idx/source": "./src/testing.ts", "types": "./src/testing.ts", "default": "./dist/testing.js" }
  },
  "scripts": {
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "vitest run",
    "build": "tsc -p tsconfig.build.json",
    "postinstall": "node scripts/fix-spawn-helper.mjs"
  },
  "dependencies": { "node-pty": "1.1.0" },
  "devDependencies": { "@types/node": "^22", "typescript": "7.0.2", "vitest": "5.0.3" }
}
```

`tsconfig.json`:

```json
{ "extends": "../../../tsconfig.base.json",
  "compilerOptions": { "outDir": "dist", "rootDir": "src", "types": ["node"] },
  "include": ["src"] }
```

`tsconfig.build.json`:

```json
{ "extends": "./tsconfig.json", "exclude": ["src/**/*.test.ts"] }
```

`vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config'
export default defineConfig({
  resolve: { conditions: ['@idx/source'] },
  ssr: { resolve: { conditions: ['@idx/source'] } },
  test: { include: ['src/**/*.test.ts'] },
})
```

`scripts/fix-spawn-helper.mjs` (Yantra needed `chmod +x` on node-pty's macOS `spawn-helper`; pnpm can drop the exec bit):

```js
import { createRequire } from 'node:module'
import { chmodSync, existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
let root
try { root = dirname(require.resolve('node-pty/package.json')) } catch { process.exit(0) }
const prebuilds = join(root, 'prebuilds')
if (existsSync(prebuilds)) {
  for (const dir of readdirSync(prebuilds)) {
    const helper = join(prebuilds, dir, 'spawn-helper')
    if (existsSync(helper)) chmodSync(helper, 0o755)
  }
}
```

Run `pnpm install`. If pnpm reports that node-pty's build script was ignored, run `pnpm approve-builds` and approve `node-pty` (this writes the correct key for this pnpm version into the workspace config).

- [ ] **Step 2: Write the failing test**

```ts
// packages/salvage/pty/src/env.test.ts
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPtyEnv, loadEnvFile, resolveCwd } from './env.js'

describe('loadEnvFile', () => {
  it('parses KEY=VALUE, skips comments/blank lines, strips quotes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-env-'))
    writeFileSync(join(dir, '.env'), '# c\n\nA=1\nB="two"\nC=\'three\'\nbad line\n=nokey\n')
    expect(loadEnvFile(dir)).toEqual({ A: '1', B: 'two', C: 'three' })
  })
  it('returns {} when there is no .env', () => {
    expect(loadEnvFile(mkdtempSync(join(tmpdir(), 'idx-env-')))).toEqual({})
  })
})

describe('buildPtyEnv', () => {
  const env = buildPtyEnv({
    base: { PATH: '/bin', ELECTRON_RUN_AS_NODE: '1', TERM: 'dumb', SHARED: 'base' },
    projectEnv: { SHARED: 'project', ONLY_PROJECT: 'p' },
    profileEnv: { SHARED: 'profile', CLAUDE_CODE_USE_BEDROCK: '1' },
    projectPath: '/proj',
    terminalId: 't9',
  })
  it('strips ELECTRON_RUN_AS_NODE', () => expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined())
  it('layers base < project .env < profile', () => {
    expect(env.SHARED).toBe('profile')
    expect(env.ONLY_PROJECT).toBe('p')
    expect(env.CLAUDE_CODE_USE_BEDROCK).toBe('1')
  })
  it('IDX vars always win', () => {
    expect(env.TERM).toBe('xterm-256color')
    expect(env.COLORTERM).toBe('truecolor')
    expect(env.IDX_TERMINAL_ID).toBe('t9')
    expect(env.IDX_PROJECT_PATH).toBe('/proj')
  })
})

describe('resolveCwd', () => {
  it('keeps an existing cwd', () => expect(resolveCwd('/a', '/home', () => true)).toEqual({ cwd: '/a', missing: false }))
  it('falls back to home when missing', () => expect(resolveCwd('/gone', '/home', () => false)).toEqual({ cwd: '/home', missing: true }))
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm --filter @idx/salvage-pty exec vitest run src/env.test.ts`
Expected: FAIL, cannot find module `./env.js`.

- [ ] **Step 4: Write minimal implementation**

```ts
// packages/salvage/pty/src/env.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Ported from Yantra env-loader.ts: project .env → PTY env. */
export function loadEnvFile(dir: string): Record<string, string> {
  const file = join(dir, '.env')
  if (!existsSync(file)) return {}
  let text: string
  try { text = readFileSync(file, 'utf8') } catch { return {} }
  const out: Record<string, string> = {}
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '')
  }
  return out
}

export interface PtyEnvInput {
  base: NodeJS.ProcessEnv
  projectEnv: Record<string, string>
  profileEnv: Record<string, string>
  projectPath: string
  terminalId: string
}

/** Precedence: base < project .env < profile < IDX vars. */
export function buildPtyEnv(i: PtyEnvInput): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(i.base)) if (v !== undefined) env[k] = v
  delete env.ELECTRON_RUN_AS_NODE
  Object.assign(env, i.projectEnv, i.profileEnv)
  env.TERM = 'xterm-256color'
  env.COLORTERM = 'truecolor'
  env.IDX = '1'
  env.IDX_TERMINAL_ID = i.terminalId
  env.IDX_PROJECT_PATH = i.projectPath
  return env
}

export function resolveCwd(cwd: string, home: string, exists: (p: string) => boolean = existsSync): { cwd: string; missing: boolean } {
  return exists(cwd) ? { cwd, missing: false } : { cwd: home, missing: true }
}
```

```ts
// packages/salvage/pty/src/index.ts
export * from './env.js'
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm --filter @idx/salvage-pty exec vitest run src/env.test.ts`
Expected: PASS (7 tests)

- [ ] **Step 6: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add packages/salvage/pty pnpm-lock.yaml pnpm-workspace.yaml
git commit -m "feat(pty): scaffold @idx/salvage-pty with env layering and cwd fallback"
```

---

### Task 3: ScrollbackBuffer (5000 lines, raw ANSI)

**Files:**
- Create: `packages/salvage/pty/src/scrollback.ts`
- Modify: `packages/salvage/pty/src/index.ts`
- Test: `packages/salvage/pty/src/scrollback.test.ts`

**Interfaces:**
- Produces: `class ScrollbackBuffer { constructor(maxLines: number, maxPartialChars?: number); append(data: string): void; snapshot(): string; get lineCount(): number; clear(): void }`

- [ ] **Step 1: Write the failing test**

```ts
// packages/salvage/pty/src/scrollback.test.ts
import { describe, expect, it } from 'vitest'
import { ScrollbackBuffer } from './scrollback.js'

describe('ScrollbackBuffer', () => {
  it('replays raw output byte-for-byte, ANSI included', () => {
    const b = new ScrollbackBuffer(10)
    b.append('\x1b[32mgreen\x1b[0m\r\nnext ')
    b.append('line')
    expect(b.snapshot()).toBe('\x1b[32mgreen\x1b[0m\r\nnext line')
  })
  it('keeps only the last maxLines complete lines plus the partial line', () => {
    const b = new ScrollbackBuffer(3)
    b.append('1\n2\n3\n4\n5\npartial')
    expect(b.snapshot()).toBe('3\n4\n5\npartial')
    expect(b.lineCount).toBe(4)
  })
  it('handles lines split across chunks', () => {
    const b = new ScrollbackBuffer(2)
    b.append('ab'); b.append('c\nde'); b.append('f\n')
    expect(b.snapshot()).toBe('abc\ndef\n')
  })
  it('caps a runaway partial line', () => {
    const b = new ScrollbackBuffer(2, 5)
    b.append('abcdefgh')
    expect(b.snapshot()).toBe('abcdefgh')
    b.append('\nx\ny\n')
    expect(b.snapshot()).toBe('x\ny\n')
  })
  it('clear empties it', () => {
    const b = new ScrollbackBuffer(2); b.append('a\n'); b.clear()
    expect(b.snapshot()).toBe('')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/salvage-pty exec vitest run src/scrollback.test.ts`
Expected: FAIL, cannot find module `./scrollback.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// packages/salvage/pty/src/scrollback.ts
/** Raw scrollback for replay on reattach. Unlike Yantra's MCP ring buffer this keeps ANSI. */
export class ScrollbackBuffer {
  readonly #maxLines: number
  readonly #maxPartial: number
  #lines: string[] = []
  #partial = ''

  constructor(maxLines: number, maxPartialChars = 1_000_000) {
    this.#maxLines = maxLines
    this.#maxPartial = maxPartialChars
  }

  append(data: string): void {
    const parts = (this.#partial + data).split('\n')
    this.#partial = parts.pop() ?? ''
    for (const p of parts) this.#lines.push(`${p}\n`)
    if (this.#partial.length > this.#maxPartial) {
      this.#lines.push(this.#partial)
      this.#partial = ''
    }
    const over = this.#lines.length - this.#maxLines
    if (over > 0) this.#lines.splice(0, over)
  }

  snapshot(): string { return this.#lines.join('') + this.#partial }
  get lineCount(): number { return this.#lines.length + (this.#partial ? 1 : 0) }
  clear(): void { this.#lines = []; this.#partial = '' }
}
```

Add `export * from './scrollback.js'` to `src/index.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/salvage-pty exec vitest run src/scrollback.test.ts`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add packages/salvage/pty/src
git commit -m "feat(pty): raw scrollback buffer capped at N lines"
```

---

### Task 4: Claude launch line and exec line builders

**Files:**
- Create: `packages/salvage/pty/src/claude.ts`
- Modify: `packages/salvage/pty/src/index.ts`
- Test: `packages/salvage/pty/src/claude.test.ts`

**Interfaces:**
- Produces: `buildClaudeLaunchCommand(o?: { resumeId?: string | undefined; remoteControl?: boolean | undefined }): string`; `buildExecLine(file: string, args: readonly string[]): string`; `shellQuote(s: string): string`.

- [ ] **Step 1: Write the failing test**

```ts
// packages/salvage/pty/src/claude.test.ts
import { describe, expect, it } from 'vitest'
import { buildClaudeLaunchCommand, buildExecLine, shellQuote } from './claude.js'

describe('buildClaudeLaunchCommand', () => {
  it('uses `command claude` so a zsh alias cannot override profile env (Yantra fix)', () => {
    expect(buildClaudeLaunchCommand()).toBe('command claude')
  })
  it('adds --resume <id>', () => {
    expect(buildClaudeLaunchCommand({ resumeId: '81ac8133-50a6-46ee-8cb7-9ee120db94ad' }))
      .toBe('command claude --resume 81ac8133-50a6-46ee-8cb7-9ee120db94ad')
  })
  it('adds --remote-control when asked', () => {
    expect(buildClaudeLaunchCommand({ resumeId: 'abc-1', remoteControl: true })).toBe('command claude --resume abc-1 --remote-control')
  })
  it('refuses shell-unsafe ids', () => {
    expect(() => buildClaudeLaunchCommand({ resumeId: 'a; rm -rf ~' })).toThrow(/unsafe/)
  })
})

describe('buildExecLine', () => {
  it('execs through `command` with single-quoted args', () => {
    expect(buildExecLine('gemini', ['--resume', 'x y'])).toBe("exec command 'gemini' '--resume' 'x y'")
  })
  it('escapes single quotes', () => expect(shellQuote("it's")).toBe("'it'\\''s'"))
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/salvage-pty exec vitest run src/claude.test.ts`
Expected: FAIL, cannot find module `./claude.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// packages/salvage/pty/src/claude.ts
const SAFE_ID = /^[A-Za-z0-9-]+$/

export interface ClaudeLaunchOptions {
  resumeId?: string | undefined
  remoteControl?: boolean | undefined
}

/**
 * `command claude`, NOT bare `claude`: Rahul's ~/.zshrc aliases `claude` with an env
 * assignment that zsh would expand last, silently overriding profile env (Yantra manager.ts).
 * Profile env is applied to the PTY env, not inlined here.
 */
export function buildClaudeLaunchCommand(o: ClaudeLaunchOptions = {}): string {
  const parts = ['command', 'claude']
  if (o.resumeId !== undefined) {
    if (!SAFE_ID.test(o.resumeId)) throw new Error(`unsafe session id: ${o.resumeId}`)
    parts.push('--resume', o.resumeId)
  }
  if (o.remoteControl === true) parts.push('--remote-control')
  return parts.join(' ')
}

export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
}

/** `exec` replaces the login shell, so the PTY exits with the CLI's exit code. */
export function buildExecLine(file: string, args: readonly string[]): string {
  return ['exec', 'command', shellQuote(file), ...args.map(shellQuote)].join(' ')
}
```

Add `export * from './claude.js'` to `src/index.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/salvage-pty exec vitest run src/claude.test.ts`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add packages/salvage/pty/src
git commit -m "feat(pty): claude --resume/--remote-control and exec line builders"
```

---

### Task 5: Claude session-id capture (poll ~/.claude/sessions)

**Files:**
- Create: `packages/salvage/pty/src/claude-session.ts`
- Modify: `packages/salvage/pty/src/index.ts`
- Test: `packages/salvage/pty/src/claude-session.test.ts`

**Interfaces:**
- Produces:
  ```ts
  interface ClaudeSessionMatch { sessionsDir: string; cwd: string; startedAt: number; startSkewMs: number; claimed: Set<string> }
  findClaudeSession(o: ClaudeSessionMatch): Promise<{ file: string; sessionId: string } | null>
  interface WatchClaudeSessionOptions extends ClaudeSessionMatch { initialDelayMs: number; intervalMs: number; maxAttempts: number }
  interface SessionWatch { result: Promise<string | null>; cancel(): void }
  watchClaudeSessionId(o: WatchClaudeSessionOptions): SessionWatch
  ```

- [ ] **Step 1: Write the failing test**

```ts
// packages/salvage/pty/src/claude-session.test.ts
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { findClaudeSession, watchClaudeSessionId } from './claude-session.js'

const dir = () => mkdtempSync(join(tmpdir(), 'idx-sessions-'))
const write = (d: string, name: string, body: object) => writeFileSync(join(d, name), JSON.stringify(body))
const fast = { initialDelayMs: 0, intervalMs: 5, maxAttempts: 40, startSkewMs: 15_000 }

describe('findClaudeSession', () => {
  it('matches on cwd and a recent startedAt', async () => {
    const d = dir()
    write(d, '1.json', { sessionId: 'old', cwd: '/p', startedAt: 1 })
    write(d, '2.json', { sessionId: 'other-cwd', cwd: '/q', startedAt: 100_000 })
    write(d, '3.json', { sessionId: 'hit', cwd: '/p', startedAt: 100_000 })
    expect(await findClaudeSession({ sessionsDir: d, cwd: '/p', startedAt: 100_000, startSkewMs: 15_000, claimed: new Set() }))
      .toEqual({ file: '3.json', sessionId: 'hit' })
  })
  it('skips claimed files so two tabs in one cwd never swap ids', async () => {
    const d = dir()
    write(d, '3.json', { sessionId: 'hit', cwd: '/p', startedAt: 100_000 })
    expect(await findClaudeSession({ sessionsDir: d, cwd: '/p', startedAt: 100_000, startSkewMs: 15_000, claimed: new Set(['3.json']) })).toBeNull()
  })
  it('tolerates a missing dir and half-written json', async () => {
    const d = dir()
    writeFileSync(join(d, 'x.json'), '{"sessionId":')
    expect(await findClaudeSession({ sessionsDir: d, cwd: '/p', startedAt: 0, startSkewMs: 0, claimed: new Set() })).toBeNull()
    expect(await findClaudeSession({ sessionsDir: join(d, 'nope'), cwd: '/p', startedAt: 0, startSkewMs: 0, claimed: new Set() })).toBeNull()
  })
})

describe('watchClaudeSessionId', () => {
  it('resolves once the session file appears, and claims it', async () => {
    const d = dir(); const claimed = new Set<string>()
    const w = watchClaudeSessionId({ sessionsDir: d, cwd: '/p', startedAt: Date.now(), claimed, ...fast })
    setTimeout(() => write(d, '77.json', { sessionId: 'late', cwd: '/p', startedAt: Date.now() }), 30)
    expect(await w.result).toBe('late')
    expect(claimed.has('77.json')).toBe(true)
  })
  it('resolves null after maxAttempts', async () => {
    const w = watchClaudeSessionId({ sessionsDir: dir(), cwd: '/p', startedAt: 0, claimed: new Set(), ...fast, maxAttempts: 2 })
    expect(await w.result).toBeNull()
  })
  it('cancel resolves null', async () => {
    const w = watchClaudeSessionId({ sessionsDir: dir(), cwd: '/p', startedAt: 0, claimed: new Set(), ...fast, initialDelayMs: 10_000 })
    w.cancel()
    expect(await w.result).toBeNull()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/salvage-pty exec vitest run src/claude-session.test.ts`
Expected: FAIL, cannot find module `./claude-session.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// packages/salvage/pty/src/claude-session.ts
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

export interface ClaudeSessionMatch {
  sessionsDir: string
  cwd: string
  startedAt: number
  startSkewMs: number
  claimed: Set<string>
}

/** ~/.claude/sessions/<pid>.json → { sessionId, cwd, startedAt(ms) } (Claude Code 2.1.x). */
export async function findClaudeSession(o: ClaudeSessionMatch): Promise<{ file: string; sessionId: string } | null> {
  let files: string[]
  try { files = (await readdir(o.sessionsDir)).filter((f) => f.endsWith('.json')).sort() } catch { return null }
  for (const file of files) {
    if (o.claimed.has(file)) continue
    try {
      const s = JSON.parse(await readFile(join(o.sessionsDir, file), 'utf8')) as { sessionId?: unknown; cwd?: unknown; startedAt?: unknown }
      if (typeof s.sessionId === 'string' && s.cwd === o.cwd && typeof s.startedAt === 'number' && s.startedAt > o.startedAt - o.startSkewMs) {
        return { file, sessionId: s.sessionId }
      }
    } catch {
      // half-written file: next tick will see it complete
    }
  }
  return null
}

export interface WatchClaudeSessionOptions extends ClaudeSessionMatch {
  initialDelayMs: number
  intervalMs: number
  maxAttempts: number
}

export interface SessionWatch { result: Promise<string | null>; cancel(): void }

export function watchClaudeSessionId(o: WatchClaudeSessionOptions): SessionWatch {
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancelled = false
  let attempts = 0
  let settle: (v: string | null) => void = () => {}
  const result = new Promise<string | null>((r) => { settle = r })
  const tick = async (): Promise<void> => {
    if (cancelled) return
    attempts++
    const hit = await findClaudeSession(o)
    if (cancelled) return
    if (hit) { o.claimed.add(hit.file); settle(hit.sessionId); return }
    if (attempts >= o.maxAttempts) { settle(null); return }
    timer = setTimeout(() => void tick(), o.intervalMs)
  }
  timer = setTimeout(() => void tick(), o.initialDelayMs)
  return { result, cancel: () => { cancelled = true; clearTimeout(timer); settle(null) } }
}
```

Add `export * from './claude-session.js'` to `src/index.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/salvage-pty exec vitest run src/claude-session.test.ts`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add packages/salvage/pty/src
git commit -m "feat(pty): port Claude session-id capture from Yantra"
```

---

### Task 6: node-pty wrapper, handle types and FakePty

**Files:**
- Create: `packages/salvage/pty/src/spawn.ts`, `packages/salvage/pty/src/testing.ts`
- Modify: `packages/salvage/pty/src/index.ts`
- Test: `packages/salvage/pty/src/spawn.test.ts` (real PTY)

**Interfaces:**
- Produces:
  ```ts
  interface Disposable { dispose(): void }
  interface PtyExit { exitCode: number; signal?: number | undefined }
  interface PtyLike { readonly pid: number; write(d: string): void; resize(c: number, r: number): void; kill(signal?: string): void;
    onData(cb: (d: string) => void): Disposable; onExit(cb: (e: PtyExit) => void): Disposable }
  interface SpawnRequest { file: string; args: string[]; cwd: string; cols: number; rows: number; env: Record<string, string> }
  type SpawnFn = (req: SpawnRequest) => PtyLike
  const nodePtySpawn: SpawnFn
  interface TerminalHandle { terminalId: string; write(d: string): void; kill(): void;
    onData(cb: (d: string) => void): () => void; onInput(cb: (d: string) => void): () => void; onExit(cb: (e: PtyExit) => void): () => void }
  // @idx/salvage-pty/testing
  class FakePty implements PtyLike { static spawned: FakePty[]; static reset(): void; static spawn: SpawnFn; req: SpawnRequest;
    written: string[]; sizes: Array<[number, number]>; killed: boolean; emitData(d: string): void; emitExit(code: number): void }
  ```

- [ ] **Step 1: Write the failing test**

```ts
// packages/salvage/pty/src/spawn.test.ts
import { describe, expect, it } from 'vitest'
import { nodePtySpawn, type PtyLike } from './spawn.js'

function run(args: string[], cols = 80, rows = 24, before?: (p: PtyLike) => void): Promise<{ out: string; code: number }> {
  return new Promise((resolve) => {
    const p = nodePtySpawn({ file: '/bin/sh', args, cwd: process.cwd(), cols, rows, env: { PATH: '/usr/bin:/bin' } })
    let out = ''
    p.onData((d) => { out += d })
    p.onExit((e) => resolve({ out, code: e.exitCode }))
    before?.(p)
  })
}

describe('nodePtySpawn (real PTY)', () => {
  it('streams output and reports the exit code', async () => {
    const r = await run(['-c', 'printf idx-ok; exit 3'])
    expect(r.out).toContain('idx-ok')
    expect(r.code).toBe(3)
  })
  it('is born at the requested size, not 80x24 (Yantra Bug #7)', async () => {
    expect((await run(['-c', 'stty size'], 200, 50)).out).toContain('50 200')
  })
  it('the child sees every resize (Yantra root-cause bug)', async () => {
    const r = await run(['-c', 'sleep 0.3; stty size'], 80, 24, (p) => p.resize(132, 41))
    expect(r.out).toContain('41 132')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/salvage-pty exec vitest run src/spawn.test.ts`
Expected: FAIL, cannot find module `./spawn.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// packages/salvage/pty/src/spawn.ts
import { spawn as ptySpawn } from 'node-pty'

export interface Disposable { dispose(): void }
export interface PtyExit { exitCode: number; signal?: number | undefined }
export interface PtyLike {
  readonly pid: number
  write(data: string): void
  resize(cols: number, rows: number): void
  kill(signal?: string): void
  onData(cb: (data: string) => void): Disposable
  onExit(cb: (e: PtyExit) => void): Disposable
}
export interface SpawnRequest { file: string; args: string[]; cwd: string; cols: number; rows: number; env: Record<string, string> }
export type SpawnFn = (req: SpawnRequest) => PtyLike

/** What a driver (e.g. Gemini) gets back from the host TerminalService. */
export interface TerminalHandle {
  terminalId: string
  write(data: string): void
  kill(): void
  onData(cb: (data: string) => void): () => void
  onInput(cb: (data: string) => void): () => void
  onExit(cb: (e: PtyExit) => void): () => void
}

export const nodePtySpawn: SpawnFn = (req) => {
  const p = ptySpawn(req.file, req.args, { name: 'xterm-256color', cols: req.cols, rows: req.rows, cwd: req.cwd, env: req.env })
  return {
    get pid() { return p.pid },
    write: (d) => p.write(d),
    resize: (c, r) => { try { p.resize(c, r) } catch { /* pty already exited */ } },
    kill: (s) => { try { p.kill(s) } catch { /* already dead */ } },
    onData: (cb) => p.onData(cb),
    onExit: (cb) => p.onExit(({ exitCode, signal }) => cb(signal === undefined ? { exitCode } : { exitCode, signal })),
  }
}
```

```ts
// packages/salvage/pty/src/testing.ts
import type { Disposable, PtyExit, PtyLike, SpawnFn, SpawnRequest } from './spawn.js'

export class FakePty implements PtyLike {
  static spawned: FakePty[] = []
  static reset(): void { FakePty.spawned = [] }
  static spawn: SpawnFn = (req) => new FakePty(req)

  readonly pid = 4242
  readonly req: SpawnRequest
  written: string[] = []
  sizes: Array<[number, number]> = []
  killed = false
  readonly #data = new Set<(d: string) => void>()
  readonly #exit = new Set<(e: PtyExit) => void>()

  constructor(req: SpawnRequest) { this.req = req; FakePty.spawned.push(this) }
  write(d: string): void { this.written.push(d) }
  resize(c: number, r: number): void { this.sizes.push([c, r]) }
  kill(): void { this.killed = true }
  onData(cb: (d: string) => void): Disposable { this.#data.add(cb); return { dispose: () => { this.#data.delete(cb) } } }
  onExit(cb: (e: PtyExit) => void): Disposable { this.#exit.add(cb); return { dispose: () => { this.#exit.delete(cb) } } }
  emitData(d: string): void { for (const cb of this.#data) cb(d) }
  emitExit(code: number): void { for (const cb of this.#exit) cb({ exitCode: code }) }
}
```

Add `export * from './spawn.js'` to `src/index.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/salvage-pty exec vitest run src/spawn.test.ts`
Expected: PASS (3 tests). If it fails with `posix_spawnp failed`, re-run `node packages/salvage/pty/scripts/fix-spawn-helper.mjs`.

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add packages/salvage/pty/src
git commit -m "feat(pty): node-pty 1.1 wrapper with real-PTY size tests and FakePty"
```

---

### Task 7: Host launch planning (shell / claude / handoff / command)

**Files:**
- Modify: `apps/host/package.json` (deps: `pnpm --filter @idx/host add @idx/salvage-pty@workspace:* @idx/adapter-gemini@workspace:* chokidar@5.0.0 ignore@7.0.12`). Add `@idx/adapter-gemini` in Task 20 if that package does not exist yet. Ensure `apps/host/vitest.config.ts` has `resolve.conditions` and `ssr.resolve.conditions` set to `['@idx/source']`.
- Create: `apps/host/src/terminal/launch-plan.ts`
- Test: `apps/host/src/terminal/launch-plan.test.ts`

**Interfaces:**
- Consumes: `TerminalOpenParams` (Task 1), `buildClaudeLaunchCommand`, `buildExecLine` (Task 4).
- Produces: `interface HandoffTarget { providerSessionId: string; cwd: string; profileId?: string | undefined }`; `interface LaunchPlan { cwd: string; profileId: string | undefined; launchLine: string | undefined; captureClaude: boolean }`; `planLaunch(p: TerminalOpenParams, deps: { pauseChatForHandoff(sessionId: string): Promise<HandoffTarget> }): Promise<LaunchPlan>`.

- [ ] **Step 1: Write the failing test**

```ts
// apps/host/src/terminal/launch-plan.test.ts
import { describe, expect, it, vi } from 'vitest'
import { planLaunch } from './launch-plan.js'

const base = { projectId: 'p', cwd: '/proj', cols: 100, rows: 30, profileId: 'personal' }
const noHandoff = { pauseChatForHandoff: vi.fn() }

describe('planLaunch', () => {
  it('shell: no launch line', async () => {
    expect(await planLaunch(base, noHandoff)).toEqual({ cwd: '/proj', profileId: 'personal', launchLine: undefined, captureClaude: false })
  })
  it('new claude: captures the session id', async () => {
    const p = await planLaunch({ ...base, launch: { type: 'claude' } }, noHandoff)
    expect(p).toMatchObject({ launchLine: 'command claude', captureClaude: true })
  })
  it('claude resume: no capture needed', async () => {
    const p = await planLaunch({ ...base, launch: { type: 'claude', resumeId: 'abc-1', remoteControl: true } }, noHandoff)
    expect(p).toMatchObject({ launchLine: 'command claude --resume abc-1 --remote-control', captureClaude: false })
  })
  it('handoff pauses the chat driver first and resumes its provider session', async () => {
    const order: string[] = []
    const pauseChatForHandoff = vi.fn(async (sid: string) => { order.push(`pause:${sid}`); return { providerSessionId: 'prov-9', cwd: '/real', profileId: 'bedrock' } })
    const p = await planLaunch({ ...base, launch: { type: 'claude-handoff', sessionId: 's1' } }, { pauseChatForHandoff })
    order.push('planned')
    expect(order).toEqual(['pause:s1', 'planned'])
    expect(p).toEqual({ cwd: '/real', profileId: 'bedrock', launchLine: 'command claude --resume prov-9', captureClaude: false })
  })
  it('command: exec line', async () => {
    const p = await planLaunch({ ...base, launch: { type: 'command', file: 'gemini', args: ['--resume', 'u'] } }, noHandoff)
    expect(p.launchLine).toBe("exec command 'gemini' '--resume' 'u'")
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run src/terminal/launch-plan.test.ts`
Expected: FAIL, cannot find module `./launch-plan.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/host/src/terminal/launch-plan.ts
import { buildClaudeLaunchCommand, buildExecLine } from '@idx/salvage-pty'
import type { TerminalOpenParams } from '@idx/protocol'

export interface HandoffTarget { providerSessionId: string; cwd: string; profileId?: string | undefined }
export interface LaunchPlan { cwd: string; profileId: string | undefined; launchLine: string | undefined; captureClaude: boolean }
export interface LaunchDeps { pauseChatForHandoff(sessionId: string): Promise<HandoffTarget> }

export async function planLaunch(p: TerminalOpenParams, deps: LaunchDeps): Promise<LaunchPlan> {
  const launch = p.launch ?? { type: 'shell' as const }
  switch (launch.type) {
    case 'shell':
      return { cwd: p.cwd, profileId: p.profileId, launchLine: undefined, captureClaude: false }
    case 'claude':
      return {
        cwd: p.cwd, profileId: p.profileId,
        launchLine: buildClaudeLaunchCommand({ resumeId: launch.resumeId, remoteControl: launch.remoteControl }),
        captureClaude: launch.resumeId === undefined,
      }
    case 'claude-handoff': {
      // One-writer rule (spec §6): the chat driver is paused before the terminal resumes the session.
      const t = await deps.pauseChatForHandoff(launch.sessionId)
      return {
        cwd: t.cwd, profileId: t.profileId ?? p.profileId,
        launchLine: buildClaudeLaunchCommand({ resumeId: t.providerSessionId, remoteControl: launch.remoteControl }),
        captureClaude: false,
      }
    }
    case 'command':
      return { cwd: p.cwd, profileId: p.profileId, launchLine: buildExecLine(launch.file, launch.args), captureClaude: false }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run src/terminal/launch-plan.test.ts`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add apps/host pnpm-lock.yaml
git commit -m "feat(host): terminal launch planning incl. paused-chat claude handoff"
```

---

### Task 8: Host TerminalService

**Files:**
- Create: `apps/host/src/terminal/terminal-service.ts`
- Test: `apps/host/src/terminal/terminal-service.test.ts`

**Interfaces:**
- Consumes: `planLaunch`, `HandoffTarget` (Task 7); `ScrollbackBuffer`, `buildPtyEnv`, `loadEnvFile`, `resolveCwd`, `watchClaudeSessionId`, `PtyLike`, `SpawnFn`, `SessionWatch`, `TerminalHandle`, `PtyExit` (Tasks 2–6); `TERMINAL`, `CLAUDE_SESSION_POLL`, `TerminalOpenParams`, `TerminalOpenResult`, `TerminalDataEvent` (Task 1).
- Produces:
  ```ts
  interface TerminalTimings { launchDelayMs; flushMs; quickDeathMs; scrollbackLines; claudePoll: { initialDelayMs; intervalMs; maxAttempts; startSkewMs } }
  interface TerminalServiceDeps { spawn: SpawnFn; emit(e: TerminalDataEvent): void; profileEnv(id: string | undefined): Promise<Record<string,string>>;
    pauseChatForHandoff(sessionId: string): Promise<HandoffTarget>; onClaudeSession?; onDimsChanged?; home?; shell?; baseEnv?; exists?; now?; timings?: Partial<TerminalTimings>; sessionsDir? }
  class TerminalService { has(id): boolean; open(p: TerminalOpenParams): Promise<TerminalOpenResult>; openHandle(p: TerminalOpenParams): Promise<TerminalHandle>;
    write(id, data): void; resize(id, cols, rows): void; close(id): void; closeAll(): void }
  ```

- [ ] **Step 1: Write the failing test**

```ts
// apps/host/src/terminal/terminal-service.test.ts
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakePty } from '@idx/salvage-pty/testing'
import type { TerminalDataEvent } from '@idx/protocol'
import { TerminalService, type TerminalServiceDeps } from './terminal-service.js'

let events: TerminalDataEvent[]
let clock: number
const timings = { launchDelayMs: 5, flushMs: 1, quickDeathMs: 50, scrollbackLines: 5000,
  claudePoll: { initialDelayMs: 0, intervalMs: 5, maxAttempts: 40, startSkewMs: 15_000 } }

function make(over: Partial<TerminalServiceDeps> = {}): TerminalService {
  return new TerminalService({
    spawn: FakePty.spawn, emit: (e) => events.push(e),
    profileEnv: async (id) => (id === 'bedrock' ? { CLAUDE_CODE_USE_BEDROCK: '1' } : {}),
    pauseChatForHandoff: async () => ({ providerSessionId: 'prov-1', cwd: '/proj' }),
    home: '/home/me', shell: '/bin/zsh', baseEnv: { PATH: '/bin' }, exists: () => true,
    now: () => clock, timings, ...over,
  })
}
const params = { terminalId: 't1', projectId: 'p1', cwd: '/proj', cols: 140, rows: 45 }
const last = () => { const p = FakePty.spawned.at(-1); if (!p) throw new Error('no pty'); return p }

beforeEach(() => { FakePty.reset(); events = []; clock = 1_000 })

describe('TerminalService', () => {
  it('spawns a login shell at the requested size with profile env', async () => {
    const svc = make()
    const r = await svc.open({ ...params, profileId: 'bedrock' })
    expect(r).toMatchObject({ terminalId: 't1', reattached: false, cols: 140, rows: 45, replay: '' })
    expect(last().req).toMatchObject({ file: '/bin/zsh', args: ['--login'], cols: 140, rows: 45, cwd: '/proj' })
    expect(last().req.env).toMatchObject({ CLAUDE_CODE_USE_BEDROCK: '1', IDX_TERMINAL_ID: 't1' })
  })

  it('batches data with absolute offsets', async () => {
    const svc = make(); await svc.open(params)
    last().emitData('ab'); last().emitData('cd')
    await vi.waitFor(() => expect(events).toEqual([{ terminalId: 't1', offset: 0, data: 'abcd' }]))
    last().emitData('e')
    await vi.waitFor(() => expect(events.at(-1)).toEqual({ terminalId: 't1', offset: 4, data: 'e' }))
  })

  it('survives window close: reopening the same id replays scrollback without respawning', async () => {
    const svc = make(); await svc.open(params)
    last().emitData('hello\r\n')
    const again = await svc.open({ ...params, cols: 90, rows: 20 })
    expect(again).toMatchObject({ terminalId: 't1', reattached: true, replay: 'hello\r\n', replayEnd: 7 })
    expect(FakePty.spawned).toHaveLength(1)
  })

  it('resize always reaches the PTY; onDimsChanged only on change', async () => {
    const onDimsChanged = vi.fn()
    const svc = make({ onDimsChanged }); await svc.open(params)
    svc.resize('t1', 100, 30); svc.resize('t1', 100, 30)
    expect(last().sizes).toEqual([[100, 30], [100, 30]])
    expect(onDimsChanged).toHaveBeenCalledTimes(1)
  })

  it('close kills and a late exit emits nothing', async () => {
    const svc = make(); await svc.open(params)
    const p = last(); svc.close('t1'); p.emitExit(0)
    expect(p.killed).toBe(true)
    expect(svc.has('t1')).toBe(false)
    expect(events.some((e) => e.exit)).toBe(false)
  })

  it('quick death retries once at the last-known size, then reports exit', async () => {
    const svc = make(); await svc.open(params)
    svc.resize('t1', 120, 33)
    last().emitExit(1)
    expect(FakePty.spawned).toHaveLength(2)
    expect(last().req).toMatchObject({ cols: 120, rows: 33 })
    last().emitExit(1)
    expect(events.at(-1)).toEqual({ terminalId: 't1', exit: { exitCode: 1 } })
    expect(svc.has('t1')).toBe(false)
  })

  it('a normal exit after the quick-death window is reported', async () => {
    const svc = make(); await svc.open(params)
    clock += 10_000; last().emitExit(0)
    expect(FakePty.spawned).toHaveLength(1)
    expect(events.at(-1)).toEqual({ terminalId: 't1', exit: { exitCode: 0 } })
  })

  it('missing cwd falls back to home with a visible notice', async () => {
    const svc = make({ exists: () => false }); const r = await svc.open(params)
    expect(last().req.cwd).toBe('/home/me')
    const again = await svc.open(params)
    expect(again.replay).toContain('Directory not found')
    expect(r.terminalId).toBe('t1')
  })

  it('new claude terminal writes the launch line and captures the session id', async () => {
    const sessionsDir = mkdtempSync(join(tmpdir(), 'idx-s-'))
    const onClaudeSession = vi.fn()
    const svc = make({ sessionsDir, onClaudeSession })
    await svc.open({ ...params, launch: { type: 'claude' } })
    await vi.waitFor(() => expect(last().written).toEqual(['command claude\r']))
    writeFileSync(join(sessionsDir, '9.json'), JSON.stringify({ sessionId: 'cap-1', cwd: '/proj', startedAt: 2_000 }))
    await vi.waitFor(() => expect(onClaudeSession).toHaveBeenCalledWith('t1', 'cap-1'))
    expect(events).toContainEqual({ terminalId: 't1', providerSessionId: 'cap-1' })
  })

  it('handoff resumes the paused chat session with --remote-control', async () => {
    const pauseChatForHandoff = vi.fn(async () => ({ providerSessionId: 'prov-7', cwd: '/proj' }))
    const svc = make({ pauseChatForHandoff })
    await svc.open({ ...params, launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: true } })
    expect(pauseChatForHandoff).toHaveBeenCalledWith('s1')
    await vi.waitFor(() => expect(last().written).toEqual(['command claude --resume prov-7 --remote-control\r']))
  })

  it('openHandle exposes data, input and exit', async () => {
    const svc = make()
    const h = await svc.openHandle({ ...params, launch: { type: 'command', file: 'gemini', args: [] } })
    const data: string[] = []; const input: string[] = []; const exits: number[] = []
    h.onData((d) => data.push(d)); h.onInput((d) => input.push(d)); h.onExit((e) => exits.push(e.exitCode))
    last().emitData('x'); h.write('hi\r'); clock += 10_000; last().emitExit(0)
    expect(data).toEqual(['x']); expect(input).toEqual(['hi\r']); expect(exits).toEqual([0])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run src/terminal/terminal-service.test.ts`
Expected: FAIL, cannot find module `./terminal-service.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/host/src/terminal/terminal-service.ts
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  ScrollbackBuffer, buildPtyEnv, loadEnvFile, resolveCwd, watchClaudeSessionId,
  type PtyExit, type PtyLike, type SessionWatch, type SpawnFn, type TerminalHandle,
} from '@idx/salvage-pty'
import { CLAUDE_SESSION_POLL, TERMINAL, type TerminalDataEvent, type TerminalOpenParams, type TerminalOpenResult } from '@idx/protocol'
import { planLaunch, type HandoffTarget, type LaunchPlan } from './launch-plan.js'

export interface TerminalTimings {
  launchDelayMs: number
  flushMs: number
  quickDeathMs: number
  scrollbackLines: number
  claudePoll: { initialDelayMs: number; intervalMs: number; maxAttempts: number; startSkewMs: number }
}
export const DEFAULT_TIMINGS: TerminalTimings = {
  launchDelayMs: TERMINAL.launchDelayMs,
  flushMs: TERMINAL.flushMs,
  quickDeathMs: TERMINAL.quickDeathMs,
  scrollbackLines: TERMINAL.scrollbackLines,
  claudePoll: {
    initialDelayMs: CLAUDE_SESSION_POLL.initialDelayMs, intervalMs: CLAUDE_SESSION_POLL.intervalMs,
    maxAttempts: CLAUDE_SESSION_POLL.maxAttempts, startSkewMs: CLAUDE_SESSION_POLL.startSkewMs,
  },
}

export interface TerminalServiceDeps {
  spawn: SpawnFn
  emit(e: TerminalDataEvent): void
  profileEnv(profileId: string | undefined): Promise<Record<string, string>>
  pauseChatForHandoff(sessionId: string): Promise<HandoffTarget>
  onClaudeSession?: ((terminalId: string, providerSessionId: string) => void) | undefined
  onDimsChanged?: ((terminalId: string, cols: number, rows: number) => void) | undefined
  home?: string | undefined
  shell?: string | undefined
  baseEnv?: NodeJS.ProcessEnv | undefined
  exists?: ((p: string) => boolean) | undefined
  now?: (() => number) | undefined
  timings?: Partial<TerminalTimings> | undefined
  sessionsDir?: string | undefined
}

interface Entry {
  id: string
  projectId: string
  plan: LaunchPlan
  env: Record<string, string>
  cols: number
  rows: number
  pty: PtyLike
  scrollback: ScrollbackBuffer
  total: number
  createdAt: number
  retried: boolean
  watch: SessionWatch | undefined
  timers: Array<ReturnType<typeof setTimeout>>
  dataL: Set<(d: string) => void>
  inputL: Set<(d: string) => void>
  exitL: Set<(e: PtyExit) => void>
}

/** Host-owned PTYs. Windows never own a PTY; reopening a live id replays scrollback (spec §4, §8). */
export class TerminalService {
  readonly #deps: TerminalServiceDeps
  readonly #t: TerminalTimings
  readonly #terms = new Map<string, Entry>()
  readonly #pending = new Map<string, { offset: number; chunks: string[] }>()
  readonly #claimed = new Set<string>()
  #flushTimer: ReturnType<typeof setTimeout> | null = null

  constructor(deps: TerminalServiceDeps) {
    this.#deps = deps
    this.#t = { ...DEFAULT_TIMINGS, ...deps.timings }
  }

  has(id: string): boolean { return this.#terms.has(id) }

  async open(p: TerminalOpenParams): Promise<TerminalOpenResult> {
    if (p.terminalId !== undefined) {
      const live = this.#terms.get(p.terminalId)
      if (live) return this.#result(live, true)
    }
    const plan = await planLaunch(p, this.#deps)
    const env = await this.#deps.profileEnv(plan.profileId)
    const id = p.terminalId ?? randomUUID()
    const raced = this.#terms.get(id)
    if (raced) return this.#result(raced, true)
    return this.#result(this.#spawn(id, p.projectId, plan, env, p.cols, p.rows, undefined), false)
  }

  async openHandle(p: TerminalOpenParams): Promise<TerminalHandle> {
    const r = await this.open(p)
    const e = this.#terms.get(r.terminalId)
    if (!e) throw new Error(`terminal ${r.terminalId} exited during open`)
    return {
      terminalId: e.id,
      write: (d) => this.write(e.id, d),
      kill: () => this.close(e.id),
      onData: (cb) => { e.dataL.add(cb); return () => { e.dataL.delete(cb) } },
      onInput: (cb) => { e.inputL.add(cb); return () => { e.inputL.delete(cb) } },
      onExit: (cb) => { e.exitL.add(cb); return () => { e.exitL.delete(cb) } },
    }
  }

  write(id: string, data: string): void {
    const e = this.#terms.get(id)
    if (!e) return
    e.pty.write(data)
    for (const l of e.inputL) l(data)
  }

  resize(id: string, cols: number, rows: number): void {
    const e = this.#terms.get(id)
    if (!e) return
    if (e.cols !== cols || e.rows !== rows) {
      e.cols = cols
      e.rows = rows
      this.#deps.onDimsChanged?.(id, cols, rows)
    }
    e.pty.resize(cols, rows)
  }

  close(id: string): void {
    const e = this.#terms.get(id)
    if (!e) return
    this.#terms.delete(id)
    this.#pending.delete(id)
    this.#dispose(e)
    e.pty.kill()
  }

  closeAll(): void { for (const id of [...this.#terms.keys()]) this.close(id) }

  #now(): number { return (this.#deps.now ?? Date.now)() }

  #result(e: Entry, reattached: boolean): TerminalOpenResult {
    return { terminalId: e.id, replay: e.scrollback.snapshot(), replayEnd: e.total, cols: e.cols, rows: e.rows, reattached }
  }

  #spawn(id: string, projectId: string, plan: LaunchPlan, env: Record<string, string>, cols: number, rows: number, prior: Entry | undefined): Entry {
    const home = this.#deps.home ?? homedir()
    const { cwd, missing } = resolveCwd(plan.cwd, home, this.#deps.exists ?? existsSync)
    const ptyEnv = buildPtyEnv({ base: this.#deps.baseEnv ?? process.env, projectEnv: loadEnvFile(cwd), profileEnv: env, projectPath: plan.cwd, terminalId: id })
    // Spawned at the caller's (or last-known) size: never 80x24 by default (Yantra Bug #7).
    const pty = this.#deps.spawn({ file: this.#deps.shell ?? TERMINAL.defaultShell, args: ['--login'], cwd, cols, rows, env: ptyEnv })
    const now = this.#now()
    const e: Entry = prior ?? {
      id, projectId, plan, env, cols, rows, pty,
      scrollback: new ScrollbackBuffer(this.#t.scrollbackLines, TERMINAL.maxPartialLineChars),
      total: 0, createdAt: now, retried: false, watch: undefined, timers: [],
      dataL: new Set(), inputL: new Set(), exitL: new Set(),
    }
    e.pty = pty
    e.createdAt = now
    this.#terms.set(id, e)
    if (missing && !prior) {
      this.#push(e, `\r\n\x1b[31mDirectory not found:\x1b[0m ${plan.cwd}\r\nOpened in your home folder instead.\r\n\r\n`)
    }
    pty.onData((d) => this.#push(e, d))
    pty.onExit((x) => this.#onExit(e, pty, x))
    if (plan.launchLine !== undefined) {
      const line = plan.launchLine
      e.timers.push(setTimeout(() => { if (e.pty === pty && this.#terms.get(id) === e) pty.write(`${line}\r`) }, this.#t.launchDelayMs))
    }
    if (plan.captureClaude && e.watch === undefined) {
      const w = watchClaudeSessionId({
        sessionsDir: this.#deps.sessionsDir ?? join(home, CLAUDE_SESSION_POLL.sessionsSubdir),
        cwd: plan.cwd, startedAt: now, claimed: this.#claimed, ...this.#t.claudePoll,
      })
      e.watch = w
      void w.result.then((sid) => {
        if (sid === null || this.#terms.get(id) !== e) return
        this.#deps.onClaudeSession?.(id, sid)
        this.#deps.emit({ terminalId: id, providerSessionId: sid })
      })
    }
    return e
  }

  #push(e: Entry, d: string): void {
    const offset = e.total
    e.total += d.length
    e.scrollback.append(d)
    for (const l of e.dataL) l(d)
    const p = this.#pending.get(e.id)
    if (p) p.chunks.push(d)
    else this.#pending.set(e.id, { offset, chunks: [d] })
    if (!this.#flushTimer) {
      this.#flushTimer = setTimeout(() => { this.#flushTimer = null; this.#flush() }, this.#t.flushMs)
    }
  }

  #flush(): void {
    for (const [terminalId, p] of this.#pending) this.#deps.emit({ terminalId, offset: p.offset, data: p.chunks.join('') })
    this.#pending.clear()
  }

  #onExit(e: Entry, pty: PtyLike, x: PtyExit): void {
    if (this.#terms.get(e.id) !== e || e.pty !== pty) return // closed or already replaced
    if (!e.retried && this.#now() - e.createdAt < this.#t.quickDeathMs) {
      e.retried = true
      this.#spawn(e.id, e.projectId, e.plan, e.env, e.cols, e.rows, e)
      return
    }
    this.#flush()
    this.#terms.delete(e.id)
    this.#dispose(e)
    this.#deps.emit({ terminalId: e.id, exit: x })
    for (const l of e.exitL) l(x)
  }

  #dispose(e: Entry): void {
    e.watch?.cancel()
    for (const t of e.timers) clearTimeout(t)
    e.timers = []
  }
}
```

Kill-vs-crash race: Yantra used tombstones. Here `close()` removes the entry before killing, and `#onExit` ignores any PTY that is no longer the entry's current one, so tombstones are not needed.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run src/terminal/terminal-service.test.ts`
Expected: PASS (11 tests)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add apps/host/src/terminal
git commit -m "feat(host): TerminalService with replay, offsets, quick-death retry, claude capture"
```

---

### Task 9: ProfileService

**Files:**
- Create: `apps/host/src/profiles/profile-service.ts`
- Test: `apps/host/src/profiles/profile-service.test.ts`

**Interfaces:**
- Consumes: `ProfilesFileSchema`, `Profile`, `PROFILES` (Task 1).
- Produces: `defaultProfilesPath(home?: string): string`; `SEED_PROFILES: readonly Profile[]`; `class ProfilesFileError extends Error { file: string }`; `class ProfileService { constructor(file?: string); list(): Promise<Profile[]>; listPublic(): Promise<Profile[]>; get(id: string): Promise<Profile>; envFor(id: string | undefined): Promise<Record<string,string>>; invalidate(): void }`; `pickModelAlias(models: readonly { value: string }[], preferred?: string | undefined): string | undefined`.

- [ ] **Step 1: Write the failing test**

```ts
// apps/host/src/profiles/profile-service.test.ts
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ProfileService, ProfilesFileError, SEED_PROFILES, defaultProfilesPath, pickModelAlias } from './profile-service.js'

const tmp = () => mkdtempSync(join(tmpdir(), 'idx-prof-'))

describe('ProfileService', () => {
  it('defaults to ~/Library/Application Support/IDX/profiles.json', () => {
    expect(defaultProfilesPath('/Users/x')).toBe('/Users/x/Library/Application Support/IDX/profiles.json')
  })
  it('seeds personal (no env), bedrock and gemini when missing', async () => {
    const file = join(tmp(), 'nested', 'profiles.json')
    const list = await new ProfileService(file).list()
    expect(list.map((p) => p.id)).toEqual(['personal', 'bedrock', 'gemini'])
    expect(list[0]?.env).toEqual({})
    expect(list[1]?.env).toEqual({ CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'us-east-1' })
    expect(list[2]?.provider).toBe('gemini')
    expect(JSON.parse(readFileSync(file, 'utf8')).version).toBe(1)
  })
  it('never seeds a model id', () => { for (const p of SEED_PROFILES) expect(p.model).toBeUndefined() })
  it('reads user edits', async () => {
    const d = tmp(); const file = join(d, 'profiles.json')
    writeFileSync(file, JSON.stringify({ version: 1, profiles: [{ id: 'work', label: 'Work', provider: 'claude', env: { X: '1' } }] }))
    expect((await new ProfileService(file).list()).map((p) => p.id)).toEqual(['work'])
  })
  it('throws ProfilesFileError on invalid content and leaves it untouched', async () => {
    const d = tmp(); const file = join(d, 'profiles.json'); writeFileSync(file, '{oops')
    await expect(new ProfileService(file).list()).rejects.toBeInstanceOf(ProfilesFileError)
    expect(readFileSync(file, 'utf8')).toBe('{oops')
  })
  it('envFor(undefined) is the personal env; unknown id throws', async () => {
    const svc = new ProfileService(join(tmp(), 'p.json'))
    expect(await svc.envFor(undefined)).toEqual({})
    expect(await svc.envFor('bedrock')).toMatchObject({ CLAUDE_CODE_USE_BEDROCK: '1' })
    await expect(svc.envFor('nope')).rejects.toThrow(/Unknown profile/)
  })
  it('listPublic redacts secret-looking values', async () => {
    const d = tmp(); mkdirSync(d, { recursive: true }); const file = join(d, 'profiles.json')
    writeFileSync(file, JSON.stringify({ version: 1, profiles: [{ id: 'gemini', label: 'G', provider: 'gemini', env: { GEMINI_API_KEY: 'sk-123', REGION: 'x' } }] }))
    const [p] = await new ProfileService(file).listPublic()
    expect(p?.env).toEqual({ GEMINI_API_KEY: '••••', REGION: 'x' })
  })
})

describe('pickModelAlias', () => {
  const models = [{ value: 'default' }, { value: 'opus' }]
  it('keeps a preferred alias that exists', () => expect(pickModelAlias(models, 'opus')).toBe('opus'))
  it('falls back to default, then the first', () => {
    expect(pickModelAlias(models, 'gone')).toBe('default')
    expect(pickModelAlias([{ value: 'a' }])).toBe('a')
    expect(pickModelAlias([])).toBeUndefined()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run src/profiles/profile-service.test.ts`
Expected: FAIL, cannot find module `./profile-service.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/host/src/profiles/profile-service.ts
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { PROFILES, ProfilesFileSchema, type Profile, type ProfilesFile } from '@idx/protocol'

export function defaultProfilesPath(home: string = homedir()): string {
  return join(home, ...PROFILES.supportDirSegments, PROFILES.fileName)
}

/** No model IDs here: the model is an alias picked from supportedModels() at runtime. */
export const SEED_PROFILES: readonly Profile[] = [
  { id: 'personal', label: 'Personal', provider: 'claude', env: {} },
  { id: 'bedrock', label: 'Bedrock', provider: 'claude', env: { CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'us-east-1' } },
  { id: 'gemini', label: 'Gemini', provider: 'gemini', env: {} },
]

export class ProfilesFileError extends Error {
  readonly file: string
  constructor(file: string, cause: unknown) {
    super(`Invalid profiles file at ${file}: ${cause instanceof Error ? cause.message : String(cause)}`)
    this.file = file
  }
}

const SECRET_KEY = /(KEY|TOKEN|SECRET|PASSWORD)/i

export class ProfileService {
  readonly #file: string
  #cache: Profile[] | null = null

  constructor(file: string = defaultProfilesPath()) { this.#file = file }

  async list(): Promise<Profile[]> {
    if (this.#cache) return this.#cache
    let text: string
    try {
      text = await readFile(this.#file, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      const seeded = SEED_PROFILES.map((p) => ({ ...p, env: { ...p.env } }))
      await this.#write({ version: 1, profiles: seeded })
      this.#cache = seeded
      return seeded
    }
    try {
      this.#cache = ProfilesFileSchema.parse(JSON.parse(text)).profiles
    } catch (err) {
      throw new ProfilesFileError(this.#file, err)
    }
    return this.#cache
  }

  async listPublic(): Promise<Profile[]> {
    return (await this.list()).map((p) => ({
      ...p,
      env: Object.fromEntries(Object.entries(p.env).map(([k, v]) => [k, SECRET_KEY.test(k) ? '••••' : v])),
    }))
  }

  async get(id: string): Promise<Profile> {
    const p = (await this.list()).find((x) => x.id === id)
    if (!p) throw new Error(`Unknown profile "${id}"`)
    return p
  }

  async envFor(id: string | undefined): Promise<Record<string, string>> {
    return { ...(await this.get(id ?? 'personal')).env }
  }

  invalidate(): void { this.#cache = null }

  async #write(data: ProfilesFile): Promise<void> {
    await mkdir(dirname(this.#file), { recursive: true })
    const tmp = `${this.#file}.${process.pid}.tmp`
    await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
    await rename(tmp, this.#file)
  }
}

export function pickModelAlias(models: readonly { value: string }[], preferred?: string | undefined): string | undefined {
  if (preferred !== undefined && models.some((m) => m.value === preferred)) return preferred
  return models.find((m) => m.value === 'default')?.value ?? models[0]?.value
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run src/profiles/profile-service.test.ts`
Expected: PASS (10 tests)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add apps/host/src/profiles
git commit -m "feat(host): profiles.json service seeded with personal, bedrock, gemini"
```

---

### Task 10: Files tree with ignore rules and root guard

**Files:**
- Create: `apps/host/src/files/ignore.ts`, `apps/host/src/files/files-service.ts`
- Test: `apps/host/src/files/files-tree.test.ts`

**Interfaces:**
- Consumes: `FILES`, `FilesTreeParams`, `FilesTreeResult`, `FileEntry` (Task 1).
- Produces: `loadIgnore(root: string): Promise<Ignore>`; `isIgnored(ig: Ignore, rel: string, isDir: boolean): boolean`; `class PathOutsideRootError extends Error`; `resolveInside(root: string, rel: string): string`; `class FilesService { constructor(o?: { readMaxBytes?: number; treeMaxEntries?: number }); tree(p: FilesTreeParams): Promise<FilesTreeResult> }` (`read` added in Task 11).

- [ ] **Step 1: Write the failing test**

```ts
// apps/host/src/files/files-tree.test.ts
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { FilesService, PathOutsideRootError } from './files-service.js'

let root: string
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'idx-tree-'))
  mkdirSync(join(root, 'src')); writeFileSync(join(root, 'src', 'a.ts'), 'x')
  mkdirSync(join(root, 'node_modules')); writeFileSync(join(root, 'node_modules', 'x.js'), 'x')
  writeFileSync(join(root, '.gitignore'), 'secret.txt\n')
  writeFileSync(join(root, 'secret.txt'), 's'); writeFileSync(join(root, 'B.md'), '# b')
})

describe('FilesService.tree', () => {
  it('lists dirs first, applies default + .gitignore rules', async () => {
    const r = await new FilesService().tree({ root, dir: '', depth: 1 })
    expect(r.entries.map((e) => e.path)).toEqual(['src', '.gitignore', 'B.md'])
    expect(r.entries[0]).toMatchObject({ kind: 'dir', size: 0 })
    expect(r.truncated).toBe(false)
  })
  it('recurses to depth', async () => {
    const r = await new FilesService().tree({ root, dir: '', depth: 2 })
    expect(r.entries.map((e) => e.path)).toEqual(['src', 'src/a.ts', '.gitignore', 'B.md'])
  })
  it('lists a subdirectory', async () => {
    expect((await new FilesService().tree({ root, dir: 'src', depth: 1 })).entries.map((e) => e.path)).toEqual(['src/a.ts'])
  })
  it('truncates at the entry cap', async () => {
    const r = await new FilesService({ treeMaxEntries: 2 }).tree({ root, dir: '', depth: 2 })
    expect(r.entries).toHaveLength(2); expect(r.truncated).toBe(true)
  })
  it('refuses paths outside the root', async () => {
    await expect(new FilesService().tree({ root, dir: '../', depth: 1 })).rejects.toBeInstanceOf(PathOutsideRootError)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run src/files/files-tree.test.ts`
Expected: FAIL, cannot find module `./files-service.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/host/src/files/ignore.ts
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import ignore, { type Ignore } from 'ignore'
import { FILES } from '@idx/protocol'

/** Default ignores + the project's root .gitignore (nested .gitignore files are out of scope for v1). */
export async function loadIgnore(root: string): Promise<Ignore> {
  const ig = ignore().add([...FILES.defaultIgnores])
  try { ig.add(await readFile(join(root, '.gitignore'), 'utf8')) } catch { /* no .gitignore */ }
  return ig
}

export function isIgnored(ig: Ignore, rel: string, isDir: boolean): boolean {
  if (rel === '') return false
  return ig.ignores(isDir ? `${rel}/` : rel)
}
```

If TS rejects the default import under NodeNext, use `import ignoreModule from 'ignore'` and `const ignore = ignoreModule as unknown as (typeof import('ignore'))['default']`, then re-run typecheck.

```ts
// apps/host/src/files/files-service.ts
import type { Dirent } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { FILES, type FileEntry, type FilesTreeParams, type FilesTreeResult } from '@idx/protocol'
import { isIgnored, loadIgnore } from './ignore.js'

export class PathOutsideRootError extends Error {
  constructor(rel: string) { super(`Path escapes the project root: ${rel}`) }
}

export function resolveInside(root: string, rel: string): string {
  const r = resolve(root)
  const abs = resolve(r, rel)
  if (abs !== r && !abs.startsWith(r + sep)) throw new PathOutsideRootError(rel)
  return abs
}

const byDirThenName = (a: Dirent, b: Dirent): number =>
  a.isDirectory() === b.isDirectory()
    ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    : a.isDirectory() ? -1 : 1

export interface FilesServiceOptions { readMaxBytes?: number | undefined; treeMaxEntries?: number | undefined }

export class FilesService {
  protected readonly readMaxBytes: number
  readonly #treeMax: number

  constructor(o: FilesServiceOptions = {}) {
    this.readMaxBytes = o.readMaxBytes ?? FILES.readMaxBytes
    this.#treeMax = o.treeMaxEntries ?? FILES.treeMaxEntries
  }

  async tree(p: FilesTreeParams): Promise<FilesTreeResult> {
    const ig = await loadIgnore(p.root)
    const entries: FileEntry[] = []
    let truncated = false
    const walk = async (relDir: string, depth: number): Promise<void> => {
      const abs = resolveInside(p.root, relDir)
      const dirents = (await readdir(abs, { withFileTypes: true })).sort(byDirThenName)
      for (const d of dirents) {
        if (entries.length >= this.#treeMax) { truncated = true; return }
        const isDir = d.isDirectory()
        if (!isDir && !d.isFile()) continue // symlinks/sockets skipped: no escape via links
        const rel = relDir ? `${relDir}/${d.name}` : d.name
        if (isIgnored(ig, rel, isDir)) continue
        const st = await stat(join(abs, d.name))
        entries.push({ path: rel, name: d.name, kind: isDir ? 'dir' : 'file', size: isDir ? 0 : st.size, mtimeMs: st.mtimeMs })
        if (isDir && depth > 1) await walk(rel, depth - 1)
      }
    }
    const dir = p.dir.replace(/\/+$/, '')
    resolveInside(p.root, dir)
    await walk(dir, p.depth)
    return { root: p.root, dir, entries, truncated }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run src/files/files-tree.test.ts`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add apps/host/src/files
git commit -m "feat(host): files tree with default + .gitignore rules and root guard"
```

---

### Task 11: Files read with size cap

**Files:**
- Modify: `apps/host/src/files/files-service.ts` (add `read`, `looksBinary`)
- Test: `apps/host/src/files/files-read.test.ts`

**Interfaces:**
- Produces: `FilesService.read(p: FilesReadParams): Promise<FilesReadResult>`; `looksBinary(buf: Uint8Array, sniff?: number): boolean`.

- [ ] **Step 1: Write the failing test**

```ts
// apps/host/src/files/files-read.test.ts
import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { FilesService, PathOutsideRootError, looksBinary } from './files-service.js'

let root: string
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'idx-read-'))
  writeFileSync(join(root, 'a.md'), '# hi')
  writeFileSync(join(root, 'img.bin'), Buffer.from([0x89, 0x50, 0x00, 0x47]))
  writeFileSync(join(root, 'big.txt'), 'x'.repeat(50))
  const outside = mkdtempSync(join(tmpdir(), 'idx-out-'))
  writeFileSync(join(outside, 'secret'), 's')
  symlinkSync(join(outside, 'secret'), join(root, 'link'))
})

describe('FilesService.read', () => {
  const svc = new FilesService({ readMaxBytes: 20 })
  it('reads utf8 text', async () => {
    expect(await svc.read({ root, path: 'a.md', as: 'text' })).toEqual({ path: 'a.md', size: 4, kind: 'text', encoding: 'utf8', content: '# hi' })
  })
  it('flags binary without content in text mode', async () => {
    expect(await svc.read({ root, path: 'img.bin', as: 'text' })).toEqual({ path: 'img.bin', size: 4, kind: 'binary' })
  })
  it('returns base64 for previews', async () => {
    const r = await svc.read({ root, path: 'img.bin', as: 'base64' })
    expect(r).toMatchObject({ kind: 'binary', encoding: 'base64', content: Buffer.from([0x89, 0x50, 0x00, 0x47]).toString('base64') })
  })
  it('refuses over the cap', async () => {
    expect(await svc.read({ root, path: 'big.txt', as: 'text' })).toEqual({ path: 'big.txt', size: 50, kind: 'too_large' })
  })
  it('refuses traversal and symlink escape', async () => {
    await expect(svc.read({ root, path: '../x', as: 'text' })).rejects.toBeInstanceOf(PathOutsideRootError)
    await expect(svc.read({ root, path: 'link', as: 'text' })).rejects.toBeInstanceOf(PathOutsideRootError)
  })
  it('looksBinary detects NUL in the sniff window', () => {
    expect(looksBinary(Buffer.from('abc'))).toBe(false)
    expect(looksBinary(Buffer.from([1, 0, 2]))).toBe(true)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run src/files/files-read.test.ts`
Expected: FAIL, `looksBinary` is not exported and `svc.read` is not a function.

- [ ] **Step 3: Write minimal implementation**

In `files-service.ts`, change imports to:

```ts
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { FILES, type FileEntry, type FilesReadParams, type FilesReadResult, type FilesTreeParams, type FilesTreeResult } from '@idx/protocol'
```

Add this exported function:

```ts
export function looksBinary(buf: Uint8Array, sniff: number = FILES.binarySniffBytes): boolean {
  const n = Math.min(buf.length, sniff)
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true
  return false
}
```

Add the method to `FilesService`:

```ts
  async read(p: FilesReadParams): Promise<FilesReadResult> {
    const abs = resolveInside(p.root, p.path)
    const realRoot = await realpath(p.root)
    const real = await realpath(abs)
    if (real !== realRoot && !real.startsWith(realRoot + sep)) throw new PathOutsideRootError(p.path)
    const st = await stat(real)
    if (!st.isFile()) throw new Error(`Not a file: ${p.path}`)
    if (st.size > this.readMaxBytes) return { path: p.path, size: st.size, kind: 'too_large' }
    const buf = await readFile(real)
    const binary = looksBinary(buf)
    if (p.as === 'base64') {
      return { path: p.path, size: st.size, kind: binary ? 'binary' : 'text', encoding: 'base64', content: buf.toString('base64') }
    }
    if (binary) return { path: p.path, size: st.size, kind: 'binary' }
    return { path: p.path, size: st.size, kind: 'text', encoding: 'utf8', content: buf.toString('utf8') }
  }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run src/files`
Expected: PASS (11 tests)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add apps/host/src/files
git commit -m "feat(host): files.read with size cap, binary sniff and symlink guard"
```

---

### Task 12: FilesWatcher (chokidar → files.changed)

**Files:**
- Create: `apps/host/src/files/files-watcher.ts`
- Test: `apps/host/src/files/files-watcher.test.ts`

**Interfaces:**
- Consumes: `loadIgnore`, `isIgnored` (Task 10); `FilesChangedEvent`, `FileChange`, `FILES` (Task 1).
- Produces: `class FilesWatcher { constructor(emit: (e: FilesChangedEvent) => void, debounceMs?: number); set(root: string, on: boolean): Promise<{ watching: boolean }>; closeAll(): Promise<void> }`.

- [ ] **Step 1: Write the failing test**

```ts
// apps/host/src/files/files-watcher.test.ts
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FilesChangedEvent } from '@idx/protocol'
import { FilesWatcher } from './files-watcher.js'

let w: FilesWatcher | undefined
afterEach(async () => { await w?.closeAll() })

describe('FilesWatcher', () => {
  it('emits batched relative changes and skips ignored paths', async () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-watch-')); mkdirSync(join(root, 'node_modules'))
    const events: FilesChangedEvent[] = []
    w = new FilesWatcher((e) => events.push(e), 20)
    expect(await w.set(root, true)).toEqual({ watching: true })
    writeFileSync(join(root, 'node_modules', 'y.js'), 'x')
    writeFileSync(join(root, 'new.txt'), 'x')
    await vi.waitFor(() => expect(events.flatMap((e) => e.changes)).toContainEqual({ type: 'add', path: 'new.txt' }), { timeout: 5000 })
    expect(events.every((e) => e.root === root)).toBe(true)
    expect(events.flatMap((e) => e.changes).some((c) => c.path.startsWith('node_modules'))).toBe(false)
  })
  it('is refcounted per root', async () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-watch-'))
    w = new FilesWatcher(() => {}, 20)
    await w.set(root, true); await w.set(root, true)
    expect(await w.set(root, false)).toEqual({ watching: true })
    expect(await w.set(root, false)).toEqual({ watching: false })
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run src/files/files-watcher.test.ts`
Expected: FAIL, cannot find module `./files-watcher.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/host/src/files/files-watcher.ts
import { relative, sep } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { FILES, type FileChange, type FilesChangedEvent } from '@idx/protocol'
import { isIgnored, loadIgnore } from './ignore.js'

interface Slot { watcher: FSWatcher | null; refs: number; pending: FileChange[]; timer: ReturnType<typeof setTimeout> | null; ready: Promise<void> }
const EVENTS = ['add', 'change', 'unlink', 'addDir', 'unlinkDir'] as const

export class FilesWatcher {
  readonly #emit: (e: FilesChangedEvent) => void
  readonly #debounceMs: number
  readonly #slots = new Map<string, Slot>()

  constructor(emit: (e: FilesChangedEvent) => void, debounceMs: number = FILES.watchDebounceMs) {
    this.#emit = emit
    this.#debounceMs = debounceMs
  }

  async set(root: string, on: boolean): Promise<{ watching: boolean }> {
    const cur = this.#slots.get(root)
    if (on) {
      if (cur) { cur.refs++; await cur.ready; return { watching: true } }
      const slot: Slot = { watcher: null, refs: 1, pending: [], timer: null, ready: Promise.resolve() }
      this.#slots.set(root, slot) // registered before any await so concurrent calls share it
      slot.ready = this.#start(root, slot)
      await slot.ready
    } else if (cur) {
      cur.refs--
      if (cur.refs <= 0) {
        this.#slots.delete(root)
        if (cur.timer) clearTimeout(cur.timer)
        await cur.ready
        await cur.watcher?.close()
      }
    }
    return { watching: this.#slots.has(root) }
  }

  async closeAll(): Promise<void> {
    const slots = [...this.#slots.values()]
    this.#slots.clear()
    await Promise.all(slots.map(async (s) => { if (s.timer) clearTimeout(s.timer); await s.ready; await s.watcher?.close() }))
  }

  async #start(root: string, slot: Slot): Promise<void> {
    const ig = await loadIgnore(root)
    const toRel = (abs: string): string => relative(root, abs).split(sep).join('/')
    const w = watch(root, {
      ignoreInitial: true,
      ignored: (abs: string, stats?: { isDirectory(): boolean }) => {
        const rel = toRel(abs)
        return rel !== '' && isIgnored(ig, rel, stats?.isDirectory() ?? false)
      },
    })
    slot.watcher = w
    for (const type of EVENTS) {
      w.on(type, (abs: string) => {
        slot.pending.push({ type, path: toRel(abs) })
        if (!slot.timer) {
          slot.timer = setTimeout(() => {
            slot.timer = null
            const changes = slot.pending.splice(0)
            if (changes.length > 0) this.#emit({ root, changes })
          }, this.#debounceMs)
        }
      })
    }
    await new Promise<void>((r) => { w.once('ready', () => r()) })
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run src/files/files-watcher.test.ts`
Expected: PASS (2 tests)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add apps/host/src/files
git commit -m "feat(host): refcounted chokidar watcher emitting files.changed"
```

---

### Task 13: Open in Finder / Cursor helpers

**Files:**
- Create: `apps/host/src/files/reveal.ts`
- Test: `apps/host/src/files/reveal.test.ts`

**Interfaces:**
- Produces: `type ExecFn = (file: string, args: string[]) => Promise<void>`; `execFileAsync: ExecFn`; `revealPath(p: FilesRevealParams, exec?: ExecFn): Promise<void>`.

- [ ] **Step 1: Write the failing test**

```ts
// apps/host/src/files/reveal.test.ts
import { describe, expect, it, vi } from 'vitest'
import { revealPath } from './reveal.js'

describe('revealPath', () => {
  it('reveals in Finder with open -R', async () => {
    const exec = vi.fn(async () => {})
    await revealPath({ path: '/p/a.ts', app: 'finder' }, exec)
    expect(exec).toHaveBeenCalledWith('open', ['-R', '/p/a.ts'])
  })
  it('opens in Cursor with open -a', async () => {
    const exec = vi.fn(async () => {})
    await revealPath({ path: '/p', app: 'cursor' }, exec)
    expect(exec).toHaveBeenCalledWith('open', ['-a', 'Cursor', '/p'])
  })
  it('rejects relative paths', async () => {
    await expect(revealPath({ path: 'a.ts', app: 'finder' }, vi.fn())).rejects.toThrow(/absolute/)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run src/files/reveal.test.ts`
Expected: FAIL, cannot find module `./reveal.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/host/src/files/reveal.ts
import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { FILES, type FilesRevealParams } from '@idx/protocol'

export type ExecFn = (file: string, args: string[]) => Promise<void>

export const execFileAsync: ExecFn = (file, args) =>
  new Promise((resolve, reject) => { execFile(file, args, (err) => (err ? reject(err) : resolve())) })

export async function revealPath(p: FilesRevealParams, exec: ExecFn = execFileAsync): Promise<void> {
  if (!isAbsolute(p.path)) throw new Error(`Path must be absolute: ${p.path}`)
  if (p.app === 'finder') await exec('open', ['-R', p.path])
  else await exec('open', ['-a', FILES.editorAppName, p.path])
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run src/files/reveal.test.ts`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add apps/host/src/files
git commit -m "feat(host): open in Finder / Cursor helpers"
```

---

### Task 14: RPC wiring (`createSubsystemE`)

**Files:**
- Create: `apps/host/src/rpc/subsystem-e.ts`
- Modify: `apps/host/src/main.ts` (one call; see Step 6)
- Test: `apps/host/src/rpc/subsystem-e.test.ts`

**Interfaces:**
- Consumes: `TerminalService` (Task 8), `ProfileService` (Task 9), `FilesService` (Tasks 10–11), `FilesWatcher` (Task 12), `revealPath`/`ExecFn` (Task 13), protocol schemas (Task 1), `nodePtySpawn` (Task 6).
- Produces: `interface RpcRegistrar { handle(method: string, handler: (params: unknown) => Promise<unknown>): void; emit(event: string, payload: unknown): void }`; `interface SubsystemEOptions { rpc; pauseChatForHandoff; onClaudeSession?; onDimsChanged?; profilesPath?; spawn?; exec? }`; `interface SubsystemE { terminals: TerminalService; files: FilesService; watcher: FilesWatcher; profiles: ProfileService; dispose(): Promise<void> }`; `createSubsystemE(o: SubsystemEOptions): SubsystemE`.

- [ ] **Step 1: Write the failing test**

```ts
// apps/host/src/rpc/subsystem-e.test.ts
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakePty } from '@idx/salvage-pty/testing'
import { createSubsystemE, type RpcRegistrar, type SubsystemE } from './subsystem-e.js'

class FakeRpc implements RpcRegistrar {
  handlers = new Map<string, (p: unknown) => Promise<unknown>>()
  emitted: Array<[string, unknown]> = []
  handle(m: string, h: (p: unknown) => Promise<unknown>): void { this.handlers.set(m, h) }
  emit(e: string, p: unknown): void { this.emitted.push([e, p]) }
  call(m: string, p: unknown): Promise<unknown> { const h = this.handlers.get(m); if (!h) throw new Error(m); return h(p) }
}

let sub: SubsystemE | undefined
afterEach(async () => { await sub?.dispose(); FakePty.reset() })

describe('createSubsystemE', () => {
  it('registers every spec §5 method for this subsystem', () => {
    const rpc = new FakeRpc()
    sub = createSubsystemE({ rpc, pauseChatForHandoff: vi.fn(), spawn: FakePty.spawn, profilesPath: join(mkdtempSync(join(tmpdir(), 'h-')), 'p.json') })
    expect([...rpc.handlers.keys()].sort()).toEqual([
      'files.read', 'files.reveal', 'files.tree', 'files.watch', 'profile.list',
      'terminal.close', 'terminal.open', 'terminal.resize', 'terminal.write',
    ])
  })
  it('terminal round trip emits terminal.data', async () => {
    const rpc = new FakeRpc(); const dir = mkdtempSync(join(tmpdir(), 'h-'))
    sub = createSubsystemE({ rpc, pauseChatForHandoff: vi.fn(), spawn: FakePty.spawn, profilesPath: join(dir, 'p.json') })
    const r = await rpc.call('terminal.open', { terminalId: 't1', projectId: 'p', cwd: dir, cols: 100, rows: 30 }) as { terminalId: string }
    expect(r.terminalId).toBe('t1')
    await rpc.call('terminal.write', { terminalId: 't1', data: 'ls\r' })
    expect(FakePty.spawned[0]?.written).toEqual(['ls\r'])
    await rpc.call('terminal.resize', { terminalId: 't1', cols: 90, rows: 20 })
    expect(FakePty.spawned[0]?.sizes).toEqual([[90, 20]])
    FakePty.spawned[0]?.emitData('out')
    await vi.waitFor(() => expect(rpc.emitted).toContainEqual(['terminal.data', { terminalId: 't1', offset: 0, data: 'out' }]))
  })
  it('validates params', async () => {
    const rpc = new FakeRpc()
    sub = createSubsystemE({ rpc, pauseChatForHandoff: vi.fn(), spawn: FakePty.spawn, profilesPath: join(mkdtempSync(join(tmpdir(), 'h-')), 'p.json') })
    await expect(rpc.call('terminal.resize', { terminalId: 't1', cols: 0, rows: 1 })).rejects.toThrow()
  })
  it('files.tree, files.read and profile.list work end to end', async () => {
    const rpc = new FakeRpc(); const dir = mkdtempSync(join(tmpdir(), 'h-')); writeFileSync(join(dir, 'a.txt'), 'hi')
    sub = createSubsystemE({ rpc, pauseChatForHandoff: vi.fn(), spawn: FakePty.spawn, profilesPath: join(dir, 'p.json') })
    expect(await rpc.call('files.tree', { root: dir })).toMatchObject({ entries: [{ path: 'a.txt' }] })
    expect(await rpc.call('files.read', { root: dir, path: 'a.txt' })).toMatchObject({ content: 'hi' })
    expect(((await rpc.call('profile.list', {})) as { profiles: Array<{ id: string }> }).profiles.map((p) => p.id)).toEqual(['personal', 'bedrock', 'gemini'])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run src/rpc/subsystem-e.test.ts`
Expected: FAIL, cannot find module `./subsystem-e.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/host/src/rpc/subsystem-e.ts
import { nodePtySpawn, type SpawnFn } from '@idx/salvage-pty'
import {
  FilesReadParamsSchema, FilesRevealParamsSchema, FilesTreeParamsSchema, FilesWatchParamsSchema,
  TerminalCloseParamsSchema, TerminalOpenParamsSchema, TerminalResizeParamsSchema, TerminalWriteParamsSchema,
} from '@idx/protocol'
import { FilesService } from '../files/files-service.js'
import { FilesWatcher } from '../files/files-watcher.js'
import { revealPath, type ExecFn } from '../files/reveal.js'
import { ProfileService } from '../profiles/profile-service.js'
import type { HandoffTarget } from '../terminal/launch-plan.js'
import { TerminalService } from '../terminal/terminal-service.js'

export interface RpcRegistrar {
  handle(method: string, handler: (params: unknown) => Promise<unknown>): void
  emit(event: string, payload: unknown): void
}

export interface SubsystemEOptions {
  rpc: RpcRegistrar
  pauseChatForHandoff(sessionId: string): Promise<HandoffTarget>
  onClaudeSession?: ((terminalId: string, providerSessionId: string) => void) | undefined
  onDimsChanged?: ((terminalId: string, cols: number, rows: number) => void) | undefined
  profilesPath?: string | undefined
  spawn?: SpawnFn | undefined
  exec?: ExecFn | undefined
}

export interface SubsystemE {
  terminals: TerminalService
  files: FilesService
  watcher: FilesWatcher
  profiles: ProfileService
  dispose(): Promise<void>
}

export function createSubsystemE(o: SubsystemEOptions): SubsystemE {
  const profiles = new ProfileService(o.profilesPath)
  const terminals = new TerminalService({
    spawn: o.spawn ?? nodePtySpawn,
    emit: (e) => o.rpc.emit('terminal.data', e),
    profileEnv: (id) => profiles.envFor(id),
    pauseChatForHandoff: (sid) => o.pauseChatForHandoff(sid),
    onClaudeSession: o.onClaudeSession,
    onDimsChanged: o.onDimsChanged,
  })
  const files = new FilesService()
  const watcher = new FilesWatcher((e) => o.rpc.emit('files.changed', e))
  const ok = { ok: true as const }

  o.rpc.handle('terminal.open', async (raw) => terminals.open(TerminalOpenParamsSchema.parse(raw)))
  o.rpc.handle('terminal.write', async (raw) => { const p = TerminalWriteParamsSchema.parse(raw); terminals.write(p.terminalId, p.data); return ok })
  o.rpc.handle('terminal.resize', async (raw) => { const p = TerminalResizeParamsSchema.parse(raw); terminals.resize(p.terminalId, p.cols, p.rows); return ok })
  o.rpc.handle('terminal.close', async (raw) => { terminals.close(TerminalCloseParamsSchema.parse(raw).terminalId); return ok })
  o.rpc.handle('files.tree', async (raw) => files.tree(FilesTreeParamsSchema.parse(raw)))
  o.rpc.handle('files.read', async (raw) => files.read(FilesReadParamsSchema.parse(raw)))
  o.rpc.handle('files.watch', async (raw) => { const p = FilesWatchParamsSchema.parse(raw); return watcher.set(p.root, p.on) })
  o.rpc.handle('files.reveal', async (raw) => { await revealPath(FilesRevealParamsSchema.parse(raw), o.exec); return ok })
  o.rpc.handle('profile.list', async () => ({ profiles: await profiles.listPublic() }))

  return {
    terminals, files, watcher, profiles,
    async dispose() { terminals.closeAll(); await watcher.closeAll() },
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run src/rpc/subsystem-e.test.ts`
Expected: PASS (4 tests)

- [ ] **Step 5: Wire into host main**

In `apps/host/src/main.ts`, after the RPC server and session registry exist, add (adapt `server` and `sessions` to plan A/B's names):

```ts
import { createSubsystemE } from './rpc/subsystem-e.js'

const subsystemE = createSubsystemE({
  rpc: { handle: (m, h) => server.handle(m, h), emit: (e, p) => server.emit(e, p) },
  pauseChatForHandoff: (sessionId) => sessions.pauseForHandoff(sessionId),
  onClaudeSession: (terminalId, providerSessionId) => sessions.recordTerminalClaudeSession(terminalId, providerSessionId),
})
process.on('SIGTERM', () => { void subsystemE.dispose() })
```

If `sessions.recordTerminalClaudeSession` does not exist in plan B, omit `onClaudeSession`. The id still reaches renderers through `terminal.data`.

- [ ] **Step 6: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add apps/host/src
git commit -m "feat(host): register terminal, files and profile RPC methods"
```

---

### Task 15: `@idx/adapter-gemini` scaffold, ANSI stripping, backends and provider-id codec

**Files:**
- Create: `packages/adapter-gemini/package.json`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `src/index.ts`, `src/strip-ansi.ts`, `src/backends.ts`
- Test: `packages/adapter-gemini/src/backends.test.ts`

**Interfaces:**
- Produces: `stripAnsi(s: string): string`; `type GeminiBackendId = 'agy' | 'gemini'`; `interface StatusPatterns { needsYou: RegExp[]; working: RegExp[]; idlePrompt: RegExp[] }`; `GEMINI_CLI_PATTERNS`, `GENERIC_PATTERNS`; `interface GeminiLaunch { file: string; args: string[]; providerSessionId: string | undefined }`; `interface GeminiBackend { id; bin; needsIdCapture: boolean; prompts: StatusPatterns; launch(o: { resumeId?: string | undefined; newId: () => string }): GeminiLaunch }`; `geminiCliBackend`, `agyBackend`, `backendById(id)`, `encodeProviderId(b, id)`, `decodeProviderId(v): { backend; id }`.

- [ ] **Step 1: Scaffold the package**

`packages/adapter-gemini/package.json`:

```json
{
  "name": "@idx/adapter-gemini",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": { ".": { "@idx/source": "./src/index.ts", "types": "./src/index.ts", "default": "./dist/index.js" } },
  "scripts": {
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "vitest run",
    "build": "tsc -p tsconfig.build.json"
  },
  "dependencies": { "@idx/protocol": "workspace:*", "@idx/salvage-pty": "workspace:*" },
  "devDependencies": { "@types/node": "^22", "typescript": "7.0.2", "vitest": "5.0.3" }
}
```

`tsconfig.json`:

```json
{ "extends": "../../tsconfig.base.json",
  "compilerOptions": { "outDir": "dist", "rootDir": "src", "types": ["node"] },
  "include": ["src"] }
```

`tsconfig.build.json`:

```json
{ "extends": "./tsconfig.json", "exclude": ["src/**/*.test.ts"] }
```

`vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config'
export default defineConfig({
  resolve: { conditions: ['@idx/source'] },
  ssr: { resolve: { conditions: ['@idx/source'] } },
  test: { include: ['src/**/*.test.ts'] },
})
```

Run `pnpm install`.

- [ ] **Step 2: Write the failing test**

```ts
// packages/adapter-gemini/src/backends.test.ts
import { describe, expect, it } from 'vitest'
import { agyBackend, backendById, decodeProviderId, encodeProviderId, geminiCliBackend } from './backends.js'
import { stripAnsi } from './strip-ansi.js'

const U = '81ac8133-50a6-46ee-8cb7-9ee120db94ad'

describe('gemini CLI backend (verified against gemini 0.62.0 --help)', () => {
  it('starts with a pre-assigned --session-id', () => {
    expect(geminiCliBackend.launch({ newId: () => U })).toEqual({ file: 'gemini', args: ['--session-id', U], providerSessionId: U })
  })
  it('resumes by full UUID', () => {
    expect(geminiCliBackend.launch({ resumeId: U, newId: () => 'x' })).toEqual({ file: 'gemini', args: ['--resume', U], providerSessionId: U })
  })
})

describe('agy backend (antigravity.google/docs/cli/commands/resume)', () => {
  it('starts bare and needs id capture', () => {
    expect(agyBackend.launch({ newId: () => U })).toEqual({ file: 'agy', args: [], providerSessionId: undefined })
    expect(agyBackend.needsIdCapture).toBe(true)
  })
  it('resumes with --conversation <id>', () => {
    expect(agyBackend.launch({ resumeId: U, newId: () => 'x' }).args).toEqual(['--conversation', U])
  })
  it('rejects non-UUID resume ids', () => {
    expect(() => agyBackend.launch({ resumeId: '1; rm', newId: () => 'x' })).toThrow()
  })
})

describe('provider id codec', () => {
  it('round-trips and pins the backend', () => {
    expect(decodeProviderId(encodeProviderId('agy', U))).toEqual({ backend: 'agy', id: U })
    expect(backendById('gemini')).toBe(geminiCliBackend)
    expect(() => decodeProviderId(U)).toThrow()
  })
})

describe('stripAnsi', () => {
  it('removes CSI, OSC and simple escapes', () => {
    expect(stripAnsi('\x1b[1;32mok\x1b[0m \x1b]0;title\x07done\x1b=')).toBe('ok done')
  })
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm --filter @idx/adapter-gemini exec vitest run src/backends.test.ts`
Expected: FAIL, cannot find module `./backends.js`.

- [ ] **Step 4: Write minimal implementation**

```ts
// packages/adapter-gemini/src/strip-ansi.ts
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_=>]/g
export function stripAnsi(s: string): string { return s.replace(ANSI, '') }
```

```ts
// packages/adapter-gemini/src/backends.ts
export type GeminiBackendId = 'agy' | 'gemini'
export interface StatusPatterns { needsYou: RegExp[]; working: RegExp[]; idlePrompt: RegExp[] }
export interface GeminiLaunch { file: string; args: string[]; providerSessionId: string | undefined }
export interface GeminiBackend {
  readonly id: GeminiBackendId
  readonly bin: string
  readonly needsIdCapture: boolean
  readonly prompts: StatusPatterns
  launch(o: { resumeId?: string | undefined; newId: () => string }): GeminiLaunch
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function assertUuid(id: string): void { if (!UUID.test(id)) throw new Error(`Not a UUID: ${id}`) }

/** Strings verified present in the gemini 0.62.0 bundle (2026-10-11). */
export const GEMINI_CLI_PATTERNS: StatusPatterns = {
  needsYou: [/Waiting for user confirmation/i, /Allow execution/i, /Apply this change/i, /Do you want to proceed/i],
  working: [/esc to cancel/i],
  idlePrompt: [/Type your message/i],
}
/** agy's TUI strings are not verified: quiet-timer heuristics only. */
export const GENERIC_PATTERNS: StatusPatterns = { needsYou: [], working: [], idlePrompt: [] }

export const geminiCliBackend: GeminiBackend = {
  id: 'gemini', bin: 'gemini', needsIdCapture: false, prompts: GEMINI_CLI_PATTERNS,
  launch({ resumeId, newId }) {
    if (resumeId !== undefined) { assertUuid(resumeId); return { file: 'gemini', args: ['--resume', resumeId], providerSessionId: resumeId } }
    const id = newId()
    assertUuid(id)
    return { file: 'gemini', args: ['--session-id', id], providerSessionId: id }
  },
}

export const agyBackend: GeminiBackend = {
  id: 'agy', bin: 'agy', needsIdCapture: true, prompts: GENERIC_PATTERNS,
  launch({ resumeId }) {
    if (resumeId !== undefined) { assertUuid(resumeId); return { file: 'agy', args: ['--conversation', resumeId], providerSessionId: resumeId } }
    return { file: 'agy', args: [], providerSessionId: undefined }
  },
}

export function backendById(id: GeminiBackendId): GeminiBackend { return id === 'agy' ? agyBackend : geminiCliBackend }

export function encodeProviderId(backend: GeminiBackendId, id: string): string { return `${backend}:${id}` }

export function decodeProviderId(v: string): { backend: GeminiBackendId; id: string } {
  const m = /^(agy|gemini):(.+)$/.exec(v)
  if (!m || m[2] === undefined) throw new Error(`Not a Gemini provider session id: ${v}`)
  assertUuid(m[2])
  return { backend: m[1] as GeminiBackendId, id: m[2] }
}
```

```ts
// packages/adapter-gemini/src/index.ts
export * from './strip-ansi.js'
export * from './backends.js'
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm --filter @idx/adapter-gemini exec vitest run src/backends.test.ts`
Expected: PASS (7 tests)

- [ ] **Step 6: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add packages/adapter-gemini pnpm-lock.yaml
git commit -m "feat(adapter-gemini): gemini/agy backends with verified resume flags"
```

---

### Task 16: Backend resolution (agy for subscription, gemini for API key)

**Files:**
- Create: `packages/adapter-gemini/src/resolve-backend.ts`
- Modify: `packages/adapter-gemini/src/index.ts`
- Test: `packages/adapter-gemini/src/resolve-backend.test.ts`

**Interfaces:**
- Produces: `type Which = (bin: string) => Promise<string | null>`; `loginShellWhich: Which`; `class GeminiBackendUnavailableError extends Error`; `resolveGeminiBackend(env: Record<string,string>, which: Which): Promise<GeminiBackend>`.

- [ ] **Step 1: Write the failing test**

```ts
// packages/adapter-gemini/src/resolve-backend.test.ts
import { describe, expect, it } from 'vitest'
import { agyBackend, geminiCliBackend } from './backends.js'
import { GeminiBackendUnavailableError, resolveGeminiBackend, type Which } from './resolve-backend.js'

const has = (...bins: string[]): Which => async (b) => (bins.includes(b) ? `/bin/${b}` : null)

describe('resolveGeminiBackend', () => {
  it('uses the gemini CLI when the profile carries GEMINI_API_KEY', async () => {
    expect(await resolveGeminiBackend({ GEMINI_API_KEY: 'k' }, has('gemini', 'agy'))).toBe(geminiCliBackend)
  })
  it('uses agy for Google AI Pro/Ultra sign-in (no key)', async () => {
    expect(await resolveGeminiBackend({}, has('gemini', 'agy'))).toBe(agyBackend)
  })
  it('explains the fix when only gemini without a key is installed', async () => {
    await expect(resolveGeminiBackend({}, has('gemini'))).rejects.toBeInstanceOf(GeminiBackendUnavailableError)
    await expect(resolveGeminiBackend({}, has('gemini'))).rejects.toThrow(/Antigravity CLI \(`agy`\)/)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/adapter-gemini exec vitest run src/resolve-backend.test.ts`
Expected: FAIL, cannot find module `./resolve-backend.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// packages/adapter-gemini/src/resolve-backend.ts
import { execFile } from 'node:child_process'
import { agyBackend, geminiCliBackend, type GeminiBackend } from './backends.js'

export type Which = (bin: string) => Promise<string | null>

/** The host may be launched from Finder with a thin PATH; ask the login shell (nvm, ~/.local/bin). */
export const loginShellWhich: Which = (bin) =>
  new Promise((resolve) => {
    if (!/^[a-z][a-z0-9-]*$/.test(bin)) { resolve(null); return }
    execFile('/bin/zsh', ['-lic', `command -v ${bin}`], { timeout: 5000 }, (err, stdout) => {
      const line = String(stdout).trim().split('\n').pop()
      resolve(err || !line ? null : line)
    })
  })

export class GeminiBackendUnavailableError extends Error {
  constructor() {
    super('No usable Gemini CLI. Install Antigravity CLI (`agy`) to sign in with a Google AI Pro/Ultra account, '
      + 'or add GEMINI_API_KEY to the Gemini profile to use the `gemini` CLI with a paid API key.')
  }
}

/**
 * Verified 2026-10-11: Gemini CLI stopped serving Google AI Pro/Ultra + free sign-ins on 2026-06-18
 * (developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/);
 * it still serves paid API keys. Subscription sign-in lives in Antigravity CLI `agy`.
 */
export async function resolveGeminiBackend(env: Record<string, string>, which: Which): Promise<GeminiBackend> {
  if (env.GEMINI_API_KEY && (await which('gemini')) !== null) return geminiCliBackend
  if ((await which('agy')) !== null) return agyBackend
  throw new GeminiBackendUnavailableError()
}
```

Add `export * from './resolve-backend.js'` to `src/index.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/adapter-gemini exec vitest run src/resolve-backend.test.ts`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add packages/adapter-gemini/src
git commit -m "feat(adapter-gemini): pick agy for subscription login, gemini for API key"
```

---

### Task 17: Gemini status heuristics

**Files:**
- Create: `packages/adapter-gemini/src/status.ts`
- Modify: `packages/adapter-gemini/src/index.ts`
- Test: `packages/adapter-gemini/src/status.test.ts`

**Interfaces:**
- Produces: `type DriverStatus = 'idle' | 'working' | 'needs_you' | 'done' | 'error'`; `class GeminiStatusTracker { constructor(p: StatusPatterns, idleMs: number, windowChars: number); get status(): DriverStatus; onInput(data: string): DriverStatus | null; onOutput(chunk: string, now: number): DriverStatus | null; tick(now: number): DriverStatus | null; onExit(code: number): DriverStatus | null }` (each method returns the new status on change, otherwise `null`).

- [ ] **Step 1: Write the failing test**

```ts
// packages/adapter-gemini/src/status.test.ts
import { describe, expect, it } from 'vitest'
import { GEMINI_CLI_PATTERNS, GENERIC_PATTERNS } from './backends.js'
import { GeminiStatusTracker } from './status.js'

const g = () => new GeminiStatusTracker(GEMINI_CLI_PATTERNS, 1500, 2048)

describe('GeminiStatusTracker (gemini CLI patterns)', () => {
  it('Enter starts a turn; spinner keeps it working; quiet + prompt ends it as done', () => {
    const t = g()
    expect(t.onInput('hello')).toBeNull()
    expect(t.onInput('\r')).toBe('working')
    expect(t.onOutput('\x1b[2m⠋ Thinking (esc to cancel, 3s)\x1b[0m', 1000)).toBeNull()
    expect(t.tick(2000)).toBeNull()
    expect(t.onOutput('Answer.\n> Type your message or @path/to/file', 2100)).toBeNull()
    expect(t.tick(3700)).toBe('done')
  })
  it('a confirmation box is needs_you; any key resumes working', () => {
    const t = g(); t.onInput('\r')
    expect(t.onOutput('Allow execution of: rm x?', 10)).toBe('needs_you')
    expect(t.tick(99_999)).toBeNull()
    expect(t.onInput('1')).toBe('working')
    expect(t.onOutput('esc to cancel', 20)).toBeNull()
  })
  it('matches strings split across chunks', () => {
    const t = g(); t.onInput('\r')
    t.onOutput('Waiting for user ', 1)
    expect(t.onOutput('confirmation', 2)).toBe('needs_you')
  })
  it('exit 0 is done, non-zero is error', () => {
    expect(g().onExit(0)).toBe('done')
    expect(g().onExit(2)).toBe('error')
  })
})

describe('GeminiStatusTracker (generic / agy)', () => {
  it('uses quiet time only', () => {
    const t = new GeminiStatusTracker(GENERIC_PATTERNS, 1500, 2048)
    t.onInput('\r'); t.onOutput('streaming', 100)
    expect(t.tick(1000)).toBeNull()
    expect(t.tick(1700)).toBe('done')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/adapter-gemini exec vitest run src/status.test.ts`
Expected: FAIL, cannot find module `./status.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// packages/adapter-gemini/src/status.ts
import type { StatusPatterns } from './backends.js'
import { stripAnsi } from './strip-ansi.js'

export type DriverStatus = 'idle' | 'working' | 'needs_you' | 'done' | 'error'

export class GeminiStatusTracker {
  readonly #p: StatusPatterns
  readonly #idleMs: number
  readonly #windowChars: number
  #status: DriverStatus = 'idle'
  #window = ''
  #lastOutputAt = 0

  constructor(p: StatusPatterns, idleMs: number, windowChars: number) {
    this.#p = p
    this.#idleMs = idleMs
    this.#windowChars = windowChars
  }

  get status(): DriverStatus { return this.#status }

  onInput(data: string): DriverStatus | null {
    if (this.#status === 'needs_you' || data.includes('\r')) {
      this.#window = '' // drop the answered prompt so it cannot re-trigger needs_you
      return this.#set('working')
    }
    return null
  }

  onOutput(chunk: string, now: number): DriverStatus | null {
    this.#lastOutputAt = now
    const plain = stripAnsi(chunk)
    this.#window = (this.#window + plain).slice(-this.#windowChars)
    if (this.#p.needsYou.some((r) => r.test(this.#window))) return this.#set('needs_you')
    if (this.#status !== 'needs_you' && this.#p.working.some((r) => r.test(plain))) return this.#set('working')
    return null
  }

  tick(now: number): DriverStatus | null {
    if (this.#status !== 'working' || now - this.#lastOutputAt < this.#idleMs) return null
    if (this.#p.idlePrompt.length > 0 && !this.#p.idlePrompt.some((r) => r.test(this.#window))) return null
    return this.#set('done')
  }

  onExit(code: number): DriverStatus | null { return this.#set(code === 0 ? 'done' : 'error') }

  #set(s: DriverStatus): DriverStatus | null {
    if (s === this.#status) return null
    this.#status = s
    return s
  }
}
```

Add `export * from './status.js'` to `src/index.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/adapter-gemini exec vitest run src/status.test.ts`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add packages/adapter-gemini/src
git commit -m "feat(adapter-gemini): status heuristics from prompts, quiet time and exit code"
```

---

### Task 18: agy conversation-id capture

**Files:**
- Create: `packages/adapter-gemini/src/agy-session.ts`
- Modify: `packages/adapter-gemini/src/index.ts`
- Test: `packages/adapter-gemini/src/agy-session.test.ts`

**Interfaces:**
- Produces: `readLastConversations(file: string): Promise<Record<string,string>>`; `watchAgyConversation(o: { file: string; cwd: string; before: string | undefined; intervalMs: number; maxAttempts: number }): { result: Promise<string | null>; cancel(): void }`.

- [ ] **Step 1: Write the failing test**

```ts
// packages/adapter-gemini/src/agy-session.test.ts
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readLastConversations, watchAgyConversation } from './agy-session.js'

const U1 = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
const U2 = 'f9e8d7c6-b5a4-3210-fedc-ba9876543210'

describe('agy last_conversations.json', () => {
  it('reads the workspace → conversation map, tolerating junk', async () => {
    const f = join(mkdtempSync(join(tmpdir(), 'agy-')), 'last.json')
    writeFileSync(f, JSON.stringify({ '/p': U1, '/q': 7 }))
    expect(await readLastConversations(f)).toEqual({ '/p': U1 })
    expect(await readLastConversations(`${f}.missing`)).toEqual({})
  })
  it('resolves when this cwd gets a new conversation id', async () => {
    const f = join(mkdtempSync(join(tmpdir(), 'agy-')), 'last.json')
    writeFileSync(f, JSON.stringify({ '/p': U1 }))
    const w = watchAgyConversation({ file: f, cwd: '/p', before: U1, intervalMs: 5, maxAttempts: 40 })
    setTimeout(() => writeFileSync(f, JSON.stringify({ '/p': U2 })), 20)
    expect(await w.result).toBe(U2)
  })
  it('gives up after maxAttempts and supports cancel', async () => {
    const f = join(mkdtempSync(join(tmpdir(), 'agy-')), 'last.json')
    expect(await watchAgyConversation({ file: f, cwd: '/p', before: undefined, intervalMs: 1, maxAttempts: 2 }).result).toBeNull()
    const w = watchAgyConversation({ file: f, cwd: '/p', before: undefined, intervalMs: 10_000, maxAttempts: 9 })
    w.cancel()
    expect(await w.result).toBeNull()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/adapter-gemini exec vitest run src/agy-session.test.ts`
Expected: FAIL, cannot find module `./agy-session.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// packages/adapter-gemini/src/agy-session.ts
import { readFile } from 'node:fs/promises'

/** ~/.gemini/antigravity-cli/cache/last_conversations.json = { "<abs cwd>": "<uuid>" } (agy docs). */
export async function readLastConversations(file: string): Promise<Record<string, string>> {
  try {
    const j: unknown = JSON.parse(await readFile(file, 'utf8'))
    if (typeof j !== 'object' || j === null) return {}
    return Object.fromEntries(Object.entries(j).filter((e): e is [string, string] => typeof e[1] === 'string'))
  } catch {
    return {}
  }
}

export interface AgyWatchOptions { file: string; cwd: string; before: string | undefined; intervalMs: number; maxAttempts: number }

export function watchAgyConversation(o: AgyWatchOptions): { result: Promise<string | null>; cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancelled = false
  let attempts = 0
  let settle: (v: string | null) => void = () => {}
  const result = new Promise<string | null>((r) => { settle = r })
  const tick = async (): Promise<void> => {
    if (cancelled) return
    attempts++
    const id = (await readLastConversations(o.file))[o.cwd]
    if (cancelled) return
    if (id !== undefined && id !== o.before) { settle(id); return }
    if (attempts >= o.maxAttempts) { settle(null); return }
    timer = setTimeout(() => void tick(), o.intervalMs)
  }
  timer = setTimeout(() => void tick(), o.intervalMs)
  return { result, cancel: () => { cancelled = true; clearTimeout(timer); settle(null) } }
}
```

Add `export * from './agy-session.js'` to `src/index.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/adapter-gemini exec vitest run src/agy-session.test.ts`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add packages/adapter-gemini/src
git commit -m "feat(adapter-gemini): capture agy conversation ids from last_conversations.json"
```

---

### Task 19: GeminiDriver (PTY-backed)

**Files:**
- Create: `packages/adapter-gemini/src/gemini-driver.ts`
- Modify: `packages/adapter-gemini/src/index.ts`
- Test: `packages/adapter-gemini/src/gemini-driver.test.ts`

**Interfaces:**
- Consumes: `TerminalHandle` (`@idx/salvage-pty`, Task 6); backends (Task 15); `resolveGeminiBackend`, `Which`, `loginShellWhich` (Task 16); `GeminiStatusTracker` (Task 17); `readLastConversations`, `watchAgyConversation` (Task 18); `GEMINI`, `TERMINAL` (Task 1).
- Produces:
  ```ts
  interface GeminiTerminalRequest { projectId: string; cwd: string; cols: number; rows: number; profileId?: string | undefined; launch: { type: 'command'; file: string; args: string[] } }
  interface TerminalOpener { openHandle(req: GeminiTerminalRequest): Promise<TerminalHandle> }
  type GeminiDriverEvent = { type: 'status'; status: DriverStatus } | { type: 'providerSessionId'; providerSessionId: string } | { type: 'terminal'; terminalId: string }
  interface GeminiStartOptions { sessionId: string; projectId: string; cwd: string; env: Record<string,string>; profileId?; providerSessionId?; cols?; rows? }
  interface GeminiDriverDeps { terminals: TerminalOpener; which?; newId?; now?; home?; idleMs?; tickMs?; agyPoll?: { intervalMs: number; maxAttempts: number } }
  class GeminiDriver { readonly kind: 'gemini'; get providerSessionId(): string | undefined; get terminalId(): string | undefined;
    onEvent(cb): () => void; start(o: GeminiStartOptions): Promise<void>; send(text: string): Promise<void>; interrupt(): Promise<void>; pause(): Promise<void>; stop(): Promise<void> }
  ```

- [ ] **Step 1: Write the failing test**

```ts
// packages/adapter-gemini/src/gemini-driver.test.ts
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { PtyExit, TerminalHandle } from '@idx/salvage-pty'
import { GeminiDriver, type GeminiDriverEvent, type GeminiTerminalRequest, type TerminalOpener } from './gemini-driver.js'
import { GEMINI } from '@idx/protocol'

const U = '81ac8133-50a6-46ee-8cb7-9ee120db94ad'
const U2 = 'f9e8d7c6-b5a4-3210-fedc-ba9876543210'

class FakeTerminals implements TerminalOpener {
  reqs: GeminiTerminalRequest[] = []; written: string[] = []; killed = false
  data = new Set<(d: string) => void>(); input = new Set<(d: string) => void>(); exit = new Set<(e: PtyExit) => void>()
  async openHandle(req: GeminiTerminalRequest): Promise<TerminalHandle> {
    this.reqs.push(req)
    return {
      terminalId: 'term-1',
      write: (d) => { this.written.push(d); for (const l of this.input) l(d) },
      kill: () => { this.killed = true },
      onData: (cb) => { this.data.add(cb); return () => { this.data.delete(cb) } },
      onInput: (cb) => { this.input.add(cb); return () => { this.input.delete(cb) } },
      onExit: (cb) => { this.exit.add(cb); return () => { this.exit.delete(cb) } },
    }
  }
  out(d: string): void { for (const l of this.data) l(d) }
  die(code: number): void { for (const l of this.exit) l({ exitCode: code }) }
}

const which = (...bins: string[]) => async (b: string) => (bins.includes(b) ? `/bin/${b}` : null)
const opts = { sessionId: 's1', projectId: 'p1', cwd: '/proj', cols: 120, rows: 40 }

describe('GeminiDriver', () => {
  it('API-key profile: gemini CLI with a pre-assigned session id', async () => {
    const t = new FakeTerminals(); const ev: GeminiDriverEvent[] = []
    const d = new GeminiDriver({ terminals: t, which: which('gemini'), newId: () => U, tickMs: 5 })
    d.onEvent((e) => ev.push(e))
    await d.start({ ...opts, env: { GEMINI_API_KEY: 'k' }, profileId: 'gemini' })
    expect(t.reqs[0]).toEqual({ projectId: 'p1', cwd: '/proj', cols: 120, rows: 40, profileId: 'gemini', launch: { type: 'command', file: 'gemini', args: ['--session-id', U] } })
    expect(ev).toContainEqual({ type: 'terminal', terminalId: 'term-1' })
    expect(ev).toContainEqual({ type: 'providerSessionId', providerSessionId: `gemini:${U}` })
    await d.stop()
  })

  it('resume pins the original backend', async () => {
    const t = new FakeTerminals()
    const d = new GeminiDriver({ terminals: t, which: which('gemini', 'agy'), tickMs: 5 })
    await d.start({ ...opts, env: {}, providerSessionId: `gemini:${U}` })
    expect(t.reqs[0]?.launch.args).toEqual(['--resume', U])
    await d.stop()
  })

  it('subscription (agy): captures the conversation id for this cwd', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-home-'))
    const cwd = mkdtempSync(join(tmpdir(), 'agy-cwd-'))
    const file = join(home, GEMINI.agyLastConversations)
    mkdirSync(dirname(file), { recursive: true })
    const t = new FakeTerminals(); const ev: GeminiDriverEvent[] = []
    const d = new GeminiDriver({ terminals: t, which: which('agy'), home, tickMs: 5, agyPoll: { intervalMs: 5, maxAttempts: 100 } })
    d.onEvent((e) => ev.push(e))
    await d.start({ ...opts, cwd, env: {} })
    expect(t.reqs[0]?.launch).toEqual({ type: 'command', file: 'agy', args: [] })
    const { realpathSync } = await import('node:fs')
    writeFileSync(file, JSON.stringify({ [realpathSync(cwd)]: U2 }))
    await vi.waitFor(() => expect(ev).toContainEqual({ type: 'providerSessionId', providerSessionId: `agy:${U2}` }))
    await d.stop()
  })

  it('send uses bracketed paste + Enter and drives status', async () => {
    const t = new FakeTerminals(); const ev: GeminiDriverEvent[] = []; let now = 0
    const d = new GeminiDriver({ terminals: t, which: which('gemini'), newId: () => U, now: () => now, idleMs: 100, tickMs: 5 })
    d.onEvent((e) => ev.push(e))
    await d.start({ ...opts, env: { GEMINI_API_KEY: 'k' } })
    await d.send('line1\nline2')
    expect(t.written).toEqual(['\x1b[200~line1\nline2\x1b[201~', '\r'])
    expect(ev).toContainEqual({ type: 'status', status: 'working' })
    t.out('Allow execution of: ls?')
    expect(ev.at(-1)).toEqual({ type: 'status', status: 'needs_you' })
    t.out(''); now = 1000
    await d.interrupt()
    expect(t.written.at(-1)).toBe('\x1b')
    t.die(1)
    expect(ev.at(-1)).toEqual({ type: 'status', status: 'error' })
  })

  it('stop kills the terminal and reports idle', async () => {
    const t = new FakeTerminals(); const ev: GeminiDriverEvent[] = []
    const d = new GeminiDriver({ terminals: t, which: which('gemini'), newId: () => U, tickMs: 5 })
    d.onEvent((e) => ev.push(e))
    await d.start({ ...opts, env: { GEMINI_API_KEY: 'k' } })
    await d.stop()
    expect(t.killed).toBe(true)
    expect(ev.at(-1)).toEqual({ type: 'status', status: 'idle' })
    await expect(d.send('x')).rejects.toThrow(/not running/)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/adapter-gemini exec vitest run src/gemini-driver.test.ts`
Expected: FAIL, cannot find module `./gemini-driver.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// packages/adapter-gemini/src/gemini-driver.ts
import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { GEMINI, TERMINAL } from '@idx/protocol'
import type { TerminalHandle } from '@idx/salvage-pty'
import { backendById, decodeProviderId, encodeProviderId, type GeminiBackend, type GeminiBackendId } from './backends.js'
import { GeminiBackendUnavailableError, loginShellWhich, resolveGeminiBackend, type Which } from './resolve-backend.js'
import { readLastConversations, watchAgyConversation } from './agy-session.js'
import { GeminiStatusTracker, type DriverStatus } from './status.js'

export interface GeminiTerminalRequest {
  projectId: string
  cwd: string
  cols: number
  rows: number
  profileId?: string | undefined
  launch: { type: 'command'; file: string; args: string[] }
}
export interface TerminalOpener { openHandle(req: GeminiTerminalRequest): Promise<TerminalHandle> }

export type GeminiDriverEvent =
  | { type: 'status'; status: DriverStatus }
  | { type: 'providerSessionId'; providerSessionId: string }
  | { type: 'terminal'; terminalId: string }

export interface GeminiStartOptions {
  sessionId: string
  projectId: string
  cwd: string
  env: Record<string, string>
  profileId?: string | undefined
  providerSessionId?: string | undefined
  cols?: number | undefined
  rows?: number | undefined
}

export interface GeminiDriverDeps {
  terminals: TerminalOpener
  which?: Which | undefined
  newId?: (() => string) | undefined
  now?: (() => number) | undefined
  home?: string | undefined
  idleMs?: number | undefined
  tickMs?: number | undefined
  agyPoll?: { intervalMs: number; maxAttempts: number } | undefined
}

/** PTY-backed Gemini session (spec §7): the terminal is the view; status is heuristic. */
export class GeminiDriver {
  readonly kind = 'gemini' as const
  readonly #d: GeminiDriverDeps
  readonly #listeners = new Set<(e: GeminiDriverEvent) => void>()
  #handle: TerminalHandle | null = null
  #ticker: ReturnType<typeof setInterval> | null = null
  #capture: { cancel(): void } | null = null
  #providerSessionId: string | undefined

  constructor(deps: GeminiDriverDeps) { this.#d = deps }

  get providerSessionId(): string | undefined { return this.#providerSessionId }
  get terminalId(): string | undefined { return this.#handle?.terminalId }

  onEvent(cb: (e: GeminiDriverEvent) => void): () => void {
    this.#listeners.add(cb)
    return () => { this.#listeners.delete(cb) }
  }

  async start(o: GeminiStartOptions): Promise<void> {
    if (this.#handle) throw new Error('gemini session already running')
    const which = this.#d.which ?? loginShellWhich
    const now = this.#d.now ?? Date.now
    const decoded = o.providerSessionId !== undefined ? decodeProviderId(o.providerSessionId) : undefined
    let backend: GeminiBackend
    if (decoded) {
      backend = backendById(decoded.backend)
      if ((await which(backend.bin)) === null) throw new GeminiBackendUnavailableError()
    } else {
      backend = await resolveGeminiBackend(o.env, which)
    }
    const cwdKey = await realpath(o.cwd).catch(() => o.cwd)
    const convFile = join(this.#d.home ?? homedir(), GEMINI.agyLastConversations)
    const before = backend.needsIdCapture && !decoded ? (await readLastConversations(convFile))[cwdKey] : undefined
    const launch = backend.launch({ resumeId: decoded?.id, newId: this.#d.newId ?? randomUUID })
    const tracker = new GeminiStatusTracker(backend.prompts, this.#d.idleMs ?? GEMINI.idleMs, GEMINI.windowChars)

    const h = await this.#d.terminals.openHandle({
      projectId: o.projectId, cwd: o.cwd,
      cols: o.cols ?? TERMINAL.defaultCols, rows: o.rows ?? TERMINAL.defaultRows,
      profileId: o.profileId, launch: { type: 'command', file: launch.file, args: launch.args },
    })
    this.#handle = h
    this.#emit({ type: 'terminal', terminalId: h.terminalId })

    if (launch.providerSessionId !== undefined) {
      this.#setProvider(backend.id, launch.providerSessionId)
    } else if (backend.needsIdCapture) {
      const poll = this.#d.agyPoll ?? { intervalMs: GEMINI.agyPollIntervalMs, maxAttempts: GEMINI.agyPollMaxAttempts }
      const w = watchAgyConversation({ file: convFile, cwd: cwdKey, before, ...poll })
      this.#capture = w
      void w.result.then((id) => { if (id !== null) this.#setProvider('agy', id) })
    }

    h.onData((d) => this.#apply(tracker.onOutput(d, now())))
    h.onInput((d) => this.#apply(tracker.onInput(d)))
    h.onExit((x) => { this.#teardown(); this.#apply(tracker.onExit(x.exitCode)) })
    this.#ticker = setInterval(() => this.#apply(tracker.tick(now())), this.#d.tickMs ?? GEMINI.tickMs)
  }

  async send(text: string): Promise<void> {
    const h = this.#require()
    h.write(`\x1b[200~${text}\x1b[201~`) // bracketed paste keeps multi-line prompts intact
    h.write('\r')
  }

  async interrupt(): Promise<void> { this.#require().write('\x1b') } // gemini: "esc to cancel"

  async pause(): Promise<void> { await this.stop() }

  async stop(): Promise<void> {
    const h = this.#handle
    this.#teardown()
    if (h) { h.kill(); this.#emit({ type: 'status', status: 'idle' }) }
  }

  #require(): TerminalHandle {
    if (!this.#handle) throw new Error('gemini session is not running')
    return this.#handle
  }

  #teardown(): void {
    this.#capture?.cancel()
    this.#capture = null
    if (this.#ticker) clearInterval(this.#ticker)
    this.#ticker = null
    this.#handle = null
  }

  #setProvider(backend: GeminiBackendId, id: string): void {
    this.#providerSessionId = encodeProviderId(backend, id)
    this.#emit({ type: 'providerSessionId', providerSessionId: this.#providerSessionId })
  }

  #apply(s: DriverStatus | null): void { if (s !== null) this.#emit({ type: 'status', status: s }) }
  #emit(e: GeminiDriverEvent): void { for (const l of this.#listeners) l(e) }
}
```

Add `export * from './gemini-driver.js'` to `src/index.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/adapter-gemini exec vitest run`
Expected: PASS (all adapter-gemini tests, 23 total)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add packages/adapter-gemini/src
git commit -m "feat(adapter-gemini): PTY-backed GeminiDriver with resume and heuristic status"
```

---

### Task 20: Host bridge, GeminiDriver as a `SessionDriver`

**Files:**
- Create: `apps/host/src/drivers/gemini.ts`
- Test: `apps/host/src/drivers/gemini.test.ts`

**Interfaces:**
- Consumes: `SessionDriver`, `DriverEvent`, `DriverStartOptions` from `apps/host/src/drivers/types.ts` (plan B; shape in "Assumed interfaces" #5); `GeminiDriver`, `GeminiDriverDeps` (Task 19); `TerminalService` (Task 8).
- Produces: `createGeminiDriver(terminals: TerminalService, overrides?: Partial<Omit<GeminiDriverDeps, 'terminals'>>): SessionDriver`. Plan B registers it as the `'gemini'` kind factory.

- [ ] **Step 1: Write the failing test**

```ts
// apps/host/src/drivers/gemini.test.ts
import { describe, expect, it } from 'vitest'
import { FakePty } from '@idx/salvage-pty/testing'
import { TerminalService } from '../terminal/terminal-service.js'
import { createGeminiDriver } from './gemini.js'

const U = '81ac8133-50a6-46ee-8cb7-9ee120db94ad'

describe('createGeminiDriver', () => {
  it('is a SessionDriver of kind gemini that opens an exec terminal via TerminalService', async () => {
    FakePty.reset()
    const terminals = new TerminalService({
      spawn: FakePty.spawn, emit: () => {}, profileEnv: async () => ({ GEMINI_API_KEY: 'k' }),
      pauseChatForHandoff: async () => { throw new Error('unused') }, exists: () => true,
      timings: { launchDelayMs: 1 },
    })
    const driver = createGeminiDriver(terminals, { which: async (b) => `/bin/${b}`, newId: () => U, tickMs: 5 })
    const events: unknown[] = []
    driver.onEvent((e) => events.push(e))
    expect(driver.kind).toBe('gemini')
    await driver.start({ sessionId: 's', projectId: 'p', cwd: '/proj', env: { GEMINI_API_KEY: 'k' }, profileId: 'gemini', cols: 100, rows: 30 })
    expect(events).toContainEqual({ type: 'providerSessionId', providerSessionId: `gemini:${U}` })
    await new Promise((r) => setTimeout(r, 10))
    expect(FakePty.spawned[0]?.written).toEqual([`exec command 'gemini' '--session-id' '${U}'\r`])
    expect(FakePty.spawned[0]?.req).toMatchObject({ cols: 100, rows: 30 })
    await driver.stop()
    expect(FakePty.spawned[0]?.killed).toBe(true)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run src/drivers/gemini.test.ts`
Expected: FAIL, cannot find module `./gemini.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/host/src/drivers/gemini.ts
// The ONLY file to edit if plan B's SessionDriver shape differs from the assumption in plan E.
import { GeminiDriver, type GeminiDriverDeps } from '@idx/adapter-gemini'
import type { TerminalService } from '../terminal/terminal-service.js'
import type { DriverEvent, DriverStartOptions, SessionDriver } from './types.js'

export function createGeminiDriver(terminals: TerminalService, overrides: Partial<Omit<GeminiDriverDeps, 'terminals'>> = {}): SessionDriver {
  const d = new GeminiDriver({ ...overrides, terminals })
  const driver = {
    kind: 'gemini' as const,
    start: (o: DriverStartOptions) => d.start({
      sessionId: o.sessionId, projectId: o.projectId, cwd: o.cwd, env: o.env,
      profileId: o.profileId, providerSessionId: o.providerSessionId, cols: o.cols, rows: o.rows,
    }),
    send: (text: string) => d.send(text),
    interrupt: () => d.interrupt(),
    pause: () => d.pause(),
    stop: () => d.stop(),
    onEvent: (cb: (e: DriverEvent) => void) => d.onEvent((e) => cb(e)),
  } satisfies SessionDriver
  return driver
}
```

Then register it with plan B's driver registry. For example, in `apps/host/src/main.ts`: `drivers.register('gemini', () => createGeminiDriver(subsystemE.terminals))`, using plan B's actual registration API.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run src/drivers/gemini.test.ts`
Expected: PASS (1 test)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add apps/host/src/drivers apps/host/src/main.ts
git commit -m "feat(host): register PTY-backed Gemini SessionDriver"
```

---

### Task 21: Renderer fonts gate, WebGL/DOM renderer loader, token appearance

**Files:**
- Modify: `apps/renderer/package.json` via `pnpm --filter @idx/renderer add @xterm/xterm@6.0.0 @xterm/addon-webgl@0.19.0 @xterm/addon-fit@0.11.0` and, if absent, `pnpm --filter @idx/renderer add -D jsdom @testing-library/react`. Never add `@xterm/addon-canvas`.
- Create: `apps/renderer/src/terminal/fonts-gate.ts`, `apps/renderer/src/terminal/renderer-addon.ts`, `apps/renderer/src/terminal/xterm-appearance.ts`
- Test: `apps/renderer/src/terminal/terminal-support.test.ts`

**Interfaces:**
- Produces: `fontsReady(timeoutMs?: number, doc?: { fonts?: { ready: Promise<unknown> } }): Promise<void>`; `resetFontsGateForTests(): void`; `interface WebglLike { onContextLoss(cb: () => void): unknown; dispose(): void }`; `interface AddonHost { loadAddon(a: never): void; refresh(start: number, end: number): void; readonly rows: number }`; `createRendererLoader(o: { maxWebgl: number; make: () => WebglLike }): (term: AddonHost) => { mode: 'webgl' | 'dom'; release(): void }`; `type CssVarReader = (name: string) => string`; `TERMINAL_TOKEN_VARS`; `interface TerminalAppearance { theme: Record<string, string>; fontFamily?: string; fontSize?: number }`; `readTerminalAppearance(read: CssVarReader): TerminalAppearance`; `cssVarReader(el?: Element): CssVarReader`.

- [ ] **Step 1: Write the failing test**

```ts
// apps/renderer/src/terminal/terminal-support.test.ts
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fontsReady, resetFontsGateForTests } from './fonts-gate.js'
import { createRendererLoader, type WebglLike } from './renderer-addon.js'
import { readTerminalAppearance } from './xterm-appearance.js'

beforeEach(() => resetFontsGateForTests())

describe('fontsReady', () => {
  it('waits for document.fonts.ready', async () => {
    let done = false
    let release: () => void = () => {}
    const ready = new Promise<void>((r) => { release = r })
    const p = fontsReady(10_000, { fonts: { ready } }).then(() => { done = true })
    await Promise.resolve(); expect(done).toBe(false)
    release(); await p; expect(done).toBe(true)
  })
  it('never blocks longer than the timeout', async () => {
    vi.useFakeTimers()
    const p = fontsReady(2000, { fonts: { ready: new Promise(() => {}) } })
    vi.advanceTimersByTime(2000); await expect(p).resolves.toBeUndefined()
    vi.useRealTimers()
  })
})

class FakeWebgl implements WebglLike {
  lost: (() => void) | undefined; disposed = false
  onContextLoss(cb: () => void): void { this.lost = cb }
  dispose(): void { this.disposed = true }
}
const host = () => ({ loaded: [] as unknown[], refreshed: 0, rows: 24, loadAddon(a: never) { this.loaded.push(a) }, refresh() { this.refreshed++ } })

describe('createRendererLoader', () => {
  it('uses WebGL under the context budget, DOM above it', () => {
    const load = createRendererLoader({ maxWebgl: 1, make: () => new FakeWebgl() })
    expect(load(host()).mode).toBe('webgl')
    expect(load(host()).mode).toBe('dom')
  })
  it('falls back to DOM when WebGL throws', () => {
    const load = createRendererLoader({ maxWebgl: 8, make: () => { throw new Error('no webgl2') } })
    expect(load(host()).mode).toBe('dom')
  })
  it('context loss disposes the addon (xterm reverts to DOM), frees the slot and repaints', () => {
    const gl = new FakeWebgl(); const h = host()
    const load = createRendererLoader({ maxWebgl: 1, make: () => gl })
    load(h); gl.lost?.()
    expect(gl.disposed).toBe(true); expect(h.refreshed).toBe(1)
    expect(createRendererLoader({ maxWebgl: 1, make: () => new FakeWebgl() })(host()).mode).toBe('webgl')
  })
  it('release frees the slot', () => {
    const load = createRendererLoader({ maxWebgl: 1, make: () => new FakeWebgl() })
    load(host()).release()
    expect(load(host()).mode).toBe('webgl')
  })
})

describe('readTerminalAppearance', () => {
  it('maps tokens to an xterm theme with fallbacks, no literals', () => {
    const vars: Record<string, string> = { '--background': '#0a0a0a', '--foreground': '#f5f5f5', '--error': 'red-token', '--font-mono': 'ui-monospace, Menlo', '--text-code': '13px' }
    const a = readTerminalAppearance((n) => vars[n] ?? '')
    expect(a.theme).toMatchObject({ background: '#0a0a0a', foreground: '#f5f5f5', cursor: '#f5f5f5', red: 'red-token' })
    expect(a.theme.green).toBeUndefined()
    expect(a.fontFamily).toBe('ui-monospace, Menlo')
    expect(a.fontSize).toBe(13)
  })
})
```

The renderer-addon test creates a fresh loader per case. The WebGL budget counter must therefore be per-loader (closure state), not module-global.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/renderer exec vitest run src/terminal/terminal-support.test.ts`
Expected: FAIL, cannot find module `./fonts-gate.js`.

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/renderer/src/terminal/fonts-gate.ts
import { TERMINAL } from '@idx/protocol'

let gate: Promise<void> | null = null

/** First fit waits for fonts (Yantra Phase 3): metrics from fallback fonts mis-size cells. */
export function fontsReady(
  timeoutMs: number = TERMINAL.fontsGateTimeoutMs,
  doc: { fonts?: { ready: Promise<unknown> } } | undefined = globalThis.document,
): Promise<void> {
  if (gate) return gate
  const ready = doc?.fonts ? doc.fonts.ready.then(() => undefined) : Promise.resolve()
  gate = Promise.race([ready, new Promise<void>((r) => { setTimeout(r, timeoutMs) })])
  return gate
}

export function resetFontsGateForTests(): void { gate = null }
```

```ts
// apps/renderer/src/terminal/renderer-addon.ts
export interface WebglLike { onContextLoss(cb: () => void): unknown; dispose(): void }
export interface AddonHost { loadAddon(a: never): void; refresh(start: number, end: number): void; readonly rows: number }
export interface RendererHandle { mode: 'webgl' | 'dom'; release(): void }

/** WebGL with DOM fallback. No canvas addon (unsupported on xterm 6). Budget avoids Chrome's ~16-context eviction. */
export function createRendererLoader(o: { maxWebgl: number; make: () => WebglLike }): (term: AddonHost) => RendererHandle {
  let active = 0
  return (term) => {
    if (active >= o.maxWebgl) return { mode: 'dom', release: () => {} }
    let addon: WebglLike
    try {
      addon = o.make()
      term.loadAddon(addon as never)
    } catch {
      return { mode: 'dom', release: () => {} }
    }
    active++
    let held = true
    const free = (): void => { if (held) { held = false; active-- } }
    addon.onContextLoss(() => {
      addon.dispose() // xterm reverts to its DOM renderer; stays DOM for this terminal
      free()
      term.refresh(0, term.rows - 1)
    })
    return { mode: 'webgl', release: () => { if (held) { free(); addon.dispose() } } }
  }
}
```

```ts
// apps/renderer/src/terminal/xterm-appearance.ts
export type CssVarReader = (name: string) => string

/** Token CSS vars per xterm theme key, first non-empty wins. Missing → xterm default. */
export const TERMINAL_TOKEN_VARS = {
  background: ['--code-background', '--background'],
  foreground: ['--code-foreground', '--foreground'],
  cursor: ['--code-foreground', '--foreground'],
  selectionBackground: ['--terminal-selection'],
  red: ['--error'],
  green: ['--success'],
  yellow: ['--warning'],
  blue: ['--info'],
} as const

export interface TerminalAppearance { theme: Record<string, string>; fontFamily?: string; fontSize?: number }

export function readTerminalAppearance(read: CssVarReader): TerminalAppearance {
  const first = (names: readonly string[]): string | undefined => {
    for (const n of names) { const v = read(n).trim(); if (v) return v }
    return undefined
  }
  const theme: Record<string, string> = {}
  for (const [key, names] of Object.entries(TERMINAL_TOKEN_VARS)) {
    const v = first(names)
    if (v !== undefined) theme[key] = v
  }
  const out: TerminalAppearance = { theme }
  const family = first(['--font-mono'])
  if (family !== undefined) out.fontFamily = family
  const size = Number.parseFloat(first(['--text-code']) ?? '')
  if (Number.isFinite(size)) out.fontSize = size
  return out
}

export function cssVarReader(el: Element = document.documentElement): CssVarReader {
  const style = getComputedStyle(el)
  return (name) => style.getPropertyValue(name)
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @idx/renderer exec vitest run src/terminal/terminal-support.test.ts`
Expected: PASS (8 tests)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add apps/renderer pnpm-lock.yaml
git commit -m "feat(renderer): fonts gate, WebGL-with-DOM-fallback loader, token terminal theme"
```

---

### Task 22: Renderer transport and TerminalRegistry (single mount, one resize path)

**Files:**
- Create: `apps/renderer/src/terminal/transport.ts`, `apps/renderer/src/terminal/terminal-registry.ts`, `apps/renderer/src/terminal/default-registry.ts`
- Test: `apps/renderer/src/terminal/terminal-registry.test.ts`

**Interfaces:**
- Consumes: `TerminalOpenParamsInput`, `TerminalOpenResult`, `TerminalDataEvent`, `TERMINAL` (Task 1); Task 21 modules.
- Produces:
  ```ts
  interface TerminalTransport { open(p: TerminalOpenParamsInput): Promise<TerminalOpenResult>; write(id: string, d: string): void;
    resize(id: string, cols: number, rows: number): void; close(id: string): void; onData(id: string, cb: (e: TerminalDataEvent) => void): () => void }
  interface HostClient { call(method: string, params: unknown): Promise<unknown>; on(event: string, cb: (payload: unknown) => void): () => void }
  createRpcTransport(client: HostClient): TerminalTransport
  interface XtermLike { readonly cols: number; readonly rows: number; readonly element: HTMLElement | undefined; open(p: HTMLElement): void; write(d: string): void;
    onData(cb: (d: string) => void): { dispose(): void }; refresh(s: number, e: number): void; clearTextureAtlas(): void; dispose(): void; loadAddon(a: never): void;
    options: { theme?: unknown; fontFamily?: string | undefined; fontSize?: number | undefined } }
  interface FitLike { fit(): void; proposeDimensions(): { cols: number; rows: number } | undefined }
  interface RegistryDeps { transport: TerminalTransport; createTerminal(): { term: XtermLike; fit: FitLike }; loadRenderer(term: XtermLike): { release(): void }; fontsReady(): Promise<void> }
  class TerminalRegistry { attach(container: HTMLElement, p: TerminalOpenParamsInput & { terminalId: string }): Promise<{ terminalId: string; lease: number }>;
    detach(id: string, lease: number): void; fitAndSync(id: string): void; applyAppearance(a: TerminalAppearance): void; dispose(id: string): void; has(id: string): boolean }
  createDefaultRegistry(client: HostClient): TerminalRegistry
  ```

- [ ] **Step 1: Write the failing test**

```ts
// apps/renderer/src/terminal/terminal-registry.test.ts
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalDataEvent, TerminalOpenParamsInput, TerminalOpenResult } from '@idx/protocol'
import { TerminalRegistry, type FitLike, type XtermLike } from './terminal-registry.js'
import type { TerminalTransport } from './transport.js'

class FakeTerm implements XtermLike {
  cols = 80; rows = 24; element: HTMLElement | undefined; written: string[] = []; options = {}
  atlasClears = 0; refreshes = 0; #onData: ((d: string) => void) | undefined
  open(p: HTMLElement): void { const el = document.createElement('div'); p.appendChild(el); this.element = el }
  write(d: string): void { this.written.push(d) }
  onData(cb: (d: string) => void) { this.#onData = cb; return { dispose: () => {} } }
  type(d: string): void { this.#onData?.(d) }
  refresh(): void { this.refreshes++ }
  clearTextureAtlas(): void { this.atlasClears++ }
  dispose(): void {}
  loadAddon(): void {}
}
class FakeFit implements FitLike {
  next: { cols: number; rows: number } | undefined = { cols: 120, rows: 40 }
  readonly term: FakeTerm
  constructor(term: FakeTerm) { this.term = term }
  proposeDimensions() { return this.next }
  fit(): void { if (this.next) { this.term.cols = this.next.cols; this.term.rows = this.next.rows } }
}
class FakeTransport implements TerminalTransport {
  opens: TerminalOpenParamsInput[] = []; writes: Array<[string, string]> = []; resizes: Array<[string, number, number]> = []
  result: Partial<TerminalOpenResult> = {}; fail = false
  listeners = new Map<string, (e: TerminalDataEvent) => void>()
  async open(p: TerminalOpenParamsInput): Promise<TerminalOpenResult> {
    this.opens.push(p)
    if (this.fail) throw new Error('spawn failed')
    return { terminalId: p.terminalId ?? 'x', replay: '', replayEnd: 0, cols: p.cols, rows: p.rows, reattached: false, ...this.result }
  }
  write(id: string, d: string): void { this.writes.push([id, d]) }
  resize(id: string, c: number, r: number): void { this.resizes.push([id, c, r]) }
  close(): void {}
  onData(id: string, cb: (e: TerminalDataEvent) => void) { this.listeners.set(id, cb); return () => { this.listeners.delete(id) } }
  emit(e: TerminalDataEvent): void { this.listeners.get(e.terminalId)?.(e) }
}

let transport: FakeTransport; let terms: FakeTerm[]; let fits: FakeFit[]; let reg: TerminalRegistry
const box = () => { const d = document.createElement('div'); document.body.appendChild(d); return d }
const params = { terminalId: 't1', projectId: 'p', cwd: '/proj', cols: 80, rows: 24 }

beforeEach(() => {
  document.body.innerHTML = ''
  transport = new FakeTransport(); terms = []; fits = []
  reg = new TerminalRegistry({
    transport,
    createTerminal: () => { const term = new FakeTerm(); const fit = new FakeFit(term); terms.push(term); fits.push(fit); return { term, fit } },
    loadRenderer: () => ({ release: () => {} }),
    fontsReady: async () => {},
  })
})

describe('TerminalRegistry', () => {
  it('opens the PTY at the fitted size, not the 80x24 placeholder (Bug #7)', async () => {
    await reg.attach(box(), params)
    expect(transport.opens[0]).toMatchObject({ terminalId: 't1', cols: 120, rows: 40 })
    expect(transport.resizes).toEqual([])
  })
  it('one xterm per id, moved between containers, never remounted (Bug #10)', async () => {
    const a = box(); const b = box()
    await reg.attach(a, params)
    await reg.attach(b, params)
    expect(terms).toHaveLength(1)
    expect(transport.opens).toHaveLength(1)
    expect(a.childElementCount).toBe(0)
    expect(b.childElementCount).toBe(1)
    expect(terms[0]?.atlasClears).toBe(1)
  })
  it('a stale lease cannot detach the newer mount', async () => {
    const a = box(); const b = box()
    const first = await reg.attach(a, params)
    await reg.attach(b, params)
    reg.detach('t1', first.lease)
    expect(b.childElementCount).toBe(1)
  })
  it('every fit that changes dims tells the PTY, exactly once', async () => {
    await reg.attach(box(), params)
    const fit = fits[0]; if (!fit) throw new Error('no fit')
    fit.next = { cols: 98, rows: 30 }
    reg.fitAndSync('t1'); reg.fitAndSync('t1')
    expect(transport.resizes).toEqual([['t1', 98, 30]])
  })
  it('skips degenerate fits (hidden container)', async () => {
    await reg.attach(box(), params)
    const fit = fits[0]; if (!fit) throw new Error('no fit')
    fit.next = undefined
    reg.fitAndSync('t1')
    expect(transport.resizes).toEqual([])
  })
  it('reattaching a PTY living at another size resyncs it', async () => {
    transport.result = { reattached: true, cols: 200, rows: 60 }
    await reg.attach(box(), params)
    expect(transport.resizes).toEqual([['t1', 120, 40]])
  })
  it('writes replay then dedupes overlapping live data by offset', async () => {
    transport.result = { replay: 'abc', replayEnd: 3 }
    await reg.attach(box(), params)
    transport.emit({ terminalId: 't1', offset: 1, data: 'bcde' })
    transport.emit({ terminalId: 't1', offset: 0, data: 'ab' })
    transport.emit({ terminalId: 't1', offset: 5, data: 'f' })
    expect(terms[0]?.written).toEqual(['abc', 'de', 'f'])
  })
  it('forwards keystrokes', async () => {
    await reg.attach(box(), params)
    terms[0]?.type('ls\r')
    expect(transport.writes).toEqual([['t1', 'ls\r']])
  })
  it('a failed open forgets the terminal so Retry starts fresh', async () => {
    transport.fail = true
    await expect(reg.attach(box(), params)).rejects.toThrow('spawn failed')
    expect(reg.has('t1')).toBe(false)
    transport.fail = false
    await reg.attach(box(), params)
    expect(terms).toHaveLength(2)
  })
  it('prints an exit notice', async () => {
    await reg.attach(box(), params)
    transport.emit({ terminalId: 't1', exit: { exitCode: 2 } })
    expect(terms[0]?.written.at(-1)).toContain('exited with code 2')
  })
})

void vi
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @idx/renderer exec vitest run src/terminal/terminal-registry.test.ts`
Expected: FAIL, cannot find module `./terminal-registry.js`.

- [ ] **Step 3: Write the transport**

```ts
// apps/renderer/src/terminal/transport.ts
import { TerminalDataEventSchema, TerminalOpenResultSchema, type TerminalDataEvent, type TerminalOpenParamsInput, type TerminalOpenResult } from '@idx/protocol'

export interface TerminalTransport {
  open(p: TerminalOpenParamsInput): Promise<TerminalOpenResult>
  write(terminalId: string, data: string): void
  resize(terminalId: string, cols: number, rows: number): void
  close(terminalId: string): void
  onData(terminalId: string, cb: (e: TerminalDataEvent) => void): () => void
}

/** Plan C's client, adapted to this shape (see "Assumed interfaces" #6). */
export interface HostClient {
  call(method: string, params: unknown): Promise<unknown>
  on(event: string, cb: (payload: unknown) => void): () => void
}

export function createRpcTransport(client: HostClient): TerminalTransport {
  const subs = new Map<string, Set<(e: TerminalDataEvent) => void>>()
  client.on('terminal.data', (raw) => {
    const e = TerminalDataEventSchema.parse(raw)
    for (const cb of subs.get(e.terminalId) ?? []) cb(e)
  })
  const fire = (method: string, params: unknown): void => { void client.call(method, params).catch(() => {}) }
  return {
    open: async (p) => TerminalOpenResultSchema.parse(await client.call('terminal.open', p)),
    write: (terminalId, data) => fire('terminal.write', { terminalId, data }),
    resize: (terminalId, cols, rows) => fire('terminal.resize', { terminalId, cols, rows }),
    close: (terminalId) => fire('terminal.close', { terminalId }),
    onData: (terminalId, cb) => {
      const set = subs.get(terminalId) ?? new Set()
      set.add(cb); subs.set(terminalId, set)
      return () => { set.delete(cb) }
    },
  }
}
```

- [ ] **Step 4: Write the registry**

```ts
// apps/renderer/src/terminal/terminal-registry.ts
import type { TerminalDataEvent, TerminalOpenParamsInput } from '@idx/protocol'
import type { TerminalTransport } from './transport.js'
import type { TerminalAppearance } from './xterm-appearance.js'

export interface XtermLike {
  readonly cols: number
  readonly rows: number
  readonly element: HTMLElement | undefined
  open(parent: HTMLElement): void
  write(data: string): void
  onData(cb: (d: string) => void): { dispose(): void }
  refresh(start: number, end: number): void
  clearTextureAtlas(): void
  dispose(): void
  loadAddon(a: never): void
  options: { theme?: unknown; fontFamily?: string | undefined; fontSize?: number | undefined }
}
export interface FitLike { fit(): void; proposeDimensions(): { cols: number; rows: number } | undefined }
export interface RegistryDeps {
  transport: TerminalTransport
  createTerminal(): { term: XtermLike; fit: FitLike }
  loadRenderer(term: XtermLike): { release(): void }
  fontsReady(): Promise<void>
}

interface Entry {
  id: string
  term: XtermLike
  fit: FitLike
  root: HTMLDivElement
  lease: number
  ready: boolean
  opening: Promise<void> | null
  replayEnd: number
  queued: TerminalDataEvent[]
  lastSent: { cols: number; rows: number } | null
  cleanup: Array<() => void>
}

/**
 * One xterm per terminal id for the life of the window (Yantra Bug #10: two mounts fought over one element).
 * INVARIANT (Yantra root-cause bug, known-bugs.md 2026-08-25): fit() is called ONLY in fitAndSync(), and the
 * PTY is resized ONLY in syncPtySize(). pty-resize-invariant.test.ts enforces this at the source level.
 */
export class TerminalRegistry {
  readonly #deps: RegistryDeps
  readonly #entries = new Map<string, Entry>()
  #nextLease = 1

  constructor(deps: RegistryDeps) { this.#deps = deps }

  has(id: string): boolean { return this.#entries.has(id) }

  async attach(container: HTMLElement, p: TerminalOpenParamsInput & { terminalId: string }): Promise<{ terminalId: string; lease: number }> {
    let e = this.#entries.get(p.terminalId)
    if (!e) { e = this.#create(p.terminalId); this.#entries.set(e.id, e) }
    const lease = this.#mount(e, container)
    e.opening ??= this.#openRemote(e, p)
    try {
      await e.opening
    } catch (err) {
      this.#forget(e)
      throw err
    }
    this.fitAndSync(e.id)
    return { terminalId: e.id, lease }
  }

  detach(id: string, lease: number): void {
    const e = this.#entries.get(id)
    if (!e || e.lease !== lease) return
    e.root.remove()
  }

  fitAndSync(id: string): void {
    const e = this.#entries.get(id)
    if (!e || !e.root.isConnected) return
    const dims = e.fit.proposeDimensions()
    if (!dims || dims.cols < 2 || dims.rows < 1) return
    e.fit.fit()
    this.#syncPtySize(e)
  }

  applyAppearance(a: TerminalAppearance): void {
    for (const e of this.#entries.values()) {
      e.term.options.theme = a.theme
      if (a.fontFamily !== undefined) e.term.options.fontFamily = a.fontFamily
      if (a.fontSize !== undefined) e.term.options.fontSize = a.fontSize
      this.fitAndSync(e.id) // font changes cell size → new cols/rows
    }
  }

  dispose(id: string): void {
    const e = this.#entries.get(id)
    if (!e) return
    this.#forget(e)
    this.#deps.transport.close(id)
  }

  #create(id: string): Entry {
    const { term, fit } = this.#deps.createTerminal()
    const root = document.createElement('div')
    root.style.width = '100%'
    root.style.height = '100%'
    const e: Entry = { id, term, fit, root, lease: 0, ready: false, opening: null, replayEnd: 0, queued: [], lastSent: null, cleanup: [] }
    const input = term.onData((d) => this.#deps.transport.write(id, d))
    e.cleanup.push(() => input.dispose())
    return e
  }

  #mount(e: Entry, container: HTMLElement): number {
    if (e.root.parentElement !== container) container.appendChild(e.root) // move, never clone
    if (!e.term.element) {
      e.term.open(e.root)
      const r = this.#deps.loadRenderer(e.term)
      e.cleanup.push(() => r.release())
    } else {
      e.term.clearTextureAtlas() // glyphs rasterized for the old surface (Yantra review §1 item 9)
      e.term.refresh(0, e.term.rows - 1)
    }
    e.lease = this.#nextLease++
    return e.lease
  }

  async #openRemote(e: Entry, p: TerminalOpenParamsInput & { terminalId: string }): Promise<void> {
    await this.#deps.fontsReady()
    this.fitAndSync(e.id) // sizes xterm from the container; PTY sync deferred until open
    const off = this.#deps.transport.onData(e.id, (ev) => { if (e.ready) this.#write(e, ev); else e.queued.push(ev) })
    e.cleanup.push(off)
    const res = await this.#deps.transport.open({ ...p, cols: e.term.cols, rows: e.term.rows })
    if (res.replay) e.term.write(res.replay)
    e.replayEnd = res.replayEnd
    e.lastSent = { cols: res.cols, rows: res.rows }
    e.ready = true
    for (const ev of e.queued.splice(0)) this.#write(e, ev)
    this.#syncPtySize(e) // reattached PTY may live at another window's size
  }

  #syncPtySize(e: Entry): void {
    if (!e.ready) return
    const { cols, rows } = e.term
    if (e.lastSent && e.lastSent.cols === cols && e.lastSent.rows === rows) return
    e.lastSent = { cols, rows }
    this.#deps.transport.resize(e.id, cols, rows)
  }

  #write(e: Entry, ev: TerminalDataEvent): void {
    if (ev.data !== undefined) {
      const start = ev.offset ?? e.replayEnd
      const end = start + ev.data.length
      if (end > e.replayEnd) {
        e.term.write(start < e.replayEnd ? ev.data.slice(e.replayEnd - start) : ev.data)
        e.replayEnd = end
      }
    }
    if (ev.exit) e.term.write(`\r\n[process exited with code ${ev.exit.exitCode}]\r\n`)
  }

  #forget(e: Entry): void {
    for (const c of e.cleanup.splice(0)) c()
    e.term.dispose()
    e.root.remove()
    this.#entries.delete(e.id)
  }
}
```

- [ ] **Step 5: Write the default registry (real xterm wiring)**

```ts
// apps/renderer/src/terminal/default-registry.ts
import '@xterm/xterm/css/xterm.css'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { TERMINAL } from '@idx/protocol'
import { fontsReady } from './fonts-gate.js'
import { createRendererLoader } from './renderer-addon.js'
import { TerminalRegistry, type XtermLike } from './terminal-registry.js'
import { createRpcTransport, type HostClient } from './transport.js'
import { cssVarReader, readTerminalAppearance } from './xterm-appearance.js'

export function createDefaultRegistry(client: HostClient): TerminalRegistry {
  const loadWebgl = createRendererLoader({ maxWebgl: TERMINAL.maxWebglContexts, make: () => new WebglAddon() })
  const registry = new TerminalRegistry({
    transport: createRpcTransport(client),
    fontsReady: () => fontsReady(),
    loadRenderer: (term) => loadWebgl(term),
    createTerminal: () => {
      const a = readTerminalAppearance(cssVarReader())
      const term = new Terminal({
        allowProposedApi: true,
        cursorBlink: false,
        scrollback: TERMINAL.scrollbackLines,
        theme: a.theme,
        ...(a.fontFamily !== undefined ? { fontFamily: a.fontFamily } : {}),
        ...(a.fontSize !== undefined ? { fontSize: a.fontSize } : {}),
      })
      const fit = new FitAddon()
      term.loadAddon(fit)
      return { term: term as unknown as XtermLike, fit }
    },
  })
  const refresh = (): void => registry.applyAppearance(readTerminalAppearance(cssVarReader()))
  new MutationObserver(refresh).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', refresh)
  return registry
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `pnpm --filter @idx/renderer exec vitest run src/terminal/terminal-registry.test.ts`
Expected: PASS (10 tests)

- [ ] **Step 7: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add apps/renderer/src/terminal
git commit -m "feat(renderer): terminal registry with single mount and one PTY-resize path"
```

---

### Task 23: TerminalView, Open-in-terminal button, PTY-resize invariant test

**Files:**
- Create: `apps/renderer/src/terminal/TerminalRegistryContext.tsx`, `apps/renderer/src/terminal/TerminalView.tsx`, `apps/renderer/src/terminal/OpenInTerminalButton.tsx`
- Test: `apps/renderer/src/terminal/TerminalView.test.tsx`, `apps/renderer/src/terminal/OpenInTerminalButton.test.tsx`, `apps/renderer/src/terminal/pty-resize-invariant.test.ts`

**Interfaces:**
- Consumes: `TerminalRegistry` (Task 22); `TERMINAL`, `TerminalOpenParamsInput` (Task 1).
- Produces: `TerminalRegistryProvider({ registry, children })`, `useTerminalRegistry(): Pick<TerminalRegistry, 'attach' | 'detach' | 'fitAndSync'>`; `TerminalView(props: { terminalId: string; open: Omit<TerminalOpenParamsInput, 'terminalId'>; visible: boolean })`; `OpenInTerminalButton(props: { session: { id: string; projectId: string; providerSessionId?: string | undefined }; projectPath: string; remoteControl?: boolean; onOpen(t: { terminalId: string; open: Omit<TerminalOpenParamsInput, 'terminalId'> }): void })`. Plan C renders the returned terminal in the right-panel Terminal tab.

- [ ] **Step 1: Write the failing tests**

```ts
// apps/renderer/src/terminal/pty-resize-invariant.test.ts
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// Regression guard for Yantra's root-cause terminal bug (known-bugs.md, 2026-08-25): four of seven
// fit() paths resized xterm without telling the PTY, so TUIs drew for a stale width.
const SRC = join(__dirname, '..')
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n)
  return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) && !/\.test\./.test(n) ? [p] : []
})
const code = (p: string) => readFileSync(p, 'utf8').split('\n').map((l, i) => [l, i] as const).filter(([l]) => !/^\s*(\/\/|\*|\/\*)/.test(l))
const REGISTRY = join(__dirname, 'terminal-registry.ts')

describe('PTY-resize invariant', () => {
  it('fit() is called only in terminal-registry.ts, inside fitAndSync, followed by #syncPtySize', () => {
    const hits = files(SRC).flatMap((f) => code(f).filter(([l]) => /\bfit\.fit\(\)|\.fit\(\)/.test(l)).map(([, i]) => [f, i] as const))
    expect(hits.map(([f]) => relative(SRC, f))).toEqual(['terminal/terminal-registry.ts'])
    const lines = readFileSync(REGISTRY, 'utf8').split('\n')
    const [, idx] = hits[0] ?? ['', -1]
    const enclosing = lines.slice(0, idx + 1).reverse().find((l) => /^\s{2}(#?\w+)\(.*\).*\{\s*$/.test(l))
    expect(enclosing).toMatch(/fitAndSync\(/)
    expect(lines.slice(idx, idx + 3).join('\n')).toContain('#syncPtySize(')
  })
  it('the PTY is resized from exactly one place, inside #syncPtySize', () => {
    const hits = files(SRC).flatMap((f) => code(f).filter(([l]) => /transport\.resize\(|'terminal\.resize'/.test(l)).map(([, i]) => [f, i] as const))
    const inRegistry = hits.filter(([f]) => f === REGISTRY)
    const elsewhere = hits.filter(([f]) => f !== REGISTRY).map(([f]) => relative(SRC, f))
    expect(elsewhere).toEqual(['terminal/transport.ts']) // the wire adapter itself
    expect(inRegistry).toHaveLength(1)
    const lines = readFileSync(REGISTRY, 'utf8').split('\n')
    const [, idx] = inRegistry[0] ?? ['', -1]
    const enclosing = lines.slice(0, idx + 1).reverse().find((l) => /^\s{2}(#?\w+)\(.*\).*\{\s*$/.test(l))
    expect(enclosing).toMatch(/#syncPtySize\(/)
  })
})
```

```tsx
// apps/renderer/src/terminal/TerminalView.test.tsx
// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { TerminalRegistryProvider } from './TerminalRegistryContext.js'
import { TerminalView } from './TerminalView.js'
import type { TerminalRegistry } from './terminal-registry.js'

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver
})
const open = { projectId: 'p', cwd: '/proj', cols: 80, rows: 24 }
const fake = (attach: TerminalRegistry['attach']) => ({ attach, detach: vi.fn(), fitAndSync: vi.fn() }) as unknown as TerminalRegistry

describe('TerminalView', () => {
  it('shows a loading state until attached', async () => {
    let resolve: (v: { terminalId: string; lease: number }) => void = () => {}
    const reg = fake(() => new Promise((r) => { resolve = r }))
    render(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible /></TerminalRegistryProvider>)
    expect(screen.getByRole('status').textContent).toMatch(/Starting terminal/)
    await act(async () => { resolve({ terminalId: 't1', lease: 1 }) })
    expect(screen.queryByRole('status')).toBeNull()
  })
  it('shows an error with Retry', async () => {
    const attach = vi.fn().mockRejectedValueOnce(new Error('spawn failed')).mockResolvedValue({ terminalId: 't1', lease: 2 })
    render(<TerminalRegistryProvider registry={fake(attach)}><TerminalView terminalId="t1" open={open} visible /></TerminalRegistryProvider>)
    expect((await screen.findByRole('alert')).textContent).toContain('spawn failed')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })) })
    expect(attach).toHaveBeenCalledTimes(2)
  })
  it('does not attach while hidden and detaches on unmount', async () => {
    const attach = vi.fn().mockResolvedValue({ terminalId: 't1', lease: 7 })
    const reg = fake(attach)
    const { rerender, unmount } = render(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible={false} /></TerminalRegistryProvider>)
    expect(attach).not.toHaveBeenCalled()
    await act(async () => { rerender(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible /></TerminalRegistryProvider>) })
    unmount()
    expect(reg.detach).toHaveBeenCalledWith('t1', 7)
  })
})
```

```tsx
// apps/renderer/src/terminal/OpenInTerminalButton.test.tsx
// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { OpenInTerminalButton } from './OpenInTerminalButton.js'

describe('OpenInTerminalButton', () => {
  it('is disabled before the session has a provider id', () => {
    render(<OpenInTerminalButton session={{ id: 's1', projectId: 'p' }} projectPath="/proj" onOpen={vi.fn()} />)
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true)
  })
  it('asks for a claude handoff (host pauses chat, then resumes)', () => {
    const onOpen = vi.fn()
    render(<OpenInTerminalButton session={{ id: 's1', projectId: 'p', providerSessionId: 'prov' }} projectPath="/proj" remoteControl onOpen={onOpen} />)
    fireEvent.click(screen.getByRole('button', { name: /Open in terminal/ }))
    const arg = onOpen.mock.calls[0]?.[0]
    expect(arg.terminalId).toMatch(/[0-9a-f-]{36}/)
    expect(arg.open).toMatchObject({ projectId: 'p', cwd: '/proj', launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: true } })
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @idx/renderer exec vitest run src/terminal`
Expected: FAIL, missing `TerminalView.js`, `OpenInTerminalButton.js`, `TerminalRegistryContext.js`. The invariant test may already pass against Task 22 code. That is expected: it pins the behaviour from here on.

- [ ] **Step 3: Implement the components**

```tsx
// apps/renderer/src/terminal/TerminalRegistryContext.tsx
import { createContext, useContext, type ReactNode } from 'react'
import type { TerminalRegistry } from './terminal-registry.js'

const Ctx = createContext<TerminalRegistry | null>(null)

export function TerminalRegistryProvider({ registry, children }: { registry: TerminalRegistry; children: ReactNode }) {
  return <Ctx.Provider value={registry}>{children}</Ctx.Provider>
}

export function useTerminalRegistry(): TerminalRegistry {
  const r = useContext(Ctx)
  if (!r) throw new Error('TerminalRegistryProvider missing')
  return r
}
```

```tsx
// apps/renderer/src/terminal/TerminalView.tsx
import { useEffect, useRef, useState } from 'react'
import type { TerminalOpenParamsInput } from '@idx/protocol'
import { useTerminalRegistry } from './TerminalRegistryContext.js'

export interface TerminalViewProps {
  terminalId: string
  open: Omit<TerminalOpenParamsInput, 'terminalId'>
  visible: boolean
}

type ViewState = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; message: string }

/** Never calls fit() itself: every geometry change goes through registry.fitAndSync (PTY-resize invariant). */
export function TerminalView({ terminalId, open, visible }: TerminalViewProps) {
  const registry = useTerminalRegistry()
  const ref = useRef<HTMLDivElement>(null)
  const openRef = useRef(open)
  openRef.current = open
  const [state, setState] = useState<ViewState>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const el = ref.current
    if (!el || !visible) return
    let cancelled = false
    let lease: number | null = null
    setState({ kind: 'loading' })
    registry.attach(el, { ...openRef.current, terminalId }).then(
      (r) => {
        if (cancelled) { registry.detach(terminalId, r.lease); return }
        lease = r.lease
        setState({ kind: 'ready' })
      },
      (err: unknown) => { if (!cancelled) setState({ kind: 'error', message: err instanceof Error ? err.message : String(err) }) },
    )
    let raf = 0
    const refit = (): void => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => registry.fitAndSync(terminalId)) }
    const ro = new ResizeObserver(refit)
    ro.observe(el)
    window.addEventListener('focus', refit)
    document.addEventListener('visibilitychange', refit)
    return () => {
      cancelled = true
      ro.disconnect()
      cancelAnimationFrame(raf)
      window.removeEventListener('focus', refit)
      document.removeEventListener('visibilitychange', refit)
      if (lease !== null) registry.detach(terminalId, lease)
    }
  }, [registry, terminalId, visible, attempt])

  return (
    <div className="relative h-full w-full bg-[var(--code-background)]" data-testid="terminal-view">
      <div ref={ref} className="h-full w-full" />
      {state.kind === 'loading' && (
        <div role="status" className="absolute inset-0 grid place-items-center text-xs text-muted-foreground">Starting terminal…</div>
      )}
      {state.kind === 'error' && (
        <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-foreground">
          <p>Terminal failed to start: {state.message}</p>
          <button type="button" className="h-8 rounded-[var(--control-radius)] border border-border px-3 text-sm" onClick={() => setAttempt((a) => a + 1)}>
            Retry
          </button>
        </div>
      )}
    </div>
  )
}
```

```tsx
// apps/renderer/src/terminal/OpenInTerminalButton.tsx
import { SquareTerminal } from 'lucide-react'
import { TERMINAL, type TerminalOpenParamsInput } from '@idx/protocol'

export interface OpenInTerminalButtonProps {
  session: { id: string; projectId: string; providerSessionId?: string | undefined }
  projectPath: string
  remoteControl?: boolean | undefined
  onOpen(t: { terminalId: string; open: Omit<TerminalOpenParamsInput, 'terminalId'> }): void
}

/** Host pauses the chat driver, then runs `claude --resume <providerSessionId>` (spec §6 one-writer rule). */
export function OpenInTerminalButton({ session, projectPath, remoteControl = false, onOpen }: OpenInTerminalButtonProps) {
  const ready = session.providerSessionId !== undefined
  return (
    <button
      type="button"
      disabled={!ready}
      title={ready ? undefined : 'Session has not started yet'}
      className="inline-flex h-8 items-center gap-2 rounded-[var(--control-radius)] px-3 text-sm text-foreground/80 hover:bg-accent disabled:opacity-50"
      onClick={() => onOpen({
        terminalId: crypto.randomUUID(),
        open: {
          projectId: session.projectId, cwd: projectPath,
          cols: TERMINAL.defaultCols, rows: TERMINAL.defaultRows, // replaced by the fitted size before spawn
          launch: { type: 'claude-handoff', sessionId: session.id, remoteControl },
        },
      })}
    >
      <SquareTerminal className="size-4" aria-hidden />
      Open in terminal
    </button>
  )
}
```

If `lucide-react` is not yet a renderer dependency, run `pnpm --filter @idx/renderer add lucide-react` (spec §10: Lucide icons).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @idx/renderer exec vitest run src/terminal`
Expected: PASS (all renderer terminal tests: 8 + 10 + 2 + 3 + 2)

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add apps/renderer/src/terminal apps/renderer/package.json pnpm-lock.yaml
git commit -m "feat(renderer): TerminalView, open-in-terminal handoff, PTY-resize invariant guard"
```

---

### Task 24: Live verification (real PTY + real CLIs)

**Files:**
- Create: `apps/host/src/terminal/live.test.ts`

**Interfaces:**
- Consumes: `TerminalService` (Task 8), `nodePtySpawn` (Task 6). No production code changes. If a live check contradicts a constant, fix `packages/protocol/src/config.ts` or `backends.ts` and re-run.

- [ ] **Step 1: Write the live test (skipped unless `IDX_LIVE=1`)**

```ts
// apps/host/src/terminal/live.test.ts
import { tmpdir } from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { nodePtySpawn } from '@idx/salvage-pty'
import type { TerminalDataEvent } from '@idx/protocol'
import { TerminalService } from './terminal-service.js'

describe.skipIf(process.env.IDX_LIVE !== '1')('live terminals', () => {
  const make = (events: TerminalDataEvent[]) => new TerminalService({
    spawn: nodePtySpawn, emit: (e) => events.push(e), profileEnv: async () => ({}),
    pauseChatForHandoff: async () => { throw new Error('unused') },
  })
  const text = (events: TerminalDataEvent[]) => events.map((e) => e.data ?? '').join('')

  it('login shell runs a command and the PTY follows resize', async () => {
    const events: TerminalDataEvent[] = []; const svc = make(events)
    await svc.open({ terminalId: 'live-1', projectId: 'p', cwd: tmpdir(), cols: 150, rows: 45 })
    svc.write('live-1', 'stty size\r')
    await vi.waitFor(() => expect(text(events)).toContain('45 150'), { timeout: 10_000 })
    svc.resize('live-1', 101, 33); svc.write('live-1', 'stty size\r')
    await vi.waitFor(() => expect(text(events)).toContain('33 101'), { timeout: 10_000 })
    svc.close('live-1')
  }, 30_000)

  it('exec launch runs gemini --version and exits with its code', async () => {
    const events: TerminalDataEvent[] = []; const svc = make(events)
    await svc.open({ terminalId: 'live-2', projectId: 'p', cwd: tmpdir(), cols: 100, rows: 30, launch: { type: 'command', file: 'gemini', args: ['--version'] } })
    await vi.waitFor(() => expect(events.some((e) => e.exit?.exitCode === 0)).toBe(true), { timeout: 20_000 })
    expect(text(events)).toMatch(/\d+\.\d+\.\d+/)
  }, 30_000)
})
```

- [ ] **Step 2: Run it live**

Run: `IDX_LIVE=1 pnpm --filter @idx/host exec vitest run src/terminal/live.test.ts`
Expected: PASS (2 tests). Without `IDX_LIVE=1`: skipped. `pnpm test` stays hermetic.

- [ ] **Step 3: Manual check of the Claude path**

Run in a sandbox project through the app, or a Node REPL against `createSubsystemE`: open a terminal with `launch: { type: 'claude' }`. Within 30s a `terminal.data` event with `providerSessionId` must appear. Close and reopen with the same `terminalId`: the replay shows the Claude screen and no new process starts.

- [ ] **Step 4: Verify agy (ask Rahul before installing anything)**

With consent, install `curl -fsSL https://antigravity.google/cli/install.sh | bash`, then run:

```bash
agy --help | grep -E -- '--conversation|--continue|-c'
ls ~/.gemini/antigravity-cli/cache/last_conversations.json
```

Expected: both flags are listed. The cache file exists after one `agy` run in a project folder.

If either differs from the docs, update `agyBackend.launch` in `packages/adapter-gemini/src/backends.ts` or `GEMINI.agyLastConversations` in `packages/protocol/src/config.ts`, and re-run `pnpm --filter @idx/adapter-gemini test`. Then run `agy` once interactively, note its "working" and "approval" footer text, and add those strings to a new `AGY_PATTERNS` in `backends.ts` with a test in `status.test.ts`. Do this only from observed output.

- [ ] **Step 5: Commit**

```bash
pnpm typecheck && pnpm test && pnpm build
git add apps/host/src/terminal/live.test.ts
git commit -m "test(host): opt-in live PTY and gemini CLI verification"
```

---

## Self-Review

**1. Spec coverage**

| Requirement | Task(s) |
|---|---|
| §5 `terminal.open\|write\|resize\|close`, `terminal.data` | 1, 8, 14, 22 |
| §5 `files.tree\|read\|watch`, `files.changed` | 1, 10, 11, 12, 14 |
| §5 `profile.list` | 1, 9, 14 |
| §7 node-pty 1.1, PTY told size on every fit | 6 (real `stty size`), 22 (`fitAndSync`), 23 (source invariant) |
| §7 xterm 6 + WebGL, DOM fallback, no canvas | 21, 22 |
| §7 Gemini: verify login CLI, PTY driver with resume | Verified facts table, 15–20, 24 |
| §6 handoff after pausing chat; `--remote-control` | 7, 8, 23 |
| §8 drivers and PTYs outlive window close | 8 (reattach replay), 22 (offset dedupe) |
| §9 Files: tree, preview data, Open in Finder/Cursor | 10, 11, 13 (preview UI is plan D's) |
| §9 Profiles (personal, bedrock) | 9 |
| §11 salvage manager.ts behaviour + tests | 2–8 (env, `command claude`, session capture with claimed set, quick-death retry, saved size, missing-cwd fallback) |
| Yantra Bug #7 (narrow after restart) | 6, 8, 22 |
| Yantra Bug #10 (double mount) | 22 |
| Fonts ready before first fit | 21, 22 (`#openRemote` awaits `fontsReady`) |
| Theme from tokens | 21, 22 |
| Constants in `config.ts` | 1 |
| No hardcoded model IDs | 9 (`pickModelAlias`, seed test) |
| §12 render tests for loading and error states | 23 (this subsystem's components have no empty state) |

Deliberately not ported from Yantra: the 1000-line ANSI-stripped MCP buffer, the separate PTY host process (the host is plain Node, so no Chromium SIGCHLD race), OSC 7 cwd tracking, bell detection, the visibility-gated flush, and WebGL atlas-repair machinery. None of these are in the v1 spec.

**2. Placeholder scan.** Every code step contains complete code. The conditional instructions are tied to concrete checks with exact fallback code or commands: the `ignore` default-import fallback, `pnpm approve-builds`, and the agy verification in Task 24. Cross-plan names are confined to `apps/host/src/main.ts` snippets and `apps/host/src/drivers/gemini.ts`, as declared under "Assumed interfaces".

**3. Type consistency.**
- `TerminalHandle` (Task 6) is used by `TerminalService.openHandle` (Task 8) and `TerminalOpener` (Task 19).
- `GeminiTerminalRequest` is structurally assignable to `TerminalOpenParams` (Task 20 compiles `createGeminiDriver(terminals)`).
- `HandoffTarget` (Task 7) is used in Tasks 8 and 14.
- `TerminalOpenResult.replayEnd` (Task 1) is set in Task 8 and consumed in Task 22.
- `TerminalDataEvent.offset/exit/providerSessionId` (Task 1) is emitted in Task 8 and consumed in Task 22.
- `DriverStatus` (Task 17) matches the assumed `SessionStatus`.
- `encodeProviderId`/`decodeProviderId` (Task 15) are used in Task 19.
- `FakePty.spawn` (Task 6) is used in Tasks 8, 14 and 20.
- `revealPath(p, exec?)` (Task 13) matches its use in Task 14.
- `FilesWatcher.set(root, on)` (Task 12) matches `files.watch` params (Task 1).
