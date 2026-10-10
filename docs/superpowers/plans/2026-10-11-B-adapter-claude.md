# Subsystem B — `@idx/adapter-claude` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `ClaudeDriver`, a `SessionDriver` that runs one chat session over `@anthropic-ai/claude-agent-sdk` 0.3.296 in streaming-input mode. It turns SDK messages into spec §5 `Part`s, surfaces permissions and questions, works out session status per spec §6, and supports resume, fork, rewind, live model/mode changes and terminal handoff.

**Architecture:** The driver owns one long-lived `query()` per session. User turns are pushed into it through an `AsyncQueue<SDKUserMessage>`. A pure `TranscriptMapper` turns `SDKMessage`s into `MapperEvent`s. A `TurnTracker` folds each turn into `worked` and `files_changed` parts and decides the turn-end status. A `PermissionBroker` implements `canUseTool` and parks each request as a `DriverPermission` until the host answers. All SDK I/O goes through a `QueryFn` seam, so tests use a `FakeTransport` that replays typed fixtures.

**Tech Stack:** Node 22, TypeScript 7 (ESM, NodeNext), `@anthropic-ai/claude-agent-sdk` 0.3.296 (plus its peers `@anthropic-ai/sdk`, `@modelcontextprotocol/sdk`, `zod` 4), `node:events` typed `EventEmitter`, Vitest 5.

**Spec:** `docs/superpowers/specs/2026-10-11-idx-spec.md` (§5 domain model, §6 Claude adapter, §8 resume behaviour, §13 global constraints).

**SDK sources used (verified 2026-10-11):** `sdk.d.ts` of the 0.3.296 package; https://code.claude.com/docs/en/agent-sdk/typescript (raw `.md`); `/streaming-vs-single-mode`; `/user-input`; `/sessions`; `/file-checkpointing`. Each field name below was checked against the `.d.ts`. Notes marked **[docs]** quote the documentation.

## Global Constraints

- Node 22, pnpm, TypeScript 7, ESM everywhere. Vitest 5. (spec §13)
- `@anthropic-ai/claude-agent-sdk` is pinned exactly to `0.3.296` (spec §6).
- Never hardcode model IDs, prices or API endpoints; read them from the SDK at runtime (`supportedModels()`). Default model = `default`, which means omitting `model` (spec §6, §13). Test fixtures use the non-model strings `fixture-model` and `fixture-alt`.
- All tunable constants come from `packages/protocol/src/config.ts`. This package does not read config itself: the host passes `claudeExecutable`, `terminalOnlyCommands`, `pauseGraceMs` and `clientApp` through `ClaudeDriverConfig`. Literal SDK option values that spec §6 fixes (preset, settingSources, includePartialMessages) live in `src/options.ts`.
- No secrets, generated dumps or recordings in the repo. The recorder writes to the OS temp dir. Fixtures are hand-written TypeScript, typed against the SDK's own types so `tsc` checks their shape.
- Gate before every commit: `pnpm typecheck && pnpm test && pnpm build`. Conventional commits, small and frequent.
- No `any`. Narrow `unknown` with type guards. Under `exactOptionalPropertyTypes`, any optional field that may receive `undefined` is declared `?: T | undefined`.
- Never emit an EventEmitter event called `error` (Node throws when it has no listener). Driver failures use `failure`.
- **[docs]** `Options.env` *replaces* the subprocess environment; it is not merged. Always spread the inherited env yourself.
- **[docs]** If `permissionMode` is omitted, Claude Code may start in `'auto'`. Always pass it explicitly, and use `'default'` for IDX's `ask` so `canUseTool` is consulted.
- Touch only `packages/adapter-claude/**` (and `pnpm-lock.yaml` when installing).

**Contract-location note for Plan A:** The `SessionDriver` contract is defined here in `packages/adapter-claude/src/contract.ts` and exported from the package root. If the host's `SessionDriver` lived in `@idx/host`, then host → adapter → host would be a workspace cycle. Plan A should either re-export these types from `@idx/adapter-claude`, or move `contract.ts` verbatim into `@idx/protocol` and have both sides import it with `import type`. The shapes in the Interfaces block below are binding either way.

---

## File Structure

```
packages/adapter-claude/
  package.json, tsconfig.json, tsconfig.build.json, vitest.config.ts
  src/contract.ts        SessionDriver / ClaudeSessionDriver, Part, DriverMessage, DriverPermission, DriverEvents (Plan A matches this)
  src/async-queue.ts     push-based AsyncIterable used as the streaming-input prompt
  src/transport.ts       QueryFn / QueryHandle seam + real SDK bindings + SessionStoreFns
  src/options.ts         buildQueryOptions (spec §6 fixed options, env merge, mode map, resume/fork ids)
  src/images.ts          image paths -> base64 image blocks; buildUserMessage
  src/mapper.ts          TranscriptMapper: SDKMessage -> MapperEvent[]; blockToPart; tool_result helpers
  src/files-changed.ts   Edit/Write/NotebookEdit(/MultiEdit) -> FileChange; aggregate
  src/turn.ts            TurnTracker (worked + files_changed fold) and classify() (status per §6)
  src/permissions.ts     PermissionBroker: canUseTool <-> DriverPermission; allow/deny/always/questions
  src/driver.ts          ClaudeDriver
  src/sessions.ts        listClaudeSessions, loadClaudeHistory
  src/index.ts           public exports
  scripts/record-fixture.ts  dev-only live recorder -> $TMPDIR JSONL in FixtureStep shape
  test/fake-transport.ts     FakeTransport / FakeQuery + fixture types + until()
  test/fixtures/builders.ts  typed SDKMessage builders
  test/fixtures/scenarios.ts named scenario fixtures
  test/driver-harness.ts     makeDriver(), record(), fakeSessions()
  test/*.test.ts
```

## Interfaces (binding for Plan A — host)

```ts
// @idx/adapter-claude  (src/contract.ts)
export type SessionStatus = 'idle' | 'working' | 'needs_you' | 'done' | 'error';
export type AttentionKind = 'permission' | 'question' | 'done' | 'error';
export type IdxPermissionMode = 'ask' | 'plan' | 'auto';        // -> SDK 'default' | 'plan' | 'auto'
export interface FileChange { path: string; add: number; del: number }
export type Part =
  | { type: 'text'; text: string } | { type: 'image'; path: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; output: string; isError: boolean }
  | { type: 'thinking'; text: string }
  | { type: 'worked'; durationMs: number; toolCount: number }
  | { type: 'files_changed'; files: FileChange[] };
export interface DriverMessage { id: string; sessionId: string; role: 'user'|'assistant'|'tool'|'system'; parts: Part[]; ts: number }
//   id rules: user = IDX uuid (also the SDKUserMessage.uuid); assistant = Anthropic message.id;
//   tool = `tool:<tool_use_id>`; turn summary (worked/files_changed) = `turn:<result.uuid>`, role 'system'.
//   'message' events are UPSERTS by id (assistant messages grow block by block).
export type PermissionResolution = 'allow' | 'deny' | 'always' | 'cancelled';
export interface DriverPermission { id: string; sessionId: string; tool: string; input: Record<string, unknown>;
  suggestions: unknown[]; toolUseId: string; title?: string|undefined; description?: string|undefined;
  displayName?: string|undefined; blockedPath?: string|undefined; decisionReason?: string|undefined;
  allowAlways: boolean; defaultToNo: boolean; isQuestion: boolean }
export type PermissionAnswer =
  | { decision: 'allow'; updatedInput?: Record<string, unknown>|undefined;
      answers?: Record<string, string | string[]>|undefined; response?: string|undefined }  // answers/response: AskUserQuestion
  | { decision: 'always' } | { decision: 'deny'; message?: string|undefined };
export interface StatusEvent { status: SessionStatus; attention?: AttentionKind|undefined; detail?: string|undefined }
export interface DeltaEvent { messageId: string; kind: 'text'|'thinking'; text: string }
export interface InitInfo { providerSessionId: string; model: string; permissionMode: string; claudeCodeVersion: string;
  slashCommands: string[]; terminalSlashCommands: string[]; capabilities: string[] }
export interface ModelOption { value: string; displayName: string; description: string; supportsAutoMode: boolean }
export interface CommandInfo { name: string; description: string; argumentHint: string; terminalOnly: boolean }
export interface HandoffInfo { providerSessionId: string; command: string; args: string[]; cwd: string }
export interface RewindOutcome { canRewind: boolean; error?: string|undefined; filesChanged: string[]; insertions: number; deletions: number }
export type DriverEvents = {
  message: [DriverMessage]; delta: [DeltaEvent]; permission: [DriverPermission];
  permissionResolved: [{ id: string; resolvedAs: PermissionResolution }]; status: [StatusEvent];
  providerSession: [{ providerSessionId: string }]; init: [InitInfo]; commands: [CommandInfo[]];
  checkpoint: [{ messageId: string; checkpointId: string }]; paused: [HandoffInfo];
  failure: [{ message: string; code?: string|undefined }];
};
export interface StartOptions { cwd: string; mode: IdxPermissionMode; model?: string|undefined; profileEnv: Record<string,string> }
export interface ResumeOptions extends StartOptions { providerSessionId: string; fork?: boolean|undefined }
export interface SendInput { text: string; imagePaths?: string[]|undefined; redirect?: boolean|undefined }
export interface SessionDriver {
  readonly kind: 'claude'|'gemini'|'shell'; readonly sessionId: string;
  readonly events: EventEmitter<DriverEvents>; readonly status: SessionStatus; readonly providerSessionId: string|undefined;
  start(o: StartOptions): Promise<void>; resume(o: ResumeOptions): Promise<void>;
  send(i: SendInput): Promise<{ messageId: string }>; interrupt(): Promise<void>;
  answerPermission(permissionId: string, answer: PermissionAnswer): void;
  setModel(model: string|undefined): Promise<void>; setMode(mode: IdxPermissionMode): Promise<void>; stop(): Promise<void>;
}
export interface ClaudeSessionDriver extends SessionDriver {
  readonly kind: 'claude'; pause(): Promise<HandoffInfo>;
  rewindFiles(checkpointId: string, opts?: { dryRun?: boolean|undefined }): Promise<RewindOutcome>;
  supportedModels(): Promise<ModelOption[]>; supportedCommands(): Promise<CommandInfo[]>;
}
// src/driver.ts
export interface ClaudeDriverConfig { sessionId: string; claudeExecutable: string; baseEnv: Record<string,string|undefined>;
  terminalOnlyCommands: readonly string[]; pauseGraceMs: number; clientApp?: string|undefined;
  query?: QueryFn|undefined; sessions?: SessionStoreFns|undefined; newId?: (() => UUID)|undefined;
  now?: (() => number)|undefined; readFile?: ReadFileFn|undefined }
export class ClaudeDriver implements ClaudeSessionDriver { constructor(cfg: ClaudeDriverConfig) }
export class DriverStateError extends Error {}  export class DriverStartError extends Error {}  // start/resume failure -> "Resume failed · Retry"
// src/sessions.ts
export function listClaudeSessions(o?: { dir?: string; limit?: number; offset?: number }, fns?: SessionStoreFns): Promise<ClaudeSessionSummary[]>;
export function loadClaudeHistory(providerSessionId: string, sessionId: string, o?: { now?: () => number; fns?: SessionStoreFns }): Promise<ClaudeHistory>;
```

**Host obligations (Plan A):**
- Persist `providerSessionId` from the `providerSession` event.
- Attach `checkpoint` events to the user message they name; that id is the target for `rewindFiles`.
- When a slash command has `CommandInfo.terminalOnly`, call `pause()` and spawn `HandoffInfo.command HandoffInfo.args` in a PTY at `cwd`. When that PTY exits, call `resume()`.
- Derive Attention from `StatusEvent.attention`.

---

### Task 1: Package scaffold and driver contract

**Files:**
- Create: `packages/adapter-claude/package.json`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `src/contract.ts`
- Test: `packages/adapter-claude/test/contract.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: every type in the Interfaces block that lives in `src/contract.ts`.

- [ ] **Step 1: Create package files**

`packages/adapter-claude/package.json`:
```json
{
  "name": "@idx/adapter-claude",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": { ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" } },
  "scripts": {
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "vitest run",
    "build": "tsc -p tsconfig.build.json",
    "record": "node --experimental-strip-types scripts/record-fixture.ts"
  },
  "dependencies": {
    "@anthropic-ai/claude-agent-sdk": "0.3.296",
    "@anthropic-ai/sdk": ">=0.93.0",
    "@modelcontextprotocol/sdk": "^1.29.0",
    "zod": "^4.0.0"
  },
  "devDependencies": { "@types/node": "^22", "typescript": "7.0.2", "vitest": "5.0.3" }
}
```
(The three extra dependencies are the SDK's declared peers. `sdk.d.ts` imports types from them; without them `BetaMessage` etc. would silently become `any`.)

`tsconfig.json`:
```json
{ "extends": "../../tsconfig.base.json", "compilerOptions": { "rootDir": ".", "types": ["node"] }, "include": ["src", "test", "scripts"] }
```
`tsconfig.build.json`:
```json
{ "extends": "../../tsconfig.base.json", "compilerOptions": { "rootDir": "src", "outDir": "dist", "types": ["node"] }, "include": ["src"] }
```
`vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['test/**/*.test.ts'], environment: 'node' } });
```
Run: `pnpm install` (from repo root).

- [ ] **Step 2: Write the failing test** (`test/contract.test.ts`)
```ts
import { describe, expectTypeOf, it } from 'vitest';
import type { ClaudeSessionDriver, DriverEvents, Part, SessionDriver } from '../src/contract.js';

describe('driver contract', () => {
  it('Part covers exactly the spec §5 kinds', () => {
    expectTypeOf<Part['type']>().toEqualTypeOf<'text' | 'image' | 'tool_use' | 'tool_result' | 'thinking' | 'worked' | 'files_changed'>();
  });
  it('status events carry exactly the spec statuses', () => {
    expectTypeOf<DriverEvents['status'][0]['status']>().toEqualTypeOf<'idle' | 'working' | 'needs_you' | 'done' | 'error'>();
  });
  it('ClaudeSessionDriver is a SessionDriver', () => {
    const widen = (d: ClaudeSessionDriver): SessionDriver => d;
    expectTypeOf(widen).returns.toEqualTypeOf<SessionDriver>();
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `pnpm --filter @idx/adapter-claude typecheck`
Expected: FAIL, `Cannot find module '../src/contract.js'`.

- [ ] **Step 4: Implement `src/contract.ts`**
```ts
import type { EventEmitter } from 'node:events';

export type SessionStatus = 'idle' | 'working' | 'needs_you' | 'done' | 'error';
export type AttentionKind = 'permission' | 'question' | 'done' | 'error';
export type IdxPermissionMode = 'ask' | 'plan' | 'auto';

export interface FileChange { path: string; add: number; del: number }

export type Part =
  | { type: 'text'; text: string }
  | { type: 'image'; path: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; output: string; isError: boolean }
  | { type: 'thinking'; text: string }
  | { type: 'worked'; durationMs: number; toolCount: number }
  | { type: 'files_changed'; files: FileChange[] };

export interface DriverMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'tool' | 'system';
  parts: Part[];
  ts: number;
}

export type PermissionResolution = 'allow' | 'deny' | 'always' | 'cancelled';

export interface DriverPermission {
  id: string;
  sessionId: string;
  tool: string;
  input: Record<string, unknown>;
  suggestions: unknown[];
  toolUseId: string;
  title?: string | undefined;
  description?: string | undefined;
  displayName?: string | undefined;
  blockedPath?: string | undefined;
  decisionReason?: string | undefined;
  allowAlways: boolean;
  defaultToNo: boolean;
  isQuestion: boolean;
}

export type PermissionAnswer =
  | {
      decision: 'allow';
      updatedInput?: Record<string, unknown> | undefined;
      answers?: Record<string, string | string[]> | undefined;
      response?: string | undefined;
    }
  | { decision: 'always' }
  | { decision: 'deny'; message?: string | undefined };

export interface StatusEvent { status: SessionStatus; attention?: AttentionKind | undefined; detail?: string | undefined }
export interface DeltaEvent { messageId: string; kind: 'text' | 'thinking'; text: string }
export interface InitInfo {
  providerSessionId: string;
  model: string;
  permissionMode: string;
  claudeCodeVersion: string;
  slashCommands: string[];
  terminalSlashCommands: string[];
  capabilities: string[];
}
export interface ModelOption { value: string; displayName: string; description: string; supportsAutoMode: boolean }
export interface CommandInfo { name: string; description: string; argumentHint: string; terminalOnly: boolean }
export interface HandoffInfo { providerSessionId: string; command: string; args: string[]; cwd: string }
export interface RewindOutcome {
  canRewind: boolean;
  error?: string | undefined;
  filesChanged: string[];
  insertions: number;
  deletions: number;
}

export type DriverEvents = {
  message: [DriverMessage];
  delta: [DeltaEvent];
  permission: [DriverPermission];
  permissionResolved: [{ id: string; resolvedAs: PermissionResolution }];
  status: [StatusEvent];
  providerSession: [{ providerSessionId: string }];
  init: [InitInfo];
  commands: [CommandInfo[]];
  checkpoint: [{ messageId: string; checkpointId: string }];
  paused: [HandoffInfo];
  failure: [{ message: string; code?: string | undefined }];
};

export interface StartOptions {
  cwd: string;
  mode: IdxPermissionMode;
  model?: string | undefined;
  profileEnv: Record<string, string>;
}
export interface ResumeOptions extends StartOptions { providerSessionId: string; fork?: boolean | undefined }
export interface SendInput { text: string; imagePaths?: string[] | undefined; redirect?: boolean | undefined }

export interface SessionDriver {
  readonly kind: 'claude' | 'gemini' | 'shell';
  readonly sessionId: string;
  readonly events: EventEmitter<DriverEvents>;
  readonly status: SessionStatus;
  readonly providerSessionId: string | undefined;
  start(opts: StartOptions): Promise<void>;
  resume(opts: ResumeOptions): Promise<void>;
  send(input: SendInput): Promise<{ messageId: string }>;
  interrupt(): Promise<void>;
  answerPermission(permissionId: string, answer: PermissionAnswer): void;
  setModel(model: string | undefined): Promise<void>;
  setMode(mode: IdxPermissionMode): Promise<void>;
  stop(): Promise<void>;
}

export interface ClaudeSessionDriver extends SessionDriver {
  readonly kind: 'claude';
  pause(): Promise<HandoffInfo>;
  rewindFiles(checkpointId: string, opts?: { dryRun?: boolean | undefined }): Promise<RewindOutcome>;
  supportedModels(): Promise<ModelOption[]>;
  supportedCommands(): Promise<CommandInfo[]>;
}
```

- [ ] **Step 5: Run typecheck and test to verify they pass**

Run: `pnpm --filter @idx/adapter-claude typecheck && pnpm --filter @idx/adapter-claude exec vitest run test/contract.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**
```bash
git add packages/adapter-claude pnpm-lock.yaml
git commit -m "feat(adapter-claude): scaffold package and SessionDriver contract"
```

---

### Task 2: AsyncQueue (streaming-input prompt)

**Files:**
- Create: `packages/adapter-claude/src/async-queue.ts`
- Test: `packages/adapter-claude/test/async-queue.test.ts`

**Interfaces:**
- Produces: `class AsyncQueue<T> implements AsyncIterable<T> { push(item: T): void; close(): void; get closed(): boolean }`

- [ ] **Step 1: Write the failing test**
```ts
import { describe, expect, it } from 'vitest';
import { AsyncQueue } from '../src/async-queue.js';

describe('AsyncQueue', () => {
  it('delivers items pushed before iteration', async () => {
    const q = new AsyncQueue<number>();
    q.push(1); q.push(2); q.close();
    const seen: number[] = [];
    for await (const n of q) seen.push(n);
    expect(seen).toEqual([1, 2]);
  });
  it('wakes a waiting consumer when an item is pushed later', async () => {
    const q = new AsyncQueue<string>();
    const it = q[Symbol.asyncIterator]();
    const pending = it.next();
    q.push('late');
    await expect(pending).resolves.toEqual({ value: 'late', done: false });
  });
  it('close() ends waiting consumers', async () => {
    const q = new AsyncQueue<string>();
    const pending = q[Symbol.asyncIterator]().next();
    q.close();
    await expect(pending).resolves.toEqual({ value: undefined, done: true });
  });
  it('rejects pushes after close', () => {
    const q = new AsyncQueue<string>();
    q.close();
    expect(() => q.push('x')).toThrow('AsyncQueue is closed');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @idx/adapter-claude exec vitest run test/async-queue.test.ts`
Expected: FAIL, cannot resolve `../src/async-queue.js`.

- [ ] **Step 3: Implement**
```ts
export class AsyncQueue<T> implements AsyncIterable<T> {
  #items: T[] = [];
  #waiters: Array<(r: IteratorResult<T>) => void> = [];
  #closed = false;

  get closed(): boolean { return this.#closed; }

  push(item: T): void {
    if (this.#closed) throw new Error('AsyncQueue is closed');
    const waiter = this.#waiters.shift();
    if (waiter) waiter({ value: item, done: false });
    else this.#items.push(item);
  }

  close(): void {
    this.#closed = true;
    for (const waiter of this.#waiters.splice(0)) waiter({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: (): Promise<IteratorResult<T>> => {
        if (this.#items.length > 0) return Promise.resolve({ value: this.#items.shift() as T, done: false });
        if (this.#closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => { this.#waiters.push(resolve); });
      },
      return: (): Promise<IteratorResult<T>> => {
        this.close();
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }
}
```

- [ ] **Step 4: Run to verify it passes** (same command). Expected: PASS (4).

- [ ] **Step 5: Commit**
```bash
git add packages/adapter-claude/src/async-queue.ts packages/adapter-claude/test/async-queue.test.ts
git commit -m "feat(adapter-claude): add AsyncQueue for streaming input"
```

---

### Task 3: Transport seam, FakeTransport and fixture shape

**Files:**
- Create: `src/transport.ts`, `test/fake-transport.ts`, `test/fixtures/builders.ts`
- Test: `test/fake-transport.test.ts`

**Interfaces:**
- Consumes: `AsyncQueue` (Task 2).
- Produces:
  - `type QueryHandle = AsyncIterable<SDKMessage> & Pick<Query,'interrupt'|'setPermissionMode'|'setModel'|'supportedModels'|'supportedCommands'|'rewindFiles'|'initializationResult'|'close'>`
  - `type QueryFn = (p: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => QueryHandle`
  - `realQuery`, `interface SessionStoreFns { listSessions; getSessionInfo; getSessionMessages }`, `realSessionFns`
  - Fixture shape (`Fixture`, `FixtureStep`), `FakeTransport`, `FakeQuery`, `tick()`, `until()`
  - Builders: `uuid, SID, init, assistant, toolResult, replay, streamText, streamThinking, result, errorResult, commandsChanged, emit`

**Fixture shape (the recorded-replay contract):**
```ts
type FixtureStep =
  | { kind: 'awaitInput' }            // block until the driver pushes the next SDKUserMessage (recorded in FakeQuery.inputs)
  | { kind: 'emit'; message: SDKMessage }  // yield one SDK message, exactly as recorded
  | { kind: 'permission'; toolName: string; input: Record<string, unknown>; options: FakePermissionOptions } // call options.canUseTool and await it
  | { kind: 'awaitInterrupt' }        // block until interrupt() or close()
  | { kind: 'end' }                   // iterator completes (process exit)
  | { kind: 'crash'; error: string }; // iterator throws
interface Fixture { name: string; sdkVersion: '0.3.296'; models?: ModelInfo[]; commands?: SlashCommand[];
  rewind?: RewindFilesResult; initError?: string; steps: FixtureStep[] }
```
End a fixture with `{kind:'awaitInput'}` to keep the fake process alive until `stop()` or `pause()` closes the input. The recorder (Task 20) writes exactly these step objects as JSONL.

- [ ] **Step 1: Write the failing test** (`test/fake-transport.test.ts`)
```ts
import type { SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { AsyncQueue } from '../src/async-queue.js';
import { FakeTransport } from './fake-transport.js';
import { emit, init, result } from './fixtures/builders.js';

const userMsg = (text: string): SDKUserMessage => ({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null });

describe('FakeTransport', () => {
  it('consumes input, replays emits, records options', async () => {
    const t = new FakeTransport({ name: 'basic', sdkVersion: '0.3.296', steps: [{ kind: 'awaitInput' }, emit(init()), emit(result()), { kind: 'end' }] });
    const input = new AsyncQueue<SDKUserMessage>();
    const q = t.query({ prompt: input, options: { cwd: '/tmp/x' } });
    input.push(userMsg('hi'));
    const seen: SDKMessage[] = [];
    for await (const m of q) seen.push(m);
    expect(seen.map((m) => m.type)).toEqual(['system', 'result']);
    expect(t.last.inputs).toHaveLength(1);
    expect(t.last.options.cwd).toBe('/tmp/x');
  });
  it('drives canUseTool and records the decision', async () => {
    const t = new FakeTransport({ name: 'perm', sdkVersion: '0.3.296', steps: [
      { kind: 'permission', toolName: 'Bash', input: { command: 'ls' }, options: { toolUseID: 'toolu_1', requestId: 'req_1' } },
      { kind: 'end' },
    ] });
    const q = t.query({ prompt: new AsyncQueue<SDKUserMessage>(), options: { canUseTool: async (_n, input) => ({ behavior: 'allow', updatedInput: input }) } });
    for await (const _m of q) { /* drain */ }
    expect(t.last.permissionResults).toEqual([{ behavior: 'allow', updatedInput: { command: 'ls' } }]);
  });
  it('throws on crash', async () => {
    const t = new FakeTransport({ name: 'crash', sdkVersion: '0.3.296', steps: [{ kind: 'crash', error: 'boom' }] });
    const q = t.query({ prompt: new AsyncQueue<SDKUserMessage>(), options: {} });
    await expect((async () => { for await (const _m of q) { /* drain */ } })()).rejects.toThrow('boom');
  });
  it('initializationResult reflects fixture models/commands or initError', async () => {
    const ok = new FakeTransport({ name: 'ok', sdkVersion: '0.3.296', models: [{ value: 'default', displayName: 'Default', description: 'd' }], steps: [] });
    const r = await ok.query({ prompt: new AsyncQueue<SDKUserMessage>(), options: {} }).initializationResult();
    expect(r.models.map((m) => m.value)).toEqual(['default']);
    const bad = new FakeTransport({ name: 'bad', sdkVersion: '0.3.296', initError: 'spawn ENOENT', steps: [] });
    await expect(bad.query({ prompt: new AsyncQueue<SDKUserMessage>(), options: {} }).initializationResult()).rejects.toThrow('spawn ENOENT');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @idx/adapter-claude exec vitest run test/fake-transport.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `src/transport.ts`**
```ts
import { getSessionInfo, getSessionMessages, listSessions, query as sdkQuery } from '@anthropic-ai/claude-agent-sdk';
import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

export type QueryHandle = AsyncIterable<SDKMessage> &
  Pick<Query, 'interrupt' | 'setPermissionMode' | 'setModel' | 'supportedModels' | 'supportedCommands' | 'rewindFiles' | 'initializationResult' | 'close'>;

export type QueryFn = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => QueryHandle;

export const realQuery: QueryFn = (params) => sdkQuery(params);

export interface SessionStoreFns {
  listSessions: typeof listSessions;
  getSessionInfo: typeof getSessionInfo;
  getSessionMessages: typeof getSessionMessages;
}

export const realSessionFns: SessionStoreFns = { listSessions, getSessionInfo, getSessionMessages };
```

- [ ] **Step 4: Implement `test/fake-transport.ts`**
```ts
import type { CanUseTool, ModelInfo, Options, PermissionResult, RewindFilesResult, SDKMessage, SDKUserMessage, SlashCommand } from '@anthropic-ai/claude-agent-sdk';
import type { QueryFn, QueryHandle } from '../src/transport.js';

export type FakePermissionOptions = Omit<Parameters<CanUseTool>[2], 'signal'>;
export type FixtureStep =
  | { kind: 'awaitInput' }
  | { kind: 'emit'; message: SDKMessage }
  | { kind: 'permission'; toolName: string; input: Record<string, unknown>; options: FakePermissionOptions }
  | { kind: 'awaitInterrupt' }
  | { kind: 'end' }
  | { kind: 'crash'; error: string };
export interface Fixture {
  name: string;
  sdkVersion: '0.3.296';
  models?: ModelInfo[];
  commands?: SlashCommand[];
  rewind?: RewindFilesResult;
  initError?: string;
  steps: FixtureStep[];
}
type InitResponse = Awaited<ReturnType<QueryHandle['initializationResult']>>;

export class FakeQuery implements QueryHandle {
  readonly inputs: SDKUserMessage[] = [];
  readonly permissionResults: Array<PermissionResult | null> = [];
  readonly calls: Array<{ method: string; args: unknown[] }> = [];
  readonly options: Options;
  closed = false;
  readonly #fixture: Fixture;
  readonly #prompt: AsyncIterable<SDKUserMessage>;
  readonly #abort = new AbortController();
  #wake: () => void = () => {};
  readonly #interrupted: Promise<void>;

  constructor(fixture: Fixture, prompt: AsyncIterable<SDKUserMessage>, options: Options) {
    this.#fixture = fixture;
    this.#prompt = prompt;
    this.options = options;
    this.#interrupted = new Promise((resolve) => { this.#wake = resolve; });
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<SDKMessage, void> {
    const input = this.#prompt[Symbol.asyncIterator]();
    for (const step of this.#fixture.steps) {
      if (this.closed) return;
      switch (step.kind) {
        case 'awaitInput': {
          const next = await input.next();
          if (next.done === true) return;
          this.inputs.push(next.value);
          break;
        }
        case 'emit':
          yield step.message;
          break;
        case 'permission': {
          const canUseTool = this.options.canUseTool;
          if (!canUseTool) throw new Error(`fixture ${this.#fixture.name} expects canUseTool`);
          this.permissionResults.push(await canUseTool(step.toolName, step.input, { ...step.options, signal: this.#abort.signal }));
          break;
        }
        case 'awaitInterrupt':
          await this.#interrupted;
          break;
        case 'end':
          return;
        case 'crash':
          throw new Error(step.error);
      }
    }
  }

  interrupt(): Promise<undefined> { this.calls.push({ method: 'interrupt', args: [] }); this.#wake(); return Promise.resolve(undefined); }
  setPermissionMode(...args: Parameters<QueryHandle['setPermissionMode']>): Promise<void> { this.calls.push({ method: 'setPermissionMode', args }); return Promise.resolve(); }
  setModel(...args: Parameters<QueryHandle['setModel']>): Promise<void> { this.calls.push({ method: 'setModel', args }); return Promise.resolve(); }
  supportedModels(): Promise<ModelInfo[]> { return Promise.resolve(this.#fixture.models ?? []); }
  supportedCommands(): Promise<SlashCommand[]> { return Promise.resolve(this.#fixture.commands ?? []); }
  rewindFiles(...args: Parameters<QueryHandle['rewindFiles']>): Promise<RewindFilesResult> {
    this.calls.push({ method: 'rewindFiles', args });
    return Promise.resolve(this.#fixture.rewind ?? { canRewind: false, error: 'no rewind fixture' });
  }
  initializationResult(): Promise<InitResponse> {
    if (this.#fixture.initError !== undefined) return Promise.reject(new Error(this.#fixture.initError));
    return Promise.resolve({
      commands: this.#fixture.commands ?? [], agents: [], output_style: 'default', available_output_styles: [],
      models: this.#fixture.models ?? [], account: {},
    } as unknown as InitResponse);
  }
  close(): void { this.closed = true; this.#abort.abort(); this.#wake(); }
}

export class FakeTransport {
  readonly queries: FakeQuery[] = [];
  readonly #fixtures: Fixture[];
  constructor(...fixtures: Fixture[]) { this.#fixtures = fixtures; }
  readonly query: QueryFn = ({ prompt, options }) => {
    const fixture = this.#fixtures.shift();
    if (!fixture) throw new Error('FakeTransport: no fixture left for query()');
    const q = new FakeQuery(fixture, prompt, options);
    this.queries.push(q);
    return q;
  };
  get last(): FakeQuery {
    const q = this.queries.at(-1);
    if (!q) throw new Error('FakeTransport: no query yet');
    return q;
  }
}

export const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
export async function until(predicate: () => boolean, label = 'condition'): Promise<void> {
  for (let i = 0; i < 200; i += 1) { if (predicate()) return; await tick(); }
  throw new Error(`timed out waiting for ${label}`);
}
```

- [ ] **Step 5: Implement `test/fixtures/builders.ts`**
```ts
import type { UUID } from 'node:crypto';
import type {
  SDKAssistantMessage, SDKCommandsChangedMessage, SDKMessage, SDKPartialAssistantMessage, SDKResultError,
  SDKResultSuccess, SDKSystemMessage, SDKUserMessage, SDKUserMessageReplay, SlashCommand,
} from '@anthropic-ai/claude-agent-sdk';
import type { FixtureStep } from '../fake-transport.js';

let counter = 0;
export const uuid = (): UUID => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` as UUID;
export const SID = '11111111-1111-4111-8111-111111111111';
export const emit = (message: SDKMessage): FixtureStep => ({ kind: 'emit', message });

export function init(over: Partial<SDKSystemMessage> = {}): SDKSystemMessage {
  return {
    type: 'system', subtype: 'init', apiKeySource: 'none', claude_code_version: '2.1.296', cwd: '/tmp/proj',
    tools: ['Read', 'Edit', 'Write', 'Bash'], mcp_servers: [], model: 'fixture-model', permissionMode: 'default',
    slash_commands: ['compact', 'login', 'exit'], output_style: 'default', skills: [], plugins: [],
    uuid: uuid(), session_id: SID, ...over,
  };
}

type AssistantBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string; signature: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> };

export function assistant(messageId: string, block: AssistantBlock, extra: Partial<SDKAssistantMessage> = {}): SDKAssistantMessage {
  return {
    type: 'assistant',
    message: {
      id: messageId, type: 'message', role: 'assistant', model: 'fixture-model', content: [block],
      stop_reason: null, stop_sequence: null, usage: {},
    } as unknown as SDKAssistantMessage['message'],
    parent_tool_use_id: null, uuid: uuid(), session_id: SID, ...extra,
  };
}

export function toolResult(toolUseId: string, output: string, opts: { isError?: boolean; toolUseResult?: unknown } = {}): SDKUserMessage {
  return {
    type: 'user',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: output, is_error: opts.isError ?? false }] },
    parent_tool_use_id: null, tool_use_result: opts.toolUseResult, uuid: uuid(), session_id: SID,
  };
}

export function replay(text: string, id: UUID = uuid()): SDKUserMessageReplay {
  return { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, uuid: id, session_id: SID, isReplay: true };
}

const streamEvent = (event: unknown): SDKPartialAssistantMessage => ({
  type: 'stream_event', event: event as SDKPartialAssistantMessage['event'], parent_tool_use_id: null, uuid: uuid(), session_id: SID,
});
export const streamText = (messageId: string, text: string): SDKPartialAssistantMessage[] => [
  streamEvent({ type: 'message_start', message: { id: messageId } }),
  streamEvent({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }),
];
export const streamThinking = (messageId: string, thinking: string): SDKPartialAssistantMessage[] => [
  streamEvent({ type: 'message_start', message: { id: messageId } }),
  streamEvent({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking } }),
];

export function result(over: Partial<SDKResultSuccess> = {}): SDKResultSuccess {
  return {
    type: 'result', subtype: 'success', duration_ms: 1200, duration_api_ms: 900, is_error: false, num_turns: 1,
    result: '', stop_reason: 'end_turn', total_cost_usd: 0, usage: {} as SDKResultSuccess['usage'], modelUsage: {},
    permission_denials: [], uuid: uuid(), session_id: SID, ...over,
  };
}
export function errorResult(errors: string[]): SDKResultError {
  return {
    type: 'result', subtype: 'error_during_execution', duration_ms: 500, duration_api_ms: 300, is_error: true,
    num_turns: 1, stop_reason: null, total_cost_usd: 0, usage: {} as SDKResultError['usage'], modelUsage: {},
    permission_denials: [], errors, uuid: uuid(), session_id: SID,
  };
}
export const commandsChanged = (commands: SlashCommand[]): SDKCommandsChangedMessage => ({
  type: 'system', subtype: 'commands_changed', commands, uuid: uuid(), session_id: SID,
});
```

- [ ] **Step 6: Run tests and typecheck**

Run: `pnpm --filter @idx/adapter-claude exec vitest run test/fake-transport.test.ts && pnpm --filter @idx/adapter-claude typecheck`
Expected: PASS (4 tests). Typecheck is clean, which shows the real `Query` and the fake both satisfy `QueryHandle`.

- [ ] **Step 7: Commit**
```bash
git add packages/adapter-claude/src/transport.ts packages/adapter-claude/test
git commit -m "test(adapter-claude): add QueryFn seam, FakeTransport and typed SDK fixture builders"
```

---

### Task 4: Query options (spec §6 fixed options, profile env, modes, resume/fork)

**Files:**
- Create: `src/options.ts`
- Test: `test/options.test.ts`

**Interfaces:**
- Produces:
  - `toSdkMode(m: IdxPermissionMode): PermissionMode`
  - `mergeEnv(base, profile, clientApp?)`
  - `interface BuildOptionsInput`
  - `buildQueryOptions(i: BuildOptionsInput): Options`

- [ ] **Step 1: Write the failing test**
```ts
import type { CanUseTool } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { buildQueryOptions, toSdkMode } from '../src/options.js';

const canUseTool: CanUseTool = async (_t, input) => ({ behavior: 'allow', updatedInput: input });
const base = {
  cwd: '/tmp/proj', claudeExecutable: '/Users/me/.local/bin/claude',
  baseEnv: { PATH: '/usr/bin', HOME: '/Users/me' }, profileEnv: {}, mode: 'ask' as const, canUseTool,
};

describe('buildQueryOptions', () => {
  it('applies the spec §6 fixed options', () => {
    const o = buildQueryOptions(base);
    expect(o).toMatchObject({
      cwd: '/tmp/proj', pathToClaudeCodeExecutable: '/Users/me/.local/bin/claude',
      systemPrompt: { type: 'preset', preset: 'claude_code' }, settingSources: ['user', 'project', 'local'],
      includePartialMessages: true, enableFileCheckpointing: true, extraArgs: { 'replay-user-messages': null },
      permissionMode: 'default',
    });
    expect(o.canUseTool).toBe(canUseTool);
    expect(o.model).toBeUndefined();
    expect(o.resume).toBeUndefined();
  });
  it('spreads the inherited env and layers the profile on top (SDK env replaces, never merges)', () => {
    const o = buildQueryOptions({ ...base, profileEnv: { CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'us-west-2' }, clientApp: 'idx/0.1.0' });
    expect(o.env).toEqual({ PATH: '/usr/bin', HOME: '/Users/me', CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'us-west-2', CLAUDE_AGENT_SDK_CLIENT_APP: 'idx/0.1.0' });
  });
  it('profile values override inherited ones', () => {
    const o = buildQueryOptions({ ...base, baseEnv: { CLAUDE_SECURESTORAGE_CONFIG_DIR: '/a' }, profileEnv: { CLAUDE_SECURESTORAGE_CONFIG_DIR: '/b' } });
    expect(o.env).toEqual({ CLAUDE_SECURESTORAGE_CONFIG_DIR: '/b' });
  });
  it('maps IDX modes to SDK modes', () => {
    expect(toSdkMode('ask')).toBe('default');
    expect(toSdkMode('plan')).toBe('plan');
    expect(toSdkMode('auto')).toBe('auto');
  });
  it('omits model for "default" and passes explicit models', () => {
    expect(buildQueryOptions({ ...base, model: 'default' }).model).toBeUndefined();
    expect(buildQueryOptions({ ...base, model: 'fixture-alt' }).model).toBe('fixture-alt');
  });
  it('sets sessionId for new sessions and resume/forkSession/sessionId for forks', () => {
    expect(buildQueryOptions({ ...base, sessionId: 's-new' }).sessionId).toBe('s-new');
    expect(buildQueryOptions({ ...base, resume: 's-1', fork: true, sessionId: 's-2' })).toMatchObject({ resume: 's-1', forkSession: true, sessionId: 's-2' });
  });
  it('rejects sessionId + resume without fork (SDK rule)', () => {
    expect(() => buildQueryOptions({ ...base, resume: 's-1', sessionId: 's-2' })).toThrow(/forkSession/);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @idx/adapter-claude exec vitest run test/options.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**
```ts
import type { Options, PermissionMode } from '@anthropic-ai/claude-agent-sdk';
import type { IdxPermissionMode } from './contract.js';

export const toSdkMode = (mode: IdxPermissionMode): PermissionMode => (mode === 'ask' ? 'default' : mode);

export function mergeEnv(
  base: Record<string, string | undefined>,
  profile: Record<string, string>,
  clientApp?: string | undefined,
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...base, ...profile };
  if (clientApp !== undefined) env.CLAUDE_AGENT_SDK_CLIENT_APP = clientApp;
  return env;
}

export interface BuildOptionsInput {
  cwd: string;
  claudeExecutable: string;
  baseEnv: Record<string, string | undefined>;
  profileEnv: Record<string, string>;
  clientApp?: string | undefined;
  model?: string | undefined;
  mode: IdxPermissionMode;
  sessionId?: string | undefined;
  resume?: string | undefined;
  fork?: boolean | undefined;
  canUseTool: NonNullable<Options['canUseTool']>;
}

export function buildQueryOptions(i: BuildOptionsInput): Options {
  if (i.resume !== undefined && i.sessionId !== undefined && i.fork !== true) {
    throw new Error('sessionId cannot be combined with resume unless forkSession is set');
  }
  const options: Options = {
    cwd: i.cwd,
    pathToClaudeCodeExecutable: i.claudeExecutable,
    systemPrompt: { type: 'preset', preset: 'claude_code' },
    settingSources: ['user', 'project', 'local'],
    includePartialMessages: true,
    enableFileCheckpointing: true,
    extraArgs: { 'replay-user-messages': null },
    permissionMode: toSdkMode(i.mode),
    canUseTool: i.canUseTool,
    env: mergeEnv(i.baseEnv, i.profileEnv, i.clientApp),
  };
  if (i.model !== undefined && i.model !== 'default') options.model = i.model;
  if (i.resume !== undefined) options.resume = i.resume;
  if (i.fork === true) options.forkSession = true;
  if (i.sessionId !== undefined) options.sessionId = i.sessionId;
  return options;
}
```

- [ ] **Step 4: Run to verify it passes.** Expected: PASS (7).

- [ ] **Step 5: Commit**
```bash
git add packages/adapter-claude/src/options.ts packages/adapter-claude/test/options.test.ts
git commit -m "feat(adapter-claude): build SDK query options with profile env and mode mapping"
```

---

### Task 5: Image parts from file paths

**Files:**
- Create: `src/images.ts`
- Test: `test/images.test.ts`

**Interfaces:**
- Produces:
  - `class UnsupportedImageError extends Error`
  - `mediaTypeFor(path): 'image/png'|'image/jpeg'|'image/gif'|'image/webp'`
  - `type ReadFileFn = (path: string) => Promise<Buffer>`
  - `buildUserMessage(a: { uuid: UUID; text: string; imagePaths: readonly string[]; readFile?: ReadFileFn|undefined }): Promise<SDKUserMessage>`

- [ ] **Step 1: Write the failing test**
```ts
import { describe, expect, it } from 'vitest';
import { buildUserMessage, mediaTypeFor, UnsupportedImageError } from '../src/images.js';

const id = '00000000-0000-4000-a000-000000000001' as const;
const readFile = async () => Buffer.from('PNGDATA');

describe('images', () => {
  it('sends plain text as string content with our uuid', async () => {
    const m = await buildUserMessage({ uuid: id, text: 'hello', imagePaths: [], readFile });
    expect(m).toEqual({ type: 'user', message: { role: 'user', content: 'hello' }, parent_tool_use_id: null, uuid: id });
  });
  it('attaches images as base64 blocks after the text (streaming-input image shape)', async () => {
    const m = await buildUserMessage({ uuid: id, text: 'see', imagePaths: ['/tmp/Shot.PNG'], readFile });
    expect(m.message.content).toEqual([
      { type: 'text', text: 'see' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: Buffer.from('PNGDATA').toString('base64') } },
    ]);
  });
  it('omits an empty text block when only images are sent', async () => {
    const m = await buildUserMessage({ uuid: id, text: '', imagePaths: ['/tmp/a.jpg'], readFile });
    expect(Array.isArray(m.message.content) && m.message.content.map((b) => b.type)).toEqual(['image']);
  });
  it('rejects unsupported types', () => {
    expect(() => mediaTypeFor('/tmp/a.bmp')).toThrow(UnsupportedImageError);
    expect(mediaTypeFor('/tmp/a.webp')).toBe('image/webp');
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/images.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement**
```ts
import type { UUID } from 'node:crypto';
import { readFile as fsReadFile } from 'node:fs/promises';
import { extname } from 'node:path';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

const MEDIA_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' } as const;
type ImageMediaType = (typeof MEDIA_TYPES)[keyof typeof MEDIA_TYPES];

export class UnsupportedImageError extends Error { name = 'UnsupportedImageError'; }
export type ReadFileFn = (path: string) => Promise<Buffer>;

export function mediaTypeFor(path: string): ImageMediaType {
  const ext = extname(path).toLowerCase();
  const type = (MEDIA_TYPES as Record<string, ImageMediaType | undefined>)[ext];
  if (type === undefined) throw new UnsupportedImageError(`Unsupported image type "${ext}" for ${path}`);
  return type;
}

export async function buildUserMessage(args: {
  uuid: UUID; text: string; imagePaths: readonly string[]; readFile?: ReadFileFn | undefined;
}): Promise<SDKUserMessage> {
  const read: ReadFileFn = args.readFile ?? ((p) => fsReadFile(p));
  const images = await Promise.all(args.imagePaths.map(async (path) => ({
    type: 'image' as const,
    source: { type: 'base64' as const, media_type: mediaTypeFor(path), data: (await read(path)).toString('base64') },
  })));
  if (images.length === 0) {
    return { type: 'user', message: { role: 'user', content: args.text }, parent_tool_use_id: null, uuid: args.uuid };
  }
  const textBlocks = args.text.length > 0 ? [{ type: 'text' as const, text: args.text }] : [];
  return { type: 'user', message: { role: 'user', content: [...textBlocks, ...images] }, parent_tool_use_id: null, uuid: args.uuid };
}
```

- [ ] **Step 4: Run to verify it passes.** Expected: PASS (4).

- [ ] **Step 5: Commit**
```bash
git add packages/adapter-claude/src/images.ts packages/adapter-claude/test/images.test.ts
git commit -m "feat(adapter-claude): turn image file paths into base64 image blocks"
```

---

### Task 6: TranscriptMapper — assistant blocks, init, commands, result

**Files:**
- Create: `src/mapper.ts`
- Test: `test/mapper.test.ts`

**Interfaces:**
- Produces:
  - `type MapperEvent` (union below)
  - `class TranscriptMapper { constructor(sessionId: string, now: () => number); handle(msg: SDKMessage): MapperEvent[] }`
  - `blockToPart(block: unknown): Part|undefined`
  - `isObj`, `isInit`, `isCommandsChanged`, `isReplay`, `stringifyToolOutput`, `toolResultBlocks`, `userText`

Rationale **[d.ts]**: "While a response streams the CLI emits one assistant message per completed content block, so several consecutive assistant messages can share message.id". That is why messages are upserted by `message.id`.

- [ ] **Step 1: Write the failing test**
```ts
import { describe, expect, it } from 'vitest';
import { TranscriptMapper } from '../src/mapper.js';
import { assistant, commandsChanged, init, result, SID } from './fixtures/builders.js';

const mk = () => new TranscriptMapper('idx-s1', () => 42);

describe('TranscriptMapper — assistant/system/result', () => {
  it('folds per-block assistant messages sharing message.id into one upserted message', () => {
    const m = mk();
    m.handle(assistant('msg_1', { type: 'thinking', thinking: 'hmm', signature: 'sig' }));
    const evs = m.handle(assistant('msg_1', { type: 'text', text: 'Hello' }));
    expect(evs[0]).toEqual({ kind: 'message', message: { id: 'msg_1', sessionId: 'idx-s1', role: 'assistant', ts: 42, parts: [{ type: 'thinking', text: 'hmm' }, { type: 'text', text: 'Hello' }] } });
    expect(evs).toContainEqual({ kind: 'assistantText', text: 'Hello' });
  });
  it('emits toolUse for tool_use blocks', () => {
    const evs = mk().handle(assistant('msg_2', { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }));
    expect(evs).toContainEqual({ kind: 'toolUse', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } });
    expect(evs[0]).toMatchObject({ kind: 'message', message: { parts: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }] } });
  });
  it('ignores subagent frames', () => {
    expect(mk().handle(assistant('msg_9', { type: 'text', text: 'x' }, { parent_tool_use_id: 'toolu_parent' }))).toEqual([]);
  });
  it('surfaces assistant API errors', () => {
    expect(mk().handle(assistant('msg_e', { type: 'text', text: 'Auth failed' }, { error: 'authentication_failed' })))
      .toContainEqual({ kind: 'assistantError', code: 'authentication_failed' });
  });
  it('maps the init system message to InitInfo (session id capture)', () => {
    expect(mk().handle(init({ terminal_slash_commands: ['exit'], capabilities: ['interrupt_receipt_v1'] }))).toEqual([{ kind: 'init', info: {
      providerSessionId: SID, model: 'fixture-model', permissionMode: 'default', claudeCodeVersion: '2.1.296',
      slashCommands: ['compact', 'login', 'exit'], terminalSlashCommands: ['exit'], capabilities: ['interrupt_receipt_v1'],
    } }]);
  });
  it('passes commands_changed and result through', () => {
    const cmds = [{ name: 'review', description: 'Review', argumentHint: '' }];
    expect(mk().handle(commandsChanged(cmds))).toEqual([{ kind: 'commands', commands: cmds }]);
    const r = result();
    expect(mk().handle(r)).toEqual([{ kind: 'result', result: r }]);
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/mapper.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `src/mapper.ts`** (the user/stream branches return `[]` until Task 7)
```ts
import type {
  SDKAssistantMessage, SDKCommandsChangedMessage, SDKMessage, SDKPartialAssistantMessage, SDKResultMessage,
  SDKSystemMessage, SDKUserMessage, SDKUserMessageReplay, SlashCommand,
} from '@anthropic-ai/claude-agent-sdk';
import type { DriverMessage, InitInfo, Part } from './contract.js';

export type MapperEvent =
  | { kind: 'message'; message: DriverMessage }
  | { kind: 'delta'; messageId: string; part: 'text' | 'thinking'; text: string }
  | { kind: 'toolUse'; id: string; name: string; input: unknown }
  | { kind: 'toolResult'; id: string; isError: boolean; toolUseResult: unknown }
  | { kind: 'assistantText'; text: string }
  | { kind: 'assistantError'; code: string }
  | { kind: 'replay'; uuid: string }
  | { kind: 'init'; info: InitInfo }
  | { kind: 'commands'; commands: SlashCommand[] }
  | { kind: 'result'; result: SDKResultMessage };

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null;
export const isInit = (m: SDKMessage): m is SDKSystemMessage => m.type === 'system' && (m as { subtype?: unknown }).subtype === 'init';
export const isCommandsChanged = (m: SDKMessage): m is SDKCommandsChangedMessage =>
  m.type === 'system' && (m as { subtype?: unknown }).subtype === 'commands_changed';
export const isReplay = (m: SDKMessage): m is SDKUserMessageReplay => m.type === 'user' && (m as { isReplay?: unknown }).isReplay === true;

export function blockToPart(block: unknown): Part | undefined {
  if (!isObj(block)) return undefined;
  switch (block.type) {
    case 'text': return typeof block.text === 'string' ? { type: 'text', text: block.text } : undefined;
    case 'thinking': return typeof block.thinking === 'string' ? { type: 'thinking', text: block.thinking } : undefined;
    case 'tool_use':
      return typeof block.id === 'string' && typeof block.name === 'string'
        ? { type: 'tool_use', id: block.id, name: block.name, input: block.input }
        : undefined;
    default: return undefined;
  }
}

export function stringifyToolOutput(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => (isObj(b) && b.type === 'text' && typeof b.text === 'string' ? b.text : isObj(b) && b.type === 'image' ? '[image]' : ''))
    .filter((s) => s.length > 0)
    .join('\n');
}

export function toolResultBlocks(content: unknown): Array<{ id: string; output: string; isError: boolean }> {
  if (!Array.isArray(content)) return [];
  const out: Array<{ id: string; output: string; isError: boolean }> = [];
  for (const b of content) {
    if (isObj(b) && b.type === 'tool_result' && typeof b.tool_use_id === 'string') {
      out.push({ id: b.tool_use_id, output: stringifyToolOutput(b.content), isError: b.is_error === true });
    }
  }
  return out;
}

export function userText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((b): b is Obj => isObj(b) && b.type === 'text' && typeof b.text === 'string').map((b) => String(b.text)).join('\n');
}

export class TranscriptMapper {
  readonly #sessionId: string;
  readonly #now: () => number;
  readonly #assistant = new Map<string, DriverMessage>();
  #streamMessageId: string | undefined;

  constructor(sessionId: string, now: () => number) {
    this.#sessionId = sessionId;
    this.#now = now;
  }

  handle(msg: SDKMessage): MapperEvent[] {
    if (isInit(msg)) {
      return [{ kind: 'init', info: {
        providerSessionId: msg.session_id, model: msg.model, permissionMode: msg.permissionMode,
        claudeCodeVersion: msg.claude_code_version, slashCommands: msg.slash_commands,
        terminalSlashCommands: msg.terminal_slash_commands ?? [], capabilities: msg.capabilities ?? [],
      } }];
    }
    if (isCommandsChanged(msg)) return [{ kind: 'commands', commands: msg.commands }];
    if (isReplay(msg)) return this.#replay(msg);
    switch (msg.type) {
      case 'assistant': return this.#assistantMessage(msg);
      case 'user': return this.#toolResults(msg);
      case 'stream_event': return this.#stream(msg);
      case 'result':
        this.#assistant.clear();
        this.#streamMessageId = undefined;
        return [{ kind: 'result', result: msg }];
      default: return [];
    }
  }

  #assistantMessage(msg: SDKAssistantMessage): MapperEvent[] {
    if (msg.parent_tool_use_id !== null) return [];
    const extra: MapperEvent[] = [];
    if (msg.error !== undefined) extra.push({ kind: 'assistantError', code: msg.error });
    const id = msg.message.id;
    const content: unknown[] = Array.isArray(msg.message.content) ? msg.message.content : [];
    const added: Part[] = [];
    for (const block of content) {
      const part = blockToPart(block);
      if (part === undefined) continue;
      added.push(part);
      if (part.type === 'tool_use') extra.push({ kind: 'toolUse', id: part.id, name: part.name, input: part.input });
      if (part.type === 'text') extra.push({ kind: 'assistantText', text: part.text });
    }
    if (added.length === 0) return extra;
    const prev = this.#assistant.get(id) ?? { id, sessionId: this.#sessionId, role: 'assistant' as const, parts: [], ts: this.#now() };
    const next: DriverMessage = { ...prev, parts: [...prev.parts, ...added] };
    this.#assistant.set(id, next);
    return [{ kind: 'message', message: next }, ...extra];
  }

  #replay(_msg: SDKUserMessageReplay): MapperEvent[] { return []; }
  #toolResults(_msg: SDKUserMessage): MapperEvent[] { return []; }
  #stream(_msg: SDKPartialAssistantMessage): MapperEvent[] { return []; }
}
```
If TS cannot narrow `msg` in a `case`, change the private method's parameter to `Extract<SDKMessage, { type: 'assistant' }>` (and likewise for the other cases). Do not use `any`.

- [ ] **Step 4: Run to verify it passes.** Expected: PASS (6).

- [ ] **Step 5: Commit**
```bash
git add packages/adapter-claude/src/mapper.ts packages/adapter-claude/test/mapper.test.ts
git commit -m "feat(adapter-claude): map assistant/init/result SDK messages to parts"
```

---

### Task 7: TranscriptMapper — tool results, replays (checkpoints), streaming deltas

**Files:**
- Modify: `src/mapper.ts` (replace the three stub methods)
- Test: `test/mapper-user-stream.test.ts`

**Interfaces:**
- Consumes: Task 6.
- Produces: `toolResult`, `replay` and `delta` MapperEvents.

**[docs, file-checkpointing]** "With the `replay-user-messages` option set, each user message in the response stream has a UUID that serves as a checkpoint." Replays are recognised by `isReplay: true` (from the `.d.ts` `SDKUserMessageReplay`).

- [ ] **Step 1: Write the failing test**
```ts
import { describe, expect, it } from 'vitest';
import { TranscriptMapper } from '../src/mapper.js';
import { assistant, replay, streamText, streamThinking, toolResult } from './fixtures/builders.js';

const mk = () => new TranscriptMapper('idx-s1', () => 7);

describe('TranscriptMapper — user + stream', () => {
  it('maps tool_result user messages to tool messages plus toolResult with tool_use_result', () => {
    const patch = { structuredPatch: [] };
    const evs = mk().handle(toolResult('toolu_1', 'ok', { toolUseResult: patch }));
    expect(evs).toEqual([
      { kind: 'message', message: { id: 'tool:toolu_1', sessionId: 'idx-s1', role: 'tool', ts: 7, parts: [{ type: 'tool_result', id: 'toolu_1', output: 'ok', isError: false }] } },
      { kind: 'toolResult', id: 'toolu_1', isError: false, toolUseResult: patch },
    ]);
  });
  it('flags errored tool results', () => {
    expect(mk().handle(toolResult('toolu_2', 'nope', { isError: true }))).toContainEqual({ kind: 'toolResult', id: 'toolu_2', isError: true, toolUseResult: undefined });
  });
  it('turns replayed prompts into checkpoint replays', () => {
    const r = replay('hi');
    expect(mk().handle(r)).toEqual([{ kind: 'replay', uuid: r.uuid }]);
  });
  it('emits text and thinking deltas keyed by the streaming message id', () => {
    const m = mk();
    expect(streamText('msg_1', 'Hel').flatMap((e) => m.handle(e))).toEqual([{ kind: 'delta', messageId: 'msg_1', part: 'text', text: 'Hel' }]);
    expect(streamThinking('msg_2', 'pondering').flatMap((e) => m.handle(e))).toEqual([{ kind: 'delta', messageId: 'msg_2', part: 'thinking', text: 'pondering' }]);
  });
  it('ignores subagent tool results', () => {
    expect(mk().handle({ ...toolResult('toolu_3', 'x'), parent_tool_use_id: 'toolu_parent' })).toEqual([]);
    expect(mk().handle(assistant('m', { type: 'text', text: 'x' }, { parent_tool_use_id: 'p' }))).toEqual([]);
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/mapper-user-stream.test.ts`. Expected: FAIL (stubs return `[]`).

- [ ] **Step 3: Replace the three stubs in `src/mapper.ts`**
```ts
  #replay(msg: SDKUserMessageReplay): MapperEvent[] {
    if (msg.parent_tool_use_id !== null) return [];
    if (toolResultBlocks(msg.message.content).length > 0) return [];
    return [{ kind: 'replay', uuid: msg.uuid }];
  }

  #toolResults(msg: SDKUserMessage): MapperEvent[] {
    if (msg.parent_tool_use_id !== null) return [];
    const blocks = toolResultBlocks(msg.message.content);
    const events: MapperEvent[] = [];
    for (const b of blocks) {
      events.push({ kind: 'message', message: {
        id: `tool:${b.id}`, sessionId: this.#sessionId, role: 'tool', ts: this.#now(),
        parts: [{ type: 'tool_result', id: b.id, output: b.output, isError: b.isError }],
      } });
      events.push({ kind: 'toolResult', id: b.id, isError: b.isError, toolUseResult: blocks.length === 1 ? msg.tool_use_result : undefined });
    }
    return events;
  }

  #stream(msg: SDKPartialAssistantMessage): MapperEvent[] {
    if (msg.parent_tool_use_id !== null) return [];
    const ev: unknown = msg.event;
    if (!isObj(ev)) return [];
    if (ev.type === 'message_start') {
      const message = ev.message;
      if (isObj(message) && typeof message.id === 'string') this.#streamMessageId = message.id;
      return [];
    }
    const delta = ev.delta;
    const messageId = this.#streamMessageId;
    if (ev.type !== 'content_block_delta' || !isObj(delta) || messageId === undefined) return [];
    if (delta.type === 'text_delta' && typeof delta.text === 'string') return [{ kind: 'delta', messageId, part: 'text', text: delta.text }];
    if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') return [{ kind: 'delta', messageId, part: 'thinking', text: delta.thinking }];
    return [];
  }
```

- [ ] **Step 4: Run both mapper test files.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/mapper` Expected: PASS (11).

- [ ] **Step 5: Commit**
```bash
git add packages/adapter-claude/src/mapper.ts packages/adapter-claude/test/mapper-user-stream.test.ts
git commit -m "feat(adapter-claude): map tool results, prompt replays and streaming deltas"
```

---

### Task 8: files_changed derivation

**Files:**
- Create: `src/files-changed.ts`
- Test: `test/files-changed.test.ts`

**Interfaces:**
- Produces:
  - `FILE_TOOLS: ReadonlySet<string>`
  - `isFileTool(name): boolean`
  - `lineCount(v: unknown): number`
  - `changeFor(name: string, input: unknown, toolUseResult: unknown): FileChange|undefined`
  - `aggregate(changes: FileChange[]): FileChange[]`

**[docs]** Edit input is `{file_path, old_string, new_string, replace_all?}`. Write input is `{file_path, content}`. NotebookEdit input is `{notebook_path, new_source, …}`. The `FileEditOutput`/`FileWriteOutput` results carry `structuredPatch[].lines`, and a Write create has `type:'create'` with an empty patch. `MultiEdit` does **not** appear in the SDK 0.3.296 types or docs. It is matched by name defensively and counted only from `structuredPatch`.

- [ ] **Step 1: Write the failing test**
```ts
import { describe, expect, it } from 'vitest';
import { aggregate, changeFor, isFileTool, lineCount } from '../src/files-changed.js';

describe('files changed', () => {
  it('recognises file tools', () => {
    expect(['Edit', 'Write', 'NotebookEdit', 'MultiEdit'].every(isFileTool)).toBe(true);
    expect(isFileTool('Bash')).toBe(false);
  });
  it('counts lines', () => {
    expect(lineCount('a\nb')).toBe(2);
    expect(lineCount('a\nb\n')).toBe(2);
    expect(lineCount('')).toBe(0);
    expect(lineCount(undefined)).toBe(0);
  });
  it('prefers structuredPatch counts from tool_use_result', () => {
    const r = { structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: [' ctx', '-a', '+b', '+c'] }] };
    expect(changeFor('Edit', { file_path: '/p/a.ts', old_string: 'a', new_string: 'b\nc' }, r)).toEqual({ path: '/p/a.ts', add: 2, del: 1 });
  });
  it('counts a created file from its content', () => {
    expect(changeFor('Write', { file_path: '/p/new.ts', content: 'x\ny\nz\n' }, { type: 'create', content: 'x\ny\nz\n', structuredPatch: [] })).toEqual({ path: '/p/new.ts', add: 3, del: 0 });
  });
  it('falls back to input strings when no result is available', () => {
    expect(changeFor('Edit', { file_path: '/p/a.ts', old_string: 'a\nb', new_string: 'c' }, undefined)).toEqual({ path: '/p/a.ts', add: 1, del: 2 });
    expect(changeFor('NotebookEdit', { notebook_path: '/p/n.ipynb', new_source: 'print(1)' }, undefined)).toEqual({ path: '/p/n.ipynb', add: 1, del: 0 });
    expect(changeFor('MultiEdit', { file_path: '/p/m.ts' }, undefined)).toEqual({ path: '/p/m.ts', add: 0, del: 0 });
  });
  it('returns undefined without a path', () => {
    expect(changeFor('Edit', {}, undefined)).toBeUndefined();
  });
  it('aggregates per path in first-seen order', () => {
    expect(aggregate([{ path: 'a', add: 1, del: 0 }, { path: 'b', add: 2, del: 2 }, { path: 'a', add: 3, del: 1 }]))
      .toEqual([{ path: 'a', add: 4, del: 1 }, { path: 'b', add: 2, del: 2 }]);
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/files-changed.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement**
```ts
import type { FileChange } from './contract.js';
import { isObj } from './mapper.js';

export const FILE_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit']);
export const isFileTool = (name: string): boolean => FILE_TOOLS.has(name);

export const lineCount = (v: unknown): number =>
  typeof v === 'string' && v.length > 0 ? v.split('\n').length - (v.endsWith('\n') ? 1 : 0) : 0;

function patchCounts(result: unknown): { add: number; del: number } | undefined {
  if (!isObj(result)) return undefined;
  const patch = result.structuredPatch;
  if (result.type === 'create' && typeof result.content === 'string' && Array.isArray(patch) && patch.length === 0) {
    return { add: lineCount(result.content), del: 0 };
  }
  if (!Array.isArray(patch) || patch.length === 0) return undefined;
  let add = 0;
  let del = 0;
  for (const hunk of patch) {
    const lines = isObj(hunk) ? hunk.lines : undefined;
    if (!Array.isArray(lines)) continue;
    for (const line of lines) {
      if (typeof line !== 'string') continue;
      if (line.startsWith('+')) add += 1;
      else if (line.startsWith('-')) del += 1;
    }
  }
  return { add, del };
}

export function changeFor(name: string, input: unknown, toolUseResult: unknown): FileChange | undefined {
  const inp = isObj(input) ? input : {};
  const path = typeof inp.file_path === 'string' ? inp.file_path : typeof inp.notebook_path === 'string' ? inp.notebook_path : undefined;
  if (path === undefined) return undefined;
  const counted = patchCounts(toolUseResult);
  if (counted) return { path, ...counted };
  switch (name) {
    case 'Write': return { path, add: lineCount(inp.content), del: 0 };
    case 'Edit': return { path, add: lineCount(inp.new_string), del: lineCount(inp.old_string) };
    case 'NotebookEdit': return { path, add: lineCount(inp.new_source), del: 0 };
    default: return { path, add: 0, del: 0 };
  }
}

export function aggregate(changes: FileChange[]): FileChange[] {
  const byPath = new Map<string, FileChange>();
  for (const c of changes) {
    const prev = byPath.get(c.path);
    byPath.set(c.path, prev ? { path: c.path, add: prev.add + c.add, del: prev.del + c.del } : { ...c });
  }
  return [...byPath.values()];
}
```

- [ ] **Step 4: Run to verify it passes.** Expected: PASS (7).

- [ ] **Step 5: Commit**
```bash
git add packages/adapter-claude/src/files-changed.ts packages/adapter-claude/test/files-changed.test.ts
git commit -m "feat(adapter-claude): derive files_changed from file tool calls"
```

---

### Task 9: TurnTracker — worked fold and turn-end status (spec §6)

**Files:**
- Create: `src/turn.ts`
- Test: `test/turn.test.ts`

**Interfaces:**
- Consumes: `MapperEvent` (Task 6), `changeFor`/`aggregate`/`isFileTool` (Task 8).
- Produces:
  - `endsWithQuestion(text): boolean`
  - `classify(result, s: { interrupted: boolean; lastText: string; assistantError: string|undefined }): StatusEvent`
  - `class TurnTracker { observe(ev: MapperEvent): void; finish(result: SDKResultMessage, ctx: { interrupted: boolean; durationMs: number; summaryId: string; sessionId: string; now: number }): { summary: DriverMessage|undefined; outcome: StatusEvent } }`

Status rules (spec §6):
- An error result or assistant error gives `error`/`error`.
- If the turn ends and the final assistant text (after the last tool call) ends with `?`, the result is `needs_you`/`question`. This is a text heuristic: the docs offer no structured "asked a question" signal for plain prose.
- Otherwise the result is `done`/`done`.
- A turn that the user interrupted gives `idle`.

Pending permissions and AskUserQuestion are handled by the driver (Task 13). `durationMs` is measured by the driver, because the docs do not confirm that `result.duration_ms` is per-turn in streaming mode.

- [ ] **Step 1: Write the failing test**
```ts
import { describe, expect, it } from 'vitest';
import { classify, endsWithQuestion, TurnTracker } from '../src/turn.js';
import { errorResult, result } from './fixtures/builders.js';

const ctx = { interrupted: false, durationMs: 192_000, summaryId: 'turn:x', sessionId: 'idx-s1', now: 5 };

describe('turn', () => {
  it('detects trailing questions, ignoring markdown wrappers', () => {
    expect(endsWithQuestion('Which DB should I use?')).toBe(true);
    expect(endsWithQuestion('**Proceed?**  ')).toBe(true);
    expect(endsWithQuestion('Done.')).toBe(false);
  });
  it('classifies per spec §6', () => {
    const base = { interrupted: false, lastText: 'Done.', assistantError: undefined };
    expect(classify(result(), base)).toEqual({ status: 'done', attention: 'done' });
    expect(classify(result(), { ...base, lastText: 'Shall I continue?' })).toEqual({ status: 'needs_you', attention: 'question' });
    expect(classify(errorResult(['boom']), base)).toEqual({ status: 'error', attention: 'error', detail: 'boom' });
    expect(classify(result(), { ...base, assistantError: 'rate_limit' })).toEqual({ status: 'error', attention: 'error', detail: 'rate_limit' });
    expect(classify(errorResult(['x']), { ...base, interrupted: true })).toEqual({ status: 'idle' });
  });
  it('folds tools into worked{durationMs,toolCount} and successful file edits into files_changed', () => {
    const t = new TurnTracker();
    t.observe({ kind: 'toolUse', id: 'a', name: 'Edit', input: { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' } });
    t.observe({ kind: 'toolUse', id: 'b', name: 'Bash', input: { command: 'ls' } });
    t.observe({ kind: 'toolUse', id: 'c', name: 'Write', input: { file_path: '/p/c.ts', content: 'x' } });
    t.observe({ kind: 'toolResult', id: 'a', isError: false, toolUseResult: undefined });
    t.observe({ kind: 'toolResult', id: 'b', isError: false, toolUseResult: undefined });
    t.observe({ kind: 'toolResult', id: 'c', isError: true, toolUseResult: undefined });
    t.observe({ kind: 'assistantText', text: 'All set.' });
    const { summary, outcome } = t.finish(result(), ctx);
    expect(summary).toEqual({ id: 'turn:x', sessionId: 'idx-s1', role: 'system', ts: 5, parts: [
      { type: 'worked', durationMs: 192_000, toolCount: 3 },
      { type: 'files_changed', files: [{ path: '/p/a.ts', add: 1, del: 1 }] },
    ] });
    expect(outcome).toEqual({ status: 'done', attention: 'done' });
  });
  it('emits no summary for tool-free turns and resets between turns', () => {
    const t = new TurnTracker();
    t.observe({ kind: 'toolUse', id: 'a', name: 'Bash', input: {} });
    t.finish(result(), ctx);
    expect(t.finish(result(), ctx).summary).toBeUndefined();
  });
  it('uses only text after the last tool call for question detection', () => {
    const t = new TurnTracker();
    t.observe({ kind: 'assistantText', text: 'Should I look?' });
    t.observe({ kind: 'toolUse', id: 'a', name: 'Read', input: {} });
    t.observe({ kind: 'assistantText', text: 'Fixed it.' });
    expect(t.finish(result(), ctx).outcome.status).toBe('done');
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/turn.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement**
```ts
import type { SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import type { DriverMessage, FileChange, Part, StatusEvent } from './contract.js';
import { aggregate, changeFor, isFileTool } from './files-changed.js';
import type { MapperEvent } from './mapper.js';

export function endsWithQuestion(text: string): boolean {
  return text.trim().replace(/[\s*_`)\]"'\u201d\u2019]+$/u, '').endsWith('?');
}

export function classify(
  result: SDKResultMessage,
  s: { interrupted: boolean; lastText: string; assistantError: string | undefined },
): StatusEvent {
  if (s.interrupted) return { status: 'idle' };
  if (result.subtype !== 'success') return { status: 'error', attention: 'error', detail: result.errors.join('\n') || result.subtype };
  if (result.is_error || s.assistantError !== undefined) {
    return { status: 'error', attention: 'error', detail: s.assistantError ?? result.result };
  }
  if (endsWithQuestion(s.lastText)) return { status: 'needs_you', attention: 'question' };
  return { status: 'done', attention: 'done' };
}

export class TurnTracker {
  #uses = new Map<string, { name: string; input: unknown }>();
  #changes: FileChange[] = [];
  #toolCount = 0;
  #lastText = '';
  #assistantError: string | undefined;

  observe(ev: MapperEvent): void {
    switch (ev.kind) {
      case 'toolUse':
        this.#toolCount += 1;
        this.#uses.set(ev.id, { name: ev.name, input: ev.input });
        this.#lastText = '';
        break;
      case 'toolResult': {
        const use = this.#uses.get(ev.id);
        if (!use || ev.isError || !isFileTool(use.name)) break;
        const change = changeFor(use.name, use.input, ev.toolUseResult);
        if (change) this.#changes.push(change);
        break;
      }
      case 'assistantText':
        this.#lastText = ev.text;
        break;
      case 'assistantError':
        this.#assistantError = ev.code;
        break;
      default:
        break;
    }
  }

  finish(
    result: SDKResultMessage,
    ctx: { interrupted: boolean; durationMs: number; summaryId: string; sessionId: string; now: number },
  ): { summary: DriverMessage | undefined; outcome: StatusEvent } {
    const parts: Part[] = [];
    if (this.#toolCount > 0) parts.push({ type: 'worked', durationMs: ctx.durationMs, toolCount: this.#toolCount });
    const files = aggregate(this.#changes);
    if (files.length > 0) parts.push({ type: 'files_changed', files });
    const outcome = classify(result, { interrupted: ctx.interrupted, lastText: this.#lastText, assistantError: this.#assistantError });
    this.#uses = new Map();
    this.#changes = [];
    this.#toolCount = 0;
    this.#lastText = '';
    this.#assistantError = undefined;
    const summary: DriverMessage | undefined = parts.length > 0
      ? { id: ctx.summaryId, sessionId: ctx.sessionId, role: 'system', parts, ts: ctx.now }
      : undefined;
    return { summary, outcome };
  }
}
```

- [ ] **Step 4: Run to verify it passes.** Expected: PASS (5).

- [ ] **Step 5: Commit**
```bash
git add packages/adapter-claude/src/turn.ts packages/adapter-claude/test/turn.test.ts
git commit -m "feat(adapter-claude): fold turns into worked/files_changed and classify status"
```

---

### Task 10: PermissionBroker — request, allow, deny, abort, dedupe

**Files:**
- Create: `src/permissions.ts`
- Test: `test/permissions.test.ts`

**Interfaces:**
- Produces:
  - `class UnknownPermissionError extends Error`
  - `interface BrokerHooks { onRequest(p: DriverPermission): void; onResolved(id: string, resolvedAs: PermissionResolution): void }`
  - `class PermissionBroker { constructor(sessionId: string, hooks: BrokerHooks); readonly canUseTool: CanUseTool; get pendingCount(): number; answer(id: string, a: PermissionAnswer): void; cancelAll(reason: string): void }`

**[docs, user-input]** Allow is `{ behavior: "allow", updatedInput }`. Always include `updatedInput`; "Before v2.1.207, Claude Code rejected an allow result that omitted updatedInput". Deny is `{ behavior: "deny", message }`. "The callback can stay pending indefinitely." **[d.ts]** says callbacks should be idempotent per `requestId`, because `reinitialize()` can redeliver a request. The permission id is the `requestId`.

- [ ] **Step 1: Write the failing test**
```ts
import type { CanUseTool } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import type { DriverPermission, PermissionResolution } from '../src/contract.js';
import { PermissionBroker, UnknownPermissionError } from '../src/permissions.js';

type Opts = Parameters<CanUseTool>[2];
const opts = (over: Partial<Opts> = {}): Opts => ({ signal: new AbortController().signal, toolUseID: 'toolu_1', requestId: 'req_1', ...over });
function harness() {
  const requests: DriverPermission[] = [];
  const resolved: Array<{ id: string; resolvedAs: PermissionResolution }> = [];
  const broker = new PermissionBroker('idx-s1', { onRequest: (p) => requests.push(p), onResolved: (id, resolvedAs) => resolved.push({ id, resolvedAs }) });
  return { broker, requests, resolved };
}

describe('PermissionBroker core', () => {
  it('parks a request as a DriverPermission and allows with the original input', async () => {
    const { broker, requests, resolved } = harness();
    const pending = broker.canUseTool('Bash', { command: 'ls' }, opts({ title: 'Claude wants to run ls', blockedPath: '/etc' }));
    expect(requests).toEqual([{
      id: 'req_1', sessionId: 'idx-s1', tool: 'Bash', input: { command: 'ls' }, suggestions: [], toolUseId: 'toolu_1',
      title: 'Claude wants to run ls', description: undefined, displayName: undefined, blockedPath: '/etc', decisionReason: undefined,
      allowAlways: true, defaultToNo: false, isQuestion: false,
    }]);
    expect(broker.pendingCount).toBe(1);
    broker.answer('req_1', { decision: 'allow' });
    await expect(pending).resolves.toEqual({ behavior: 'allow', updatedInput: { command: 'ls' } });
    expect(resolved).toEqual([{ id: 'req_1', resolvedAs: 'allow' }]);
    expect(broker.pendingCount).toBe(0);
  });
  it('denies with a message Claude can read', async () => {
    const { broker } = harness();
    const pending = broker.canUseTool('Bash', { command: 'rm -rf /' }, opts());
    broker.answer('req_1', { decision: 'deny', message: 'Archive instead' });
    await expect(pending).resolves.toEqual({ behavior: 'deny', message: 'Archive instead' });
  });
  it('cancels on abort signal', async () => {
    const { broker, resolved } = harness();
    const ac = new AbortController();
    const pending = broker.canUseTool('Bash', {}, opts({ signal: ac.signal }));
    ac.abort();
    await expect(pending).resolves.toMatchObject({ behavior: 'deny' });
    expect(resolved).toEqual([{ id: 'req_1', resolvedAs: 'cancelled' }]);
  });
  it('dedupes redelivered requestIds', () => {
    const { broker, requests } = harness();
    const a = broker.canUseTool('Bash', {}, opts());
    const b = broker.canUseTool('Bash', {}, opts());
    expect(a).toBe(b);
    expect(requests).toHaveLength(1);
  });
  it('cancelAll denies everything with interrupt', async () => {
    const { broker } = harness();
    const pending = broker.canUseTool('Bash', {}, opts());
    broker.cancelAll('Interrupted by the user');
    await expect(pending).resolves.toEqual({ behavior: 'deny', message: 'Interrupted by the user', interrupt: true });
  });
  it('throws for unknown ids', () => {
    expect(() => harness().broker.answer('nope', { decision: 'allow' })).toThrow(UnknownPermissionError);
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/permissions.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement** (the `always` branch is completed in Task 11; here it behaves as a one-time allow)
```ts
import type { CanUseTool, PermissionResult, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import type { DriverPermission, PermissionAnswer, PermissionResolution } from './contract.js';

export class UnknownPermissionError extends Error { name = 'UnknownPermissionError'; }

export interface BrokerHooks {
  onRequest(permission: DriverPermission): void;
  onResolved(id: string, resolvedAs: PermissionResolution): void;
}

interface Pending {
  permission: DriverPermission;
  input: Record<string, unknown>;
  suggestions: PermissionUpdate[];
  resolve: (result: PermissionResult) => void;
}

export class PermissionBroker {
  readonly #sessionId: string;
  readonly #hooks: BrokerHooks;
  readonly #pending = new Map<string, Pending>();
  readonly #inflight = new Map<string, Promise<PermissionResult>>();

  constructor(sessionId: string, hooks: BrokerHooks) {
    this.#sessionId = sessionId;
    this.#hooks = hooks;
  }

  get pendingCount(): number { return this.#pending.size; }

  readonly canUseTool: CanUseTool = (toolName, input, options) => {
    const existing = this.#inflight.get(options.requestId);
    if (existing) return existing;
    const promise = new Promise<PermissionResult>((resolve) => {
      const suggestions = options.suggestions ?? [];
      const isQuestion = toolName === 'AskUserQuestion';
      const permission: DriverPermission = {
        id: options.requestId, sessionId: this.#sessionId, tool: toolName, input, suggestions, toolUseId: options.toolUseID,
        title: options.title, description: options.description, displayName: options.displayName,
        blockedPath: options.blockedPath, decisionReason: options.decisionReason,
        allowAlways: options.suppressAlwaysAllowRule !== true && !isQuestion,
        defaultToNo: options.defaultToNo === true, isQuestion,
      };
      this.#pending.set(permission.id, { permission, input, suggestions, resolve });
      options.signal.addEventListener('abort', () => this.#cancel(permission.id, 'Request cancelled'), { once: true });
      this.#hooks.onRequest(permission);
    });
    this.#inflight.set(options.requestId, promise);
    void promise.finally(() => this.#inflight.delete(options.requestId));
    return promise;
  };

  answer(id: string, answer: PermissionAnswer): void {
    const entry = this.#pending.get(id);
    if (!entry) throw new UnknownPermissionError(`No pending permission ${id}`);
    this.#pending.delete(id);
    const { result, resolvedAs } = this.#toResult(entry, answer);
    entry.resolve(result);
    this.#hooks.onResolved(id, resolvedAs);
  }

  cancelAll(reason: string): void {
    for (const id of [...this.#pending.keys()]) this.#cancel(id, reason);
  }

  #cancel(id: string, reason: string): void {
    const entry = this.#pending.get(id);
    if (!entry) return;
    this.#pending.delete(id);
    entry.resolve({ behavior: 'deny', message: reason, interrupt: true });
    this.#hooks.onResolved(id, 'cancelled');
  }

  #toResult(entry: Pending, answer: PermissionAnswer): { result: PermissionResult; resolvedAs: 'allow' | 'deny' | 'always' } {
    switch (answer.decision) {
      case 'deny':
        return { result: { behavior: 'deny', message: answer.message ?? 'The user denied this action.' }, resolvedAs: 'deny' };
      case 'allow':
        return { result: { behavior: 'allow', updatedInput: answer.updatedInput ?? entry.input }, resolvedAs: 'allow' };
      case 'always':
        return { result: { behavior: 'allow', updatedInput: entry.input }, resolvedAs: 'allow' };
    }
  }
}
```
The abort test expects `{behavior:'deny'}` via `toMatchObject`; `#cancel` also sets `interrupt: true`, which satisfies it.

- [ ] **Step 4: Run to verify it passes.** Expected: PASS (6).

- [ ] **Step 5: Commit**
```bash
git add packages/adapter-claude/src/permissions.ts packages/adapter-claude/test/permissions.test.ts
git commit -m "feat(adapter-claude): broker canUseTool requests as Permission entities"
```

---

### Task 11: PermissionBroker — "Always" rules and AskUserQuestion answers

**Files:**
- Modify: `src/permissions.ts`
- Test: `test/permissions-always.test.ts`

**Interfaces:**
- Produces: `alwaysRules(suggestions: PermissionUpdate[]): PermissionUpdate[] | undefined` (exported for tests).

**[docs, user-input "Approve and remember"]** "Echo one back in `updatedPermissions` to apply it. A suggestion with the `localSettings` destination writes the rule to `.claude/settings.local.json` so future sessions skip the prompt." Also: skip the always-allow choice when `suppressAlwaysAllowRule: true`. **[d.ts]** `PermissionUpdateDestination = 'userSettings'|'projectSettings'|'localSettings'|'session'|'cliArg'`.

Policy for "Always":
1. Use the suggestions whose destination is `localSettings` (the documented path).
2. Otherwise, re-target the `addRules` suggestions to `localSettings`, so the rule is persisted. This is type-valid but not shown in the docs.
3. If there are no suggestions, allow and remember `tool+input` in memory for this session. Identical future requests are then auto-allowed without prompting.

AskUserQuestion **[docs]**: return `updatedInput: { questions: input.questions, answers }`, plus an optional `response`.

- [ ] **Step 1: Write the failing test**
```ts
import type { CanUseTool, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import type { DriverPermission } from '../src/contract.js';
import { alwaysRules, PermissionBroker } from '../src/permissions.js';

type Opts = Parameters<CanUseTool>[2];
const opts = (over: Partial<Opts> = {}): Opts => ({ signal: new AbortController().signal, toolUseID: 'toolu_1', requestId: 'req_1', ...over });
const sessionRule: PermissionUpdate = { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test' }], behavior: 'allow', destination: 'session' };
const localRule: PermissionUpdate = { ...sessionRule, destination: 'localSettings' };
const dirs: PermissionUpdate = { type: 'addDirectories', directories: ['/tmp/x'], destination: 'session' };

describe('always + questions', () => {
  it('alwaysRules: localSettings suggestions win', () => {
    expect(alwaysRules([sessionRule, localRule])).toEqual([localRule]);
  });
  it('alwaysRules: re-targets addRules to localSettings, keeps others', () => {
    expect(alwaysRules([sessionRule, dirs])).toEqual([localRule, dirs]);
  });
  it('alwaysRules: undefined without suggestions', () => {
    expect(alwaysRules([])).toBeUndefined();
  });
  it('always returns updatedPermissions and resolves as always', async () => {
    const resolved: string[] = [];
    const broker = new PermissionBroker('s', { onRequest: () => {}, onResolved: (_id, r) => resolved.push(r) });
    const p = broker.canUseTool('Bash', { command: 'npm test' }, opts({ suggestions: [sessionRule] }));
    broker.answer('req_1', { decision: 'always' });
    await expect(p).resolves.toEqual({ behavior: 'allow', updatedInput: { command: 'npm test' }, updatedPermissions: [localRule] });
    expect(resolved).toEqual(['always']);
  });
  it('always without suggestions remembers the exact call in memory', async () => {
    const requests: DriverPermission[] = [];
    const broker = new PermissionBroker('s', { onRequest: (p) => requests.push(p), onResolved: () => {} });
    const first = broker.canUseTool('WebFetch', { url: 'https://example.com' }, opts());
    broker.answer('req_1', { decision: 'always' });
    await first;
    await expect(broker.canUseTool('WebFetch', { url: 'https://example.com' }, opts({ requestId: 'req_2' })))
      .resolves.toEqual({ behavior: 'allow', updatedInput: { url: 'https://example.com' } });
    expect(requests).toHaveLength(1);
  });
  it('suppressAlwaysAllowRule downgrades always to a one-time allow', async () => {
    const resolved: string[] = [];
    const broker = new PermissionBroker('s', { onRequest: () => {}, onResolved: (_id, r) => resolved.push(r) });
    const p = broker.canUseTool('Bash', { command: 'x' }, opts({ suggestions: [sessionRule], suppressAlwaysAllowRule: true }));
    broker.answer('req_1', { decision: 'always' });
    await expect(p).resolves.toEqual({ behavior: 'allow', updatedInput: { command: 'x' } });
    expect(resolved).toEqual(['allow']);
  });
  it('AskUserQuestion: flags isQuestion and merges answers into updatedInput', async () => {
    const requests: DriverPermission[] = [];
    const broker = new PermissionBroker('s', { onRequest: (p) => requests.push(p), onResolved: () => {} });
    const questions = [{ question: 'Which DB?', header: 'DB', options: [{ label: 'Postgres', description: '' }, { label: 'SQLite', description: '' }], multiSelect: false }];
    const p = broker.canUseTool('AskUserQuestion', { questions }, opts());
    expect(requests[0]).toMatchObject({ isQuestion: true, allowAlways: false });
    broker.answer('req_1', { decision: 'allow', answers: { 'Which DB?': 'SQLite' } });
    await expect(p).resolves.toEqual({ behavior: 'allow', updatedInput: { questions, answers: { 'Which DB?': 'SQLite' } } });
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/permissions-always.test.ts`. Expected: FAIL (`alwaysRules` not exported).

- [ ] **Step 3: Modify `src/permissions.ts`**

Add a module-level export:
```ts
export function alwaysRules(suggestions: PermissionUpdate[]): PermissionUpdate[] | undefined {
  if (suggestions.length === 0) return undefined;
  const local = suggestions.filter((s) => s.destination === 'localSettings');
  if (local.length > 0) return local;
  return suggestions.map((s): PermissionUpdate => (s.type === 'addRules' ? { ...s, destination: 'localSettings' } : s));
}

const rememberKey = (tool: string, input: Record<string, unknown>): string => `${tool}\u0000${JSON.stringify(input)}`;
```
Add a field to the class: `readonly #remembered = new Set<string>();`

At the top of `canUseTool` (before the dedupe lookup), add:
```ts
    if (this.#remembered.has(rememberKey(toolName, input))) return Promise.resolve({ behavior: 'allow', updatedInput: input });
```
Replace the `allow` and `always` cases of `#toResult`:
```ts
      case 'allow': {
        const updatedInput = entry.permission.isQuestion
          ? { ...entry.input, answers: answer.answers ?? {}, ...(answer.response !== undefined ? { response: answer.response } : {}) }
          : (answer.updatedInput ?? entry.input);
        return { result: { behavior: 'allow', updatedInput }, resolvedAs: 'allow' };
      }
      case 'always': {
        if (!entry.permission.allowAlways) return { result: { behavior: 'allow', updatedInput: entry.input }, resolvedAs: 'allow' };
        const rules = alwaysRules(entry.suggestions);
        if (rules === undefined) {
          this.#remembered.add(rememberKey(entry.permission.tool, entry.input));
          return { result: { behavior: 'allow', updatedInput: entry.input }, resolvedAs: 'always' };
        }
        return { result: { behavior: 'allow', updatedInput: entry.input, updatedPermissions: rules }, resolvedAs: 'always' };
      }
```

- [ ] **Step 4: Run both permission test files.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/permissions` Expected: PASS (13).

- [ ] **Step 5: Commit**
```bash
git add packages/adapter-claude/src/permissions.ts packages/adapter-claude/test/permissions-always.test.ts
git commit -m "feat(adapter-claude): persist Always rules via updatedPermissions; answer AskUserQuestion"
```

---

### Task 12: ClaudeDriver core — start, send, pump, session-id capture, stop

**Files:**
- Create: `src/driver.ts`, `test/driver-harness.ts`, `test/fixtures/scenarios.ts`
- Test: `test/driver-core.test.ts`

**Interfaces:**
- Consumes: Tasks 2–11.
- Produces: `ClaudeDriver`, `ClaudeDriverConfig`, `DriverStateError`, `DriverStartError`. Members: `start`, `send`, `answerPermission`, `stop`, `status`, `providerSessionId`, `events`.

Session id **[docs, sessions]**: "In TypeScript the ID is also available earlier as a direct field on the init SystemMessage." **[d.ts]** `Options.sessionId` means "Use a specific session ID for the conversation instead of an auto-generated one. Must be a valid UUID." So `start()` pre-assigns the id. An `init` message is authoritative and overrides it.

- [ ] **Step 1: Create the harness and scenarios**

`test/driver-harness.ts`:
```ts
import type { UUID } from 'node:crypto';
import type { SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk';
import type { CommandInfo, DriverMessage, DriverPermission, HandoffInfo, InitInfo, StatusEvent } from '../src/contract.js';
import { ClaudeDriver, type ClaudeDriverConfig } from '../src/driver.js';
import type { SessionStoreFns } from '../src/transport.js';
import type { FakeTransport } from './fake-transport.js';

export const idN = (n: number): UUID => `00000000-0000-4000-a000-${String(n).padStart(12, '0')}` as UUID;

export function fakeSessions(known: SDKSessionInfo[] = []): SessionStoreFns {
  return {
    listSessions: async () => known,
    getSessionInfo: async (id: string) => known.find((s) => s.sessionId === id),
    getSessionMessages: async () => [],
  };
}

export function makeDriver(t: FakeTransport, over: Partial<ClaudeDriverConfig> = {}) {
  let n = 0;
  const driver = new ClaudeDriver({
    sessionId: 'idx-s1', claudeExecutable: '/opt/claude-test', baseEnv: { PATH: '/usr/bin' },
    terminalOnlyCommands: ['login', 'memory'], pauseGraceMs: 50, query: t.query, sessions: fakeSessions(),
    newId: () => idN(++n), now: () => 1000, readFile: async () => Buffer.from('img'), ...over,
  });
  const seen = {
    messages: [] as DriverMessage[], statuses: [] as StatusEvent[], permissions: [] as DriverPermission[],
    resolved: [] as Array<{ id: string; resolvedAs: string }>, providerIds: [] as string[], inits: [] as InitInfo[],
    deltas: [] as string[], checkpoints: [] as Array<{ messageId: string; checkpointId: string }>,
    commands: [] as CommandInfo[][], paused: [] as HandoffInfo[], failures: [] as string[],
  };
  driver.events.on('message', (m) => seen.messages.push(m));
  driver.events.on('status', (s) => seen.statuses.push(s));
  driver.events.on('permission', (p) => seen.permissions.push(p));
  driver.events.on('permissionResolved', (r) => seen.resolved.push(r));
  driver.events.on('providerSession', (p) => seen.providerIds.push(p.providerSessionId));
  driver.events.on('init', (i) => seen.inits.push(i));
  driver.events.on('delta', (d) => seen.deltas.push(d.text));
  driver.events.on('checkpoint', (c) => seen.checkpoints.push(c));
  driver.events.on('commands', (c) => seen.commands.push(c));
  driver.events.on('paused', (p) => seen.paused.push(p));
  driver.events.on('failure', (f) => seen.failures.push(f.message));
  return { driver, seen };
}

export const startOpts = { cwd: '/tmp/proj', mode: 'ask' as const, profileEnv: {} };
```

`test/fixtures/scenarios.ts`:
```ts
import type { UUID } from 'node:crypto';
import type { Fixture } from '../fake-transport.js';
import { assistant, emit, errorResult, init, replay, result, streamText, toolResult } from './builders.js';

const v = '0.3.296' as const;
const editInput = { file_path: '/tmp/proj/a.ts', old_string: 'a', new_string: 'b\nc' };

export const idleOnly = (): Fixture => ({ name: 'idle-only', sdkVersion: v, steps: [{ kind: 'awaitInput' }] });

export const helloTurn = (replayUuid?: UUID): Fixture => ({ name: 'hello-turn', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), emit(replay('hi', replayUuid)),
  ...streamText('msg_1', 'Hel').map(emit),
  emit(assistant('msg_1', { type: 'text', text: 'Hello.' })), emit(result()), { kind: 'awaitInput' },
] });

export const editWithPermission = (): Fixture => ({ name: 'edit-with-permission', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), emit(replay('change a to b')),
  emit(assistant('msg_1', { type: 'text', text: 'I will edit the file.' })),
  emit(assistant('msg_1', { type: 'tool_use', id: 'toolu_1', name: 'Edit', input: editInput })),
  { kind: 'permission', toolName: 'Edit', input: editInput, options: { toolUseID: 'toolu_1', requestId: 'req_1', title: 'Claude wants to edit a.ts',
    suggestions: [{ type: 'addRules', rules: [{ toolName: 'Edit' }], behavior: 'allow', destination: 'session' }] } },
  emit(toolResult('toolu_1', 'ok', { toolUseResult: { filePath: '/tmp/proj/a.ts', structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: ['-a', '+b', '+c'] }] } })),
  emit(assistant('msg_2', { type: 'text', text: 'Done.' })), emit(result()), { kind: 'awaitInput' },
] });

export const askingQuestion = (): Fixture => ({ name: 'asking-question', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), emit(assistant('msg_1', { type: 'text', text: 'Which database should I use?' })), emit(result()), { kind: 'awaitInput' },
] });

export const failingTurn = (): Fixture => ({ name: 'failing-turn', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), emit(errorResult(['API overloaded'])), { kind: 'awaitInput' },
] });

export const crashMidTurn = (): Fixture => ({ name: 'crash-mid-turn', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), { kind: 'crash', error: 'Claude Code process exited with code 1' },
] });

export const interruptible = (): Fixture => ({ name: 'interruptible', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), emit(assistant('msg_1', { type: 'tool_use', id: 'toolu_9', name: 'Bash', input: { command: 'sleep 100' } })),
  { kind: 'awaitInterrupt' }, emit(result()), { kind: 'awaitInput' },
  emit(assistant('msg_2', { type: 'text', text: 'Redirected.' })), emit(result()), { kind: 'awaitInput' },
] });
```

- [ ] **Step 2: Write the failing test** (`test/driver-core.test.ts`)
```ts
import { describe, expect, it } from 'vitest';
import { DriverStartError, DriverStateError } from '../src/driver.js';
import { FakeTransport, until } from './fake-transport.js';
import { init } from './fixtures/builders.js';
import { helloTurn, idleOnly } from './fixtures/scenarios.js';
import { idN, makeDriver, startOpts } from './driver-harness.js';

describe('ClaudeDriver core', () => {
  it('start pre-assigns the provider session id and passes spec options', async () => {
    const t = new FakeTransport(idleOnly());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    expect(t.last.options).toMatchObject({ sessionId: idN(1), cwd: '/tmp/proj', permissionMode: 'default', includePartialMessages: true });
    expect(t.last.options.resume).toBeUndefined();
    expect(driver.providerSessionId).toBe(idN(1));
    expect(seen.providerIds).toEqual([idN(1)]);
    await driver.stop();
  });
  it('send emits the user message, pushes an SDKUserMessage with our uuid, and streams the reply', async () => {
    const t = new FakeTransport(helloTurn());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    const { messageId } = await driver.send({ text: 'hi', imagePaths: ['/tmp/s.png'] });
    expect(messageId).toBe(idN(2));
    expect(seen.messages[0]).toEqual({ id: idN(2), sessionId: 'idx-s1', role: 'user', ts: 1000, parts: [{ type: 'text', text: 'hi' }, { type: 'image', path: '/tmp/s.png' }] });
    await until(() => seen.messages.some((m) => m.id === 'msg_1'), 'assistant');
    expect(t.last.inputs[0]?.uuid).toBe(idN(2));
    expect(seen.deltas).toEqual(['Hel']);
    expect(seen.messages.find((m) => m.id === 'msg_1')?.parts).toEqual([{ type: 'text', text: 'Hello.' }]);
    expect(seen.inits).toHaveLength(1);
    await driver.stop();
  });
  it('adopts the init session id when it differs (init is authoritative)', async () => {
    const other = '22222222-2222-4222-8222-222222222222';
    const t = new FakeTransport({ name: 'other-id', sdkVersion: '0.3.296', steps: [{ kind: 'awaitInput' }, { kind: 'emit', message: init({ session_id: other }) }, { kind: 'awaitInput' }] });
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'x' });
    await until(() => driver.providerSessionId === other, 'adopt');
    expect(seen.providerIds).toEqual([idN(1), other]);
    await driver.stop();
  });
  it('start failure surfaces as DriverStartError', async () => {
    const t = new FakeTransport({ ...idleOnly(), initError: 'spawn /opt/claude-test ENOENT' });
    const { driver } = makeDriver(t);
    await expect(driver.start(startOpts)).rejects.toThrow(DriverStartError);
  });
  it('rejects send before start and after stop', async () => {
    const t = new FakeTransport(idleOnly());
    const { driver } = makeDriver(t);
    await expect(driver.send({ text: 'x' })).rejects.toThrow(DriverStateError);
    await driver.start(startOpts);
    await driver.stop();
    expect(t.last.closed).toBe(true);
    await expect(driver.send({ text: 'x' })).rejects.toThrow(DriverStateError);
  });
});
```

- [ ] **Step 3: Run to verify it fails.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/driver-core.test.ts`. Expected: FAIL (no `src/driver.ts`).

- [ ] **Step 4: Implement `src/driver.ts` (core)**
```ts
import { randomUUID, type UUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { AsyncQueue } from './async-queue.js';
import type { DriverEvents, InitInfo, Part, PermissionAnswer, SendInput, SessionStatus, StartOptions, StatusEvent } from './contract.js';
import { buildUserMessage, type ReadFileFn } from './images.js';
import { TranscriptMapper } from './mapper.js';
import { buildQueryOptions } from './options.js';
import { PermissionBroker } from './permissions.js';
import { realQuery, realSessionFns, type QueryFn, type QueryHandle, type SessionStoreFns } from './transport.js';

export interface ClaudeDriverConfig {
  sessionId: string;
  claudeExecutable: string;
  baseEnv: Record<string, string | undefined>;
  terminalOnlyCommands: readonly string[];
  pauseGraceMs: number;
  clientApp?: string | undefined;
  query?: QueryFn | undefined;
  sessions?: SessionStoreFns | undefined;
  newId?: (() => UUID) | undefined;
  now?: (() => number) | undefined;
  readFile?: ReadFileFn | undefined;
}

export class DriverStateError extends Error { name = 'DriverStateError'; }
export class DriverStartError extends Error { name = 'DriverStartError'; }

type State = 'new' | 'running' | 'paused' | 'stopped' | 'dead';
interface Live { q: QueryHandle; input: AsyncQueue<SDKUserMessage> }
const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class ClaudeDriver {
  readonly kind = 'claude' as const;
  readonly sessionId: string;
  readonly events = new EventEmitter<DriverEvents>();
  readonly #cfg: ClaudeDriverConfig;
  readonly #query: QueryFn;
  readonly #sessions: SessionStoreFns;
  readonly #newId: () => UUID;
  readonly #now: () => number;
  readonly #broker: PermissionBroker;
  #live: Live | undefined;
  #pump: Promise<void> = Promise.resolve();
  #state: State = 'new';
  #status: StatusEvent = { status: 'idle' };
  #providerSessionId: string | undefined;
  #cwd = '';
  #mapper: TranscriptMapper;
  #outstanding = 0;
  #turnStartedAt = 0;
  #pendingCheckpoints: string[] = [];

  constructor(cfg: ClaudeDriverConfig) {
    this.#cfg = cfg;
    this.sessionId = cfg.sessionId;
    this.#query = cfg.query ?? realQuery;
    this.#sessions = cfg.sessions ?? realSessionFns;
    this.#newId = cfg.newId ?? randomUUID;
    this.#now = cfg.now ?? Date.now;
    this.#mapper = new TranscriptMapper(cfg.sessionId, this.#now);
    this.#broker = new PermissionBroker(cfg.sessionId, {
      onRequest: (p) => {
        this.events.emit('permission', p);
        this.#setStatus({ status: 'needs_you', attention: p.isQuestion ? 'question' : 'permission' });
      },
      onResolved: (id, resolvedAs) => {
        this.events.emit('permissionResolved', { id, resolvedAs });
        if (this.#broker.pendingCount === 0 && this.#outstanding > 0) this.#setStatus({ status: 'working' });
      },
    });
  }

  get status(): SessionStatus { return this.#status.status; }
  get providerSessionId(): string | undefined { return this.#providerSessionId; }

  async start(opts: StartOptions): Promise<void> {
    this.#assertState(['new'], 'start');
    const id = this.#newId();
    await this.#open(opts, { sessionId: id });
    if (this.#providerSessionId === undefined) this.#adoptProviderSessionId(id);
  }

  async send(input: SendInput): Promise<{ messageId: string }> {
    this.#requireLive('send');
    const id = this.#newId();
    const imagePaths = input.imagePaths ?? [];
    const message = await buildUserMessage({ uuid: id, text: input.text, imagePaths, readFile: this.#cfg.readFile });
    const live = this.#requireLive('send');
    const parts: Part[] = [];
    if (input.text.length > 0) parts.push({ type: 'text', text: input.text });
    for (const path of imagePaths) parts.push({ type: 'image', path });
    this.events.emit('message', { id, sessionId: this.sessionId, role: 'user', parts, ts: this.#now() });
    this.#pendingCheckpoints.push(id);
    if (this.#outstanding === 0) this.#turnStartedAt = this.#now();
    this.#outstanding += 1;
    this.#setStatus({ status: 'working' });
    live.input.push(message);
    return { messageId: id };
  }

  answerPermission(permissionId: string, answer: PermissionAnswer): void {
    this.#broker.answer(permissionId, answer);
  }

  async stop(): Promise<void> {
    const live = this.#live;
    this.#state = 'stopped';
    this.#live = undefined;
    this.#broker.cancelAll('Session stopped');
    if (live) {
      live.input.close();
      live.q.close();
      await this.#pump;
    }
  }

  async #open(opts: StartOptions, ids: { sessionId?: string; resume?: string; fork?: boolean }): Promise<void> {
    this.#cwd = opts.cwd;
    this.#providerSessionId = undefined;
    this.#mapper = new TranscriptMapper(this.sessionId, this.#now);
    this.#outstanding = 0;
    this.#pendingCheckpoints = [];
    const input = new AsyncQueue<SDKUserMessage>();
    const q = this.#query({ prompt: input, options: buildQueryOptions({
      cwd: opts.cwd, claudeExecutable: this.#cfg.claudeExecutable, baseEnv: this.#cfg.baseEnv,
      profileEnv: opts.profileEnv, clientApp: this.#cfg.clientApp, model: opts.model, mode: opts.mode,
      sessionId: ids.sessionId, resume: ids.resume, fork: ids.fork, canUseTool: this.#broker.canUseTool,
    }) });
    const live: Live = { q, input };
    this.#live = live;
    this.#state = 'running';
    this.#pump = this.#runPump(live);
    try {
      await q.initializationResult();
    } catch (err) {
      this.#state = 'dead';
      this.#live = undefined;
      input.close();
      q.close();
      await this.#pump;
      throw new DriverStartError(`Claude failed to start: ${errorMessage(err)}`);
    }
  }

  async #runPump(live: Live): Promise<void> {
    try {
      for await (const msg of live.q) this.#handle(msg);
    } catch (err) {
      this.#onExit(live, errorMessage(err));
      return;
    }
    this.#onExit(live, 'Claude process exited unexpectedly');
  }

  #handle(msg: SDKMessage): void {
    for (const ev of this.#mapper.handle(msg)) {
      switch (ev.kind) {
        case 'message': this.events.emit('message', ev.message); break;
        case 'delta': this.events.emit('delta', { messageId: ev.messageId, kind: ev.part, text: ev.text }); break;
        case 'init': this.#onInit(ev.info); break;
        default: break;
      }
    }
  }

  #onInit(info: InitInfo): void {
    this.#adoptProviderSessionId(info.providerSessionId);
    this.events.emit('init', info);
  }

  #onExit(live: Live, message: string): void {
    if (this.#live !== live || this.#state !== 'running') return;
    this.#state = 'dead';
    this.#live = undefined;
    live.input.close();
    this.#broker.cancelAll('Claude session ended');
    this.events.emit('failure', { message });
    this.#setStatus({ status: 'error', attention: 'error', detail: message });
  }

  #adoptProviderSessionId(id: string): void {
    if (this.#providerSessionId === id) return;
    this.#providerSessionId = id;
    this.events.emit('providerSession', { providerSessionId: id });
  }

  #setStatus(next: StatusEvent): void {
    if (next.status === this.#status.status && next.attention === this.#status.attention) return;
    this.#status = next;
    this.events.emit('status', next);
  }

  #assertState(allowed: State[], action: string): void {
    if (!allowed.includes(this.#state)) throw new DriverStateError(`Cannot ${action}: session is ${this.#state}`);
  }

  #requireLive(action: string): Live {
    if (this.#state === 'paused') throw new DriverStateError(`Cannot ${action}: session is paused while a terminal owns it`);
    if (this.#state !== 'running' || this.#live === undefined) throw new DriverStateError(`Cannot ${action}: session is ${this.#state}`);
    return this.#live;
  }
}
```

- [ ] **Step 5: Run to verify it passes.** Expected: PASS (5). Also run `pnpm --filter @idx/adapter-claude typecheck`, which must be clean.

- [ ] **Step 6: Commit**
```bash
git add packages/adapter-claude/src/driver.ts packages/adapter-claude/test
git commit -m "feat(adapter-claude): ClaudeDriver core with streaming input and session-id capture"
```

---

### Task 13: Driver status wiring — permissions, turn end, failure (spec §6)

**Files:**
- Modify: `src/driver.ts`
- Test: `test/driver-status.test.ts`

**Interfaces:**
- Consumes: `TurnTracker` (Task 9).
- Produces: status transitions `working → needs_you(permission|question) → working → done|needs_you(question)|error`, the `turn:<uuid>` summary message, and `failure` events.

- [ ] **Step 1: Write the failing test**
```ts
import { describe, expect, it } from 'vitest';
import { FakeTransport, until } from './fake-transport.js';
import { askingQuestion, crashMidTurn, editWithPermission, failingTurn, helloTurn } from './fixtures/scenarios.js';
import { makeDriver, startOpts } from './driver-harness.js';

describe('ClaudeDriver status', () => {
  it('edit turn: working → needs_you(permission) → working → done, with worked + files_changed', async () => {
    const t = new FakeTransport(editWithPermission());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'change a to b' });
    await until(() => seen.permissions.length === 1, 'permission');
    expect(driver.status).toBe('needs_you');
    expect(seen.permissions[0]).toMatchObject({ id: 'req_1', tool: 'Edit', title: 'Claude wants to edit a.ts', allowAlways: true });
    driver.answerPermission('req_1', { decision: 'allow' });
    await until(() => driver.status === 'done', 'done');
    expect(seen.statuses).toEqual([
      { status: 'working' }, { status: 'needs_you', attention: 'permission' }, { status: 'working' }, { status: 'done', attention: 'done' },
    ]);
    expect(seen.messages.find((m) => m.role === 'system')?.parts).toEqual([
      { type: 'worked', durationMs: 0, toolCount: 1 },
      { type: 'files_changed', files: [{ path: '/tmp/proj/a.ts', add: 2, del: 1 }] },
    ]);
    expect(seen.messages.find((m) => m.id === 'tool:toolu_1')?.parts).toEqual([{ type: 'tool_result', id: 'toolu_1', output: 'ok', isError: false }]);
    expect(t.last.permissionResults).toEqual([{ behavior: 'allow', updatedInput: { file_path: '/tmp/proj/a.ts', old_string: 'a', new_string: 'b\nc' } }]);
    await driver.stop();
  });
  it('plain turn ends done with no summary', async () => {
    const { driver, seen } = makeDriver(new FakeTransport(helloTurn()));
    await driver.start(startOpts);
    await driver.send({ text: 'hi' });
    await until(() => driver.status === 'done', 'done');
    expect(seen.messages.some((m) => m.role === 'system')).toBe(false);
    await driver.stop();
  });
  it('turn ending in a question → needs_you(question)', async () => {
    const { driver, seen } = makeDriver(new FakeTransport(askingQuestion()));
    await driver.start(startOpts);
    await driver.send({ text: 'set up a db' });
    await until(() => driver.status === 'needs_you', 'question');
    expect(seen.statuses.at(-1)).toEqual({ status: 'needs_you', attention: 'question' });
    await driver.stop();
  });
  it('error result → error with detail', async () => {
    const { driver, seen } = makeDriver(new FakeTransport(failingTurn()));
    await driver.start(startOpts);
    await driver.send({ text: 'x' });
    await until(() => driver.status === 'error', 'error');
    expect(seen.statuses.at(-1)).toEqual({ status: 'error', attention: 'error', detail: 'API overloaded' });
    await driver.stop();
  });
  it('process crash → failure event + error status; further sends rejected', async () => {
    const { driver, seen } = makeDriver(new FakeTransport(crashMidTurn()));
    await driver.start(startOpts);
    await driver.send({ text: 'x' });
    await until(() => driver.status === 'error', 'crash');
    expect(seen.failures).toEqual(['Claude Code process exited with code 1']);
    await expect(driver.send({ text: 'y' })).rejects.toThrow(/dead/);
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/driver-status.test.ts`. Expected: FAIL (status stays `working`; no summary).

- [ ] **Step 3: Modify `src/driver.ts`**

Add imports:
```ts
import type { SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import { TurnTracker } from './turn.js';
```
Add fields:
```ts
  #turn = new TurnTracker();
  #interrupted = false;
  #turnWaiters: Array<() => void> = [];
```
In `#open`, after `this.#outstanding = 0;` add:
```ts
    this.#turn = new TurnTracker();
    this.#interrupted = false;
```
Replace the loop body of `#handle` so every event also feeds the tracker, and results are handled:
```ts
    for (const ev of this.#mapper.handle(msg)) {
      this.#turn.observe(ev);
      switch (ev.kind) {
        case 'message': this.events.emit('message', ev.message); break;
        case 'delta': this.events.emit('delta', { messageId: ev.messageId, kind: ev.part, text: ev.text }); break;
        case 'init': this.#onInit(ev.info); break;
        case 'assistantError': this.events.emit('failure', { message: `Claude reported ${ev.code}`, code: ev.code }); break;
        case 'result': this.#onResult(ev.result); break;
        default: break;
      }
    }
```
Add methods:
```ts
  #onResult(result: SDKResultMessage): void {
    const now = this.#now();
    const { summary, outcome } = this.#turn.finish(result, {
      interrupted: this.#interrupted, durationMs: now - this.#turnStartedAt,
      summaryId: `turn:${result.uuid}`, sessionId: this.sessionId, now,
    });
    if (summary) this.events.emit('message', summary);
    this.#outstanding = Math.max(0, this.#outstanding - 1);
    this.#interrupted = false;
    if (this.#outstanding > 0) {
      this.#turnStartedAt = now;
      this.#setStatus({ status: 'working' });
      return;
    }
    this.#releaseTurnWaiters();
    this.#setStatus(outcome);
  }

  #releaseTurnWaiters(): void {
    for (const waiter of this.#turnWaiters.splice(0)) waiter();
  }
```
In `#onExit`, add `this.#releaseTurnWaiters();` before the `failure` emit. In `stop()`, add `this.#releaseTurnWaiters();` after `cancelAll`.

- [ ] **Step 4: Run all driver tests.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/driver` Expected: PASS (10).

- [ ] **Step 5: Commit**
```bash
git add packages/adapter-claude/src/driver.ts packages/adapter-claude/test/driver-status.test.ts
git commit -m "feat(adapter-claude): derive working/needs_you/done/error status per spec §6"
```

---

### Task 14: Interrupt and redirect

**Files:**
- Modify: `src/driver.ts`
- Test: `test/driver-interrupt.test.ts`

**Interfaces:**
- Produces: `interrupt(): Promise<void>`. `send({redirect:true})` interrupts the running turn first. An interrupted turn ends `idle`.

**[d.ts]** `Query.interrupt()` "Interrupt the current query execution." **[d.ts, SDKControlInterruptResponse]**: queued messages that were stamped with a uuid survive an interrupt unless they are cancelled. That is why redirect sends after the interrupt instead of trying to replace queued input.

- [ ] **Step 1: Write the failing test**
```ts
import { describe, expect, it } from 'vitest';
import { FakeTransport, until } from './fake-transport.js';
import { interruptible } from './fixtures/scenarios.js';
import { makeDriver, startOpts } from './driver-harness.js';

describe('ClaudeDriver interrupt', () => {
  it('interrupt ends the turn idle and calls the SDK', async () => {
    const t = new FakeTransport(interruptible());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'run it' });
    await until(() => seen.messages.some((m) => m.id === 'msg_1'), 'tool_use');
    await driver.interrupt();
    await until(() => driver.status === 'idle', 'idle');
    expect(t.last.calls.map((c) => c.method)).toContain('interrupt');
    expect(seen.messages.find((m) => m.role === 'system')?.parts).toEqual([{ type: 'worked', durationMs: 0, toolCount: 1 }]);
    await driver.stop();
  });
  it('interrupt is a no-op when idle', async () => {
    const t = new FakeTransport(interruptible());
    const { driver } = makeDriver(t);
    await driver.start(startOpts);
    await driver.interrupt();
    expect(t.last.calls).toEqual([]);
    await driver.stop();
  });
  it('redirect interrupts the running turn, then sends', async () => {
    const t = new FakeTransport(interruptible());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'run it' });
    await until(() => seen.messages.some((m) => m.id === 'msg_1'), 'tool_use');
    await driver.send({ text: 'stop, do this instead', redirect: true });
    await until(() => driver.status === 'done', 'done');
    expect(t.last.calls.map((c) => c.method)).toEqual(['interrupt']);
    expect(t.last.inputs).toHaveLength(2);
    expect(seen.messages.some((m) => m.id === 'msg_2')).toBe(true);
    await driver.stop();
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/driver-interrupt.test.ts`. Expected: FAIL (`driver.interrupt is not a function`).

- [ ] **Step 3: Modify `src/driver.ts`**

Add the method:
```ts
  async interrupt(): Promise<void> {
    const live = this.#requireLive('interrupt');
    if (this.#outstanding === 0) return;
    this.#interrupted = true;
    this.#broker.cancelAll('Interrupted by the user');
    await live.q.interrupt();
  }
```
In `send`, directly after the first `this.#requireLive('send');`, add:
```ts
    if (input.redirect === true && this.#outstanding > 0) await this.interrupt();
```

- [ ] **Step 4: Run to verify it passes.** Expected: PASS (3). Then run `vitest run test/driver`; everything must stay green.

- [ ] **Step 5: Commit**
```bash
git add packages/adapter-claude/src/driver.ts packages/adapter-claude/test/driver-interrupt.test.ts
git commit -m "feat(adapter-claude): interrupt and redirect a running turn"
```

---

### Task 15: Resume and fork

**Files:**
- Modify: `src/driver.ts`
- Test: `test/driver-resume.test.ts`

**Interfaces:**
- Produces: `resume(opts: ResumeOptions): Promise<void>`. It throws `DriverStartError` when the session is unknown (this backs spec §8 "Resume failed · Retry").

**[docs, sessions]** Resume is `options: { resume: sessionId }`. Fork is `{ resume: sessionId, forkSession: true }`, and "forkedId differs from the original session ID". **[d.ts]** `getSessionInfo` "Returns undefined if the session file is not found, is a sidechain session, or has no extractable summary".

- [ ] **Step 1: Write the failing test**
```ts
import type { SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { DriverStartError } from '../src/driver.js';
import { FakeTransport } from './fake-transport.js';
import { idleOnly } from './fixtures/scenarios.js';
import { fakeSessions, idN, makeDriver, startOpts } from './driver-harness.js';

const existing = '33333333-3333-4333-8333-333333333333';
const known: SDKSessionInfo[] = [{ sessionId: existing, summary: 'Fix the bug', lastModified: 1 }];

describe('ClaudeDriver resume/fork', () => {
  it('resumes by id without a sessionId option', async () => {
    const t = new FakeTransport(idleOnly());
    const { driver, seen } = makeDriver(t, { sessions: fakeSessions(known) });
    await driver.resume({ ...startOpts, providerSessionId: existing });
    expect(t.last.options.resume).toBe(existing);
    expect(t.last.options.sessionId).toBeUndefined();
    expect(t.last.options.forkSession).toBeUndefined();
    expect(driver.providerSessionId).toBe(existing);
    expect(seen.providerIds).toEqual([existing]);
    await driver.stop();
  });
  it('forks to a fresh id', async () => {
    const t = new FakeTransport(idleOnly());
    const { driver } = makeDriver(t, { sessions: fakeSessions(known) });
    await driver.resume({ ...startOpts, providerSessionId: existing, fork: true });
    expect(t.last.options).toMatchObject({ resume: existing, forkSession: true, sessionId: idN(1) });
    expect(driver.providerSessionId).toBe(idN(1));
    await driver.stop();
  });
  it('fails fast for unknown sessions without spawning', async () => {
    const t = new FakeTransport(idleOnly());
    const { driver } = makeDriver(t, { sessions: fakeSessions([]) });
    await expect(driver.resume({ ...startOpts, providerSessionId: existing })).rejects.toThrow(DriverStartError);
    expect(t.queries).toHaveLength(0);
  });
  it('passes model and mode through on resume', async () => {
    const t = new FakeTransport(idleOnly());
    const { driver } = makeDriver(t, { sessions: fakeSessions(known) });
    await driver.resume({ ...startOpts, mode: 'plan', model: 'fixture-alt', providerSessionId: existing });
    expect(t.last.options).toMatchObject({ permissionMode: 'plan', model: 'fixture-alt' });
    await driver.stop();
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/driver-resume.test.ts`. Expected: FAIL (`driver.resume is not a function`).

- [ ] **Step 3: Modify `src/driver.ts`**

Add `ResumeOptions` to the contract import, and add the method:
```ts
  async resume(opts: ResumeOptions): Promise<void> {
    this.#assertState(['new', 'paused'], 'resume');
    const info = await this.#sessions.getSessionInfo(opts.providerSessionId);
    if (info === undefined) throw new DriverStartError(`Claude session ${opts.providerSessionId} was not found on this Mac`);
    if (opts.fork === true) {
      const id = this.#newId();
      await this.#open(opts, { resume: opts.providerSessionId, fork: true, sessionId: id });
      if (this.#providerSessionId === undefined) this.#adoptProviderSessionId(id);
      return;
    }
    await this.#open(opts, { resume: opts.providerSessionId });
    if (this.#providerSessionId === undefined) this.#adoptProviderSessionId(opts.providerSessionId);
  }
```

- [ ] **Step 4: Run to verify it passes.** Expected: PASS (4).

- [ ] **Step 5: Commit**
```bash
git add packages/adapter-claude/src/driver.ts packages/adapter-claude/test/driver-resume.test.ts
git commit -m "feat(adapter-claude): resume and fork Claude sessions"
```

---

### Task 16: Live model/mode changes, supportedModels and supportedCommands

**Files:**
- Modify: `src/driver.ts`
- Test: `test/driver-controls.test.ts`

**Interfaces:**
- Produces:
  - `setModel(model: string|undefined)`
  - `setMode(mode: IdxPermissionMode)`
  - `supportedModels(): Promise<ModelOption[]>`
  - `supportedCommands(): Promise<CommandInfo[]>`
  - `commands` event on `commands_changed`

**[docs]** `setModel()`: "Passing `undefined` or the string `"default"` resets to Claude Code's default model." Both `setModel` and `setPermissionMode` are "only available in streaming input mode". `SDKCommandsChangedMessage`: "The `commands` array is the full updated list, so replace any cached command list". `terminal_slash_commands` names "entries in `slash_commands` whose interface is bound to the local terminal". A command is `terminalOnly` if it appears in the host config list (spec §6: `/login /plugin /hooks /memory /voice /vim /theme …`) or in that init field.

- [ ] **Step 1: Write the failing test**
```ts
import { describe, expect, it } from 'vitest';
import { FakeTransport, until } from './fake-transport.js';
import { commandsChanged, emit, init } from './fixtures/builders.js';
import { makeDriver, startOpts } from './driver-harness.js';
import type { Fixture } from './fake-transport.js';

const controls = (): Fixture => ({
  name: 'controls', sdkVersion: '0.3.296',
  models: [{ value: 'default', displayName: 'Default', description: 'Recommended', supportsAutoMode: true }, { value: 'fixture-alt', displayName: 'Alt', description: 'Alt' }],
  commands: [{ name: 'compact', description: 'Compact', argumentHint: '' }, { name: 'login', description: 'Log in', argumentHint: '' }, { name: 'statusline', description: 'Status line', argumentHint: '' }],
  steps: [{ kind: 'awaitInput' }, emit(init({ terminal_slash_commands: ['statusline'] })),
    emit(commandsChanged([{ name: 'review', description: 'Review', argumentHint: '<pr>' }])), { kind: 'awaitInput' }],
});

describe('ClaudeDriver controls', () => {
  it('setModel/setMode forward live to the SDK', async () => {
    const t = new FakeTransport(controls());
    const { driver } = makeDriver(t);
    await driver.start(startOpts);
    await driver.setModel('fixture-alt');
    await driver.setModel(undefined);
    await driver.setMode('plan');
    await driver.setMode('ask');
    expect(t.last.calls).toEqual([
      { method: 'setModel', args: ['fixture-alt'] }, { method: 'setModel', args: [undefined] },
      { method: 'setPermissionMode', args: ['plan'] }, { method: 'setPermissionMode', args: ['default'] },
    ]);
    await driver.stop();
  });
  it('supportedModels comes from the SDK (never hardcoded)', async () => {
    const { driver } = makeDriver(new FakeTransport(controls()));
    await driver.start(startOpts);
    expect(await driver.supportedModels()).toEqual([
      { value: 'default', displayName: 'Default', description: 'Recommended', supportsAutoMode: true },
      { value: 'fixture-alt', displayName: 'Alt', description: 'Alt', supportsAutoMode: false },
    ]);
    await driver.stop();
  });
  it('supportedCommands marks terminal-only commands from config and init', async () => {
    const { driver, seen } = makeDriver(new FakeTransport(controls()));
    await driver.start(startOpts);
    await driver.send({ text: 'x' });
    await until(() => seen.commands.length === 1, 'commands_changed');
    expect(seen.commands[0]).toEqual([{ name: 'review', description: 'Review', argumentHint: '<pr>', terminalOnly: false }]);
    expect((await driver.supportedCommands()).map((c) => [c.name, c.terminalOnly])).toEqual([['compact', false], ['login', true], ['statusline', true]]);
    await driver.stop();
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/driver-controls.test.ts`. Expected: FAIL.

- [ ] **Step 3: Modify `src/driver.ts`**

Imports: add `ModelInfo, SlashCommand` to the SDK type import. Add `CommandInfo, IdxPermissionMode, ModelOption` to the contract import. Add `toSdkMode` to the `./options.js` import.

Fields:
```ts
  #models: ModelInfo[] = [];
  #commands: SlashCommand[] = [];
  #terminalFromInit: string[] = [];
```
In `#open`, replace `await q.initializationResult();` with:
```ts
      const init = await q.initializationResult();
      this.#models = init.models;
      this.#commands = init.commands;
```
In `#onInit`, add `this.#terminalFromInit = info.terminalSlashCommands;` as the first line. In `#handle`'s switch, add:
```ts
        case 'commands': this.#commands = ev.commands; this.events.emit('commands', this.#commandInfos(ev.commands)); break;
```
Methods:
```ts
  async setModel(model: string | undefined): Promise<void> {
    await this.#requireLive('set model').q.setModel(model);
  }

  async setMode(mode: IdxPermissionMode): Promise<void> {
    await this.#requireLive('set mode').q.setPermissionMode(toSdkMode(mode));
  }

  async supportedModels(): Promise<ModelOption[]> {
    if (this.#live) this.#models = await this.#live.q.supportedModels();
    return this.#models.map((m) => ({ value: m.value, displayName: m.displayName, description: m.description, supportsAutoMode: m.supportsAutoMode === true }));
  }

  async supportedCommands(): Promise<CommandInfo[]> {
    if (this.#live) this.#commands = await this.#live.q.supportedCommands();
    return this.#commandInfos(this.#commands);
  }

  #commandInfos(commands: SlashCommand[]): CommandInfo[] {
    const terminal = new Set([...this.#cfg.terminalOnlyCommands, ...this.#terminalFromInit].map((n) => n.replace(/^\//, '')));
    return commands.map((c) => ({ name: c.name, description: c.description, argumentHint: c.argumentHint, terminalOnly: terminal.has(c.name) }));
  }
```

- [ ] **Step 4: Run to verify it passes.** Expected: PASS (3).

- [ ] **Step 5: Commit**
```bash
git add packages/adapter-claude/src/driver.ts packages/adapter-claude/test/driver-controls.test.ts
git commit -m "feat(adapter-claude): live setModel/setMode and SDK-sourced models and commands"
```

---

### Task 17: Checkpoints and rewindFiles ("undo to here")

**Files:**
- Modify: `src/driver.ts`
- Test: `test/driver-rewind.test.ts`

**Interfaces:**
- Produces:
  - `checkpoint` events `{messageId, checkpointId}`
  - `rewindFiles(checkpointId, opts?): Promise<RewindOutcome>`

**[docs, file-checkpointing]** This requires `enableFileCheckpointing: true` and `extraArgs: { 'replay-user-messages': null }` (both set in Task 4). It only tracks Write/Edit/NotebookEdit, not Bash or subagent edits. Calling it after the stream has ended fails with "ProcessTransport is not ready for writing". IDX keeps the query alive, so rewind works while the driver is running. **[docs, forkSession()]** "The fork doesn't include the original session's file checkpoints."

- [ ] **Step 1: Write the failing test**
```ts
import { describe, expect, it } from 'vitest';
import { DriverStateError } from '../src/driver.js';
import { FakeTransport, until } from './fake-transport.js';
import { helloTurn, idleOnly } from './fixtures/scenarios.js';
import { idN, makeDriver, startOpts } from './driver-harness.js';

describe('ClaudeDriver checkpoints + rewind', () => {
  it('maps a replayed prompt to the sent message (FIFO when uuids differ)', async () => {
    const { driver, seen } = makeDriver(new FakeTransport(helloTurn()));
    await driver.start(startOpts);
    const { messageId } = await driver.send({ text: 'hi' });
    await until(() => seen.checkpoints.length === 1, 'checkpoint');
    expect(seen.checkpoints[0]?.messageId).toBe(messageId);
    expect(seen.checkpoints[0]?.checkpointId).not.toBe(messageId);
    await driver.stop();
  });
  it('matches exactly when the CLI echoes our uuid', async () => {
    const { driver, seen } = makeDriver(new FakeTransport(helloTurn(idN(2))));
    await driver.start(startOpts);
    await driver.send({ text: 'hi' });
    await until(() => seen.checkpoints.length === 1, 'checkpoint');
    expect(seen.checkpoints[0]).toEqual({ messageId: idN(2), checkpointId: idN(2) });
    await driver.stop();
  });
  it('rewindFiles forwards to the live query and normalises the result', async () => {
    const t = new FakeTransport({ ...idleOnly(), rewind: { canRewind: true, filesChanged: ['/tmp/proj/a.ts'], insertions: 2, deletions: 1 } });
    const { driver } = makeDriver(t);
    await driver.start(startOpts);
    expect(await driver.rewindFiles('cp-1', { dryRun: true })).toEqual({ canRewind: true, error: undefined, filesChanged: ['/tmp/proj/a.ts'], insertions: 2, deletions: 1 });
    await driver.rewindFiles('cp-1');
    expect(t.last.calls).toEqual([{ method: 'rewindFiles', args: ['cp-1', { dryRun: true }] }, { method: 'rewindFiles', args: ['cp-1', undefined] }]);
    await driver.stop();
  });
  it('rewindFiles requires a live session', async () => {
    const { driver } = makeDriver(new FakeTransport(idleOnly()));
    await expect(driver.rewindFiles('cp-1')).rejects.toThrow(DriverStateError);
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/driver-rewind.test.ts`. Expected: FAIL.

- [ ] **Step 3: Modify `src/driver.ts`**

Add `RewindOutcome` to the contract import. In `#handle`'s switch, add `case 'replay': this.#onReplay(ev.uuid); break;`. Add:
```ts
  #onReplay(uuid: string): void {
    const exact = this.#pendingCheckpoints.indexOf(uuid);
    const messageId = exact >= 0 ? this.#pendingCheckpoints.splice(exact, 1)[0] : this.#pendingCheckpoints.shift();
    if (messageId !== undefined) this.events.emit('checkpoint', { messageId, checkpointId: uuid });
  }

  async rewindFiles(checkpointId: string, opts: { dryRun?: boolean | undefined } = {}): Promise<RewindOutcome> {
    const live = this.#requireLive('rewind files');
    const r = await live.q.rewindFiles(checkpointId, opts.dryRun === true ? { dryRun: true } : undefined);
    return { canRewind: r.canRewind, error: r.error, filesChanged: r.filesChanged ?? [], insertions: r.insertions ?? 0, deletions: r.deletions ?? 0 };
  }
```

- [ ] **Step 4: Run to verify it passes.** Expected: PASS (4).

- [ ] **Step 5: Commit**
```bash
git add packages/adapter-claude/src/driver.ts packages/adapter-claude/test/driver-rewind.test.ts
git commit -m "feat(adapter-claude): emit file checkpoints and expose rewindFiles"
```

---

### Task 18: Pause/handoff (one-writer rule), stop, and the full contract

**Files:**
- Modify: `src/driver.ts` (add `pause`; change the class line to `implements ClaudeSessionDriver`)
- Test: `test/driver-pause.test.ts`

**Interfaces:**
- Produces: `pause(): Promise<HandoffInfo>`. The class `ClaudeDriver implements ClaudeSessionDriver` is now complete.

One-writer design (spec §6): `pause()` interrupts any running turn and waits up to `pauseGraceMs` for its result. It then cancels pending permissions, closes the input, `close()`s the query (the docs say this "terminate[s] the underlying process") and enters `paused`. While paused, every write throws `DriverStateError`. The host runs `command args` in a terminal; when that exits it calls `resume()`, which is allowed from `paused`. **The docs say nothing about two processes writing one session.** This design guarantees that only one process holds the session at a time.

- [ ] **Step 1: Write the failing test**
```ts
import type { SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import type { ClaudeSessionDriver } from '../src/contract.js';
import { ClaudeDriver, DriverStateError } from '../src/driver.js';
import { FakeTransport, until } from './fake-transport.js';
import { editWithPermission, idleOnly, interruptible } from './fixtures/scenarios.js';
import { fakeSessions, idN, makeDriver, startOpts } from './driver-harness.js';

describe('ClaudeDriver pause/handoff', () => {
  it('satisfies the full ClaudeSessionDriver contract', () => {
    const d: ClaudeSessionDriver = new ClaudeDriver({ sessionId: 's', claudeExecutable: '/opt/claude-test', baseEnv: {}, terminalOnlyCommands: [], pauseGraceMs: 1 });
    expect(d.kind).toBe('claude');
  });
  it('pause closes the SDK process and returns the terminal resume command', async () => {
    const t = new FakeTransport(idleOnly());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    const info = await driver.pause();
    expect(info).toEqual({ providerSessionId: idN(1), command: '/opt/claude-test', args: ['--resume', idN(1)], cwd: '/tmp/proj' });
    expect(seen.paused).toEqual([info]);
    expect(t.last.closed).toBe(true);
    expect(driver.status).toBe('idle');
    await expect(driver.send({ text: 'x' })).rejects.toThrow(/paused/);
    await expect(driver.setModel('fixture-alt')).rejects.toThrow(DriverStateError);
  });
  it('pause mid-turn interrupts first and cancels pending permissions', async () => {
    const t = new FakeTransport(editWithPermission());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'edit' });
    await until(() => seen.permissions.length === 1, 'permission');
    await driver.pause();
    expect(t.last.calls.map((c) => c.method)).toContain('interrupt');
    expect(seen.resolved).toContainEqual({ id: 'req_1', resolvedAs: 'cancelled' });
  });
  it('waits for the interrupted turn result before closing', async () => {
    const t = new FakeTransport(interruptible());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'run' });
    await until(() => seen.messages.some((m) => m.id === 'msg_1'), 'tool_use');
    await driver.pause();
    expect(seen.messages.some((m) => m.role === 'system')).toBe(true);
  });
  it('resume after the terminal exits reattaches to the same session', async () => {
    const known: SDKSessionInfo[] = [{ sessionId: idN(1), summary: 's', lastModified: 1 }];
    const t = new FakeTransport(idleOnly(), idleOnly());
    const { driver } = makeDriver(t, { sessions: fakeSessions(known) });
    await driver.start(startOpts);
    await driver.pause();
    await driver.resume({ ...startOpts, providerSessionId: idN(1) });
    expect(t.queries).toHaveLength(2);
    expect(t.last.options.resume).toBe(idN(1));
    await driver.stop();
  });
  it('stop is idempotent', async () => {
    const { driver } = makeDriver(new FakeTransport(idleOnly()));
    await driver.start(startOpts);
    await driver.stop();
    await driver.stop();
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/driver-pause.test.ts`. Expected: FAIL (`pause` missing; contract assignment fails typecheck).

- [ ] **Step 3: Modify `src/driver.ts`**

Change the class declaration to `export class ClaudeDriver implements ClaudeSessionDriver {`. Add `ClaudeSessionDriver, HandoffInfo` to the contract import. Add:
```ts
  async pause(): Promise<HandoffInfo> {
    this.#requireLive('pause');
    const providerSessionId = this.#providerSessionId;
    if (providerSessionId === undefined) throw new DriverStateError('Cannot pause: no Claude session id yet');
    if (this.#outstanding > 0) {
      await this.interrupt();
      await this.#waitForTurnEnd(this.#cfg.pauseGraceMs);
    }
    const live = this.#live;
    this.#state = 'paused';
    this.#live = undefined;
    this.#broker.cancelAll('Session paused for terminal handoff');
    if (live) {
      live.input.close();
      live.q.close();
      await this.#pump;
    }
    this.#outstanding = 0;
    this.#setStatus({ status: 'idle' });
    const info: HandoffInfo = { providerSessionId, command: this.#cfg.claudeExecutable, args: ['--resume', providerSessionId], cwd: this.#cwd };
    this.events.emit('paused', info);
    return info;
  }

  #waitForTurnEnd(ms: number): Promise<void> {
    if (this.#outstanding === 0) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.#turnWaiters.push(() => { clearTimeout(timer); resolve(); });
    });
  }
```
`stop()` already tolerates a missing `#live`, so a second call is a no-op.

- [ ] **Step 4: Run all tests and typecheck.** Run: `pnpm --filter @idx/adapter-claude typecheck && pnpm --filter @idx/adapter-claude test`. Expected: PASS (all).

- [ ] **Step 5: Commit**
```bash
git add packages/adapter-claude/src/driver.ts packages/adapter-claude/test/driver-pause.test.ts
git commit -m "feat(adapter-claude): pause/handoff to terminal under the one-writer rule"
```

---

### Task 19: Session listing (import/picker) and history import

**Files:**
- Create: `src/sessions.ts`
- Test: `test/sessions.test.ts`

**Interfaces:**
- Produces:
  - `interface ClaudeSessionSummary { providerSessionId; title; lastModified; cwd?; gitBranch?; createdAt?; firstPrompt? }`
  - `listClaudeSessions(opts?, fns?)`
  - `interface ClaudeHistory { messages: DriverMessage[]; checkpoints: Array<{messageId; checkpointId}> }`
  - `loadClaudeHistory(providerSessionId, sessionId, opts?)`

**[docs]** `listSessions(options?)` accepts `dir`, `limit`, `includeWorktrees` and returns `SDKSessionInfo { sessionId, summary, lastModified, fileSize?, customTitle?, firstPrompt?, gitBranch?, cwd?, tag?, createdAt? }`. **[d.ts only]** `offset` and `includeProgrammatic` are also accepted. `includeProgrammatic` defaults to `true`; IDX keeps it `true` because its own sessions are SDK (`sdk-ts`) sessions. `getSessionMessages(id)` returns `SessionMessage { type, uuid, session_id, message: unknown, parent_tool_use_id }`.

- [ ] **Step 1: Write the failing test**
```ts
import type { SessionMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it, vi } from 'vitest';
import { listClaudeSessions, loadClaudeHistory } from '../src/sessions.js';
import type { SessionStoreFns } from '../src/transport.js';

const row = (type: SessionMessage['type'], uuid: string, message: unknown): SessionMessage =>
  ({ type, uuid, session_id: 'p1', message, parent_tool_use_id: null, parent_agent_id: null }) as SessionMessage;

describe('sessions', () => {
  it('lists sessions with title fallback and includeProgrammatic', async () => {
    const listSessions = vi.fn(async () => [
      { sessionId: 'a', summary: 'Auto summary', customTitle: 'My title', lastModified: 2, cwd: '/p', gitBranch: 'main', createdAt: 1 },
      { sessionId: 'b', summary: 'Only summary', lastModified: 1 },
    ]);
    const fns = { listSessions, getSessionInfo: vi.fn(), getSessionMessages: vi.fn() } as unknown as SessionStoreFns;
    expect(await listClaudeSessions({ dir: '/p', limit: 50 }, fns)).toEqual([
      { providerSessionId: 'a', title: 'My title', lastModified: 2, cwd: '/p', gitBranch: 'main', createdAt: 1, firstPrompt: undefined },
      { providerSessionId: 'b', title: 'Only summary', lastModified: 1, cwd: undefined, gitBranch: undefined, createdAt: undefined, firstPrompt: undefined },
    ]);
    expect(listSessions).toHaveBeenCalledWith({ dir: '/p', limit: 50, includeProgrammatic: true });
  });
  it('imports history: merges assistant blocks by message id, maps tool results, records checkpoints', async () => {
    const rows = [
      row('user', 'u1', { role: 'user', content: 'fix it' }),
      row('assistant', 'a1', { id: 'msg_1', content: [{ type: 'text', text: 'Looking.' }] }),
      row('assistant', 'a2', { id: 'msg_1', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/p/a' } }] }),
      row('user', 'u2', { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'data' }] }),
    ];
    const fns = { listSessions: vi.fn(), getSessionInfo: vi.fn(), getSessionMessages: vi.fn(async () => rows) } as unknown as SessionStoreFns;
    const h = await loadClaudeHistory('p1', 'idx-s1', { fns, now: () => 9 });
    expect(h.messages).toEqual([
      { id: 'u1', sessionId: 'idx-s1', role: 'user', ts: 9, parts: [{ type: 'text', text: 'fix it' }] },
      { id: 'msg_1', sessionId: 'idx-s1', role: 'assistant', ts: 9, parts: [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/p/a' } }] },
      { id: 'tool:t1', sessionId: 'idx-s1', role: 'tool', ts: 9, parts: [{ type: 'tool_result', id: 't1', output: 'data', isError: false }] },
    ]);
    expect(h.checkpoints).toEqual([{ messageId: 'u1', checkpointId: 'u1' }]);
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/sessions.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement**
```ts
import type { DriverMessage, Part } from './contract.js';
import { blockToPart, isObj, toolResultBlocks, userText } from './mapper.js';
import { realSessionFns, type SessionStoreFns } from './transport.js';

export interface ClaudeSessionSummary {
  providerSessionId: string;
  title: string;
  lastModified: number;
  cwd?: string | undefined;
  gitBranch?: string | undefined;
  createdAt?: number | undefined;
  firstPrompt?: string | undefined;
}

export async function listClaudeSessions(
  opts: { dir?: string; limit?: number; offset?: number } = {},
  fns: SessionStoreFns = realSessionFns,
): Promise<ClaudeSessionSummary[]> {
  const rows = await fns.listSessions({ ...opts, includeProgrammatic: true });
  return rows.map((r) => ({
    providerSessionId: r.sessionId, title: r.customTitle ?? r.summary, lastModified: r.lastModified,
    cwd: r.cwd, gitBranch: r.gitBranch, createdAt: r.createdAt, firstPrompt: r.firstPrompt,
  }));
}

export interface ClaudeHistory { messages: DriverMessage[]; checkpoints: Array<{ messageId: string; checkpointId: string }> }

export async function loadClaudeHistory(
  providerSessionId: string,
  sessionId: string,
  opts: { now?: () => number; fns?: SessionStoreFns } = {},
): Promise<ClaudeHistory> {
  const fns = opts.fns ?? realSessionFns;
  const now = opts.now ?? Date.now;
  const rows = await fns.getSessionMessages(providerSessionId);
  const messages: DriverMessage[] = [];
  const checkpoints: ClaudeHistory['checkpoints'] = [];
  const assistantAt = new Map<string, number>();
  for (const row of rows) {
    if (row.parent_tool_use_id !== null) continue;
    const msg = isObj(row.message) ? row.message : {};
    if (row.type === 'assistant') {
      const id = typeof msg.id === 'string' ? msg.id : row.uuid;
      const parts = (Array.isArray(msg.content) ? msg.content : []).map(blockToPart).filter((p): p is Part => p !== undefined);
      if (parts.length === 0) continue;
      const at = assistantAt.get(id);
      const prev = at === undefined ? undefined : messages[at];
      if (at === undefined || prev === undefined) {
        assistantAt.set(id, messages.length);
        messages.push({ id, sessionId, role: 'assistant', parts, ts: now() });
      } else {
        messages[at] = { ...prev, parts: [...prev.parts, ...parts] };
      }
    } else if (row.type === 'user') {
      const results = toolResultBlocks(msg.content);
      if (results.length > 0) {
        for (const r of results) {
          messages.push({ id: `tool:${r.id}`, sessionId, role: 'tool', ts: now(), parts: [{ type: 'tool_result', id: r.id, output: r.output, isError: r.isError }] });
        }
        continue;
      }
      const text = userText(msg.content);
      if (text.length === 0) continue;
      messages.push({ id: row.uuid, sessionId, role: 'user', ts: now(), parts: [{ type: 'text', text }] });
      checkpoints.push({ messageId: row.uuid, checkpointId: row.uuid });
    }
  }
  return { messages, checkpoints };
}
```

- [ ] **Step 4: Run to verify it passes.** Expected: PASS (2).

- [ ] **Step 5: Commit**
```bash
git add packages/adapter-claude/src/sessions.ts packages/adapter-claude/test/sessions.test.ts
git commit -m "feat(adapter-claude): list existing Claude sessions and import their history"
```

---

### Task 20: Public exports, fixture recorder, gated live smoke test, full gate

**Files:**
- Create: `src/index.ts`, `scripts/record-fixture.ts`, `test/live.smoke.test.ts`
- Test: `test/index.test.ts`

**Interfaces:**
- Produces: the package root exports consumed by Plan A.

- [ ] **Step 1: Write the failing test** (`test/index.test.ts`)
```ts
import { describe, expect, it } from 'vitest';
import * as pkg from '../src/index.js';

describe('package exports', () => {
  it('exposes the driver, errors and session helpers', () => {
    expect(Object.keys(pkg).sort()).toEqual([
      'ClaudeDriver', 'DriverStartError', 'DriverStateError', 'UnknownPermissionError', 'UnsupportedImageError',
      'listClaudeSessions', 'loadClaudeHistory',
    ]);
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Run: `pnpm --filter @idx/adapter-claude exec vitest run test/index.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `src/index.ts`**
```ts
export type * from './contract.js';
export { ClaudeDriver, DriverStartError, DriverStateError, type ClaudeDriverConfig } from './driver.js';
export { UnsupportedImageError, type ReadFileFn } from './images.js';
export { UnknownPermissionError } from './permissions.js';
export { listClaudeSessions, loadClaudeHistory, type ClaudeHistory, type ClaudeSessionSummary } from './sessions.js';
export type { QueryFn, QueryHandle, SessionStoreFns } from './transport.js';
```

- [ ] **Step 4: Add the recorder** (`scripts/record-fixture.ts`)

This is dev-only. It records a real run as FixtureStep JSONL in the OS temp dir. Never commit its output: copy the relevant steps by hand into `test/fixtures/scenarios.ts`, using the builders.
```ts
import { appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

const [cwd, prompt] = process.argv.slice(2);
const executable = process.env.IDX_CLAUDE_PATH;
if (cwd === undefined || prompt === undefined || executable === undefined) {
  console.error('usage: IDX_CLAUDE_PATH=<path to claude> pnpm --filter @idx/adapter-claude record <cwd> "<prompt>"');
  process.exit(2);
}
const out = join(tmpdir(), `idx-fixture-${Date.now()}.jsonl`);
const write = (step: unknown): Promise<void> => appendFile(out, `${JSON.stringify(step)}\n`);

async function* input(): AsyncGenerator<SDKUserMessage> {
  yield { type: 'user', message: { role: 'user', content: prompt ?? '' }, parent_tool_use_id: null };
}

await write({ kind: 'awaitInput' });
const q = query({
  prompt: input(),
  options: {
    cwd, pathToClaudeCodeExecutable: executable,
    systemPrompt: { type: 'preset', preset: 'claude_code' }, settingSources: ['user', 'project', 'local'],
    includePartialMessages: true, enableFileCheckpointing: true, extraArgs: { 'replay-user-messages': null },
    permissionMode: 'default',
    canUseTool: async (toolName, toolInput, options) => {
      const { signal: _signal, ...recorded } = options;
      await write({ kind: 'permission', toolName, input: toolInput, options: recorded });
      return { behavior: 'allow', updatedInput: toolInput };
    },
  },
});
for await (const message of q) await write({ kind: 'emit', message });
await write({ kind: 'end' });
console.log(`recorded ${out}`);
```

- [ ] **Step 5: Add the gated live smoke test** (`test/live.smoke.test.ts`). It is skipped unless `IDX_LIVE=1`, uses the user's real login, and spends tokens.
```ts
import { mkdtemp, realpath } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClaudeDriver } from '../src/driver.js';
import { listClaudeSessions } from '../src/sessions.js';

describe.skipIf(process.env.IDX_LIVE !== '1')('live Claude (IDX_LIVE=1)', () => {
  it('runs a turn, captures the id, lists it, hands off and resumes', async () => {
    const cwd = await realpath(await mkdtemp(join(tmpdir(), 'idx-live-')));
    const driver = new ClaudeDriver({
      sessionId: 'live-1', claudeExecutable: process.env.IDX_CLAUDE_PATH ?? join(homedir(), '.local/bin/claude'),
      baseEnv: process.env, terminalOnlyCommands: [], pauseGraceMs: 5000,
    });
    await driver.start({ cwd, mode: 'ask', profileEnv: {} });
    expect((await driver.supportedModels()).length).toBeGreaterThan(0);
    const settled = new Promise<void>((resolve) => driver.events.on('status', (s) => { if (s.status !== 'working') resolve(); }));
    await driver.send({ text: 'Reply with the single word: pong' });
    await settled;
    expect(driver.status).toBe('done');
    const id = driver.providerSessionId ?? '';
    expect((await listClaudeSessions({ dir: cwd })).map((s) => s.providerSessionId)).toContain(id);
    expect((await driver.pause()).args).toEqual(['--resume', id]);
    await driver.resume({ cwd, mode: 'ask', profileEnv: {}, providerSessionId: id });
    await driver.stop();
  }, 120_000);
});
```

- [ ] **Step 6: Run the full gate**

Run: `pnpm --filter @idx/adapter-claude typecheck && pnpm --filter @idx/adapter-claude test && pnpm --filter @idx/adapter-claude build`
Expected: typecheck clean; all tests PASS (the live suite shows as skipped); `dist/index.js` and `dist/index.d.ts` emitted. Then run the repo gate: `pnpm typecheck && pnpm test && pnpm build`.

Optional manual check: `IDX_LIVE=1 pnpm --filter @idx/adapter-claude exec vitest run test/live.smoke.test.ts`. Expected: PASS. If it fails on the version check, note that the installed CLI is 2.1.295 while the SDK bundles 2.1.296 (see Risks).

- [ ] **Step 7: Commit**
```bash
git add packages/adapter-claude/src/index.ts packages/adapter-claude/scripts packages/adapter-claude/test/index.test.ts packages/adapter-claude/test/live.smoke.test.ts
git commit -m "feat(adapter-claude): public exports, fixture recorder and gated live smoke test"
```

---

## Risks and unverified SDK behaviour (carry into review)

1. **MultiEdit** is absent from the SDK 0.3.296 types and the TS docs; only Edit, Write and NotebookEdit are documented. It is matched defensively and counts only via `structuredPatch`.
2. **Two writers / terminal takeover:** the docs say nothing about concurrent writers to one session or session locking. `pause()` (interrupt, then `close()`) is our own design.
3. **Replay uuid equal to the uuid we sent:** the docs say a uuid set on a streamed message is used "to identify the message". They don't confirm the replay echoes it, so a FIFO fallback is implemented.
4. **`result.duration_ms` per turn in streaming mode:** not confirmed; `worked.durationMs` is measured by the driver instead.
5. **Missing resume id:** it's unconfirmed whether `initializationResult()` rejects for an unknown `resume` id. We pre-check with `getSessionInfo()`, which also returns `undefined` for a session with "no extractable summary". The host should only persist and resume ids that have produced at least one `checkpoint` event.
6. **Result subtype after `interrupt()`:** not documented; the driver ignores the subtype and sets `idle`.
7. **"Always" re-targeting:** changing an `addRules` suggestion's destination to `localSettings` is type-valid, but the docs only show filtering suggestions.
8. **CLI/SDK version mismatch:** the installed CLI is `2.1.295` while the SDK package declares `claudeCodeVersion: 2.1.296`. The `init` event surfaces `claudeCodeVersion` so the host can log mismatches.
9. **Remote Control** for SDK sessions is out of scope (spec §6). Nothing in the SDK docs reviewed addresses it.
10. **Nested-CLI env:** if the host is launched from inside a Claude Code terminal, inherited `CLAUDE*` variables pass through `baseEnv`. This is unverified; check it in the live smoke test.

## Self-Review

- **Spec coverage (§6 and the brief):**
  - streaming `query()`, `pathToClaudeCodeExecutable`, preset, `settingSources`, `includePartialMessages`: Task 4, wired in Task 12
  - Parts text/tool_use/tool_result/thinking: Tasks 6–7
  - worked fold and files_changed: Tasks 8–9, 13
  - `canUseTool` → Permission with allow/deny/always (persisted, in-memory fallback): Tasks 10–11
  - AskUserQuestion: Task 11
  - resume/fork: Task 15
  - `rewindFiles`: Task 17
  - live `setModel`/`setPermissionMode`: Task 16
  - `supportedModels`/`supportedCommands` and terminal-only commands: Task 16
  - profile env (Keychain slot, Bedrock): Task 4
  - images from paths: Task 5
  - status derivation: Tasks 9, 13, 14
  - pause/handoff (one writer): Task 18
  - session id from init: Task 12
  - `listSessions` import/picker: Task 19
  - FakeTransport and fixture shape: Task 3
  - spec §8 "Resume failed · Retry": `DriverStartError` in Tasks 12 and 15
- **Placeholder scan:** none. Every code step has full code. The Task 6 mapper stubs are replaced in Task 7 with exact code.
- **Type consistency:**
  - `MapperEvent` kinds are used identically in mapper, turn and driver.
  - `PermissionBroker.canUseTool`, `answer` and `cancelAll` are named the same everywhere.
  - `QueryHandle` methods are the ones used by the driver and fake.
  - `FixtureStep` matches what the recorder writes.
  - `ClaudeDriverConfig` fields match the harness.
  - The event name is `failure` everywhere, never `error`.

---

**Summary**

1. The plan is above. I couldn't write it to `docs/superpowers/plans/2026-10-11-B-adapter-claude.md` because this session was read-only; it is ready to save as-is.
2. It has 20 test-first tasks. The package exports `ClaudeDriver implements ClaudeSessionDriver`. The contract lives in `packages/adapter-claude/src/contract.ts`: if `SessionDriver` were exported from `@idx/host`, host → adapter → host would be a workspace cycle, so Plan A should re-export it or move the file into `@idx/protocol`.
3. Tests use a typed fixture format replayed by `FakeTransport`: `awaitInput`, `emit`, `permission`, `awaitInterrupt`, `end` and `crash` steps. The recorder writes the same steps as JSONL to the OS temp dir, never the repo.
4. "Always" uses a documented mechanism: echo the `canUseTool` suggestions back as `updatedPermissions`; `localSettings` writes `.claude/settings.local.json`. When there are no suggestions it falls back to an in-memory, session-only allow.
5. Two doc findings shape the design: `Options.env` *replaces* the subprocess environment, and if `permissionMode` is omitted Claude Code may start in `'auto'`. The plan always spreads the inherited env and always passes `'default'` for "ask".
6. Not confirmed in the docs: **MultiEdit** (absent from the SDK 0.3.296 types and docs; only Edit, Write and NotebookEdit exist), and any guidance on **two writers / terminal takeover** of one session.
7. Not confirmed: whether the replayed user-message uuid equals the uuid we send (FIFO fallback added), and whether `result.duration_ms` is per turn in streaming mode (the driver measures time itself).
8. Not confirmed: whether `initializationResult()` rejects for an unknown `resume` id (pre-checked with `getSessionInfo`), what result arrives after `interrupt()`, and whether re-targeting `addRules` suggestions to `localSettings` is supported (type-valid, but the docs only show filtering).
9. Question detection for plain prose ("asks a question and the turn ends") is a heuristic on a trailing `?`. AskUserQuestion questions arrive through `canUseTool`, which the docs do cover.
10. Environment facts: the installed `claude` is 2.1.295 while the SDK bundles 2.1.296. Remote Control for SDK sessions is not covered by the SDK docs I reviewed. The doc page summarizer misreported the `PermissionUpdate` shape; I checked it against the raw docs and the `.d.ts` instead.
