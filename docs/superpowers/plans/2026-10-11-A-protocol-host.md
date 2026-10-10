# IDX A: Protocol + Host Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `@idx/protocol`, the zod 4 contract and a tiny JSON-RPC-over-WebSocket transport, and the core of `@idx/host`: SQLite state, projects and sandboxes, windows, attention, and a driver-agnostic `SessionService` that later adapters plug into.

**Architecture:** `packages/protocol` holds every entity, RPC method and event as zod schemas, plus all constants (`config.ts`). It also has a browser-safe RPC client that works over any `WebSocketLike`, and a Node-only `ws` server published under a separate subpath. `apps/host` is a long-lived Node 22 daemon. It opens `idx.db` with better-sqlite3, starts the RPC server on loopback with an ephemeral port, and writes `{pid, port, token}` to a 0600 lockfile. Requests go to small services. Each live session is owned by a `SessionDriver` instance that the Claude, Gemini and Shell plans implement. Driver events are persisted and broadcast to every connected window.

**Tech Stack:** Node 22, pnpm 12, TypeScript 7.0.2, ESM, zod 4.6.5, ws 8.22.0, better-sqlite3 13.0.3, Vitest 5.0.3, tsx 4.23.15.

**Spec:** `docs/superpowers/specs/2026-10-11-idx-spec.md` (§4 layers 1–2, §5 domain model, §6 attention rules, §8 restore with N=8 eager resume, §11 sandbox salvage, §12–13 gates).

## Global Constraints

- Node 22, pnpm, TypeScript 7, ESM everywhere. Electron 44.7, electron-vite 5, Vite 8, Vitest 5.
- No hardcoded model IDs, prices or API endpoints; read from the SDK/CLI at runtime.
- No secrets in the repo. No generated dumps, screenshots or data in the repo (emberyard rule).
- All config constants through one `packages/protocol/src/config.ts`.
- App id `dev.emberyard.idx`. Name "IDX". Never use T3/Anthropic names or logos in UI.
- Gate before every commit: `pnpm typecheck && pnpm test && pnpm build`.
- Conventional commits. Small commits.
- Yantra (`../desktop`) is a salvage reference only: port behaviour and tests, never file layout.
- Protocol: zod 4 schemas for every entity, RPC method and event; tiny JSON-RPC client/server over `ws`; no tRPC.
- Host owns all state; windows never own a PTY or a session. On host start the N most recent Claude sessions resume eagerly (N=8); a session that cannot resume shows an error state ("Resume failed · Retry"), never a silent fallback.
- Exact dependency pins: `zod 4.6.5`, `ws 8.22.0`, `@types/ws 8.18.2`, `better-sqlite3 13.0.3`, `@types/better-sqlite3 9.6.0`, `@types/node 22.20.5`, `tsx 4.23.15`, `typescript 7.0.2`, `vitest 5.0.3`.

## Design decisions (read once)

1. **Transport is TCP loopback, not a unix socket.** The renderer's browser `WebSocket` cannot dial a unix socket. The host binds `127.0.0.1:0`. The real port plus a 256-bit token go into `~/Library/Application Support/IDX/host.json` (mode 0600). Clients connect to `ws://127.0.0.1:<port>/?token=<token>`, and connections without the token get a 401. The token stops random web pages from reaching a localhost WebSocket.
2. **Browser safety.** `@idx/protocol`, `/schemas`, `/rpc` and `/config` import nothing from `node:*` or `ws`. Only `@idx/protocol/rpc/server` does. A test enforces this (Task 7).
3. **Monorepo resolution.** Each package's `exports` has a custom `@idx/source` condition that points at `src/*.ts`. `tsconfig.json` (typecheck) and `vitest.config.ts` turn that condition on, so tests and typechecks never need a prior build. `tsconfig.build.json` and runtime `node` resolve `dist/`.
4. **Additions to spec §5** (flagged for the spec owner):
   - RPC `session.messages`: the renderer needs history and pending permissions.
   - RPC `window.unregister`: a closed window must leave the restore set.
   - Event `terminal.exit`.
   - `Session.lastError`: holds the "Resume failed" reason.
   - `Permission.ts`.
   - `SessionEvent` variant `{type:'session'}`: carries title, model and mode changes.
   - Entity `HostLock`: the lockfile shape.
5. **Streaming.** Drivers emit `message` events with a stable id and repeat them as the message grows. Events with `partial: true` are broadcast only. Final messages are upserted into SQLite.

## Public API produced by this plan (other plans consume these exact names)

`@idx/protocol` (and the subpaths `@idx/protocol/schemas`, `/rpc`, `/config`; the root also re-exports the namespaces `schemas`, `rpc`, `config`):
- schemas: `Id, Timestamp, Project, ProjectKind, Profile, Provider, Session, SessionKind, SessionStatus, PermissionMode, Part, Message, Role, Permission, PermissionDecision, Bounds, PanelLayout, Window, Attention, AttentionKind, UserInput, FileEntry, HostLock, methods, MethodSpec, MethodName, MethodParams<M>, MethodParamsParsed<M>, MethodResult<M>, Ok, events, EventName, EventPayload<E>, SessionEvent`
- rpc: `createRpcClient(socket: WebSocketLike, options?: { timeoutMs?: number }): RpcClient`, `RpcClient { ready; call(method, params, opts?); on(event, handler): () => void; onClose(h): () => void; close() }`, `WebSocketLike`, `RpcError`, `RpcErrorCode`, `decodeFrame`, `encodeRequest`, `encodeResult`, `encodeError`, `encodeNotification`, `toRpcError`, `JSONRPC`
- `@idx/protocol/rpc/server` (Node only): `startRpcServer(opts: RpcServerOptions): Promise<RpcServer>`, `RpcServer { port; handle(method, handler); broadcast(event, payload); clientCount(); close() }`, `RpcHandler<M>`, `RpcClientInfo`
- config: `APP_ID, APP_NAME, PROTOCOL_VERSION, HOST_BIND_ADDRESS, HOST_PORT, RENDERER_DEV_PORT, EAGER_RESUME_COUNT (=8), RPC_TIMEOUT_MS, MESSAGE_PAGE_SIZE, SANDBOX_SLUG_MAX, DEFAULT_PROFILE_ID, DEFAULT_SESSION_TITLE, ENV_DATA_DIR, ENV_FAKE_DRIVER, IdxPaths, idxPaths(home), idxPathsFromRoot(root), hostUrl(port, token)`

`@idx/host`:
- `startHost(options?: StartHostOptions): Promise<RunningHost>`, `StartHostOptions`, `RunningHost`, `HostContext`
- `SessionDriver`, `DriverEvent`, `DriverMessage`, `DriverStartOptions`, `ResumeFrom`, `DriverFactory`, `DriverRegistry`
- `SessionService`, `ProjectService`, `WindowService`, `AttentionService`, `attentionKindFor`, `ProfileService`, `HostDeps`, `Broadcast`, `Log`, `HostAlreadyRunningError`, `readLock`

`@idx/host/testing`: `FakeDriver`, `Emitter`

## File Structure

```
packages/protocol/
  package.json  tsconfig.json  tsconfig.build.json  vitest.config.ts
  src/config.ts                  constants + path helpers (browser-safe)
  src/schemas/entities.ts        §5 entities
  src/schemas/methods.ts         RPC method contract
  src/schemas/events.ts          event contract
  src/schemas/index.ts
  src/rpc/wire.ts                JSON-RPC 2.0 frames + RpcError
  src/rpc/client.ts              browser-safe client over WebSocketLike
  src/rpc/server.ts              Node-only ws server
  src/rpc/index.ts               client + wire (no server)
  src/index.ts
  test/config.test.ts  test/entities.test.ts  test/contract.test.ts  test/wire.test.ts
  test/rpc-server.test.ts  test/rpc-client.test.ts  test/surface.test.ts
apps/host/
  package.json  tsconfig.json  tsconfig.build.json  vitest.config.ts
  src/db/migrations.ts  src/db/database.ts
  src/context.ts  src/errors.ts  src/util/ids.ts  src/util/emitter.ts
  src/profiles/profile-service.ts
  src/projects/sandbox.ts  src/projects/project-service.ts
  src/windows/window-service.ts
  src/attention/attention-service.ts
  src/sessions/driver.ts  src/sessions/fake-driver.ts  src/sessions/session-store.ts  src/sessions/session-service.ts
  src/lockfile.ts  src/router.ts  src/start-host.ts  src/main.ts  src/index.ts  src/testing.ts
  test/helpers.ts  test/session-env.ts  + one *.test.ts per unit
```

---

### Task 1: Protocol package scaffold + `config.ts`

**Files:**
- Create: `packages/protocol/package.json`, `packages/protocol/tsconfig.json`, `packages/protocol/tsconfig.build.json`, `packages/protocol/vitest.config.ts`, `packages/protocol/src/config.ts`, `packages/protocol/src/index.ts`
- Test: `packages/protocol/test/config.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: everything listed under "config" in the Public API; `IdxPaths = { root, db, lockfile, sandboxes, logs }`.

- [ ] **Step 1: Create the package files**

`packages/protocol/package.json`:
```json
{
  "name": "@idx/protocol",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": { "@idx/source": "./src/index.ts", "types": "./dist/index.d.ts", "default": "./dist/index.js" },
    "./schemas": { "@idx/source": "./src/schemas/index.ts", "types": "./dist/schemas/index.d.ts", "default": "./dist/schemas/index.js" },
    "./rpc": { "@idx/source": "./src/rpc/index.ts", "types": "./dist/rpc/index.d.ts", "default": "./dist/rpc/index.js" },
    "./rpc/server": { "@idx/source": "./src/rpc/server.ts", "types": "./dist/rpc/server.d.ts", "default": "./dist/rpc/server.js" },
    "./config": { "@idx/source": "./src/config.ts", "types": "./dist/config.d.ts", "default": "./dist/config.js" }
  },
  "scripts": {
    "build": "tsc -p tsconfig.build.json",
    "typecheck": "tsc -p tsconfig.json",
    "test": "vitest run"
  },
  "dependencies": { "ws": "8.22.0", "zod": "4.6.5" },
  "devDependencies": {
    "@types/node": "22.20.5",
    "@types/ws": "8.18.2",
    "typescript": "7.0.2",
    "vitest": "5.0.3"
  }
}
```

`packages/protocol/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "noEmit": true, "types": ["node"], "customConditions": ["@idx/source"] },
  "include": ["src", "test", "vitest.config.ts"]
}
```

`packages/protocol/tsconfig.build.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "src", "outDir": "dist", "types": ["node"] },
  "include": ["src"]
}
```

`packages/protocol/vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config';

const conditions = ['@idx/source', 'node', 'import', 'module', 'default'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: { environment: 'node', include: ['test/**/*.test.ts'] },
});
```

`packages/protocol/src/index.ts` (expanded in Task 7):
```ts
export * from './config.js';
```

- [ ] **Step 2: Write the failing test**

`packages/protocol/test/config.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import {
  APP_ID, APP_NAME, EAGER_RESUME_COUNT, HOST_BIND_ADDRESS, HOST_PORT,
  idxPaths, idxPathsFromRoot, hostUrl,
} from '../src/config.js';

describe('config', () => {
  it('roots all host state under ~/Library/Application Support/IDX', () => {
    const root = '/Users/me/Library/Application Support/IDX';
    expect(idxPaths('/Users/me')).toEqual({
      root,
      db: `${root}/idx.db`,
      lockfile: `${root}/host.json`,
      sandboxes: `${root}/sandboxes`,
      logs: `${root}/logs`,
    });
  });

  it('accepts an explicit root and strips trailing slashes', () => {
    expect(idxPathsFromRoot('/tmp/x/').sandboxes).toBe('/tmp/x/sandboxes');
  });

  it('pins identity, loopback binding, ephemeral port and N=8 eager resume', () => {
    expect(APP_ID).toBe('dev.emberyard.idx');
    expect(APP_NAME).toBe('IDX');
    expect(HOST_BIND_ADDRESS).toBe('127.0.0.1');
    expect(HOST_PORT).toBe(0);
    expect(EAGER_RESUME_COUNT).toBe(8);
  });

  it('builds an authenticated ws url', () => {
    expect(hostUrl(4100, 'a b')).toBe('ws://127.0.0.1:4100/?token=a%20b');
  });
});
```

- [ ] **Step 3: Install and run the test to verify it fails**

Run: `pnpm install && pnpm --filter @idx/protocol exec vitest run test/config.test.ts`
Expected: FAIL, "Failed to load url ../src/config.js" (file missing).

- [ ] **Step 4: Write `config.ts`**

`packages/protocol/src/config.ts`:
```ts
/**
 * Every IDX constant lives here (CLAUDE.md rule).
 * Browser-safe: must not import node built-ins (enforced by test/surface.test.ts).
 */
export const APP_ID = 'dev.emberyard.idx';
export const APP_NAME = 'IDX';
export const PROTOCOL_VERSION = 1;

export const HOST_BIND_ADDRESS = '127.0.0.1';
/** 0 = the OS picks a free port; the real port is published in the lockfile. */
export const HOST_PORT = 0;
export const RENDERER_DEV_PORT = 5733;

/** Spec §8: the N most recent Claude sessions resume eagerly on host start. */
export const EAGER_RESUME_COUNT = 8;
export const RPC_TIMEOUT_MS = 30_000;
export const MESSAGE_PAGE_SIZE = 200;
export const SANDBOX_SLUG_MAX = 60;
export const DEFAULT_PROFILE_ID = 'personal';
export const DEFAULT_SESSION_TITLE = 'New session';

export const ENV_DATA_DIR = 'IDX_DATA_DIR';
export const ENV_FAKE_DRIVER = 'IDX_FAKE_DRIVER';

export interface IdxPaths {
  readonly root: string;
  readonly db: string;
  readonly lockfile: string;
  readonly sandboxes: string;
  readonly logs: string;
}

const joinPath = (...parts: string[]): string => parts.join('/').replace(/\/{2,}/g, '/');

export function idxPathsFromRoot(root: string): IdxPaths {
  const r = root.length > 1 ? root.replace(/\/+$/, '') : root;
  return {
    root: r,
    db: joinPath(r, 'idx.db'),
    lockfile: joinPath(r, 'host.json'),
    sandboxes: joinPath(r, 'sandboxes'),
    logs: joinPath(r, 'logs'),
  };
}

export function idxPaths(home: string): IdxPaths {
  return idxPathsFromRoot(joinPath(home, 'Library', 'Application Support', APP_NAME));
}

export function hostUrl(port: number, token: string): string {
  return `ws://${HOST_BIND_ADDRESS}:${port}/?token=${encodeURIComponent(token)}`;
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `pnpm --filter @idx/protocol exec vitest run test/config.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 6: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add packages/protocol pnpm-lock.yaml
git commit -m "feat(protocol): scaffold package and central config"
```

---

### Task 2: Entity schemas (spec §5)

**Files:**
- Create: `packages/protocol/src/schemas/entities.ts`
- Test: `packages/protocol/test/entities.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: the zod schemas and same-named inferred types `Id, Timestamp (epoch ms int), ProjectKind, Project, Provider, Profile, SessionKind, SessionStatus, PermissionMode, Session, Part (+TextPart…FilesChangedPart, FileChange), Role, Message, PermissionDecision, Permission, Bounds, RightPanel, PanelLayout, Window, AttentionKind, Attention, UserInput, FileEntry, HostLock`.

- [ ] **Step 1: Write the failing test**

`packages/protocol/test/entities.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { HostLock, Message, PanelLayout, Part, Permission, Project, Session, UserInput, Window } from '../src/schemas/entities.js';

const session = {
  id: 's1', projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'New session',
  status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false,
};

describe('entities', () => {
  it('parses a project', () => {
    const p = { id: 'p1', name: 'demo', path: '/x', kind: 'sandbox', createdAt: 1, lastOpenedAt: 2, pinned: false, archived: false };
    expect(Project.parse(p)).toEqual(p);
    expect(Project.safeParse({ ...p, kind: 'folder' }).success).toBe(false);
  });

  it('parses a session with optional provider fields', () => {
    expect(Session.parse(session)).toEqual(session);
    const full = { ...session, providerSessionId: 'abc', model: 'default', permissionMode: 'plan', lastError: 'x' };
    expect(Session.parse(full)).toEqual(full);
    expect(Session.safeParse({ ...session, status: 'busy' }).success).toBe(false);
  });

  it('discriminates every Part variant', () => {
    const parts = [
      { type: 'text', text: 'hi' },
      { type: 'image', path: '/tmp/a.png' },
      { type: 'tool_use', id: 't1', name: 'Bash', input: { cmd: 'ls' } },
      { type: 'tool_result', id: 't1', output: 'ok', isError: false },
      { type: 'thinking', text: 'hmm' },
      { type: 'worked', durationMs: 192000, toolCount: 7 },
      { type: 'files_changed', files: [{ path: 'a.ts', add: 3, del: 1 }] },
    ];
    for (const part of parts) expect(Part.parse(part)).toEqual(part);
    expect(Part.safeParse({ type: 'video', path: 'x' }).success).toBe(false);
    expect(Message.parse({ id: 'm1', sessionId: 's1', role: 'assistant', parts, ts: 5 }).parts).toHaveLength(7);
  });

  it('parses a permission with an optional resolution', () => {
    const p = { id: 'perm1', sessionId: 's1', tool: 'Bash', input: { cmd: 'rm' }, ts: 3 };
    expect(Permission.parse(p)).toEqual(p);
    expect(Permission.parse({ ...p, resolvedAs: 'always' }).resolvedAs).toBe('always');
  });

  it('keeps unknown layout keys so the renderer can extend PanelLayout', () => {
    expect(PanelLayout.parse({ rightPanel: 'files', custom: 1 })).toEqual({ rightPanel: 'files', custom: 1 });
    const w = { id: 'w1', bounds: { x: -1200, y: 0, width: 1400, height: 900 }, projectIds: ['p1'], activeProjectId: 'p1', layout: {} };
    expect(Window.parse(w)).toEqual(w);
  });

  it('validates user input and the host lockfile shape', () => {
    expect(UserInput.parse({ text: 'go', images: ['/a.png'], delivery: 'queue' }).delivery).toBe('queue');
    expect(HostLock.safeParse({ pid: 1, port: 4000, token: 'short', version: '0.1.0', protocol: 1, startedAt: 1 }).success).toBe(false);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/protocol exec vitest run test/entities.test.ts`
Expected: FAIL, module `../src/schemas/entities.js` not found.

- [ ] **Step 3: Write `entities.ts`**

`packages/protocol/src/schemas/entities.ts`:
```ts
import { z } from 'zod';

export const Id = z.string().min(1);
/** Epoch milliseconds. */
export const Timestamp = z.number().int().nonnegative();

export const ProjectKind = z.enum(['repo', 'sandbox']);
export type ProjectKind = z.infer<typeof ProjectKind>;
export const Project = z.object({
  id: Id,
  name: z.string().min(1),
  path: z.string().min(1),
  kind: ProjectKind,
  createdAt: Timestamp,
  lastOpenedAt: Timestamp,
  pinned: z.boolean(),
  archived: z.boolean(),
});
export type Project = z.infer<typeof Project>;

export const Provider = z.enum(['claude', 'gemini']);
export type Provider = z.infer<typeof Provider>;
export const Profile = z.object({
  id: Id,
  label: z.string().min(1),
  provider: Provider,
  env: z.record(z.string(), z.string()),
});
export type Profile = z.infer<typeof Profile>;

export const SessionKind = z.enum(['claude', 'gemini', 'shell']);
export type SessionKind = z.infer<typeof SessionKind>;
export const SessionStatus = z.enum(['idle', 'working', 'needs_you', 'done', 'error']);
export type SessionStatus = z.infer<typeof SessionStatus>;
export const PermissionMode = z.enum(['ask', 'plan', 'auto']);
export type PermissionMode = z.infer<typeof PermissionMode>;
export const Session = z.object({
  id: Id,
  projectId: Id,
  profileId: Id,
  kind: SessionKind,
  title: z.string(),
  status: SessionStatus,
  providerSessionId: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  permissionMode: PermissionMode.optional(),
  /** IDX extension: reason shown with "Resume failed · Retry". */
  lastError: z.string().optional(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  lastEventAt: Timestamp,
  pinned: z.boolean(),
  archived: z.boolean(),
});
export type Session = z.infer<typeof Session>;

export const TextPart = z.object({ type: z.literal('text'), text: z.string() });
export const ImagePart = z.object({ type: z.literal('image'), path: z.string().min(1) });
export const ToolUsePart = z.object({ type: z.literal('tool_use'), id: Id, name: z.string().min(1), input: z.unknown() });
export const ToolResultPart = z.object({ type: z.literal('tool_result'), id: Id, output: z.unknown(), isError: z.boolean() });
export const ThinkingPart = z.object({ type: z.literal('thinking'), text: z.string() });
export const WorkedPart = z.object({
  type: z.literal('worked'),
  durationMs: z.number().int().nonnegative(),
  toolCount: z.number().int().nonnegative(),
});
export const FileChange = z.object({
  path: z.string().min(1),
  add: z.number().int().nonnegative(),
  del: z.number().int().nonnegative(),
});
export const FilesChangedPart = z.object({ type: z.literal('files_changed'), files: z.array(FileChange) });
export const Part = z.discriminatedUnion('type', [
  TextPart, ImagePart, ToolUsePart, ToolResultPart, ThinkingPart, WorkedPart, FilesChangedPart,
]);
export type Part = z.infer<typeof Part>;

export const Role = z.enum(['user', 'assistant', 'tool', 'system']);
export type Role = z.infer<typeof Role>;
export const Message = z.object({ id: Id, sessionId: Id, role: Role, parts: z.array(Part), ts: Timestamp });
export type Message = z.infer<typeof Message>;

export const PermissionDecision = z.enum(['allow', 'deny', 'always']);
export type PermissionDecision = z.infer<typeof PermissionDecision>;
export const Permission = z.object({
  id: Id,
  sessionId: Id,
  tool: z.string().min(1),
  input: z.unknown(),
  suggestions: z.array(z.unknown()).optional(),
  resolvedAs: PermissionDecision.optional(),
  ts: Timestamp,
});
export type Permission = z.infer<typeof Permission>;

export const Bounds = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type Bounds = z.infer<typeof Bounds>;
export const RightPanel = z.enum(['files', 'browser', 'diff', 'terminal']);
export type RightPanel = z.infer<typeof RightPanel>;
/** Loose: the renderer may add keys without a protocol change. */
export const PanelLayout = z.looseObject({
  sidebarCollapsed: z.boolean().optional(),
  sidebarWidth: z.number().positive().optional(),
  rightPanel: RightPanel.nullable().optional(),
  rightPanelWidth: z.number().positive().optional(),
  activeSessionByProject: z.record(z.string(), z.string()).optional(),
});
export type PanelLayout = z.infer<typeof PanelLayout>;
export const Window = z.object({
  id: Id,
  bounds: Bounds,
  projectIds: z.array(Id),
  activeProjectId: Id.nullable(),
  layout: PanelLayout,
});
export type Window = z.infer<typeof Window>;

export const AttentionKind = z.enum(['permission', 'question', 'done', 'error']);
export type AttentionKind = z.infer<typeof AttentionKind>;
export const Attention = z.object({ sessionId: Id, projectId: Id, kind: AttentionKind, since: Timestamp });
export type Attention = z.infer<typeof Attention>;

export const UserInput = z.object({
  text: z.string(),
  images: z.array(z.string().min(1)).optional(),
  delivery: z.enum(['queue', 'redirect']).optional(),
});
export type UserInput = z.infer<typeof UserInput>;

export const FileEntry = z.object({
  name: z.string(),
  path: z.string(),
  kind: z.enum(['file', 'dir']),
  size: z.number().int().nonnegative().optional(),
});
export type FileEntry = z.infer<typeof FileEntry>;

/** Contents of <root>/host.json, read by the desktop app to find the host. */
export const HostLock = z.object({
  pid: z.number().int().positive(),
  port: z.number().int().positive(),
  token: z.string().min(16),
  version: z.string(),
  protocol: z.number().int(),
  startedAt: Timestamp,
});
export type HostLock = z.infer<typeof HostLock>;
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @idx/protocol exec vitest run test/entities.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add packages/protocol
git commit -m "feat(protocol): zod schemas for spec §5 entities"
```

---

### Task 3: RPC method + event contract

**Files:**
- Create: `packages/protocol/src/schemas/methods.ts`, `packages/protocol/src/schemas/events.ts`, `packages/protocol/src/schemas/index.ts`
- Test: `packages/protocol/test/contract.test.ts`

**Interfaces:**
- Consumes: Task 2 entities.
- Produces: `methods` (a const map from method name to `{ params, result }`), `MethodSpec`, `MethodName`, `MethodParams<M>` (zod input, used by callers), `MethodParamsParsed<M>` (zod output, used by handlers), `MethodResult<M>`, `Ok`; `events`, `EventName`, `EventPayload<E>`, `SessionEvent`.

- [ ] **Step 1: Write the failing test**

`packages/protocol/test/contract.test.ts`:
```ts
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { Project } from '../src/schemas/entities.js';
import { methods, type MethodParams, type MethodResult } from '../src/schemas/methods.js';
import { SessionEvent, events } from '../src/schemas/events.js';

const SPEC_METHODS = [
  'project.list', 'project.create', 'project.createSandbox', 'project.promote', 'project.archive', 'project.open',
  'session.list', 'session.create', 'session.resume', 'session.fork', 'session.send', 'session.interrupt',
  'session.answerPermission', 'session.setModel', 'session.setMode', 'session.rename', 'session.archive',
  'terminal.open', 'terminal.write', 'terminal.resize', 'terminal.close',
  'files.tree', 'files.read', 'files.watch', 'attention.list', 'attention.dismiss',
  'window.register', 'window.saveLayout', 'window.list', 'profile.list', 'host.ping', 'host.version',
];
const ADDED_METHODS = ['session.messages', 'window.unregister'];
const SPEC_EVENTS = ['session.event', 'terminal.data', 'attention.changed', 'project.changed', 'files.changed'];

describe('rpc contract', () => {
  it('covers every RPC method in spec §5 plus documented additions', () => {
    for (const m of [...SPEC_METHODS, ...ADDED_METHODS]) expect(methods).toHaveProperty([m]);
    expect(Object.keys(methods).sort()).toEqual([...SPEC_METHODS, ...ADDED_METHODS].sort());
  });

  it('covers every event in spec §5', () => {
    for (const e of SPEC_EVENTS) expect(events).toHaveProperty([e]);
  });

  it('applies defaults when registering a window', () => {
    const parsed = methods['window.register'].params.parse({ bounds: { x: 0, y: 0, width: 800, height: 600 } });
    expect(parsed).toEqual({ bounds: { x: 0, y: 0, width: 800, height: 600 }, projectIds: [], activeProjectId: null, layout: {} });
  });

  it('rejects malformed params', () => {
    expect(methods['session.send'].params.safeParse({ id: 's1' }).success).toBe(false);
    expect(methods['session.answerPermission'].params.safeParse({ id: 's', permissionId: 'p', decision: 'maybe' }).success).toBe(false);
  });

  it('types params and results from the schemas', () => {
    expectTypeOf<MethodResult<'project.list'>>().toEqualTypeOf<Project[]>();
    expectTypeOf<MethodParams<'session.send'>>().toHaveProperty('input');
  });

  it('discriminates session events', () => {
    expect(SessionEvent.parse({ type: 'status', status: 'error', error: 'boom' })).toEqual({ type: 'status', status: 'error', error: 'boom' });
    expect(SessionEvent.safeParse({ type: 'nope' }).success).toBe(false);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/protocol exec vitest run test/contract.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Write `methods.ts`**

`packages/protocol/src/schemas/methods.ts`:
```ts
import { z } from 'zod';
import {
  Attention, Bounds, FileEntry, Id, Message, PanelLayout, Permission, PermissionDecision, PermissionMode,
  Profile, Project, Session, SessionKind, Timestamp, UserInput, Window,
} from './entities.js';

export interface MethodSpec {
  readonly params: z.ZodType;
  readonly result: z.ZodType;
}

const Empty = z.object({});
const ById = z.object({ id: Id });
export const Ok = z.object({ ok: z.literal(true) });
const Cols = z.number().int().positive();
const Rows = z.number().int().positive();

export const methods = {
  'host.ping': { params: Empty, result: z.object({ pong: z.literal(true), ts: Timestamp }) },
  'host.version': { params: Empty, result: z.object({ version: z.string(), protocol: z.number().int() }) },
  'profile.list': { params: Empty, result: z.array(Profile) },

  'project.list': { params: z.object({ includeArchived: z.boolean().optional() }), result: z.array(Project) },
  'project.create': { params: z.object({ path: z.string().min(1), name: z.string().min(1).optional() }), result: Project },
  'project.createSandbox': { params: z.object({ name: z.string().optional() }), result: Project },
  'project.promote': { params: z.object({ id: Id, destDir: z.string().min(1) }), result: Project },
  'project.archive': { params: ById, result: Project },
  'project.open': { params: ById, result: Project },

  'session.list': {
    params: z.object({ projectId: Id.optional(), includeArchived: z.boolean().optional() }),
    result: z.array(Session),
  },
  'session.create': {
    params: z.object({
      projectId: Id,
      kind: SessionKind,
      profileId: Id.optional(),
      title: z.string().optional(),
      model: z.string().min(1).optional(),
      permissionMode: PermissionMode.optional(),
    }),
    result: Session,
  },
  'session.resume': { params: ById, result: Session },
  'session.fork': { params: ById, result: Session },
  'session.send': { params: z.object({ id: Id, input: UserInput }), result: z.object({ messageId: Id }) },
  'session.interrupt': { params: ById, result: Ok },
  'session.answerPermission': {
    params: z.object({ id: Id, permissionId: Id, decision: PermissionDecision }),
    result: Permission,
  },
  'session.setModel': { params: z.object({ id: Id, model: z.string().min(1) }), result: Session },
  'session.setMode': { params: z.object({ id: Id, mode: PermissionMode }), result: Session },
  'session.rename': { params: z.object({ id: Id, title: z.string().min(1) }), result: Session },
  'session.archive': { params: ById, result: Session },
  /** IDX addition: history page (ascending) + unresolved permissions. */
  'session.messages': {
    params: z.object({ id: Id, beforeTs: Timestamp.optional(), limit: z.number().int().positive().max(1000).optional() }),
    result: z.object({ messages: z.array(Message), pendingPermissions: z.array(Permission) }),
  },

  'terminal.open': {
    params: z.object({
      projectId: Id,
      sessionId: Id.optional(),
      command: z.string().min(1).optional(),
      args: z.array(z.string()).optional(),
      cols: Cols,
      rows: Rows,
    }),
    result: z.object({ terminalId: Id }),
  },
  'terminal.write': { params: z.object({ terminalId: Id, data: z.string() }), result: Ok },
  'terminal.resize': { params: z.object({ terminalId: Id, cols: Cols, rows: Rows }), result: Ok },
  'terminal.close': { params: z.object({ terminalId: Id }), result: Ok },

  'files.tree': { params: z.object({ projectId: Id, dir: z.string().optional() }), result: z.array(FileEntry) },
  'files.read': {
    params: z.object({ projectId: Id, path: z.string().min(1) }),
    result: z.object({
      path: z.string(),
      encoding: z.enum(['utf8', 'base64']),
      content: z.string(),
      size: z.number().int().nonnegative(),
    }),
  },
  'files.watch': { params: z.object({ projectId: Id, watch: z.boolean() }), result: Ok },

  'attention.list': { params: Empty, result: z.array(Attention) },
  'attention.dismiss': { params: z.object({ sessionId: Id }), result: Ok },

  'window.register': {
    params: z.object({
      id: Id.optional(),
      bounds: Bounds,
      projectIds: z.array(Id).default([]),
      activeProjectId: Id.nullable().default(null),
      layout: PanelLayout.default({}),
    }),
    result: Window,
  },
  'window.saveLayout': {
    params: z.object({
      id: Id,
      bounds: Bounds.optional(),
      projectIds: z.array(Id).optional(),
      activeProjectId: Id.nullable().optional(),
      layout: PanelLayout.optional(),
    }),
    result: Window,
  },
  /** IDX addition: a closed window leaves the restore set. */
  'window.unregister': { params: ById, result: Ok },
  'window.list': { params: Empty, result: z.array(Window) },
} as const satisfies Record<string, MethodSpec>;

export type MethodName = keyof typeof methods;
/** What callers send (defaults optional). */
export type MethodParams<M extends MethodName> = z.input<(typeof methods)[M]['params']>;
/** What handlers receive (defaults applied). */
export type MethodParamsParsed<M extends MethodName> = z.output<(typeof methods)[M]['params']>;
export type MethodResult<M extends MethodName> = z.output<(typeof methods)[M]['result']>;
```

- [ ] **Step 4: Write `events.ts` and `schemas/index.ts`**

`packages/protocol/src/schemas/events.ts`:
```ts
import { z } from 'zod';
import { Attention, Id, Message, Permission, Project, Session, SessionStatus } from './entities.js';

/** Payload of `session.event`. `message` is an upsert keyed by message id (streaming re-sends). */
export const SessionEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('message'), message: Message }),
  z.object({ type: z.literal('permission'), permission: Permission }),
  z.object({ type: z.literal('status'), status: SessionStatus, error: z.string().optional() }),
  z.object({ type: z.literal('session'), session: Session }),
]);
export type SessionEvent = z.infer<typeof SessionEvent>;

export const events = {
  'session.event': z.object({ sessionId: Id, event: SessionEvent }),
  'terminal.data': z.object({ terminalId: Id, data: z.string() }),
  'terminal.exit': z.object({ terminalId: Id, exitCode: z.number().int().nullable() }),
  'attention.changed': z.object({ items: z.array(Attention) }),
  'project.changed': z.object({ project: Project }),
  'files.changed': z.object({ projectId: Id, paths: z.array(z.string()) }),
} as const satisfies Record<string, z.ZodType>;

export type EventName = keyof typeof events;
export type EventPayload<E extends EventName> = z.output<(typeof events)[E]>;
```

`packages/protocol/src/schemas/index.ts`:
```ts
export * from './entities.js';
export * from './methods.js';
export * from './events.js';
```

- [ ] **Step 5: Run the tests and typecheck**

Run: `pnpm --filter @idx/protocol exec vitest run test/contract.test.ts && pnpm --filter @idx/protocol typecheck`
Expected: PASS (6 tests); typecheck clean. `expectTypeOf` is only verified by tsc.

- [ ] **Step 6: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add packages/protocol
git commit -m "feat(protocol): typed RPC method and event contract"
```

---

### Task 4: JSON-RPC wire frames + `RpcError`

**Files:**
- Create: `packages/protocol/src/rpc/wire.ts`
- Test: `packages/protocol/test/wire.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `JSONRPC = '2.0'`; `RpcErrorCode = { ParseError:-32700, InvalidRequest:-32600, MethodNotFound:-32601, InvalidParams:-32602, InternalError:-32603, NotFound:-32004, Conflict:-32005, Timeout:-32010, Closed:-32011 }`; `class RpcError extends Error { code: number; data: unknown }`; `decodeFrame(raw: string): DecodedFrame | null`, where `DecodedFrame` is `{kind:'request'|'notification'|'result'|'error', frame}`; `encodeRequest(id, method, params)`, `encodeResult(id, result)`, `encodeError(id | null, RpcError)`, `encodeNotification(method, params)` (all return `string`); `toRpcError(unknown): RpcError`.

- [ ] **Step 1: Write the failing test**

`packages/protocol/test/wire.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import {
  RpcError, RpcErrorCode, decodeFrame, encodeError, encodeNotification, encodeRequest, encodeResult, toRpcError,
} from '../src/rpc/wire.js';

describe('wire', () => {
  it('round-trips requests, results, errors and notifications', () => {
    expect(decodeFrame(encodeRequest(1, 'host.ping', {}))).toEqual({
      kind: 'request', frame: { jsonrpc: '2.0', id: 1, method: 'host.ping', params: {} },
    });
    expect(decodeFrame(encodeResult(1, { pong: true }))).toEqual({
      kind: 'result', frame: { jsonrpc: '2.0', id: 1, result: { pong: true } },
    });
    expect(decodeFrame(encodeError(2, new RpcError(RpcErrorCode.NotFound, 'nope', { x: 1 })))).toEqual({
      kind: 'error', frame: { jsonrpc: '2.0', id: 2, error: { code: -32004, message: 'nope', data: { x: 1 } } },
    });
    expect(decodeFrame(encodeNotification('project.changed', { a: 1 }))).toEqual({
      kind: 'notification', frame: { jsonrpc: '2.0', method: 'project.changed', params: { a: 1 } },
    });
  });

  it('rejects garbage', () => {
    expect(decodeFrame('not json')).toBeNull();
    expect(decodeFrame('42')).toBeNull();
    expect(decodeFrame(JSON.stringify({ jsonrpc: '1.0', id: 1, method: 'x' }))).toBeNull();
    expect(decodeFrame(JSON.stringify({ jsonrpc: '2.0', id: 1 }))).toBeNull();
  });

  it('wraps unknown errors as InternalError and keeps RpcErrors', () => {
    const plain = toRpcError(new Error('boom'));
    expect(plain.code).toBe(RpcErrorCode.InternalError);
    expect(plain.message).toBe('boom');
    const rpc = new RpcError(RpcErrorCode.Conflict, 'c');
    expect(toRpcError(rpc)).toBe(rpc);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/protocol exec vitest run test/wire.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Write `wire.ts`**

`packages/protocol/src/rpc/wire.ts`:
```ts
import { z } from 'zod';

export const JSONRPC = '2.0' as const;

export const RpcErrorCode = {
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
  NotFound: -32004,
  Conflict: -32005,
  Timeout: -32010,
  Closed: -32011,
} as const;

export class RpcError extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
    this.data = data;
  }
}

const RequestFrame = z.object({ jsonrpc: z.literal(JSONRPC), id: z.number().int(), method: z.string().min(1), params: z.unknown() });
const NotificationFrame = z.object({ jsonrpc: z.literal(JSONRPC), method: z.string().min(1), params: z.unknown() });
const ErrorFrame = z.object({
  jsonrpc: z.literal(JSONRPC),
  id: z.number().int().nullable(),
  error: z.object({ code: z.number().int(), message: z.string(), data: z.unknown().optional() }),
});
const ResultFrame = z.object({ jsonrpc: z.literal(JSONRPC), id: z.number().int(), result: z.unknown() });

export type RequestFrame = z.infer<typeof RequestFrame>;
export type NotificationFrame = z.infer<typeof NotificationFrame>;
export type ErrorFrame = z.infer<typeof ErrorFrame>;
export type ResultFrame = z.infer<typeof ResultFrame>;

export type DecodedFrame =
  | { kind: 'request'; frame: RequestFrame }
  | { kind: 'notification'; frame: NotificationFrame }
  | { kind: 'result'; frame: ResultFrame }
  | { kind: 'error'; frame: ErrorFrame };

export function decodeFrame(raw: string): DecodedFrame | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  if ('method' in value) {
    if ('id' in value) {
      const r = RequestFrame.safeParse(value);
      return r.success ? { kind: 'request', frame: r.data } : null;
    }
    const n = NotificationFrame.safeParse(value);
    return n.success ? { kind: 'notification', frame: n.data } : null;
  }
  if ('error' in value) {
    const e = ErrorFrame.safeParse(value);
    return e.success ? { kind: 'error', frame: e.data } : null;
  }
  if ('result' in value) {
    const s = ResultFrame.safeParse(value);
    return s.success ? { kind: 'result', frame: s.data } : null;
  }
  return null;
}

export const encodeRequest = (id: number, method: string, params: unknown): string =>
  JSON.stringify({ jsonrpc: JSONRPC, id, method, params });

export const encodeResult = (id: number, result: unknown): string => JSON.stringify({ jsonrpc: JSONRPC, id, result });

export const encodeError = (id: number | null, err: RpcError): string =>
  JSON.stringify({
    jsonrpc: JSONRPC,
    id,
    error: { code: err.code, message: err.message, ...(err.data === undefined ? {} : { data: err.data }) },
  });

export const encodeNotification = (method: string, params: unknown): string =>
  JSON.stringify({ jsonrpc: JSONRPC, method, params });

export function toRpcError(err: unknown): RpcError {
  if (err instanceof RpcError) return err;
  return new RpcError(RpcErrorCode.InternalError, err instanceof Error ? err.message : String(err));
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @idx/protocol exec vitest run test/wire.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add packages/protocol
git commit -m "feat(protocol): JSON-RPC 2.0 wire frames and RpcError"
```

---

### Task 5: RPC server over `ws` (Node only)

**Files:**
- Create: `packages/protocol/src/rpc/server.ts`
- Test: `packages/protocol/test/rpc-server.test.ts`

**Interfaces:**
- Consumes: `methods`, `MethodSpec`, `MethodName`, `MethodParamsParsed`, `MethodResult`, `events`, `EventName`, `EventPayload` (Task 3); wire (Task 4).
- Produces:
```ts
export interface RpcClientInfo { readonly clientId: number }
export type RpcHandler<M extends MethodName> = (params: MethodParamsParsed<M>, client: RpcClientInfo) => MethodResult<M> | Promise<MethodResult<M>>;
export interface RpcServerOptions { host: string; port: number; token: string; onError?: (err: unknown) => void }
export interface RpcServer {
  readonly port: number;
  handle<M extends MethodName>(method: M, handler: RpcHandler<M>): void;
  broadcast<E extends EventName>(event: E, payload: EventPayload<E>): void;
  clientCount(): number;
  close(): Promise<void>;
}
export function startRpcServer(opts: RpcServerOptions): Promise<RpcServer>;
```

- [ ] **Step 1: Write the failing test**

`packages/protocol/test/rpc-server.test.ts`:
```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { RpcError, RpcErrorCode } from '../src/rpc/wire.js';
import { startRpcServer, type RpcServer } from '../src/rpc/server.js';

const TOKEN = 'test-token-0123456789';
let server: RpcServer | undefined;
afterEach(async () => { await server?.close(); server = undefined; });

async function rawClient(port: number, token = TOKEN) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`);
  const queue: unknown[] = [];
  const waiters: Array<(v: unknown) => void> = [];
  ws.on('message', (d) => {
    const v: unknown = JSON.parse(String(d));
    const w = waiters.shift();
    if (w) w(v); else queue.push(v);
  });
  await new Promise<void>((resolve, reject) => { ws.once('open', () => resolve()); ws.once('error', reject); });
  const next = (): Promise<unknown> => (queue.length > 0 ? Promise.resolve(queue.shift()) : new Promise((r) => waiters.push(r)));
  return { ws, next };
}

describe('rpc server', () => {
  it('refuses connections without the token', async () => {
    server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN });
    await expect(rawClient(server.port, 'wrong-token-000000000')).rejects.toThrow(/401/);
  });

  it('dispatches a registered handler with parsed params', async () => {
    server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN });
    server.handle('host.ping', () => ({ pong: true as const, ts: 7 }));
    const c = await rawClient(server.port);
    c.ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'host.ping', params: {} }));
    expect(await c.next()).toEqual({ jsonrpc: '2.0', id: 1, result: { pong: true, ts: 7 } });
    c.ws.close();
  });

  it('returns MethodNotFound, InvalidParams, passthrough and InternalError codes', async () => {
    const onError = vi.fn();
    server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN, onError });
    server.handle('project.open', () => { throw new RpcError(RpcErrorCode.NotFound, 'Unknown project: x'); });
    server.handle('project.archive', () => { throw new Error('disk on fire'); });
    const c = await rawClient(server.port);
    c.ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'terminal.open', params: { projectId: 'p', cols: 1, rows: 1 } }));
    expect(await c.next()).toMatchObject({ id: 1, error: { code: RpcErrorCode.MethodNotFound } });
    c.ws.send(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'project.open', params: {} }));
    expect(await c.next()).toMatchObject({ id: 2, error: { code: RpcErrorCode.InvalidParams } });
    c.ws.send(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'project.open', params: { id: 'x' } }));
    expect(await c.next()).toMatchObject({ id: 3, error: { code: RpcErrorCode.NotFound, message: 'Unknown project: x' } });
    c.ws.send(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'project.archive', params: { id: 'x' } }));
    expect(await c.next()).toMatchObject({ id: 4, error: { code: RpcErrorCode.InternalError, message: 'disk on fire' } });
    expect(onError).toHaveBeenCalledTimes(1);
    c.ws.send('garbage');
    expect(await c.next()).toMatchObject({ id: null, error: { code: RpcErrorCode.InvalidRequest } });
    c.ws.close();
  });

  it('broadcasts validated events to every client', async () => {
    server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN });
    const a = await rawClient(server.port);
    const b = await rawClient(server.port);
    expect(server.clientCount()).toBe(2);
    server.broadcast('attention.changed', { items: [] });
    const frame = { jsonrpc: '2.0', method: 'attention.changed', params: { items: [] } };
    expect(await a.next()).toEqual(frame);
    expect(await b.next()).toEqual(frame);
    expect(() => server!.broadcast('project.changed', { project: {} } as never)).toThrow();
    a.ws.close(); b.ws.close();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/protocol exec vitest run test/rpc-server.test.ts`
Expected: FAIL, module `../src/rpc/server.js` not found.

- [ ] **Step 3: Write `server.ts`**

`packages/protocol/src/rpc/server.ts`:
```ts
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';
import { events, type EventName, type EventPayload } from '../schemas/events.js';
import { methods, type MethodName, type MethodParamsParsed, type MethodResult, type MethodSpec } from '../schemas/methods.js';
import { RpcError, RpcErrorCode, decodeFrame, encodeError, encodeNotification, encodeResult, toRpcError } from './wire.js';

export interface RpcClientInfo { readonly clientId: number }
export type RpcHandler<M extends MethodName> = (
  params: MethodParamsParsed<M>,
  client: RpcClientInfo,
) => MethodResult<M> | Promise<MethodResult<M>>;
type AnyHandler = (params: unknown, client: RpcClientInfo) => unknown;

export interface RpcServerOptions {
  host: string;
  port: number;
  token: string;
  onError?: (err: unknown) => void;
}

export interface RpcServer {
  readonly port: number;
  handle<M extends MethodName>(method: M, handler: RpcHandler<M>): void;
  broadcast<E extends EventName>(event: E, payload: EventPayload<E>): void;
  clientCount(): number;
  close(): Promise<void>;
}

function tokenMatches(expected: string, actual: string | null): boolean {
  if (actual === null) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function startRpcServer(opts: RpcServerOptions): Promise<RpcServer> {
  const handlers = new Map<string, AnyHandler>();
  const clients = new Set<WebSocket>();
  let nextClientId = 1;

  const wss = new WebSocketServer({
    host: opts.host,
    port: opts.port,
    verifyClient: (info: { req: IncomingMessage }) => {
      const url = new URL(info.req.url ?? '/', 'http://localhost');
      return tokenMatches(opts.token, url.searchParams.get('token'));
    },
  });
  await new Promise<void>((resolve, reject) => {
    wss.once('listening', () => resolve());
    wss.once('error', reject);
  });
  const port = (wss.address() as AddressInfo).port;

  const send = (socket: WebSocket, frame: string): void => {
    if (socket.readyState === socket.OPEN) socket.send(frame);
  };

  async function dispatch(socket: WebSocket, client: RpcClientInfo, raw: string): Promise<void> {
    const decoded = decodeFrame(raw);
    if (decoded?.kind === 'notification') return;
    if (!decoded || decoded.kind !== 'request') {
      send(socket, encodeError(null, new RpcError(RpcErrorCode.InvalidRequest, 'Invalid request')));
      return;
    }
    const { id, method, params } = decoded.frame;
    try {
      const spec: MethodSpec | undefined = (methods as Record<string, MethodSpec>)[method];
      const handler = handlers.get(method);
      if (!spec || !handler) throw new RpcError(RpcErrorCode.MethodNotFound, `Method not found: ${method}`);
      const parsed = spec.params.safeParse(params ?? {});
      if (!parsed.success) throw new RpcError(RpcErrorCode.InvalidParams, z.prettifyError(parsed.error));
      const result = spec.result.parse(await handler(parsed.data, client));
      send(socket, encodeResult(id, result));
    } catch (err) {
      if (!(err instanceof RpcError)) opts.onError?.(err);
      send(socket, encodeError(id, toRpcError(err)));
    }
  }

  wss.on('connection', (socket) => {
    const client: RpcClientInfo = { clientId: nextClientId++ };
    clients.add(socket);
    socket.on('close', () => clients.delete(socket));
    socket.on('error', (err) => opts.onError?.(err));
    socket.on('message', (data, isBinary) => {
      if (isBinary) return;
      void dispatch(socket, client, data.toString());
    });
  });

  return {
    port,
    handle(method, handler) {
      handlers.set(method, handler as unknown as AnyHandler);
    },
    broadcast(event, payload) {
      const schema: z.ZodType = events[event];
      const frame = encodeNotification(event, schema.parse(payload));
      for (const socket of clients) send(socket, frame);
    },
    clientCount: () => clients.size,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of clients) socket.terminate();
        clients.clear();
        wss.close(() => resolve());
      }),
  };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @idx/protocol exec vitest run test/rpc-server.test.ts`
Expected: PASS (4 tests). If the 401 assertion fails on message wording, assert `.rejects.toThrow()` instead. The behaviour under test is that the connection is refused.

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add packages/protocol
git commit -m "feat(protocol): token-guarded JSON-RPC server over ws"
```

---

### Task 6: Browser-safe RPC client

**Files:**
- Create: `packages/protocol/src/rpc/client.ts`, `packages/protocol/src/rpc/index.ts`
- Test: `packages/protocol/test/rpc-client.test.ts`

**Interfaces:**
- Consumes: Tasks 3–5.
- Produces:
```ts
export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open' | 'close' | 'error' | 'message', listener: (event: { data?: unknown }) => void): void;
}
export interface CallOptions { timeoutMs?: number }
export interface RpcClient {
  readonly ready: Promise<void>;
  call<M extends MethodName>(method: M, params: MethodParams<M>, options?: CallOptions): Promise<MethodResult<M>>;
  on<E extends EventName>(event: E, handler: (payload: EventPayload<E>) => void): () => void;
  onClose(handler: () => void): () => void;
  close(): void;
}
export function createRpcClient(socket: WebSocketLike, options?: { timeoutMs?: number }): RpcClient;
```
Both the browser `WebSocket` and the `ws` `WebSocket` satisfy `WebSocketLike`. Reconnect is the caller's job: build a new socket and a new client.

- [ ] **Step 1: Write the failing test**

`packages/protocol/test/rpc-client.test.ts`:
```ts
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { hostUrl } from '../src/config.js';
import { createRpcClient, type RpcClient } from '../src/rpc/client.js';
import { startRpcServer, type RpcServer } from '../src/rpc/server.js';
import { RpcError, RpcErrorCode } from '../src/rpc/wire.js';

const TOKEN = 'test-token-0123456789';
let server: RpcServer | undefined;
let client: RpcClient | undefined;
afterEach(async () => { client?.close(); await server?.close(); server = undefined; client = undefined; });

async function setup(): Promise<{ server: RpcServer; client: RpcClient }> {
  server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN });
  client = createRpcClient(new WebSocket(hostUrl(server.port, TOKEN)), { timeoutMs: 500 });
  await client.ready;
  return { server, client };
}

describe('rpc client', () => {
  it('makes typed calls', async () => {
    const { server, client } = await setup();
    server.handle('host.version', () => ({ version: '1.2.3', protocol: 1 }));
    const v = await client.call('host.version', {});
    expect(v).toEqual({ version: '1.2.3', protocol: 1 });
  });

  it('surfaces server errors as RpcError with the code', async () => {
    const { server, client } = await setup();
    server.handle('project.open', () => { throw new RpcError(RpcErrorCode.NotFound, 'Unknown project: p'); });
    await expect(client.call('project.open', { id: 'p' })).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
  });

  it('delivers events until unsubscribed', async () => {
    const { server, client } = await setup();
    const got: number[] = [];
    const off = client.on('attention.changed', (p) => got.push(p.items.length));
    server.broadcast('attention.changed', { items: [] });
    await client.call('host.ping', {}).catch(() => undefined); // flush ordering
    off();
    server.broadcast('attention.changed', { items: [] });
    await client.call('host.ping', {}).catch(() => undefined);
    expect(got).toEqual([0]);
  });

  it('times out calls that never answer', async () => {
    const { server, client } = await setup();
    server.handle('host.ping', () => new Promise(() => undefined));
    await expect(client.call('host.ping', {}, { timeoutMs: 50 })).rejects.toMatchObject({ code: RpcErrorCode.Timeout });
  });

  it('rejects pending calls when the connection closes', async () => {
    const { server, client } = await setup();
    server.handle('host.ping', () => new Promise(() => undefined));
    const pending = client.call('host.ping', {});
    let closed = false;
    client.onClose(() => { closed = true; });
    await server.close();
    await expect(pending).rejects.toMatchObject({ code: RpcErrorCode.Closed });
    expect(closed).toBe(true);
  });

  it('rejects ready when the token is wrong', async () => {
    server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN });
    const bad = createRpcClient(new WebSocket(hostUrl(server.port, 'wrong-token-000000000')));
    await expect(bad.ready).rejects.toMatchObject({ code: RpcErrorCode.Closed });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/protocol exec vitest run test/rpc-client.test.ts`
Expected: FAIL, module `../src/rpc/client.js` not found.

- [ ] **Step 3: Write `client.ts` and `rpc/index.ts`**

`packages/protocol/src/rpc/client.ts`:
```ts
import type { z } from 'zod';
import { RPC_TIMEOUT_MS } from '../config.js';
import { events, type EventName, type EventPayload } from '../schemas/events.js';
import { methods, type MethodName, type MethodParams, type MethodResult, type MethodSpec } from '../schemas/methods.js';
import { RpcError, RpcErrorCode, decodeFrame, encodeRequest } from './wire.js';

const OPEN = 1;

export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open' | 'close' | 'error' | 'message', listener: (event: { data?: unknown }) => void): void;
}

export interface CallOptions { timeoutMs?: number }

export interface RpcClient {
  readonly ready: Promise<void>;
  call<M extends MethodName>(method: M, params: MethodParams<M>, options?: CallOptions): Promise<MethodResult<M>>;
  on<E extends EventName>(event: E, handler: (payload: EventPayload<E>) => void): () => void;
  onClose(handler: () => void): () => void;
  close(): void;
}

interface Pending {
  method: MethodName;
  resolve: (value: unknown) => void;
  reject: (err: RpcError) => void;
  timer: ReturnType<typeof setTimeout>;
}

export function createRpcClient(socket: WebSocketLike, options: { timeoutMs?: number } = {}): RpcClient {
  const defaultTimeout = options.timeoutMs ?? RPC_TIMEOUT_MS;
  const pending = new Map<number, Pending>();
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const closeListeners = new Set<() => void>();
  let nextId = 1;
  let closed = false;

  const ready = new Promise<void>((resolve, reject) => {
    if (socket.readyState === OPEN) {
      resolve();
      return;
    }
    socket.addEventListener('open', () => resolve());
    socket.addEventListener('close', () => reject(new RpcError(RpcErrorCode.Closed, 'Connection closed before open')));
  });
  ready.catch(() => undefined);

  // Required: `ws` throws on an 'error' event with no listener. The 'close' event follows.
  socket.addEventListener('error', () => undefined);

  socket.addEventListener('message', (event) => {
    const raw = typeof event.data === 'string' ? event.data : String(event.data);
    const decoded = decodeFrame(raw);
    if (!decoded) return;
    if (decoded.kind === 'notification') {
      const schema: z.ZodType | undefined = (events as Record<string, z.ZodType>)[decoded.frame.method];
      const set = listeners.get(decoded.frame.method);
      if (!schema || !set || set.size === 0) return;
      const parsed = schema.safeParse(decoded.frame.params);
      if (!parsed.success) return;
      for (const handler of [...set]) handler(parsed.data);
      return;
    }
    if (decoded.kind === 'request') return;
    const id = decoded.frame.id;
    if (id === null) return;
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    clearTimeout(entry.timer);
    if (decoded.kind === 'error') {
      const e = decoded.frame.error;
      entry.reject(new RpcError(e.code, e.message, e.data));
      return;
    }
    const spec: MethodSpec = methods[entry.method];
    const parsed = spec.result.safeParse(decoded.frame.result);
    if (parsed.success) entry.resolve(parsed.data);
    else entry.reject(new RpcError(RpcErrorCode.InternalError, `Invalid result for ${entry.method}`));
  });

  socket.addEventListener('close', () => {
    closed = true;
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(new RpcError(RpcErrorCode.Closed, 'Connection closed'));
      pending.delete(id);
    }
    for (const handler of [...closeListeners]) handler();
  });

  async function call<M extends MethodName>(method: M, params: MethodParams<M>, callOptions: CallOptions = {}): Promise<MethodResult<M>> {
    await ready;
    if (closed) throw new RpcError(RpcErrorCode.Closed, 'Connection closed');
    const id = nextId++;
    return new Promise<MethodResult<M>>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new RpcError(RpcErrorCode.Timeout, `${method} timed out`));
      }, callOptions.timeoutMs ?? defaultTimeout);
      pending.set(id, { method, resolve: resolve as (value: unknown) => void, reject, timer });
      socket.send(encodeRequest(id, method, params));
    });
  }

  function on<E extends EventName>(event: E, handler: (payload: EventPayload<E>) => void): () => void {
    const set = listeners.get(event) ?? new Set<(payload: unknown) => void>();
    listeners.set(event, set);
    const h = handler as (payload: unknown) => void;
    set.add(h);
    return () => { set.delete(h); };
  }

  function onClose(handler: () => void): () => void {
    closeListeners.add(handler);
    return () => { closeListeners.delete(handler); };
  }

  return { ready, call, on, onClose, close: () => socket.close() };
}
```

`packages/protocol/src/rpc/index.ts`:
```ts
export * from './wire.js';
export * from './client.js';
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @idx/protocol exec vitest run test/rpc-client.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add packages/protocol
git commit -m "feat(protocol): typed browser-safe RPC client"
```

---

### Task 7: Protocol public surface, browser-safety guard, build

**Files:**
- Modify: `packages/protocol/src/index.ts`
- Test: `packages/protocol/test/surface.test.ts`

**Interfaces:**
- Consumes: Tasks 1–6.
- Produces: the root `@idx/protocol` exports. These are flat re-exports plus the namespaces `schemas`, `rpc` and `config`. The server stays out of the root.

- [ ] **Step 1: Write the failing test**

`packages/protocol/test/surface.test.ts`:
```ts
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as P from '../src/index.js';

const BROWSER_SAFE = [
  'src/index.ts', 'src/config.ts', 'src/schemas/index.ts', 'src/schemas/entities.ts', 'src/schemas/methods.ts',
  'src/schemas/events.ts', 'src/rpc/index.ts', 'src/rpc/wire.ts', 'src/rpc/client.ts',
];

describe('public surface', () => {
  it('exposes schemas, rpc and config namespaces without the node server', () => {
    expect(P.schemas.Project).toBeDefined();
    expect(P.rpc.createRpcClient).toBeTypeOf('function');
    expect(P.config.EAGER_RESUME_COUNT).toBe(8);
    expect(P.methods['host.ping']).toBeDefined();
    expect((P as Record<string, unknown>)['startRpcServer']).toBeUndefined();
  });

  it.each(BROWSER_SAFE)('%s imports no node built-ins or ws', (file) => {
    const text = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    expect(text).not.toMatch(/from\s+['"](?:node:[^'"]+|ws)['"]/);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/protocol exec vitest run test/surface.test.ts`
Expected: FAIL, `P.schemas` is undefined.

- [ ] **Step 3: Replace `src/index.ts`**

```ts
export * from './config.js';
export * from './schemas/index.js';
export * from './rpc/index.js';
export * as config from './config.js';
export * as schemas from './schemas/index.js';
export * as rpc from './rpc/index.js';
```

- [ ] **Step 4: Run the tests and build**

Run: `pnpm --filter @idx/protocol exec vitest run && pnpm --filter @idx/protocol build && ls packages/protocol/dist/rpc/server.js packages/protocol/dist/config.d.ts`
Expected: all tests PASS; both files listed.

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add packages/protocol
git commit -m "feat(protocol): public surface with browser-safety guard"
```

---

### Task 8: Host scaffold + SQLite with migrations

**Files:**
- Create: `apps/host/package.json`, `apps/host/tsconfig.json`, `apps/host/tsconfig.build.json`, `apps/host/vitest.config.ts`, `apps/host/src/db/migrations.ts`, `apps/host/src/db/database.ts`
- Modify: `pnpm-workspace.yaml` (written by `pnpm approve-builds`)
- Test: `apps/host/test/db.test.ts`

**Interfaces:**
- Consumes: `@idx/protocol/config` (resolution check only).
- Produces: `type Db = Database.Database`; `openDatabase(file: string): Db` (WAL, foreign keys on, migrated); `migrate(db: Db): number`; `migrations: readonly string[]`. Tables: `profiles, projects, sessions, messages, permissions, windows, attention`, with the `personal` profile seeded.

- [ ] **Step 1: Create the package files**

`apps/host/package.json`:
```json
{
  "name": "@idx/host",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "./dist/main.js",
  "exports": {
    ".": { "@idx/source": "./src/index.ts", "types": "./dist/index.d.ts", "default": "./dist/index.js" },
    "./testing": { "@idx/source": "./src/testing.ts", "types": "./dist/testing.d.ts", "default": "./dist/testing.js" }
  },
  "scripts": {
    "build": "tsc -p tsconfig.build.json",
    "typecheck": "tsc -p tsconfig.json",
    "test": "vitest run",
    "dev": "tsx --conditions=@idx/source src/main.ts",
    "start": "node dist/main.js"
  },
  "dependencies": {
    "@idx/protocol": "workspace:*",
    "better-sqlite3": "13.0.3",
    "zod": "4.6.5"
  },
  "devDependencies": {
    "@types/better-sqlite3": "9.6.0",
    "@types/node": "22.20.5",
    "@types/ws": "8.18.2",
    "tsx": "4.23.15",
    "typescript": "7.0.2",
    "vitest": "5.0.3",
    "ws": "8.22.0"
  }
}
```

`apps/host/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "noEmit": true, "types": ["node"], "customConditions": ["@idx/source"] },
  "include": ["src", "test", "vitest.config.ts"]
}
```

`apps/host/tsconfig.build.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "src", "outDir": "dist", "types": ["node"] },
  "include": ["src"]
}
```

`apps/host/vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config';

const conditions = ['@idx/source', 'node', 'import', 'module', 'default'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: { environment: 'node', include: ['test/**/*.test.ts'], pool: 'forks' },
});
```

Run: `pnpm install && pnpm approve-builds better-sqlite3`
Expected: `pnpm-workspace.yaml` now allows the better-sqlite3 build, and the native module compiles. If pnpm lists other packages as pending (for example esbuild), approve those by name too.

- [ ] **Step 2: Write the failing test**

`apps/host/test/db.test.ts`:
```ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EAGER_RESUME_COUNT } from '@idx/protocol/config';
import { migrate, migrations, openDatabase } from '../src/db/database.js';

describe('database', () => {
  it('resolves @idx/protocol from source', () => {
    expect(EAGER_RESUME_COUNT).toBe(8);
  });

  it('creates every table and seeds the personal profile', () => {
    const db = openDatabase(':memory:');
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name);
    expect(tables).toEqual(expect.arrayContaining(['attention', 'messages', 'permissions', 'profiles', 'projects', 'sessions', 'windows']));
    expect(db.pragma('user_version', { simple: true })).toBe(migrations.length);
    expect(db.prepare('SELECT id, provider FROM profiles').all()).toEqual([{ id: 'personal', provider: 'claude' }]);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    db.close();
  });

  it('is idempotent and refuses a newer schema', () => {
    const db = openDatabase(':memory:');
    expect(migrate(db)).toBe(migrations.length);
    db.pragma(`user_version = ${migrations.length + 1}`);
    expect(() => migrate(db)).toThrow(/newer than this build/);
    db.close();
  });

  it('persists to a file across reopen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-db-'));
    const file = join(dir, 'idx.db');
    const a = openDatabase(file);
    a.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'n', '/x', 'repo', 1, 1)").run();
    a.close();
    const b = openDatabase(file);
    expect(b.prepare('SELECT COUNT(*) AS n FROM projects').get()).toEqual({ n: 1 });
    b.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run test/db.test.ts`
Expected: FAIL, module `../src/db/database.js` not found.

- [ ] **Step 4: Write the migrations and the database module**

`apps/host/src/db/migrations.ts`:
```ts
/** Append-only. Index i upgrades user_version i -> i+1. Never edit a shipped entry. */
export const migrations: readonly string[] = [
  `
  CREATE TABLE profiles (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('claude','gemini')),
    env TEXT NOT NULL DEFAULT '{}'
  );
  INSERT INTO profiles (id, label, provider, env) VALUES ('personal', 'Personal', 'claude', '{}');

  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL CHECK (kind IN ('repo','sandbox')),
    created_at INTEGER NOT NULL,
    last_opened_at INTEGER NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    kind TEXT NOT NULL CHECK (kind IN ('claude','gemini','shell')),
    title TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('idle','working','needs_you','done','error')),
    provider_session_id TEXT,
    model TEXT,
    permission_mode TEXT CHECK (permission_mode IS NULL OR permission_mode IN ('ask','plan','auto')),
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_event_at INTEGER NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX sessions_project ON sessions(project_id, last_event_at DESC);
  CREATE INDEX sessions_recent ON sessions(kind, archived, last_event_at DESC);

  CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    parts TEXT NOT NULL,
    ts INTEGER NOT NULL
  );
  CREATE INDEX messages_session_ts ON messages(session_id, ts);

  CREATE TABLE permissions (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    tool TEXT NOT NULL,
    input TEXT NOT NULL,
    suggestions TEXT,
    resolved_as TEXT CHECK (resolved_as IS NULL OR resolved_as IN ('allow','deny','always')),
    ts INTEGER NOT NULL
  );
  CREATE INDEX permissions_session ON permissions(session_id, resolved_as);

  CREATE TABLE windows (
    id TEXT PRIMARY KEY,
    bounds TEXT NOT NULL,
    project_ids TEXT NOT NULL,
    active_project_id TEXT,
    layout TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE attention (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('permission','question','done','error')),
    since INTEGER NOT NULL
  );
  `,
];
```

`apps/host/src/db/database.ts`:
```ts
import Database from 'better-sqlite3';
import { migrations } from './migrations.js';

export type Db = Database.Database;
export { migrations };

export function migrate(db: Db): number {
  const current = db.pragma('user_version', { simple: true }) as number;
  if (current > migrations.length) {
    throw new Error(`Database schema v${current} is newer than this build (v${migrations.length})`);
  }
  for (let v = current; v < migrations.length; v++) {
    const sql = migrations[v]!;
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
  return migrations.length;
}

export function openDatabase(file: string): Db {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run test/db.test.ts`
Expected: PASS (4 tests). This works even with no `packages/protocol/dist`, which proves source resolution.

- [ ] **Step 6: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add apps/host pnpm-workspace.yaml pnpm-lock.yaml
git commit -m "feat(host): scaffold daemon package with SQLite migrations"
```

---

### Task 9: Host context, errors, test helpers, `ProfileService`

**Files:**
- Create: `apps/host/src/context.ts`, `apps/host/src/errors.ts`, `apps/host/src/util/ids.ts`, `apps/host/src/profiles/profile-service.ts`, `apps/host/test/helpers.ts`
- Test: `apps/host/test/profile-service.test.ts`

**Interfaces:**
- Consumes: `openDatabase`, `Db` (Task 8); `EventName`, `EventPayload`, `Profile`, `Session`, `IdxPaths`, `idxPathsFromRoot`, `RpcError`, `RpcErrorCode`.
- Produces:
```ts
export type Broadcast = <E extends EventName>(event: E, payload: EventPayload<E>) => void;
export type Log = (message: string, extra?: unknown) => void;
export interface HostDeps { readonly db: Db; readonly paths: IdxPaths; readonly now: () => number; readonly broadcast: Broadcast; readonly log: Log }
export const notFound: (what: string, id: string) => RpcError;
export const conflict: (message: string) => RpcError;
export const invalid: (message: string) => RpcError;
export const newId: () => string;
export class ProfileService { constructor(deps: HostDeps); list(): Profile[]; get(id: string): Profile }
// test/helpers.ts
export function makeTestEnv(): TestEnv;
export interface TestEnv { deps: HostDeps; events: Array<{ event: EventName; payload: unknown }>; root: string; tick(ms?: number): number; eventsOf<E extends EventName>(e: E): EventPayload<E>[]; cleanup(): void }
export function seedProject(db: Db, id?: string, path?: string): void;
export function sessionFixture(overrides?: Partial<Session>): Session;
export async function waitFor<T>(fn: () => T | undefined, timeoutMs?: number): Promise<T>;
```

- [ ] **Step 1: Write the support files**

`apps/host/src/context.ts`:
```ts
import type { IdxPaths } from '@idx/protocol/config';
import type { EventName, EventPayload } from '@idx/protocol/schemas';
import type { Db } from './db/database.js';

export type Broadcast = <E extends EventName>(event: E, payload: EventPayload<E>) => void;
export type Log = (message: string, extra?: unknown) => void;

export interface HostDeps {
  readonly db: Db;
  readonly paths: IdxPaths;
  readonly now: () => number;
  readonly broadcast: Broadcast;
  readonly log: Log;
}
```

`apps/host/src/errors.ts`:
```ts
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';

export const notFound = (what: string, id: string): RpcError => new RpcError(RpcErrorCode.NotFound, `Unknown ${what}: ${id}`);
export const conflict = (message: string): RpcError => new RpcError(RpcErrorCode.Conflict, message);
export const invalid = (message: string): RpcError => new RpcError(RpcErrorCode.InvalidParams, message);
```

`apps/host/src/util/ids.ts`:
```ts
import { randomUUID } from 'node:crypto';

export const newId = (): string => randomUUID();
```

`apps/host/test/helpers.ts`:
```ts
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { idxPathsFromRoot } from '@idx/protocol/config';
import type { EventName, EventPayload, Session } from '@idx/protocol/schemas';
import type { HostDeps } from '../src/context.js';
import { openDatabase, type Db } from '../src/db/database.js';

export interface TestEnv {
  deps: HostDeps;
  events: Array<{ event: EventName; payload: unknown }>;
  root: string;
  tick(ms?: number): number;
  eventsOf<E extends EventName>(event: E): EventPayload<E>[];
  cleanup(): void;
}

export function makeTestEnv(): TestEnv {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-test-')));
  const paths = idxPathsFromRoot(root);
  mkdirSync(paths.sandboxes, { recursive: true });
  const db = openDatabase(':memory:');
  const events: TestEnv['events'] = [];
  let t = 1_000;
  const deps: HostDeps = {
    db,
    paths,
    now: () => t,
    broadcast: (event, payload) => { events.push({ event, payload }); },
    log: () => undefined,
  };
  return {
    deps,
    events,
    root,
    tick: (ms = 1) => (t += ms),
    eventsOf: <E extends EventName>(event: E) => events.filter((e) => e.event === event).map((e) => e.payload as EventPayload<E>),
    cleanup: () => { db.close(); rmSync(root, { recursive: true, force: true }); },
  };
}

export function seedProject(db: Db, id = 'p1', path = `/tmp/idx-seed-${id}`): void {
  db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES (?, ?, ?, 'repo', 1, 1)").run(id, id, path);
}

export function sessionFixture(overrides: Partial<Session> = {}): Session {
  return {
    id: 's1', projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'New session', status: 'idle',
    createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, ...overrides,
  };
}

export async function waitFor<T>(fn: () => T | undefined, timeoutMs = 2000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = fn();
    if (value !== undefined) return value;
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}
```

- [ ] **Step 2: Write the failing test**

`apps/host/test/profile-service.test.ts`:
```ts
import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());

describe('ProfileService', () => {
  it('lists the seeded personal profile with an empty env', () => {
    env = makeTestEnv();
    const profiles = new ProfileService(env.deps);
    expect(profiles.list()).toEqual([{ id: 'personal', label: 'Personal', provider: 'claude', env: {} }]);
  });

  it('parses env JSON and 404s unknown ids', () => {
    env = makeTestEnv();
    env.deps.db.prepare("INSERT INTO profiles (id, label, provider, env) VALUES ('bedrock', 'Bedrock', 'claude', ?)").run(JSON.stringify({ CLAUDE_CODE_USE_BEDROCK: '1' }));
    const profiles = new ProfileService(env.deps);
    expect(profiles.get('bedrock').env).toEqual({ CLAUDE_CODE_USE_BEDROCK: '1' });
    expect(() => profiles.get('nope')).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run test/profile-service.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 4: Write `ProfileService`**

`apps/host/src/profiles/profile-service.ts`:
```ts
import type { Profile, Provider } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { notFound } from '../errors.js';

interface ProfileRow { id: string; label: string; provider: Provider; env: string }

const toProfile = (r: ProfileRow): Profile => ({
  id: r.id,
  label: r.label,
  provider: r.provider,
  env: JSON.parse(r.env) as Record<string, string>,
});

export class ProfileService {
  constructor(private readonly deps: HostDeps) {}

  list(): Profile[] {
    return (this.deps.db.prepare('SELECT * FROM profiles ORDER BY label').all() as ProfileRow[]).map(toProfile);
  }

  get(id: string): Profile {
    const row = this.deps.db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) as ProfileRow | undefined;
    if (!row) throw notFound('profile', id);
    return toProfile(row);
  }
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run test/profile-service.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 6: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add apps/host
git commit -m "feat(host): host deps, error helpers and profile service"
```

---

### Task 10: Sandbox path helpers (ported from Yantra, with fixes)

**Files:**
- Create: `apps/host/src/projects/sandbox.ts`
- Test: `apps/host/test/sandbox.test.ts`

**Interfaces:**
- Consumes: `SANDBOX_SLUG_MAX`.
- Produces: `sandboxSlug(name: string): string`; `defaultSandboxName(ts: number): string`; `isSandboxPath(path: string, root: string): boolean`; `uniqueChildPath(root: string, slug: string, taken: (path: string) => boolean): string`; `interface MoveOps`; `moveDir(src: string, dest: string, ops?: MoveOps): Promise<void>`.

Ported from `../desktop/src/main/sandbox/index.ts`, with three changes:
- Slugs are lowercased and safe from path traversal.
- Name collisions get `-2`, `-3` and so on instead of a `Date.now()` suffix.
- `isSandboxPath` requires a path separator after the root. Yantra's plain prefix check wrongly matched `…/sandboxes-other`.
- `promote` falls back to copy and delete across volumes (EXDEV).

- [ ] **Step 1: Write the failing test**

`apps/host/test/sandbox.test.ts`:
```ts
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { defaultSandboxName, isSandboxPath, moveDir, sandboxSlug, uniqueChildPath, type MoveOps } from '../src/projects/sandbox.js';

describe('sandboxSlug', () => {
  it('sanitises like Yantra but lowercases and trims separators', () => {
    expect(sandboxSlug('My Project/with:special&chars!')).toBe('my-project-with-special-chars');
    expect(sandboxSlug('  keep.dots_and-dashes ')).toBe('keep.dots_and-dashes');
  });
  it('cannot escape the sandbox root', () => {
    expect(sandboxSlug('../../etc')).toBe('etc');
    expect(sandboxSlug('...')).toBe('sandbox');
  });
  it('caps length', () => {
    expect(sandboxSlug('a'.repeat(200))).toHaveLength(60);
  });
});

describe('defaultSandboxName', () => {
  it('uses local date and time', () => {
    expect(defaultSandboxName(new Date(2026, 9, 11, 9, 5).getTime())).toBe('sandbox-20261011-0905');
  });
});

describe('isSandboxPath', () => {
  const root = '/Users/me/Library/Application Support/IDX/sandboxes';
  it('matches children case-insensitively (APFS)', () => {
    expect(isSandboxPath(`${root}/demo`, root)).toBe(true);
    expect(isSandboxPath(`${root.toUpperCase()}/DEMO`, root)).toBe(true);
  });
  it('rejects the root itself, siblings sharing a prefix, and outside paths', () => {
    expect(isSandboxPath(root, root)).toBe(false);
    expect(isSandboxPath(`${root}/`, root)).toBe(false);
    expect(isSandboxPath(`${root}-other/demo`, root)).toBe(false);
    expect(isSandboxPath('/Users/me/code/demo', root)).toBe(false);
  });
});

describe('uniqueChildPath', () => {
  it('appends -2, -3 on collision', () => {
    const taken = new Set(['/r/demo', '/r/demo-2']);
    expect(uniqueChildPath('/r', 'demo', (p) => taken.has(p))).toBe('/r/demo-3');
    expect(uniqueChildPath('/r', 'fresh', () => false)).toBe('/r/fresh');
  });
});

describe('moveDir', () => {
  it('renames on the same volume', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-move-')));
    mkdirSync(join(dir, 'a'));
    writeFileSync(join(dir, 'a', 'f.txt'), 'x');
    await moveDir(join(dir, 'a'), join(dir, 'b'));
    expect(existsSync(join(dir, 'b', 'f.txt'))).toBe(true);
    expect(existsSync(join(dir, 'a'))).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });

  it('falls back to copy + remove across volumes (EXDEV)', async () => {
    const ops: MoveOps = {
      rename: vi.fn(async () => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }); }),
      cp: vi.fn(async () => undefined),
      rm: vi.fn(async () => undefined),
    };
    await moveDir('/src', '/dest', ops);
    expect(ops.cp).toHaveBeenCalledWith('/src', '/dest', { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
    expect(ops.rm).toHaveBeenCalledWith('/src', { recursive: true, force: true });
  });

  it('rethrows other rename errors without copying', async () => {
    const ops: MoveOps = {
      rename: vi.fn(async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); }),
      cp: vi.fn(async () => undefined),
      rm: vi.fn(async () => undefined),
    };
    await expect(moveDir('/src', '/dest', ops)).rejects.toThrow('denied');
    expect(ops.cp).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run test/sandbox.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Write `sandbox.ts`**

`apps/host/src/projects/sandbox.ts`:
```ts
import { cp, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { SANDBOX_SLUG_MAX } from '@idx/protocol/config';

export function sandboxSlug(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, SANDBOX_SLUG_MAX)
    .replace(/[-.]+$/, '');
  return slug || 'sandbox';
}

export function defaultSandboxName(ts: number): string {
  const d = new Date(ts);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `sandbox-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/** True only for paths strictly inside `root`. Case-insensitive (APFS default). */
export function isSandboxPath(path: string, root: string): boolean {
  const p = path.toLowerCase().replace(/\/+$/, '');
  const r = root.toLowerCase().replace(/\/+$/, '');
  return p.startsWith(`${r}/`) && p.length > r.length + 1;
}

export function uniqueChildPath(root: string, slug: string, taken: (path: string) => boolean): string {
  let candidate = join(root, slug);
  for (let n = 2; taken(candidate); n++) candidate = join(root, `${slug}-${n}`);
  return candidate;
}

export interface MoveOps {
  rename(src: string, dest: string): Promise<void>;
  cp(src: string, dest: string, opts: { recursive: true; errorOnExist: true; force: false; verbatimSymlinks: true }): Promise<void>;
  rm(path: string, opts: { recursive: true; force: true }): Promise<void>;
}

const realOps: MoveOps = { rename, cp, rm };

export async function moveDir(src: string, dest: string, ops: MoveOps = realOps): Promise<void> {
  try {
    await ops.rename(src, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
    await ops.cp(src, dest, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
    await ops.rm(src, { recursive: true, force: true });
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run test/sandbox.test.ts`
Expected: PASS (11 tests).

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add apps/host
git commit -m "feat(host): port sandbox naming and move helpers from Yantra"
```

---

### Task 11: `ProjectService`: list, create, open, archive

**Files:**
- Create: `apps/host/src/projects/project-service.ts`
- Test: `apps/host/test/project-service.test.ts`

**Interfaces:**
- Consumes: `HostDeps`, `newId`, `notFound`, `invalid`, `isSandboxPath`.
- Produces (Task 12 adds `createSandbox` and `promote`):
```ts
export class ProjectService {
  constructor(deps: HostDeps);
  list(opts?: { includeArchived?: boolean | undefined }): Project[];   // pinned desc, lastOpenedAt desc
  get(id: string): Project;                                           // NotFound
  findByPath(path: string): Project | undefined;
  create(params: { path: string; name?: string | undefined }): Project; // existing path → open()
  open(id: string): Project;    // lastOpenedAt = now, archived = false, emits project.changed
  archive(id: string): Project; // archived = true, emits project.changed
}
```

- [ ] **Step 1: Write the failing test**

`apps/host/test/project-service.test.ts`:
```ts
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { ProjectService } from '../src/projects/project-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());

function setup() {
  env = makeTestEnv();
  const dir = join(env.root, 'code', 'demo');
  mkdirSync(dir, { recursive: true });
  return { projects: new ProjectService(env.deps), dir };
}

describe('ProjectService basics', () => {
  it('creates a repo project from an existing folder and emits project.changed', () => {
    const { projects, dir } = setup();
    const p = projects.create({ path: dir });
    expect(p).toMatchObject({ name: 'demo', path: dir, kind: 'repo', pinned: false, archived: false, createdAt: 1000, lastOpenedAt: 1000 });
    expect(env.eventsOf('project.changed')).toEqual([{ project: p }]);
  });

  it('marks folders under the sandbox root as sandboxes', () => {
    const { projects } = setup();
    const dir = join(env.deps.paths.sandboxes, 'x');
    mkdirSync(dir);
    expect(projects.create({ path: dir }).kind).toBe('sandbox');
  });

  it('rejects relative or missing paths', () => {
    const { projects } = setup();
    expect(() => projects.create({ path: 'rel/path' })).toThrow(expect.objectContaining({ code: RpcErrorCode.InvalidParams }));
    expect(() => projects.create({ path: join(env.root, 'missing') })).toThrow(expect.objectContaining({ code: RpcErrorCode.InvalidParams }));
  });

  it('re-creating an existing path opens it instead of duplicating', () => {
    const { projects, dir } = setup();
    const a = projects.create({ path: dir });
    projects.archive(a.id);
    env.tick(10);
    const b = projects.create({ path: `${dir}/` });
    expect(b.id).toBe(a.id);
    expect(b.archived).toBe(false);
    expect(b.lastOpenedAt).toBe(1010);
  });

  it('lists by pinned then recency and hides archived unless asked', () => {
    const { projects, dir } = setup();
    const other = join(env.root, 'code', 'other');
    mkdirSync(other);
    const a = projects.create({ path: dir });
    env.tick(5);
    const b = projects.create({ path: other });
    expect(projects.list().map((p) => p.id)).toEqual([b.id, a.id]);
    env.tick(5);
    projects.open(a.id);
    expect(projects.list().map((p) => p.id)).toEqual([a.id, b.id]);
    projects.archive(b.id);
    expect(projects.list().map((p) => p.id)).toEqual([a.id]);
    expect(projects.list({ includeArchived: true })).toHaveLength(2);
  });

  it('404s unknown ids', () => {
    const { projects } = setup();
    expect(() => projects.open('nope')).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run test/project-service.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Write `project-service.ts`**

`apps/host/src/projects/project-service.ts`:
```ts
import { statSync } from 'node:fs';
import { basename, isAbsolute, resolve } from 'node:path';
import type { Project, ProjectKind } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { invalid, notFound } from '../errors.js';
import { newId } from '../util/ids.js';
import { isSandboxPath } from './sandbox.js';

interface ProjectRow {
  id: string; name: string; path: string; kind: ProjectKind;
  created_at: number; last_opened_at: number; pinned: number; archived: number;
}

const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  name: r.name,
  path: r.path,
  kind: r.kind,
  createdAt: r.created_at,
  lastOpenedAt: r.last_opened_at,
  pinned: r.pinned === 1,
  archived: r.archived === 1,
});

export class ProjectService {
  constructor(protected readonly deps: HostDeps) {}

  list(opts: { includeArchived?: boolean | undefined } = {}): Project[] {
    const where = opts.includeArchived ? '' : 'WHERE archived = 0';
    const rows = this.deps.db.prepare(`SELECT * FROM projects ${where} ORDER BY pinned DESC, last_opened_at DESC, rowid DESC`).all() as ProjectRow[];
    return rows.map(toProject);
  }

  get(id: string): Project {
    const row = this.deps.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | undefined;
    if (!row) throw notFound('project', id);
    return toProject(row);
  }

  findByPath(path: string): Project | undefined {
    const row = this.deps.db.prepare('SELECT * FROM projects WHERE path = ?').get(path) as ProjectRow | undefined;
    return row ? toProject(row) : undefined;
  }

  create(params: { path: string; name?: string | undefined }): Project {
    if (!isAbsolute(params.path)) throw invalid('Project path must be absolute');
    const path = resolve(params.path);
    if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) throw invalid(`Not a folder: ${path}`);
    const existing = this.findByPath(path);
    if (existing) return this.open(existing.id);
    const kind: ProjectKind = isSandboxPath(path, this.deps.paths.sandboxes) ? 'sandbox' : 'repo';
    return this.insert({ name: params.name?.trim() || basename(path), path, kind });
  }

  open(id: string): Project {
    this.get(id);
    this.deps.db.prepare('UPDATE projects SET last_opened_at = ?, archived = 0 WHERE id = ?').run(this.deps.now(), id);
    return this.changed(id);
  }

  archive(id: string): Project {
    this.get(id);
    this.deps.db.prepare('UPDATE projects SET archived = 1 WHERE id = ?').run(id);
    return this.changed(id);
  }

  protected insert(p: { name: string; path: string; kind: ProjectKind }): Project {
    const id = newId();
    const now = this.deps.now();
    this.deps.db
      .prepare('INSERT INTO projects (id, name, path, kind, created_at, last_opened_at, pinned, archived) VALUES (?, ?, ?, ?, ?, ?, 0, 0)')
      .run(id, p.name, p.path, p.kind, now, now);
    return this.changed(id);
  }

  protected changed(id: string): Project {
    const project = this.get(id);
    this.deps.broadcast('project.changed', { project });
    return project;
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run test/project-service.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add apps/host
git commit -m "feat(host): project service list/create/open/archive"
```

---

### Task 12: `ProjectService.createSandbox` + `promote`

**Files:**
- Modify: `apps/host/src/projects/project-service.ts` (add imports and two methods)
- Test: `apps/host/test/project-sandbox.test.ts`

**Interfaces:**
- Consumes: Task 10 helpers, Task 11 class.
- Produces:
```ts
createSandbox(params?: { name?: string | undefined }): Promise<Project>;
// creates <paths.sandboxes>/<slug>[-n]/ and runs `git init` (a failure is logged, not fatal, as in Yantra)
promote(params: { id: string; destDir: string }): Promise<Project>;
// moves the folder to <destDir>/<basename>, sets kind 'repo', emits project.changed.
// Callers must stop the project's live sessions first (the router does this in Task 22).
```

- [ ] **Step 1: Write the failing test**

`apps/host/test/project-sandbox.test.ts`:
```ts
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { ProjectService } from '../src/projects/project-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());

describe('sandboxes', () => {
  it('creates a git-initialised sandbox under the sandbox root', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const p = await projects.createSandbox({ name: 'Landing Page' });
    expect(p).toMatchObject({ name: 'Landing Page', kind: 'sandbox', path: join(env.deps.paths.sandboxes, 'landing-page') });
    expect(existsSync(join(p.path, '.git'))).toBe(true);
  });

  it('defaults the name from the clock and de-duplicates folders', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const a = await projects.createSandbox({ name: 'demo' });
    const b = await projects.createSandbox({ name: 'Demo' });
    expect(b.path).toBe(`${a.path}-2`);
    const c = await projects.createSandbox();
    expect(c.name).toMatch(/^sandbox-\d{8}-\d{4}$/);
  });

  it('promotes a sandbox to a chosen folder and marks it a repo', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const p = await projects.createSandbox({ name: 'keeper' });
    const dest = join(env.root, 'Code');
    mkdirSync(dest);
    const promoted = await projects.promote({ id: p.id, destDir: dest });
    expect(promoted).toMatchObject({ id: p.id, kind: 'repo', path: join(dest, 'keeper') });
    expect(existsSync(join(dest, 'keeper', '.git'))).toBe(true);
    expect(existsSync(p.path)).toBe(false);
    expect(env.eventsOf('project.changed').at(-1)).toEqual({ project: promoted });
  });

  it('refuses non-sandboxes, destinations inside the sandbox root, missing folders and collisions', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const p = await projects.createSandbox({ name: 'x' });
    const repoDir = join(env.root, 'repo');
    mkdirSync(repoDir);
    const repo = projects.create({ path: repoDir });
    await expect(projects.promote({ id: repo.id, destDir: env.root })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    await expect(projects.promote({ id: p.id, destDir: env.deps.paths.sandboxes })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    await expect(projects.promote({ id: p.id, destDir: join(env.root, 'nope') })).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
    mkdirSync(join(env.root, 'x'));
    await expect(projects.promote({ id: p.id, destDir: env.root })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run test/project-sandbox.test.ts`
Expected: FAIL, `projects.createSandbox is not a function`.

- [ ] **Step 3: Add the methods**

At the top of `apps/host/src/projects/project-service.ts`, replace the imports with:
```ts
import { execFile } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { Project, ProjectKind } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { conflict, invalid, notFound } from '../errors.js';
import { newId } from '../util/ids.js';
import { defaultSandboxName, isSandboxPath, moveDir, sandboxSlug, uniqueChildPath } from './sandbox.js';

const execFileAsync = promisify(execFile);
```

Inside `class ProjectService`, after `archive`, add:
```ts
  async createSandbox(params: { name?: string | undefined } = {}): Promise<Project> {
    const displayName = params.name?.trim() || defaultSandboxName(this.deps.now());
    const dir = uniqueChildPath(
      this.deps.paths.sandboxes,
      sandboxSlug(displayName),
      (p) => existsSync(p) || this.findByPath(p) !== undefined,
    );
    await mkdir(dir, { recursive: true });
    try {
      await execFileAsync('git', ['init', '--quiet'], { cwd: dir });
    } catch (err) {
      this.deps.log(`git init failed in ${dir}`, err);
    }
    return this.insert({ name: displayName, path: dir, kind: 'sandbox' });
  }

  async promote(params: { id: string; destDir: string }): Promise<Project> {
    const project = this.get(params.id);
    const root = this.deps.paths.sandboxes;
    if (project.kind !== 'sandbox' || !isSandboxPath(project.path, root)) {
      throw conflict('Only sandbox projects can be promoted');
    }
    if (!isAbsolute(params.destDir)) throw invalid('Destination must be an absolute path');
    const destDir = resolve(params.destDir);
    if (isSandboxPath(destDir, root) || destDir.toLowerCase() === root.toLowerCase()) {
      throw conflict('Destination must be outside the sandboxes folder');
    }
    if (!statSync(destDir, { throwIfNoEntry: false })?.isDirectory()) {
      throw invalid(`Destination folder does not exist: ${destDir}`);
    }
    const dest = join(destDir, basename(project.path));
    if (existsSync(dest)) throw conflict(`Already exists: ${dest}`);
    await moveDir(project.path, dest);
    this.deps.db.prepare("UPDATE projects SET path = ?, kind = 'repo' WHERE id = ?").run(dest, project.id);
    return this.changed(project.id);
  }
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @idx/host exec vitest run test/project-sandbox.test.ts test/project-service.test.ts`
Expected: PASS (10 tests).

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add apps/host
git commit -m "feat(host): sandbox create with git init and promote to repo"
```

---

### Task 13: `WindowService`

**Files:**
- Create: `apps/host/src/windows/window-service.ts`
- Test: `apps/host/test/window-service.test.ts`

**Interfaces:**
- Consumes: `HostDeps`, `newId`, `notFound`, `Window`, `Bounds`, `PanelLayout`.
- Produces:
```ts
export interface RegisterWindowInput { id?: string | undefined; bounds: Bounds; projectIds: string[]; activeProjectId: string | null; layout: PanelLayout }
export interface SaveLayoutInput { id: string; bounds?: Bounds | undefined; projectIds?: string[] | undefined; activeProjectId?: string | null | undefined; layout?: PanelLayout | undefined }
export class WindowService {
  constructor(deps: HostDeps);
  list(): Window[];                         // registration order
  get(id: string): Window;                  // NotFound
  register(input: RegisterWindowInput): Window;  // upsert; new id when absent
  saveLayout(input: SaveLayoutInput): Window;    // merge; NotFound when unknown
  unregister(id: string): void;
}
```
Invariant: `projectIds` has no duplicates, and `activeProjectId` is either one of them or `null`. It falls back to the first project id.

- [ ] **Step 1: Write the failing test**

`apps/host/test/window-service.test.ts`:
```ts
import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { WindowService } from '../src/windows/window-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());
const bounds = { x: 10, y: 20, width: 1200, height: 800 };

describe('WindowService', () => {
  it('registers with a generated id and lists in registration order', () => {
    env = makeTestEnv();
    const windows = new WindowService(env.deps);
    const a = windows.register({ bounds, projectIds: ['p1'], activeProjectId: 'p1', layout: {} });
    const b = windows.register({ bounds, projectIds: [], activeProjectId: null, layout: {} });
    expect(a.id).toMatch(/[0-9a-f-]{36}/);
    expect(windows.list().map((w) => w.id)).toEqual([a.id, b.id]);
  });

  it('upserts when re-registering a known id (desktop restore)', () => {
    env = makeTestEnv();
    const windows = new WindowService(env.deps);
    windows.register({ id: 'w1', bounds, projectIds: ['p1'], activeProjectId: 'p1', layout: {} });
    windows.register({ id: 'w1', bounds: { ...bounds, x: 99 }, projectIds: ['p1'], activeProjectId: 'p1', layout: {} });
    expect(windows.list()).toHaveLength(1);
    expect(windows.get('w1').bounds.x).toBe(99);
  });

  it('merges partial layout saves and keeps the active project valid', () => {
    env = makeTestEnv();
    const windows = new WindowService(env.deps);
    windows.register({ id: 'w1', bounds, projectIds: ['p1', 'p2'], activeProjectId: 'p2', layout: { rightPanel: 'files' } });
    const saved = windows.saveLayout({ id: 'w1', layout: { rightPanel: 'browser', extra: true } });
    expect(saved).toEqual({ id: 'w1', bounds, projectIds: ['p1', 'p2'], activeProjectId: 'p2', layout: { rightPanel: 'browser', extra: true } });
    const moved = windows.saveLayout({ id: 'w1', projectIds: ['p1', 'p1'] });
    expect(moved.projectIds).toEqual(['p1']);
    expect(moved.activeProjectId).toBe('p1');
    expect(windows.saveLayout({ id: 'w1', projectIds: [] }).activeProjectId).toBeNull();
  });

  it('unregisters and 404s unknown windows', () => {
    env = makeTestEnv();
    const windows = new WindowService(env.deps);
    windows.register({ id: 'w1', bounds, projectIds: [], activeProjectId: null, layout: {} });
    windows.unregister('w1');
    expect(windows.list()).toEqual([]);
    expect(() => windows.saveLayout({ id: 'w1' })).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run test/window-service.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Write `window-service.ts`**

`apps/host/src/windows/window-service.ts`:
```ts
import type { Bounds, PanelLayout, Window } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { notFound } from '../errors.js';
import { newId } from '../util/ids.js';

interface WindowRow { id: string; bounds: string; project_ids: string; active_project_id: string | null; layout: string; updated_at: number }

export interface RegisterWindowInput {
  id?: string | undefined;
  bounds: Bounds;
  projectIds: string[];
  activeProjectId: string | null;
  layout: PanelLayout;
}

export interface SaveLayoutInput {
  id: string;
  bounds?: Bounds | undefined;
  projectIds?: string[] | undefined;
  activeProjectId?: string | null | undefined;
  layout?: PanelLayout | undefined;
}

const toWindow = (r: WindowRow): Window => ({
  id: r.id,
  bounds: JSON.parse(r.bounds) as Bounds,
  projectIds: JSON.parse(r.project_ids) as string[],
  activeProjectId: r.active_project_id,
  layout: JSON.parse(r.layout) as PanelLayout,
});

function normalize(w: Window): Window {
  const projectIds = [...new Set(w.projectIds)];
  const activeProjectId = w.activeProjectId !== null && projectIds.includes(w.activeProjectId) ? w.activeProjectId : (projectIds[0] ?? null);
  return { ...w, projectIds, activeProjectId };
}

export class WindowService {
  constructor(private readonly deps: HostDeps) {}

  list(): Window[] {
    return (this.deps.db.prepare('SELECT * FROM windows ORDER BY rowid').all() as WindowRow[]).map(toWindow);
  }

  get(id: string): Window {
    const row = this.deps.db.prepare('SELECT * FROM windows WHERE id = ?').get(id) as WindowRow | undefined;
    if (!row) throw notFound('window', id);
    return toWindow(row);
  }

  register(input: RegisterWindowInput): Window {
    return this.save(normalize({
      id: input.id ?? newId(),
      bounds: input.bounds,
      projectIds: input.projectIds,
      activeProjectId: input.activeProjectId,
      layout: input.layout,
    }));
  }

  saveLayout(input: SaveLayoutInput): Window {
    const current = this.get(input.id);
    return this.save(normalize({
      id: current.id,
      bounds: input.bounds ?? current.bounds,
      projectIds: input.projectIds ?? current.projectIds,
      activeProjectId: input.activeProjectId !== undefined ? input.activeProjectId : current.activeProjectId,
      layout: input.layout ?? current.layout,
    }));
  }

  unregister(id: string): void {
    this.deps.db.prepare('DELETE FROM windows WHERE id = ?').run(id);
  }

  private save(w: Window): Window {
    this.deps.db
      .prepare(`INSERT INTO windows (id, bounds, project_ids, active_project_id, layout, updated_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET bounds = excluded.bounds, project_ids = excluded.project_ids,
        active_project_id = excluded.active_project_id, layout = excluded.layout, updated_at = excluded.updated_at`)
      .run(w.id, JSON.stringify(w.bounds), JSON.stringify(w.projectIds), w.activeProjectId, JSON.stringify(w.layout), this.deps.now());
    return w;
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run test/window-service.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add apps/host
git commit -m "feat(host): window registry with layout persistence"
```

---

### Task 14: `AttentionService`

**Files:**
- Create: `apps/host/src/attention/attention-service.ts`
- Test: `apps/host/test/attention-service.test.ts`

**Interfaces:**
- Consumes: `HostDeps`; `seedProject` and `sessionFixture` (test helpers).
- Produces:
```ts
export function attentionKindFor(status: SessionStatus, hasPendingPermission: boolean): AttentionKind | null;
export class AttentionService {
  constructor(deps: HostDeps);
  list(): Attention[];   // oldest first
  sync(session: Pick<Session, 'id' | 'projectId' | 'status'>, hasPendingPermission: boolean): void;
  dismiss(sessionId: string): void;
}
```
Rules (spec §6): `needs_you` with a pending permission maps to `permission`, and `needs_you` without one maps to `question`. `done` maps to `done`, `error` to `error`, and `idle` or `working` clears the item. `since` is kept while the kind stays the same. Every change broadcasts `attention.changed` with the full list.

- [ ] **Step 1: Write the failing test**

`apps/host/test/attention-service.test.ts`:
```ts
import { afterEach, describe, expect, it } from 'vitest';
import { AttentionService, attentionKindFor } from '../src/attention/attention-service.js';
import { makeTestEnv, seedProject, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env?.cleanup());

function seedSession(id: string): void {
  env.deps.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at)
    VALUES (?, 'p1', 'personal', 'claude', 't', 'idle', 1, 1, 1)`).run(id);
}

describe('attentionKindFor', () => {
  it.each([
    ['needs_you', true, 'permission'],
    ['needs_you', false, 'question'],
    ['done', false, 'done'],
    ['error', false, 'error'],
    ['working', false, null],
    ['idle', true, null],
  ] as const)('%s (pending=%s) → %s', (status, pending, kind) => {
    expect(attentionKindFor(status, pending)).toBe(kind);
  });
});

describe('AttentionService', () => {
  it('raises, keeps since while unchanged, switches kind and clears', () => {
    env = makeTestEnv();
    seedProject(env.deps.db);
    seedSession('s1');
    const attention = new AttentionService(env.deps);
    attention.sync({ id: 's1', projectId: 'p1', status: 'needs_you' }, true);
    expect(attention.list()).toEqual([{ sessionId: 's1', projectId: 'p1', kind: 'permission', since: 1000 }]);
    env.tick(50);
    attention.sync({ id: 's1', projectId: 'p1', status: 'needs_you' }, true);
    expect(attention.list()[0]!.since).toBe(1000);
    attention.sync({ id: 's1', projectId: 'p1', status: 'done' }, false);
    expect(attention.list()).toEqual([{ sessionId: 's1', projectId: 'p1', kind: 'done', since: 1050 }]);
    attention.sync({ id: 's1', projectId: 'p1', status: 'working' }, false);
    expect(attention.list()).toEqual([]);
    expect(env.eventsOf('attention.changed').map((e) => e.items.length)).toEqual([1, 1, 0]);
  });

  it('orders oldest first and dismisses', () => {
    env = makeTestEnv();
    seedProject(env.deps.db);
    seedSession('s1');
    seedSession('s2');
    const attention = new AttentionService(env.deps);
    attention.sync({ id: 's2', projectId: 'p1', status: 'error' }, false);
    env.tick(5);
    attention.sync({ id: 's1', projectId: 'p1', status: 'done' }, false);
    expect(attention.list().map((a) => a.sessionId)).toEqual(['s2', 's1']);
    attention.dismiss('s2');
    expect(attention.list().map((a) => a.sessionId)).toEqual(['s1']);
    attention.dismiss('missing');
    expect(env.eventsOf('attention.changed')).toHaveLength(3);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run test/attention-service.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Write `attention-service.ts`**

`apps/host/src/attention/attention-service.ts`:
```ts
import type { Attention, AttentionKind, Session, SessionStatus } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';

interface AttentionRow { session_id: string; project_id: string; kind: AttentionKind; since: number }

const toAttention = (r: AttentionRow): Attention => ({ sessionId: r.session_id, projectId: r.project_id, kind: r.kind, since: r.since });

export function attentionKindFor(status: SessionStatus, hasPendingPermission: boolean): AttentionKind | null {
  switch (status) {
    case 'needs_you':
      return hasPendingPermission ? 'permission' : 'question';
    case 'done':
      return 'done';
    case 'error':
      return 'error';
    default:
      return null;
  }
}

export class AttentionService {
  constructor(private readonly deps: HostDeps) {}

  list(): Attention[] {
    return (this.deps.db.prepare('SELECT * FROM attention ORDER BY since ASC, session_id ASC').all() as AttentionRow[]).map(toAttention);
  }

  sync(session: Pick<Session, 'id' | 'projectId' | 'status'>, hasPendingPermission: boolean): void {
    const kind = attentionKindFor(session.status, hasPendingPermission);
    const current = this.deps.db.prepare('SELECT * FROM attention WHERE session_id = ?').get(session.id) as AttentionRow | undefined;
    if (kind === null) {
      if (current) this.remove(session.id);
      return;
    }
    if (current?.kind === kind) return;
    this.deps.db
      .prepare(`INSERT INTO attention (session_id, project_id, kind, since) VALUES (?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET project_id = excluded.project_id, kind = excluded.kind, since = excluded.since`)
      .run(session.id, session.projectId, kind, this.deps.now());
    this.changed();
  }

  dismiss(sessionId: string): void {
    this.remove(sessionId);
  }

  private remove(sessionId: string): void {
    const res = this.deps.db.prepare('DELETE FROM attention WHERE session_id = ?').run(sessionId);
    if (res.changes > 0) this.changed();
  }

  private changed(): void {
    this.deps.broadcast('attention.changed', { items: this.list() });
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run test/attention-service.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add apps/host
git commit -m "feat(host): attention derivation and persistence"
```

---

### Task 15: `SessionDriver` contract, `Emitter`, `FakeDriver`

**Files:**
- Create: `apps/host/src/util/emitter.ts`, `apps/host/src/sessions/driver.ts`, `apps/host/src/sessions/fake-driver.ts`
- Test: `apps/host/test/fake-driver.test.ts`

**Interfaces:**
- Consumes: protocol types.
- Produces (the adapter plans implement this):
```ts
export interface DriverStartOptions { sessionId: string; cwd: string; env: Record<string, string>; model?: string | undefined; permissionMode?: PermissionMode | undefined }
export interface ResumeFrom { providerSessionId: string; fork: boolean }
export interface DriverMessage { id: string; role: Role; parts: Part[]; ts?: number | undefined; partial?: boolean | undefined }
export type DriverEvent =
  | { type: 'provider_session'; providerSessionId: string }
  | { type: 'message'; message: DriverMessage }
  | { type: 'permission_request'; permission: { id: string; tool: string; input: unknown; suggestions?: unknown[] | undefined } }
  | { type: 'working' }
  | { type: 'turn_end'; endedWithQuestion: boolean }
  | { type: 'error'; message: string }
  | { type: 'exit' };
export interface SessionDriver {
  readonly kind: SessionKind;
  start(opts: DriverStartOptions): Promise<void>;
  resume(opts: DriverStartOptions, from: ResumeFrom): Promise<void>;
  send(input: UserInput): Promise<void>;
  interrupt(): Promise<void>;
  answerPermission(permissionId: string, decision: PermissionDecision): Promise<void>;
  setModel(model: string): Promise<void>;
  setMode(mode: PermissionMode): Promise<void>;
  stop(): Promise<void>;
  onEvent(listener: (event: DriverEvent) => void): () => void;
}
export type DriverFactory = () => SessionDriver;
export type DriverRegistry = Partial<Record<SessionKind, DriverFactory>>;
export class Emitter<T> { on(listener): () => void; emit(value: T): void }
export class FakeDriver implements SessionDriver {
  constructor(opts?: { kind?: SessionKind; autoReply?: boolean });
  readonly calls: Array<{ method: string; args: unknown[] }>;
  started: DriverStartOptions | null; resumedFrom: ResumeFrom | null;
  failStart: Error | null; failResume: Error | null; autoReply: boolean;
  emit(event: DriverEvent): void;
}
```
Driver obligations:
- The host persists the user's own message. Drivers must not echo it.
- Emit `provider_session` as soon as the provider id is known.
- Re-emit `message` with the same id while streaming, using `partial: true` until the message is final.
- Emit `turn_end` after every turn, including interrupts.
- Emit `exit` only when the process dies unexpectedly. `stop()` must not cause `exit`.

- [ ] **Step 1: Write the failing test**

`apps/host/test/fake-driver.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import type { DriverEvent } from '../src/sessions/driver.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { Emitter } from '../src/util/emitter.js';

const opts = { sessionId: 's1', cwd: '/tmp', env: {} };

describe('Emitter', () => {
  it('delivers until unsubscribed', () => {
    const e = new Emitter<number>();
    const got: number[] = [];
    const off = e.on((n) => got.push(n));
    e.emit(1);
    off();
    e.emit(2);
    expect(got).toEqual([1]);
  });
});

describe('FakeDriver', () => {
  it('reports a provider session on start and records calls', async () => {
    const d = new FakeDriver();
    const events: DriverEvent[] = [];
    d.onEvent((e) => events.push(e));
    await d.start(opts);
    await d.setModel('default');
    expect(events).toEqual([{ type: 'provider_session', providerSessionId: 'fake-s1' }]);
    expect(d.calls.map((c) => c.method)).toEqual(['start', 'setModel']);
    expect(d.started).toEqual(opts);
  });

  it('auto-replies with working, an assistant echo and turn_end', async () => {
    const d = new FakeDriver({ autoReply: true });
    const events: DriverEvent[] = [];
    d.onEvent((e) => events.push(e));
    await d.send({ text: 'done?' });
    expect(events.map((e) => e.type)).toEqual(['working', 'message', 'turn_end']);
    expect(events[2]).toEqual({ type: 'turn_end', endedWithQuestion: true });
  });

  it('can be told to fail start or resume, and reports fork ids', async () => {
    const d = new FakeDriver();
    d.failResume = new Error('no transcript');
    await expect(d.resume(opts, { providerSessionId: 'x', fork: false })).rejects.toThrow('no transcript');
    const f = new FakeDriver();
    const events: DriverEvent[] = [];
    f.onEvent((e) => events.push(e));
    await f.resume(opts, { providerSessionId: 'src', fork: true });
    expect(events).toEqual([{ type: 'provider_session', providerSessionId: 'fake-fork-s1' }]);
    expect(f.resumedFrom).toEqual({ providerSessionId: 'src', fork: true });
    const g = new FakeDriver();
    g.failStart = new Error('boom');
    await expect(g.start(opts)).rejects.toThrow('boom');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run test/fake-driver.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Write the three files**

`apps/host/src/util/emitter.ts`:
```ts
export class Emitter<T> {
  private readonly listeners = new Set<(value: T) => void>();

  on(listener: (value: T) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  emit(value: T): void {
    for (const listener of [...this.listeners]) listener(value);
  }
}
```

`apps/host/src/sessions/driver.ts`:
```ts
import type { Part, PermissionDecision, PermissionMode, Role, SessionKind, UserInput } from '@idx/protocol/schemas';

export interface DriverStartOptions {
  sessionId: string;
  cwd: string;
  /** Profile env applied to the provider subprocess (spec §6). */
  env: Record<string, string>;
  model?: string | undefined;
  permissionMode?: PermissionMode | undefined;
}

export interface ResumeFrom {
  providerSessionId: string;
  fork: boolean;
}

export interface DriverMessage {
  /** Stable across streaming re-sends. */
  id: string;
  role: Role;
  parts: Part[];
  ts?: number | undefined;
  /** true = broadcast only, not persisted; send a final copy without it. */
  partial?: boolean | undefined;
}

export type DriverEvent =
  | { type: 'provider_session'; providerSessionId: string }
  | { type: 'message'; message: DriverMessage }
  | { type: 'permission_request'; permission: { id: string; tool: string; input: unknown; suggestions?: unknown[] | undefined } }
  | { type: 'working' }
  | { type: 'turn_end'; endedWithQuestion: boolean }
  | { type: 'error'; message: string }
  | { type: 'exit' };

export interface SessionDriver {
  readonly kind: SessionKind;
  start(opts: DriverStartOptions): Promise<void>;
  resume(opts: DriverStartOptions, from: ResumeFrom): Promise<void>;
  send(input: UserInput): Promise<void>;
  interrupt(): Promise<void>;
  answerPermission(permissionId: string, decision: PermissionDecision): Promise<void>;
  setModel(model: string): Promise<void>;
  setMode(mode: PermissionMode): Promise<void>;
  stop(): Promise<void>;
  onEvent(listener: (event: DriverEvent) => void): () => void;
}

export type DriverFactory = () => SessionDriver;
export type DriverRegistry = Partial<Record<SessionKind, DriverFactory>>;
```

`apps/host/src/sessions/fake-driver.ts`:
```ts
import { randomUUID } from 'node:crypto';
import type { PermissionDecision, PermissionMode, SessionKind, UserInput } from '@idx/protocol/schemas';
import { Emitter } from '../util/emitter.js';
import type { DriverEvent, DriverStartOptions, ResumeFrom, SessionDriver } from './driver.js';

/** Deterministic in-process driver for tests and `IDX_FAKE_DRIVER=1` dev runs. */
export class FakeDriver implements SessionDriver {
  readonly kind: SessionKind;
  readonly calls: Array<{ method: string; args: unknown[] }> = [];
  started: DriverStartOptions | null = null;
  resumedFrom: ResumeFrom | null = null;
  failStart: Error | null = null;
  failResume: Error | null = null;
  autoReply: boolean;
  private readonly events = new Emitter<DriverEvent>();

  constructor(opts: { kind?: SessionKind; autoReply?: boolean } = {}) {
    this.kind = opts.kind ?? 'claude';
    this.autoReply = opts.autoReply ?? false;
  }

  async start(opts: DriverStartOptions): Promise<void> {
    this.record('start', opts);
    if (this.failStart) throw this.failStart;
    this.started = opts;
    this.emit({ type: 'provider_session', providerSessionId: `fake-${opts.sessionId}` });
  }

  async resume(opts: DriverStartOptions, from: ResumeFrom): Promise<void> {
    this.record('resume', opts, from);
    if (this.failResume) throw this.failResume;
    this.started = opts;
    this.resumedFrom = from;
    this.emit({
      type: 'provider_session',
      providerSessionId: from.fork ? `fake-fork-${opts.sessionId}` : from.providerSessionId,
    });
  }

  async send(input: UserInput): Promise<void> {
    this.record('send', input);
    if (!this.autoReply) return;
    this.emit({ type: 'working' });
    this.emit({ type: 'message', message: { id: `a-${randomUUID()}`, role: 'assistant', parts: [{ type: 'text', text: `echo: ${input.text}` }] } });
    this.emit({ type: 'turn_end', endedWithQuestion: input.text.trim().endsWith('?') });
  }

  async interrupt(): Promise<void> { this.record('interrupt'); }
  async answerPermission(permissionId: string, decision: PermissionDecision): Promise<void> { this.record('answerPermission', permissionId, decision); }
  async setModel(model: string): Promise<void> { this.record('setModel', model); }
  async setMode(mode: PermissionMode): Promise<void> { this.record('setMode', mode); }
  async stop(): Promise<void> { this.record('stop'); }

  onEvent(listener: (event: DriverEvent) => void): () => void {
    return this.events.on(listener);
  }

  /** Tests drive arbitrary provider behaviour through this. */
  emit(event: DriverEvent): void {
    this.events.emit(event);
  }

  private record(method: string, ...args: unknown[]): void {
    this.calls.push({ method, args });
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run test/fake-driver.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add apps/host
git commit -m "feat(host): SessionDriver contract and FakeDriver"
```

---

### Task 16: `SessionStore` (SQL for sessions, messages, permissions)

**Files:**
- Create: `apps/host/src/sessions/session-store.ts`
- Test: `apps/host/test/session-store.test.ts`

**Interfaces:**
- Consumes: `Db`, protocol types.
- Produces:
```ts
export type SessionPatch = { title?; status?; providerSessionId?; model?; permissionMode?; lastError?; updatedAt?; lastEventAt?; pinned?; archived?; profileId? } // an explicit undefined writes NULL
export class SessionStore {
  constructor(db: Db);
  insertSession(s: Session): void;
  getSession(id: string): Session | undefined;
  listSessions(opts: { projectId?: string | undefined; includeArchived?: boolean | undefined }): Session[]; // lastEventAt desc
  updateSession(id: string, patch: SessionPatch): Session;
  recentResumable(kind: SessionKind, limit: number): Session[]; // not archived, has providerSessionId, lastEventAt desc
  upsertMessage(m: Message): Message;   // keeps the original ts on update
  listMessages(sessionId: string, opts: { beforeTs?: number | undefined; limit: number }): Message[]; // newest page, ascending
  copyMessages(fromSessionId: string, toSessionId: string): void;     // new ids `${to}:${old}`
  insertPermission(p: Permission): void;
  getPermission(id: string): Permission | undefined;
  resolvePermission(id: string, decision: PermissionDecision): Permission;
  pendingPermissions(sessionId: string): Permission[];
}
```

- [ ] **Step 1: Write the failing test**

`apps/host/test/session-store.test.ts`:
```ts
import { afterEach, describe, expect, it } from 'vitest';
import { SessionStore } from '../src/sessions/session-store.js';
import { makeTestEnv, seedProject, sessionFixture, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());

function setup(): SessionStore {
  env = makeTestEnv();
  seedProject(env.deps.db, 'p1');
  seedProject(env.deps.db, 'p2', '/tmp/p2');
  return new SessionStore(env.deps.db);
}

describe('SessionStore sessions', () => {
  it('round-trips and omits null optionals', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    expect(store.getSession('s1')).toEqual(sessionFixture());
    store.insertSession(sessionFixture({ id: 's2', providerSessionId: 'prov', model: 'default', permissionMode: 'plan' }));
    expect(store.getSession('s2')).toMatchObject({ providerSessionId: 'prov', model: 'default', permissionMode: 'plan' });
  });

  it('patches only given keys and writes NULL for explicit undefined', () => {
    const store = setup();
    store.insertSession(sessionFixture({ lastError: 'x', model: 'm' }));
    const s = store.updateSession('s1', { status: 'error', lastError: undefined, archived: true });
    expect(s.status).toBe('error');
    expect(s.archived).toBe(true);
    expect(s.model).toBe('m');
    expect('lastError' in s).toBe(false);
  });

  it('filters, orders and picks recent resumable sessions', () => {
    const store = setup();
    store.insertSession(sessionFixture({ id: 'a', lastEventAt: 10, providerSessionId: 'pa' }));
    store.insertSession(sessionFixture({ id: 'b', lastEventAt: 30, providerSessionId: 'pb', projectId: 'p2' }));
    store.insertSession(sessionFixture({ id: 'c', lastEventAt: 20 }));
    store.insertSession(sessionFixture({ id: 'd', lastEventAt: 40, providerSessionId: 'pd', archived: true }));
    store.insertSession(sessionFixture({ id: 'e', lastEventAt: 50, providerSessionId: 'pe', kind: 'shell' }));
    expect(store.listSessions({}).map((s) => s.id)).toEqual(['e', 'b', 'c', 'a']);
    expect(store.listSessions({ projectId: 'p1', includeArchived: true }).map((s) => s.id)).toEqual(['e', 'd', 'c', 'a']);
    expect(store.recentResumable('claude', 8).map((s) => s.id)).toEqual(['b', 'a']);
    expect(store.recentResumable('claude', 1).map((s) => s.id)).toEqual(['b']);
  });
});

describe('SessionStore messages and permissions', () => {
  it('upserts messages keeping the first ts and pages newest-first', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    store.upsertMessage({ id: 'm1', sessionId: 's1', role: 'assistant', parts: [{ type: 'text', text: 'he' }], ts: 5 });
    const m = store.upsertMessage({ id: 'm1', sessionId: 's1', role: 'assistant', parts: [{ type: 'text', text: 'hello' }], ts: 9 });
    expect(m).toEqual({ id: 'm1', sessionId: 's1', role: 'assistant', parts: [{ type: 'text', text: 'hello' }], ts: 5 });
    for (let i = 0; i < 5; i++) store.upsertMessage({ id: `n${i}`, sessionId: 's1', role: 'user', parts: [], ts: 10 + i });
    expect(store.listMessages('s1', { limit: 3 }).map((x) => x.id)).toEqual(['n2', 'n3', 'n4']);
    expect(store.listMessages('s1', { beforeTs: 12, limit: 10 }).map((x) => x.id)).toEqual(['m1', 'n0', 'n1']);
  });

  it('copies messages to a fork with new ids', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    store.insertSession(sessionFixture({ id: 's2' }));
    store.upsertMessage({ id: 'm1', sessionId: 's1', role: 'user', parts: [{ type: 'text', text: 'hi' }], ts: 5 });
    store.copyMessages('s1', 's2');
    expect(store.listMessages('s2', { limit: 10 })).toEqual([{ id: 's2:m1', sessionId: 's2', role: 'user', parts: [{ type: 'text', text: 'hi' }], ts: 5 }]);
  });

  it('tracks pending and resolved permissions', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    store.insertPermission({ id: 'x', sessionId: 's1', tool: 'Bash', input: { cmd: 'ls' }, ts: 1 });
    store.insertPermission({ id: 'y', sessionId: 's1', tool: 'Edit', input: null, suggestions: ['a'], ts: 2 });
    expect(store.pendingPermissions('s1').map((p) => p.id)).toEqual(['x', 'y']);
    expect(store.resolvePermission('x', 'always')).toMatchObject({ id: 'x', resolvedAs: 'always', input: { cmd: 'ls' } });
    expect(store.pendingPermissions('s1').map((p) => p.id)).toEqual(['y']);
    expect(store.getPermission('y')).toEqual({ id: 'y', sessionId: 's1', tool: 'Edit', input: null, suggestions: ['a'], ts: 2 });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run test/session-store.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Write `session-store.ts`**

`apps/host/src/sessions/session-store.ts`:
```ts
import type {
  Message, Part, Permission, PermissionDecision, PermissionMode, Role, Session, SessionKind, SessionStatus,
} from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

interface SessionRow {
  id: string; project_id: string; profile_id: string; kind: SessionKind; title: string; status: SessionStatus;
  provider_session_id: string | null; model: string | null; permission_mode: PermissionMode | null; last_error: string | null;
  created_at: number; updated_at: number; last_event_at: number; pinned: number; archived: number;
}
interface MessageRow { id: string; session_id: string; role: Role; parts: string; ts: number }
interface PermissionRow { id: string; session_id: string; tool: string; input: string; suggestions: string | null; resolved_as: PermissionDecision | null; ts: number }

const COLUMNS = {
  title: 'title', status: 'status', providerSessionId: 'provider_session_id', model: 'model',
  permissionMode: 'permission_mode', lastError: 'last_error', updatedAt: 'updated_at', lastEventAt: 'last_event_at',
  pinned: 'pinned', archived: 'archived', profileId: 'profile_id',
} as const;

export type SessionPatch = { [K in keyof typeof COLUMNS]?: Session[K] | undefined };

const toSqlValue = (v: unknown): string | number | null =>
  v === undefined || v === null ? null : typeof v === 'boolean' ? (v ? 1 : 0) : (v as string | number);

function toSession(r: SessionRow): Session {
  return {
    id: r.id, projectId: r.project_id, profileId: r.profile_id, kind: r.kind, title: r.title, status: r.status,
    ...(r.provider_session_id === null ? {} : { providerSessionId: r.provider_session_id }),
    ...(r.model === null ? {} : { model: r.model }),
    ...(r.permission_mode === null ? {} : { permissionMode: r.permission_mode }),
    ...(r.last_error === null ? {} : { lastError: r.last_error }),
    createdAt: r.created_at, updatedAt: r.updated_at, lastEventAt: r.last_event_at,
    pinned: r.pinned === 1, archived: r.archived === 1,
  };
}

const toMessage = (r: MessageRow): Message => ({ id: r.id, sessionId: r.session_id, role: r.role, parts: JSON.parse(r.parts) as Part[], ts: r.ts });

function toPermission(r: PermissionRow): Permission {
  return {
    id: r.id, sessionId: r.session_id, tool: r.tool, input: JSON.parse(r.input) as unknown,
    ...(r.suggestions === null ? {} : { suggestions: JSON.parse(r.suggestions) as unknown[] }),
    ...(r.resolved_as === null ? {} : { resolvedAs: r.resolved_as }),
    ts: r.ts,
  };
}

export class SessionStore {
  constructor(private readonly db: Db) {}

  insertSession(s: Session): void {
    this.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, model,
      permission_mode, last_error, created_at, updated_at, last_event_at, pinned, archived)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      s.id, s.projectId, s.profileId, s.kind, s.title, s.status, s.providerSessionId ?? null, s.model ?? null,
      s.permissionMode ?? null, s.lastError ?? null, s.createdAt, s.updatedAt, s.lastEventAt, s.pinned ? 1 : 0, s.archived ? 1 : 0,
    );
  }

  getSession(id: string): Session | undefined {
    const row = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined;
    return row ? toSession(row) : undefined;
  }

  listSessions(opts: { projectId?: string | undefined; includeArchived?: boolean | undefined }): Session[] {
    const where: string[] = [];
    const args: string[] = [];
    if (opts.projectId !== undefined) { where.push('project_id = ?'); args.push(opts.projectId); }
    if (!opts.includeArchived) where.push('archived = 0');
    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    return (this.db.prepare(`SELECT * FROM sessions ${clause} ORDER BY last_event_at DESC, rowid DESC`).all(...args) as SessionRow[]).map(toSession);
  }

  updateSession(id: string, patch: SessionPatch): Session {
    const entries = Object.entries(patch).filter(([k]) => k in COLUMNS) as Array<[keyof typeof COLUMNS, unknown]>;
    if (entries.length > 0) {
      const sets = entries.map(([k]) => `${COLUMNS[k]} = ?`).join(', ');
      this.db.prepare(`UPDATE sessions SET ${sets} WHERE id = ?`).run(...entries.map(([, v]) => toSqlValue(v)), id);
    }
    const s = this.getSession(id);
    if (!s) throw new Error(`Unknown session ${id}`);
    return s;
  }

  recentResumable(kind: SessionKind, limit: number): Session[] {
    return (this.db.prepare(`SELECT * FROM sessions WHERE kind = ? AND archived = 0 AND provider_session_id IS NOT NULL
      ORDER BY last_event_at DESC, rowid DESC LIMIT ?`).all(kind, limit) as SessionRow[]).map(toSession);
  }

  upsertMessage(m: Message): Message {
    this.db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET role = excluded.role, parts = excluded.parts WHERE messages.session_id = excluded.session_id`)
      .run(m.id, m.sessionId, m.role, JSON.stringify(m.parts), m.ts);
    const row = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id) as MessageRow | undefined;
    if (!row || row.session_id !== m.sessionId) throw new Error(`Message id collision: ${m.id}`);
    return toMessage(row);
  }

  listMessages(sessionId: string, opts: { beforeTs?: number | undefined; limit: number }): Message[] {
    const rows = this.db.prepare(`SELECT id, session_id, role, parts, ts FROM (
        SELECT id, session_id, role, parts, ts, rowid AS seq FROM messages
        WHERE session_id = ? AND ts < ? ORDER BY ts DESC, seq DESC LIMIT ?
      ) ORDER BY ts ASC, seq ASC`).all(sessionId, opts.beforeTs ?? Number.MAX_SAFE_INTEGER, opts.limit) as MessageRow[];
    return rows.map(toMessage);
  }

  copyMessages(fromSessionId: string, toSessionId: string): void {
    this.db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts)
      SELECT ? || ':' || id, ?, role, parts, ts FROM messages WHERE session_id = ? ORDER BY ts, rowid`)
      .run(toSessionId, toSessionId, fromSessionId);
  }

  insertPermission(p: Permission): void {
    this.db.prepare('INSERT INTO permissions (id, session_id, tool, input, suggestions, resolved_as, ts) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(p.id, p.sessionId, p.tool, JSON.stringify(p.input ?? null), p.suggestions === undefined ? null : JSON.stringify(p.suggestions), p.resolvedAs ?? null, p.ts);
  }

  getPermission(id: string): Permission | undefined {
    const row = this.db.prepare('SELECT * FROM permissions WHERE id = ?').get(id) as PermissionRow | undefined;
    return row ? toPermission(row) : undefined;
  }

  resolvePermission(id: string, decision: PermissionDecision): Permission {
    this.db.prepare('UPDATE permissions SET resolved_as = ? WHERE id = ?').run(decision, id);
    const p = this.getPermission(id);
    if (!p) throw new Error(`Unknown permission ${id}`);
    return p;
  }

  pendingPermissions(sessionId: string): Permission[] {
    return (this.db.prepare('SELECT * FROM permissions WHERE session_id = ? AND resolved_as IS NULL ORDER BY ts, rowid').all(sessionId) as PermissionRow[]).map(toPermission);
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run test/session-store.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add apps/host
git commit -m "feat(host): session/message/permission store"
```

---

### Task 17: `SessionService` core: create, list, rename, archive, messages

**Files:**
- Create: `apps/host/src/sessions/session-service.ts`, `apps/host/test/session-env.ts`
- Test: `apps/host/test/session-service.test.ts`

**Interfaces:**
- Consumes: `SessionStore`, `ProjectService`, `ProfileService`, `AttentionService`, `DriverRegistry`, `FakeDriver`.
- Produces (Tasks 18–20 extend the same class):
```ts
export interface SessionServiceDeps extends HostDeps { readonly drivers: DriverRegistry; readonly projects: ProjectService; readonly profiles: ProfileService; readonly attention: AttentionService }
export interface CreateSessionInput { projectId: string; kind: SessionKind; profileId?: string | undefined; title?: string | undefined; model?: string | undefined; permissionMode?: PermissionMode | undefined }
export class SessionService {
  constructor(deps: SessionServiceDeps);
  list(opts?: { projectId?: string | undefined; includeArchived?: boolean | undefined }): Session[];
  get(id: string): Session;
  isLive(id: string): boolean;
  create(input: CreateSessionInput): Promise<Session>;   // starts a driver; start failure → status 'error'
  rename(id: string, title: string): Session;
  archive(id: string): Promise<Session>;                 // stops the driver, idle, archived
  messages(id: string, opts?: { beforeTs?: number | undefined; limit?: number | undefined }): { messages: Message[]; pendingPermissions: Permission[] };
}
// test/session-env.ts
export function makeSessionEnv(opts?: { autoReply?: boolean; configure?: (d: FakeDriver) => void }): SessionEnv;
```

- [ ] **Step 1: Write the test environment and the failing test**

`apps/host/test/session-env.ts`:
```ts
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import type { DriverRegistry } from '../src/sessions/driver.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

export interface SessionEnv extends TestEnv {
  made: FakeDriver[];
  profiles: ProfileService;
  projects: ProjectService;
  attention: AttentionService;
  sessions: SessionService;
  projectId: string;
  lastDriver(): FakeDriver;
}

export function makeSessionEnv(opts: { autoReply?: boolean; configure?: (d: FakeDriver) => void } = {}): SessionEnv {
  const env = makeTestEnv();
  const made: FakeDriver[] = [];
  const profiles = new ProfileService(env.deps);
  const projects = new ProjectService(env.deps);
  const attention = new AttentionService(env.deps);
  const drivers: DriverRegistry = {
    claude: () => {
      const d = new FakeDriver({ autoReply: opts.autoReply ?? false });
      opts.configure?.(d);
      made.push(d);
      return d;
    },
  };
  const sessions = new SessionService({ ...env.deps, drivers, projects, profiles, attention });
  const project = projects.create({ path: env.root });
  return {
    ...env, made, profiles, projects, attention, sessions, projectId: project.id,
    lastDriver: () => {
      const d = made.at(-1);
      if (!d) throw new Error('no driver created');
      return d;
    },
  };
}
```

`apps/host/test/session-service.test.ts`:
```ts
import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

describe('SessionService core', () => {
  it('creates a session, starts its driver in the project cwd with the profile env', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', model: 'default' });
    expect(s).toMatchObject({ projectId: env.projectId, profileId: 'personal', kind: 'claude', title: 'New session', status: 'idle', permissionMode: 'ask', model: 'default', providerSessionId: `fake-${s.id}` });
    expect(env.lastDriver().started).toEqual({ sessionId: s.id, cwd: env.root, env: {}, model: 'default', permissionMode: 'ask' });
    expect(env.sessions.isLive(s.id)).toBe(true);
    expect(env.eventsOf('session.event').every((e) => e.sessionId === s.id && e.event.type === 'session')).toBe(true);
  });

  it('refuses kinds without a registered driver and inserts nothing', async () => {
    env = makeSessionEnv();
    await expect(env.sessions.create({ projectId: env.projectId, kind: 'gemini' })).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
    expect(env.sessions.list()).toEqual([]);
  });

  it('marks the session errored when the driver fails to start', async () => {
    env = makeSessionEnv({ configure: (d) => { d.failStart = new Error('cli missing'); } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(s).toMatchObject({ status: 'error', lastError: 'Start failed: cli missing' });
    expect(env.sessions.isLive(s.id)).toBe(false);
    expect(env.attention.list()).toEqual([expect.objectContaining({ sessionId: s.id, kind: 'error' })]);
  });

  it('renames, archives (stopping the driver) and lists', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(env.sessions.rename(s.id, '  Fix login  ').title).toBe('Fix login');
    const archived = await env.sessions.archive(s.id);
    expect(archived).toMatchObject({ archived: true, status: 'idle' });
    expect(env.lastDriver().calls.at(-1)?.method).toBe('stop');
    expect(env.sessions.list()).toEqual([]);
    expect(env.sessions.list({ includeArchived: true })).toHaveLength(1);
  });

  it('returns history and pending permissions; 404s unknown sessions', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(env.sessions.messages(s.id)).toEqual({ messages: [], pendingPermissions: [] });
    expect(() => env.sessions.get('nope')).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run test/session-service.test.ts`
Expected: FAIL, module `../src/sessions/session-service.js` not found.

- [ ] **Step 3: Write `session-service.ts` (core)**

`apps/host/src/sessions/session-service.ts`:
```ts
import { DEFAULT_PROFILE_ID, DEFAULT_SESSION_TITLE, MESSAGE_PAGE_SIZE } from '@idx/protocol/config';
import type {
  Message, Part, Permission, PermissionDecision, PermissionMode, Session, SessionEvent, SessionKind, SessionStatus, UserInput,
} from '@idx/protocol/schemas';
import type { AttentionService } from '../attention/attention-service.js';
import type { HostDeps } from '../context.js';
import { conflict, invalid, notFound } from '../errors.js';
import type { ProfileService } from '../profiles/profile-service.js';
import type { ProjectService } from '../projects/project-service.js';
import { newId } from '../util/ids.js';
import type { DriverEvent, DriverFactory, DriverRegistry, DriverStartOptions, ResumeFrom, SessionDriver } from './driver.js';
import { SessionStore, type SessionPatch } from './session-store.js';

export interface SessionServiceDeps extends HostDeps {
  readonly drivers: DriverRegistry;
  readonly projects: ProjectService;
  readonly profiles: ProfileService;
  readonly attention: AttentionService;
}

export interface CreateSessionInput {
  projectId: string;
  kind: SessionKind;
  profileId?: string | undefined;
  title?: string | undefined;
  model?: string | undefined;
  permissionMode?: PermissionMode | undefined;
}

interface LiveDriver { driver: SessionDriver; unsubscribe: () => void }

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export class SessionService {
  private readonly store: SessionStore;
  private readonly live = new Map<string, LiveDriver>();

  constructor(private readonly deps: SessionServiceDeps) {
    this.store = new SessionStore(deps.db);
  }

  list(opts: { projectId?: string | undefined; includeArchived?: boolean | undefined } = {}): Session[] {
    return this.store.listSessions(opts);
  }

  get(id: string): Session {
    const s = this.store.getSession(id);
    if (!s) throw notFound('session', id);
    return s;
  }

  isLive(id: string): boolean {
    return this.live.has(id);
  }

  async create(input: CreateSessionInput): Promise<Session> {
    this.factoryFor(input.kind);
    const project = this.deps.projects.get(input.projectId);
    const profile = this.deps.profiles.get(input.profileId ?? DEFAULT_PROFILE_ID);
    const now = this.deps.now();
    const session: Session = {
      id: newId(), projectId: project.id, profileId: profile.id, kind: input.kind,
      title: input.title?.trim() || DEFAULT_SESSION_TITLE, status: 'idle',
      model: input.model, permissionMode: input.permissionMode ?? 'ask',
      createdAt: now, updatedAt: now, lastEventAt: now, pinned: false, archived: false,
    };
    this.store.insertSession(session);
    this.emit(session.id, { type: 'session', session: this.get(session.id) });
    try {
      await this.launch(session, null);
    } catch (err) {
      return this.setStatus(session.id, 'error', `Start failed: ${errorMessage(err)}`);
    }
    return this.get(session.id);
  }

  rename(id: string, title: string): Session {
    this.get(id);
    return this.update(id, { title: title.trim() });
  }

  async archive(id: string): Promise<Session> {
    this.get(id);
    await this.stop(id);
    this.setStatus(id, 'idle');
    return this.update(id, { archived: true });
  }

  messages(id: string, opts: { beforeTs?: number | undefined; limit?: number | undefined } = {}): { messages: Message[]; pendingPermissions: Permission[] } {
    this.get(id);
    return {
      messages: this.store.listMessages(id, { beforeTs: opts.beforeTs, limit: opts.limit ?? MESSAGE_PAGE_SIZE }),
      pendingPermissions: this.store.pendingPermissions(id),
    };
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.live.keys()].map((id) => this.stop(id)));
  }

  // ---- internals ----

  private factoryFor(kind: SessionKind): DriverFactory {
    const factory = this.deps.drivers[kind];
    if (!factory) throw invalid(`No driver registered for ${kind} sessions`);
    return factory;
  }

  private async launch(session: Session, from: ResumeFrom | null): Promise<void> {
    const driver = this.factoryFor(session.kind)();
    const unsubscribe = driver.onEvent((event) => this.onDriverEvent(session.id, event));
    this.live.set(session.id, { driver, unsubscribe });
    const project = this.deps.projects.get(session.projectId);
    const profile = this.deps.profiles.get(session.profileId);
    const opts: DriverStartOptions = {
      sessionId: session.id, cwd: project.path, env: { ...profile.env },
      model: session.model, permissionMode: session.permissionMode,
    };
    try {
      if (from) await driver.resume(opts, from);
      else await driver.start(opts);
    } catch (err) {
      unsubscribe();
      this.live.delete(session.id);
      throw err;
    }
  }

  private async stop(id: string): Promise<void> {
    const entry = this.live.get(id);
    if (!entry) return;
    this.live.delete(id);
    entry.unsubscribe();
    try {
      await entry.driver.stop();
    } catch (err) {
      this.deps.log(`driver stop failed for ${id}`, err);
    }
  }

  private requireLive(id: string): SessionDriver {
    const entry = this.live.get(id);
    if (!entry) throw conflict('Session is not running; resume it first');
    return entry.driver;
  }

  private onDriverEvent(sessionId: string, event: DriverEvent): void {
    // Task 18 fills this in. Until then only provider ids are recorded.
    if (event.type === 'provider_session') this.update(sessionId, { providerSessionId: event.providerSessionId });
  }

  private update(id: string, patch: SessionPatch): Session {
    const session = this.store.updateSession(id, { ...patch, updatedAt: this.deps.now() });
    this.emit(id, { type: 'session', session });
    return session;
  }

  private setStatus(id: string, status: SessionStatus, error?: string): Session {
    const before = this.get(id);
    const now = this.deps.now();
    const session = this.store.updateSession(id, {
      status, lastError: status === 'error' ? error : undefined, updatedAt: now, lastEventAt: now,
    });
    if (before.status !== status || before.lastError !== session.lastError) {
      this.emit(id, { type: 'status', status, ...(status === 'error' && error !== undefined ? { error } : {}) });
    }
    if (before.status !== status) {
      this.deps.attention.sync(session, this.store.pendingPermissions(id).length > 0);
    }
    return session;
  }

  private emit(sessionId: string, event: SessionEvent): void {
    this.deps.broadcast('session.event', { sessionId, event });
  }
}
```
(`Part`, `PermissionDecision` and `UserInput` are imported now and used in Tasks 18–19. If the linter complains about unused imports before then, add them in those tasks instead.)

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run test/session-service.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add apps/host
git commit -m "feat(host): session service create/list/rename/archive"
```

---

### Task 18: `SessionService` driver-event handling (persist + fan-out + status + attention)

**Files:**
- Modify: `apps/host/src/sessions/session-service.ts` (replace `onDriverEvent`)
- Test: `apps/host/test/session-events.test.ts`

**Interfaces:**
- Consumes: `DriverEvent` (Task 15).
- Produces the status rules:
  - `working` sets status `working`.
  - `permission_request` inserts a Permission, broadcasts `{type:'permission'}` and sets `needs_you`.
  - `turn_end` sets `needs_you` if any permission is pending or the turn ended with a question, and `done` otherwise.
  - `error` sets `error` with `lastError`.
  - `exit` drops the live driver. If the session was `working` or `needs_you`, it sets `error`.
  - Non-partial `message` events are upserted. All `message` events are broadcast.
  - A driver event that fails is logged and never crashes the host.

- [ ] **Step 1: Write the failing test**

`apps/host/test/session-events.test.ts`:
```ts
import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

async function started() {
  env = makeSessionEnv();
  const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
  env.events.length = 0;
  return { s, d: env.lastDriver() };
}

describe('driver events', () => {
  it('broadcasts partial messages without persisting, then persists the final one', async () => {
    const { s, d } = await started();
    d.emit({ type: 'message', message: { id: 'm1', role: 'assistant', parts: [{ type: 'text', text: 'Hel' }], partial: true } });
    expect(env.sessions.messages(s.id).messages).toEqual([]);
    env.tick(3);
    d.emit({ type: 'message', message: { id: 'm1', role: 'assistant', parts: [{ type: 'text', text: 'Hello' }] } });
    expect(env.sessions.messages(s.id).messages).toEqual([{ id: 'm1', sessionId: s.id, role: 'assistant', parts: [{ type: 'text', text: 'Hello' }], ts: 1003 }]);
    expect(env.eventsOf('session.event').filter((e) => e.event.type === 'message')).toHaveLength(2);
  });

  it('turns a permission request into needs_you + permission attention', async () => {
    const { s, d } = await started();
    d.emit({ type: 'working' });
    d.emit({ type: 'permission_request', permission: { id: 'perm1', tool: 'Bash', input: { cmd: 'rm -rf x' } } });
    expect(env.sessions.get(s.id).status).toBe('needs_you');
    expect(env.sessions.messages(s.id).pendingPermissions).toEqual([{ id: 'perm1', sessionId: s.id, tool: 'Bash', input: { cmd: 'rm -rf x' }, ts: 1000 }]);
    expect(env.attention.list()).toEqual([expect.objectContaining({ sessionId: s.id, kind: 'permission' })]);
    const types = env.eventsOf('session.event').map((e) => (e.event.type === 'status' ? `status:${e.event.status}` : e.event.type));
    expect(types).toEqual(['status:working', 'permission', 'status:needs_you']);
  });

  it('ends turns as done or needs_you(question)', async () => {
    const { s, d } = await started();
    d.emit({ type: 'working' });
    d.emit({ type: 'turn_end', endedWithQuestion: false });
    expect(env.sessions.get(s.id).status).toBe('done');
    expect(env.attention.list()[0]?.kind).toBe('done');
    d.emit({ type: 'working' });
    expect(env.attention.list()).toEqual([]);
    d.emit({ type: 'turn_end', endedWithQuestion: true });
    expect(env.attention.list()[0]?.kind).toBe('question');
  });

  it('records errors and unexpected exits', async () => {
    const { s, d } = await started();
    d.emit({ type: 'error', message: 'rate limited' });
    expect(env.sessions.get(s.id)).toMatchObject({ status: 'error', lastError: 'rate limited' });
    d.emit({ type: 'working' });
    d.emit({ type: 'exit' });
    expect(env.sessions.isLive(s.id)).toBe(false);
    expect(env.sessions.get(s.id)).toMatchObject({ status: 'error', lastError: 'Session process exited unexpectedly' });
  });

  it('survives a bad driver event', async () => {
    const { s, d } = await started();
    d.emit({ type: 'permission_request', permission: { id: 'dup', tool: 'Bash', input: {} } });
    expect(() => d.emit({ type: 'permission_request', permission: { id: 'dup', tool: 'Bash', input: {} } })).not.toThrow();
    expect(env.sessions.get(s.id).status).toBe('needs_you');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run test/session-events.test.ts`
Expected: FAIL. Messages are not persisted and statuses don't change.

- [ ] **Step 3: Replace `onDriverEvent` in `session-service.ts`**

```ts
  private onDriverEvent(sessionId: string, event: DriverEvent): void {
    try {
      this.applyDriverEvent(sessionId, event);
    } catch (err) {
      this.deps.log(`failed to apply ${event.type} for session ${sessionId}`, err);
    }
  }

  private applyDriverEvent(sessionId: string, event: DriverEvent): void {
    switch (event.type) {
      case 'provider_session':
        this.update(sessionId, { providerSessionId: event.providerSessionId });
        return;
      case 'message': {
        const message: Message = {
          id: event.message.id, sessionId, role: event.message.role, parts: event.message.parts,
          ts: event.message.ts ?? this.deps.now(),
        };
        const out = event.message.partial ? message : this.store.upsertMessage(message);
        this.store.updateSession(sessionId, { lastEventAt: this.deps.now() });
        this.emit(sessionId, { type: 'message', message: out });
        return;
      }
      case 'permission_request': {
        const permission: Permission = {
          id: event.permission.id, sessionId, tool: event.permission.tool, input: event.permission.input,
          ...(event.permission.suggestions === undefined ? {} : { suggestions: event.permission.suggestions }),
          ts: this.deps.now(),
        };
        this.store.insertPermission(permission);
        this.emit(sessionId, { type: 'permission', permission });
        this.setStatus(sessionId, 'needs_you');
        return;
      }
      case 'working':
        this.setStatus(sessionId, 'working');
        return;
      case 'turn_end': {
        const pending = this.store.pendingPermissions(sessionId).length > 0;
        this.setStatus(sessionId, pending || event.endedWithQuestion ? 'needs_you' : 'done');
        return;
      }
      case 'error':
        this.setStatus(sessionId, 'error', event.message);
        return;
      case 'exit': {
        const entry = this.live.get(sessionId);
        if (entry) {
          entry.unsubscribe();
          this.live.delete(sessionId);
        }
        const s = this.get(sessionId);
        if (s.status === 'working' || s.status === 'needs_you') {
          this.setStatus(sessionId, 'error', 'Session process exited unexpectedly');
        }
        return;
      }
    }
  }
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @idx/host exec vitest run test/session-events.test.ts test/session-service.test.ts`
Expected: PASS (10 tests).

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add apps/host
git commit -m "feat(host): persist and fan out driver events with status and attention"
```

---

### Task 19: `SessionService`: send, interrupt, answerPermission, setModel, setMode

**Files:**
- Modify: `apps/host/src/sessions/session-service.ts` (add public methods after `messages`)
- Test: `apps/host/test/session-commands.test.ts`

**Interfaces:**
- Consumes: Tasks 17–18.
- Produces:
```ts
send(id: string, input: UserInput): Promise<{ messageId: string }>; // persists the user message, sets status working, auto-resumes if not live
interrupt(id: string): Promise<void>;                               // no-op if not live
answerPermission(id: string, permissionId: string, decision: PermissionDecision): Promise<Permission>;
setModel(id: string, model: string): Promise<Session>;
setMode(id: string, mode: PermissionMode): Promise<Session>;
```
`send` calls `resume`, which Task 20 adds. Task 19's tests only call `send` on live sessions, so Task 19 adds a temporary `resume` that throws. Task 20 replaces it.

- [ ] **Step 1: Write the failing test**

`apps/host/test/session-commands.test.ts`:
```ts
import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

describe('session commands', () => {
  it('send persists the user message (text + images), goes working, and forwards to the driver', async () => {
    env = makeSessionEnv({ autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const { messageId } = await env.sessions.send(s.id, { text: 'hi', images: ['/tmp/shot.png'] });
    const history = env.sessions.messages(s.id).messages;
    expect(history[0]).toEqual({ id: messageId, sessionId: s.id, role: 'user', parts: [{ type: 'text', text: 'hi' }, { type: 'image', path: '/tmp/shot.png' }], ts: 1000 });
    expect(history[1]?.role).toBe('assistant');
    expect(env.lastDriver().calls.find((c) => c.method === 'send')?.args).toEqual([{ text: 'hi', images: ['/tmp/shot.png'] }]);
    expect(env.sessions.get(s.id).status).toBe('done');
  });

  it('send fails on archived sessions and marks error when the driver throws', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().send = async () => { throw new Error('pipe closed'); };
    await expect(env.sessions.send(s.id, { text: 'x' })).rejects.toThrow('pipe closed');
    expect(env.sessions.get(s.id)).toMatchObject({ status: 'error', lastError: 'Send failed: pipe closed' });
    await env.sessions.archive(s.id);
    await expect(env.sessions.send(s.id, { text: 'x' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });

  it('answers permissions one at a time and returns to working when none remain', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    d.emit({ type: 'permission_request', permission: { id: 'a', tool: 'Bash', input: {} } });
    d.emit({ type: 'permission_request', permission: { id: 'b', tool: 'Edit', input: {} } });
    const a = await env.sessions.answerPermission(s.id, 'a', 'allow');
    expect(a.resolvedAs).toBe('allow');
    expect(env.sessions.get(s.id).status).toBe('needs_you');
    await env.sessions.answerPermission(s.id, 'b', 'always');
    expect(env.sessions.get(s.id).status).toBe('working');
    expect(env.attention.list()).toEqual([]);
    expect(d.calls.filter((c) => c.method === 'answerPermission').map((c) => c.args)).toEqual([['a', 'allow'], ['b', 'always']]);
    await expect(env.sessions.answerPermission(s.id, 'a', 'deny')).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    await expect(env.sessions.answerPermission(s.id, 'zzz', 'deny')).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
  });

  it('interrupts and changes model/mode on the live driver and the row', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.interrupt(s.id);
    expect((await env.sessions.setModel(s.id, 'opus')).model).toBe('opus');
    expect((await env.sessions.setMode(s.id, 'plan')).permissionMode).toBe('plan');
    expect(env.lastDriver().calls.map((c) => c.method)).toEqual(['start', 'interrupt', 'setModel', 'setMode']);
  });
});
```
(`'opus'` is an opaque test string, not a real model ID. The host never validates model names.)

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run test/session-commands.test.ts`
Expected: FAIL, `env.sessions.send is not a function`.

- [ ] **Step 3: Add the methods after `messages(...)`**

```ts
  async send(id: string, input: UserInput): Promise<{ messageId: string }> {
    const session = this.get(id);
    if (session.archived) throw conflict('Session is archived');
    if (!this.live.has(id)) {
      const resumed = await this.resume(id);
      if (!this.live.has(id)) throw conflict(resumed.lastError ?? 'Session could not be resumed');
    }
    const driver = this.requireLive(id);
    const parts: Part[] = [
      { type: 'text', text: input.text },
      ...(input.images ?? []).map((path): Part => ({ type: 'image', path })),
    ];
    const message = this.store.upsertMessage({ id: newId(), sessionId: id, role: 'user', parts, ts: this.deps.now() });
    this.emit(id, { type: 'message', message });
    this.setStatus(id, 'working');
    try {
      await driver.send(input);
    } catch (err) {
      this.setStatus(id, 'error', `Send failed: ${errorMessage(err)}`);
      throw err;
    }
    return { messageId: message.id };
  }

  async interrupt(id: string): Promise<void> {
    this.get(id);
    await this.live.get(id)?.driver.interrupt();
  }

  async answerPermission(id: string, permissionId: string, decision: PermissionDecision): Promise<Permission> {
    const permission = this.store.getPermission(permissionId);
    if (!permission || permission.sessionId !== id) throw notFound('permission', permissionId);
    if (permission.resolvedAs !== undefined) throw conflict('Permission already answered');
    const driver = this.requireLive(id);
    const resolved = this.store.resolvePermission(permissionId, decision);
    this.emit(id, { type: 'permission', permission: resolved });
    await driver.answerPermission(permissionId, decision);
    if (this.store.pendingPermissions(id).length === 0) this.setStatus(id, 'working');
    return resolved;
  }

  async setModel(id: string, model: string): Promise<Session> {
    this.get(id);
    await this.live.get(id)?.driver.setModel(model);
    return this.update(id, { model });
  }

  async setMode(id: string, mode: PermissionMode): Promise<Session> {
    this.get(id);
    await this.live.get(id)?.driver.setMode(mode);
    return this.update(id, { permissionMode: mode });
  }

  /** Temporary; Task 20 replaces this. */
  async resume(id: string): Promise<Session> {
    throw conflict(`Resume not implemented for ${id}`);
  }
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run test/session-commands.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add apps/host
git commit -m "feat(host): send, interrupt, permission answers, model and mode"
```

---

### Task 20: `SessionService`: resume, fork, eager resume (N=8), stopProject

**Files:**
- Modify: `apps/host/src/sessions/session-service.ts` (replace the temporary `resume`; add `fork`, `resumeRecent`, `stopProject`)
- Test: `apps/host/test/session-resume.test.ts`

**Interfaces:**
- Consumes: Tasks 17–19.
- Produces:
```ts
resume(id: string): Promise<Session>;
// already live → no-op. Driver resumes from providerSessionId (or starts fresh without one).
// Failure → status 'error', lastError 'Resume failed: <reason>', never throws.
// Success → stale pending permissions resolved as 'deny'. Status 'working', 'error' and needs_you(permission) become 'idle'.
fork(id: string): Promise<Session>;        // new session, messages copied, driver resume with fork:true
resumeRecent(count: number): Promise<Session[]>; // the `count` most recent non-archived Claude sessions that have a providerSessionId
stopProject(projectId: string): Promise<void>;
```

- [ ] **Step 1: Write the failing test**

`apps/host/test/session-resume.test.ts`:
```ts
import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { EAGER_RESUME_COUNT } from '@idx/protocol/config';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

describe('resume', () => {
  it('resumes from the provider session id and expires stale permissions', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().emit({ type: 'permission_request', permission: { id: 'p', tool: 'Bash', input: {} } });
    await env.sessions.stopAll();
    const r = await env.sessions.resume(s.id);
    expect(env.lastDriver().resumedFrom).toEqual({ providerSessionId: `fake-${s.id}`, fork: false });
    expect(r.status).toBe('idle');
    expect(env.sessions.messages(s.id).pendingPermissions).toEqual([]);
    expect(env.attention.list()).toEqual([]);
    expect(await env.sessions.resume(s.id)).toEqual(r);
    expect(env.made).toHaveLength(2);
  });

  it('keeps a waiting question across resume', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().emit({ type: 'turn_end', endedWithQuestion: true });
    await env.sessions.stopAll();
    expect((await env.sessions.resume(s.id)).status).toBe('needs_you');
  });

  it('shows "Resume failed" instead of silently falling back, and retries', async () => {
    let fail = false;
    env = makeSessionEnv({ configure: (d) => { if (fail) d.failResume = new Error('no transcript'); } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.stopAll();
    fail = true;
    const failed = await env.sessions.resume(s.id);
    expect(failed).toMatchObject({ status: 'error', lastError: 'Resume failed: no transcript' });
    expect(env.sessions.isLive(s.id)).toBe(false);
    expect(env.attention.list()[0]?.kind).toBe('error');
    await expect(env.sessions.send(s.id, { text: 'x' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    fail = false;
    const ok = await env.sessions.resume(s.id);
    expect(ok.status).toBe('idle');
    expect('lastError' in ok).toBe(false);
  });

  it('send auto-resumes a session that is not live', async () => {
    env = makeSessionEnv({ autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.stopAll();
    await env.sessions.send(s.id, { text: 'back' });
    expect(env.lastDriver().resumedFrom?.fork).toBe(false);
    expect(env.sessions.get(s.id).status).toBe('done');
  });
});

describe('fork', () => {
  it('creates a sibling session with copied history resumed with fork:true', async () => {
    env = makeSessionEnv();
    const src = await env.sessions.create({ projectId: env.projectId, kind: 'claude', title: 'Auth' });
    await env.sessions.send(src.id, { text: 'hello' });
    const f = await env.sessions.fork(src.id);
    expect(f).toMatchObject({ title: 'Auth (fork)', projectId: env.projectId, providerSessionId: `fake-fork-${f.id}` });
    expect(env.lastDriver().resumedFrom).toEqual({ providerSessionId: `fake-${src.id}`, fork: true });
    expect(env.sessions.messages(f.id).messages.map((m) => m.parts)).toEqual([[{ type: 'text', text: 'hello' }]]);
  });

  it('refuses to fork a session with no provider history', async () => {
    env = makeSessionEnv({ configure: (d) => { d.failStart = new Error('x'); } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await expect(env.sessions.fork(s.id)).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });
});

describe('eager resume', () => {
  it(`resumes only the ${EAGER_RESUME_COUNT} most recent non-archived claude sessions`, async () => {
    env = makeSessionEnv();
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) {
      env.tick(10);
      ids.push((await env.sessions.create({ projectId: env.projectId, kind: 'claude' })).id);
    }
    await env.sessions.archive(ids[9]!);
    await env.sessions.stopAll();
    const before = env.made.length;
    const resumed = await env.sessions.resumeRecent(EAGER_RESUME_COUNT);
    expect(resumed.map((s) => s.id)).toEqual(ids.slice(1, 9).reverse());
    expect(env.made.length - before).toBe(8);
  });

  it('stops live sessions of one project only', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.stopProject('other');
    expect(env.sessions.isLive(s.id)).toBe(true);
    await env.sessions.stopProject(env.projectId);
    expect(env.sessions.isLive(s.id)).toBe(false);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run test/session-resume.test.ts`
Expected: FAIL, "Resume not implemented".

- [ ] **Step 3: Replace the temporary `resume` and add the rest**

```ts
  async resume(id: string): Promise<Session> {
    const session = this.get(id);
    if (this.live.has(id)) return session;
    const hadPending = this.store.pendingPermissions(id).length > 0;
    try {
      await this.launch(
        session,
        session.providerSessionId ? { providerSessionId: session.providerSessionId, fork: false } : null,
      );
    } catch (err) {
      return this.setStatus(id, 'error', `Resume failed: ${errorMessage(err)}`);
    }
    for (const p of this.store.pendingPermissions(id)) {
      this.emit(id, { type: 'permission', permission: this.store.resolvePermission(p.id, 'deny') });
    }
    const stale =
      session.status === 'working' || session.status === 'error' || (session.status === 'needs_you' && hadPending);
    return stale ? this.setStatus(id, 'idle') : this.get(id);
  }

  async fork(id: string): Promise<Session> {
    const source = this.get(id);
    if (!source.providerSessionId) throw conflict('Session has no provider history to fork yet');
    this.factoryFor(source.kind);
    const now = this.deps.now();
    const session: Session = {
      id: newId(), projectId: source.projectId, profileId: source.profileId, kind: source.kind,
      title: `${source.title} (fork)`, status: 'idle', model: source.model, permissionMode: source.permissionMode,
      createdAt: now, updatedAt: now, lastEventAt: now, pinned: false, archived: false,
    };
    this.store.insertSession(session);
    this.store.copyMessages(source.id, session.id);
    this.emit(session.id, { type: 'session', session: this.get(session.id) });
    try {
      await this.launch(session, { providerSessionId: source.providerSessionId, fork: true });
    } catch (err) {
      return this.setStatus(session.id, 'error', `Fork failed: ${errorMessage(err)}`);
    }
    return this.get(session.id);
  }

  /** Spec §8: on host start the N most recent Claude sessions resume eagerly. */
  async resumeRecent(count: number): Promise<Session[]> {
    const candidates = this.store.recentResumable('claude', count);
    return Promise.all(candidates.map((s) => this.resume(s.id)));
  }

  async stopProject(projectId: string): Promise<void> {
    const ids = [...this.live.keys()].filter((id) => this.store.getSession(id)?.projectId === projectId);
    await Promise.all(ids.map((id) => this.stop(id)));
  }
```

- [ ] **Step 4: Run all session tests**

Run: `pnpm --filter @idx/host exec vitest run test/session-resume.test.ts test/session-commands.test.ts test/session-events.test.ts test/session-service.test.ts`
Expected: PASS (all 27 tests).

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add apps/host
git commit -m "feat(host): resume with visible failure, fork, eager resume of 8"
```

---

### Task 21: Lockfile

**Files:**
- Create: `apps/host/src/lockfile.ts`
- Test: `apps/host/test/lockfile.test.ts`

**Interfaces:**
- Consumes: `HostLock` schema.
- Produces: `class HostAlreadyRunningError extends Error { lock: HostLock }`; `readLock(file): HostLock | null`; `isPidAlive(pid): boolean`; `assertNoLiveHost(file, alive?)`; `writeLock(file, lock, alive?)` (atomic, mode 0600); `releaseLock(file)` (only removes our own pid's lock).

- [ ] **Step 1: Write the failing test**

`apps/host/test/lockfile.test.ts`:
```ts
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HostAlreadyRunningError, assertNoLiveHost, isPidAlive, readLock, releaseLock, writeLock } from '../src/lockfile.js';

const dir = mkdtempSync(join(tmpdir(), 'idx-lock-'));
const file = join(dir, 'host.json');
const lock = (pid: number) => ({ pid, port: 4100, token: 'x'.repeat(64), version: '0.1.0', protocol: 1, startedAt: 1 });
afterEach(() => rmSync(file, { force: true }));

describe('lockfile', () => {
  it('writes atomically with 0600 and reads back', () => {
    writeLock(file, lock(process.pid));
    expect(readLock(file)).toEqual(lock(process.pid));
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('treats missing or corrupt files as no lock', () => {
    expect(readLock(file)).toBeNull();
    writeFileSync(file, '{nope');
    expect(readLock(file)).toBeNull();
  });

  it('refuses when another live host holds the lock, overwrites stale ones', () => {
    writeFileSync(file, JSON.stringify(lock(999_999)));
    expect(() => assertNoLiveHost(file, () => true)).toThrow(HostAlreadyRunningError);
    writeLock(file, lock(process.pid), () => false);
    expect(readLock(file)?.pid).toBe(process.pid);
  });

  it('releases only its own lock', () => {
    writeFileSync(file, JSON.stringify(lock(999_999)));
    releaseLock(file);
    expect(existsSync(file)).toBe(true);
    writeLock(file, lock(process.pid), () => false);
    releaseLock(file);
    expect(existsSync(file)).toBe(false);
  });

  it('detects liveness of this process', () => {
    expect(isPidAlive(process.pid)).toBe(true);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run test/lockfile.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Write `lockfile.ts`**

`apps/host/src/lockfile.ts`:
```ts
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { HostLock } from '@idx/protocol/schemas';

export class HostAlreadyRunningError extends Error {
  readonly lock: HostLock;
  constructor(lock: HostLock) {
    super(`IDX host already running (pid ${lock.pid}, port ${lock.port})`);
    this.name = 'HostAlreadyRunningError';
    this.lock = lock;
  }
}

export function readLock(file: string): HostLock | null {
  try {
    const parsed = HostLock.safeParse(JSON.parse(readFileSync(file, 'utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function assertNoLiveHost(file: string, alive: (pid: number) => boolean = isPidAlive): void {
  const existing = readLock(file);
  if (existing && existing.pid !== process.pid && alive(existing.pid)) throw new HostAlreadyRunningError(existing);
}

export function writeLock(file: string, lock: HostLock, alive: (pid: number) => boolean = isPidAlive): void {
  assertNoLiveHost(file, alive);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(lock), { mode: 0o600 });
  renameSync(tmp, file);
}

export function releaseLock(file: string): void {
  if (readLock(file)?.pid === process.pid) rmSync(file, { force: true });
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run test/lockfile.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add apps/host
git commit -m "feat(host): 0600 lockfile with stale-host detection"
```

---

### Task 22: RPC router for core handlers

**Files:**
- Create: `apps/host/src/router.ts`
- Test: `apps/host/test/router.test.ts`

**Interfaces:**
- Consumes: all services; `RpcServer['handle']`.
- Produces:
```ts
export interface HostServices { profiles: ProfileService; projects: ProjectService; windows: WindowService; attention: AttentionService; sessions: SessionService }
export function registerCoreHandlers(server: Pick<RpcServer, 'handle'>, services: HostServices, info: { version: string; now: () => number }): void;
```
This registers every method except `terminal.*` and `files.*`, which belong to other plans and are added through `startHost({ register })`. `project.promote` stops the project's live sessions before moving the folder.

- [ ] **Step 1: Write the failing test**

`apps/host/test/router.test.ts`:
```ts
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { methods } from '@idx/protocol/schemas';
import type { RpcServer } from '@idx/protocol/rpc/server';
import { registerCoreHandlers } from '../src/router.js';
import { WindowService } from '../src/windows/window-service.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

type AnyHandler = (params: unknown, client: { clientId: number }) => unknown;

function wire() {
  env = makeSessionEnv();
  const handlers = new Map<string, AnyHandler>();
  const server = { handle: (m: string, h: AnyHandler) => { handlers.set(m, h); } } as unknown as Pick<RpcServer, 'handle'>;
  registerCoreHandlers(server, { ...env, windows: new WindowService(env.deps) }, { version: '0.0.0-test', now: env.deps.now });
  const call = async (m: string, p: unknown) => handlers.get(m)!(methods[m as keyof typeof methods].params.parse(p), { clientId: 1 });
  return { handlers, call };
}

describe('registerCoreHandlers', () => {
  it('registers every method except terminal.* and files.*', () => {
    const { handlers } = wire();
    const expected = Object.keys(methods).filter((m) => !m.startsWith('terminal.') && !m.startsWith('files.')).sort();
    expect([...handlers.keys()].sort()).toEqual(expected);
  });

  it('answers ping and version', async () => {
    const { call } = wire();
    expect(await call('host.ping', {})).toEqual({ pong: true, ts: 1000 });
    expect(await call('host.version', {})).toEqual({ version: '0.0.0-test', protocol: 1 });
  });

  it('stops live sessions before promoting a sandbox', async () => {
    const { call } = wire();
    const sandbox = await env.projects.createSandbox({ name: 'promo' });
    const s = await env.sessions.create({ projectId: sandbox.id, kind: 'claude' });
    const dest = join(env.root, 'Code');
    mkdirSync(dest);
    const promoted = await call('project.promote', { id: sandbox.id, destDir: dest });
    expect(promoted).toMatchObject({ kind: 'repo', path: join(dest, 'promo') });
    expect(env.sessions.isLive(s.id)).toBe(false);
    expect(env.lastDriver().calls.at(-1)?.method).toBe('stop');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run test/router.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Write `router.ts`**

`apps/host/src/router.ts`:
```ts
import { PROTOCOL_VERSION } from '@idx/protocol/config';
import type { RpcServer } from '@idx/protocol/rpc/server';
import type { AttentionService } from './attention/attention-service.js';
import type { ProfileService } from './profiles/profile-service.js';
import type { ProjectService } from './projects/project-service.js';
import type { SessionService } from './sessions/session-service.js';
import type { WindowService } from './windows/window-service.js';

export interface HostServices {
  profiles: ProfileService;
  projects: ProjectService;
  windows: WindowService;
  attention: AttentionService;
  sessions: SessionService;
}

const ok = { ok: true as const };

export function registerCoreHandlers(
  server: Pick<RpcServer, 'handle'>,
  s: HostServices,
  info: { version: string; now: () => number },
): void {
  server.handle('host.ping', () => ({ pong: true as const, ts: info.now() }));
  server.handle('host.version', () => ({ version: info.version, protocol: PROTOCOL_VERSION }));
  server.handle('profile.list', () => s.profiles.list());

  server.handle('project.list', (p) => s.projects.list(p));
  server.handle('project.create', (p) => s.projects.create(p));
  server.handle('project.createSandbox', (p) => s.projects.createSandbox(p));
  server.handle('project.promote', async (p) => {
    await s.sessions.stopProject(p.id);
    return s.projects.promote(p);
  });
  server.handle('project.archive', (p) => s.projects.archive(p.id));
  server.handle('project.open', (p) => s.projects.open(p.id));

  server.handle('session.list', (p) => s.sessions.list(p));
  server.handle('session.create', (p) => s.sessions.create(p));
  server.handle('session.resume', (p) => s.sessions.resume(p.id));
  server.handle('session.fork', (p) => s.sessions.fork(p.id));
  server.handle('session.send', (p) => s.sessions.send(p.id, p.input));
  server.handle('session.interrupt', async (p) => {
    await s.sessions.interrupt(p.id);
    return ok;
  });
  server.handle('session.answerPermission', (p) => s.sessions.answerPermission(p.id, p.permissionId, p.decision));
  server.handle('session.setModel', (p) => s.sessions.setModel(p.id, p.model));
  server.handle('session.setMode', (p) => s.sessions.setMode(p.id, p.mode));
  server.handle('session.rename', (p) => s.sessions.rename(p.id, p.title));
  server.handle('session.archive', (p) => s.sessions.archive(p.id));
  server.handle('session.messages', (p) => s.sessions.messages(p.id, { beforeTs: p.beforeTs, limit: p.limit }));

  server.handle('attention.list', () => s.attention.list());
  server.handle('attention.dismiss', (p) => {
    s.attention.dismiss(p.sessionId);
    return ok;
  });

  server.handle('window.register', (p) => s.windows.register(p));
  server.handle('window.saveLayout', (p) => s.windows.saveLayout(p));
  server.handle('window.unregister', (p) => {
    s.windows.unregister(p.id);
    return ok;
  });
  server.handle('window.list', () => s.windows.list());
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @idx/host exec vitest run test/router.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add apps/host
git commit -m "feat(host): bind core RPC methods to services"
```

---

### Task 23: `startHost()`, `main.ts`, public exports, end-to-end test

**Files:**
- Create: `apps/host/src/start-host.ts`, `apps/host/src/main.ts`, `apps/host/src/index.ts`, `apps/host/src/testing.ts`
- Test: `apps/host/test/host.e2e.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces:
```ts
export interface StartHostOptions {
  dataDir?: string | undefined;           // default ~/Library/Application Support/IDX
  port?: number | undefined;              // default HOST_PORT (0 = ephemeral)
  drivers?: DriverRegistry | undefined;   // the Claude/Gemini/Shell plans register here
  eagerResume?: number | undefined;       // default EAGER_RESUME_COUNT (8); 0 disables
  register?: ((ctx: HostContext) => void | Promise<void>) | undefined; // terminal/files plans add handlers
  log?: Log | undefined;
  now?: (() => number) | undefined;
}
export interface HostContext { readonly deps: HostDeps; readonly server: RpcServer; readonly profiles: ProfileService; readonly projects: ProjectService; readonly windows: WindowService; readonly attention: AttentionService; readonly sessions: SessionService }
export interface RunningHost { readonly port: number; readonly token: string; readonly url: string; readonly paths: IdxPaths; readonly context: HostContext; readonly eagerResume: Promise<void>; close(): Promise<void> }
export function startHost(options?: StartHostOptions): Promise<RunningHost>;
```
`main.ts` prints one line to stdout, `{"type":"ready","port":N}`, and never prints the token. The desktop app reads the token from the lockfile. `IDX_FAKE_DRIVER=1` registers `FakeDriver` for `claude`, which lets the renderer work before the Claude adapter lands. `IDX_DATA_DIR` overrides the data root.

- [ ] **Step 1: Write the failing test**

`apps/host/test/host.e2e.test.ts`:
```ts
import { existsSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { RpcErrorCode, createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import type { EventPayload } from '@idx/protocol/schemas';
import { readLock, startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import { waitFor } from './helpers.js';

let dataDir: string;
const hosts: RunningHost[] = [];
const clients: RpcClient[] = [];

beforeEach(() => { dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-e2e-'))); });
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  for (const h of hosts.splice(0)) await h.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function boot(made: FakeDriver[], eagerResume = 0, extra: Parameters<typeof startHost>[0] = {}): Promise<RunningHost> {
  const host = await startHost({
    dataDir, eagerResume, log: () => undefined,
    drivers: { claude: () => { const d = new FakeDriver({ autoReply: true }); made.push(d); return d; } },
    ...extra,
  });
  hosts.push(host);
  return host;
}

async function connect(host: RunningHost): Promise<RpcClient> {
  const c = createRpcClient(new WebSocket(host.url));
  clients.push(c);
  await c.ready;
  return c;
}

describe('host end-to-end', () => {
  it('publishes a 0600 lockfile and removes it on close', async () => {
    const host = await boot([]);
    const lock = readLock(host.paths.lockfile);
    expect(lock).toMatchObject({ pid: process.pid, port: host.port, token: host.token, protocol: 1 });
    expect(statSync(host.paths.lockfile).mode & 0o777).toBe(0o600);
    await host.close();
    expect(existsSync(host.paths.lockfile)).toBe(false);
  });

  it('rejects clients with the wrong token', async () => {
    const host = await boot([]);
    const bad = createRpcClient(new WebSocket(`ws://127.0.0.1:${host.port}/?token=wrong-token-000000000`));
    await expect(bad.ready).rejects.toMatchObject({ code: RpcErrorCode.Closed });
  });

  it('round-trips a chat turn and raises attention for every window', async () => {
    const host = await boot([]);
    const a = await connect(host);
    const b = await connect(host);
    const statuses: string[] = [];
    const attention: EventPayload<'attention.changed'>[] = [];
    a.on('session.event', (p) => { if (p.event.type === 'status') statuses.push(p.event.status); });
    b.on('attention.changed', (p) => attention.push(p));

    expect((await a.call('host.ping', {})).pong).toBe(true);
    const project = await a.call('project.createSandbox', { name: 'E2E Demo' });
    expect(project.kind).toBe('sandbox');
    expect(project.path.startsWith(host.paths.sandboxes)).toBe(true);
    const session = await a.call('session.create', { projectId: project.id, kind: 'claude' });
    await a.call('session.send', { id: session.id, input: { text: 'ready?' } });

    await waitFor(() => (statuses.includes('needs_you') ? true : undefined));
    expect(statuses).toEqual(['working', 'needs_you']);
    const items = await waitFor(() => attention.at(-1)?.items);
    expect(items).toEqual([expect.objectContaining({ sessionId: session.id, kind: 'question' })]);
    const history = await b.call('session.messages', { id: session.id });
    expect(history.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
  });

  it('eagerly resumes recent sessions after a restart', async () => {
    const first: FakeDriver[] = [];
    const host1 = await boot(first);
    const c = await connect(host1);
    const project = await c.call('project.createSandbox', {});
    const session = await c.call('session.create', { projectId: project.id, kind: 'claude' });
    c.close();
    await host1.close();

    const second: FakeDriver[] = [];
    const host2 = await boot(second, 8);
    await host2.eagerResume;
    expect(second).toHaveLength(1);
    expect(second[0]!.resumedFrom).toEqual({ providerSessionId: `fake-${session.id}`, fork: false });
  });

  it('lets other subsystems register handlers', async () => {
    const host = await boot([], 0, { register: (ctx) => ctx.server.handle('terminal.open', () => ({ terminalId: 't1' })) });
    const c = await connect(host);
    expect(await c.call('terminal.open', { projectId: 'p', cols: 80, rows: 24 })).toEqual({ terminalId: 't1' });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/host exec vitest run test/host.e2e.test.ts`
Expected: FAIL, module `../src/index.js` not found.

- [ ] **Step 3: Write `start-host.ts`**

`apps/host/src/start-host.ts`:
```ts
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import {
  EAGER_RESUME_COUNT, HOST_BIND_ADDRESS, HOST_PORT, PROTOCOL_VERSION,
  idxPaths, idxPathsFromRoot, hostUrl, type IdxPaths,
} from '@idx/protocol/config';
import { startRpcServer, type RpcServer } from '@idx/protocol/rpc/server';
import { AttentionService } from './attention/attention-service.js';
import type { HostDeps, Log } from './context.js';
import { openDatabase } from './db/database.js';
import { assertNoLiveHost, releaseLock, writeLock } from './lockfile.js';
import { ProfileService } from './profiles/profile-service.js';
import { ProjectService } from './projects/project-service.js';
import { registerCoreHandlers } from './router.js';
import type { DriverRegistry } from './sessions/driver.js';
import { SessionService } from './sessions/session-service.js';
import { WindowService } from './windows/window-service.js';

const { version: HOST_VERSION } = createRequire(import.meta.url)('../package.json') as { version: string };

export interface StartHostOptions {
  dataDir?: string | undefined;
  port?: number | undefined;
  drivers?: DriverRegistry | undefined;
  eagerResume?: number | undefined;
  register?: ((ctx: HostContext) => void | Promise<void>) | undefined;
  log?: Log | undefined;
  now?: (() => number) | undefined;
}

export interface HostContext {
  readonly deps: HostDeps;
  readonly server: RpcServer;
  readonly profiles: ProfileService;
  readonly projects: ProjectService;
  readonly windows: WindowService;
  readonly attention: AttentionService;
  readonly sessions: SessionService;
}

export interface RunningHost {
  readonly port: number;
  readonly token: string;
  readonly url: string;
  readonly paths: IdxPaths;
  readonly context: HostContext;
  readonly eagerResume: Promise<void>;
  close(): Promise<void>;
}

export async function startHost(options: StartHostOptions = {}): Promise<RunningHost> {
  const paths = options.dataDir ? idxPathsFromRoot(options.dataDir) : idxPaths(homedir());
  const now = options.now ?? Date.now;
  const log: Log = options.log ?? ((message, extra) => { console.error(`[idx-host] ${message}`, extra ?? ''); });
  for (const dir of [paths.root, paths.sandboxes, paths.logs]) mkdirSync(dir, { recursive: true });
  assertNoLiveHost(paths.lockfile);

  const db = openDatabase(paths.db);
  const token = randomBytes(32).toString('hex');
  const server = await startRpcServer({
    host: HOST_BIND_ADDRESS, port: options.port ?? HOST_PORT, token,
    onError: (err) => log('rpc handler failed', err),
  }).catch((err: unknown) => { db.close(); throw err; });

  const deps: HostDeps = { db, paths, now, log, broadcast: (event, payload) => server.broadcast(event, payload) };
  const profiles = new ProfileService(deps);
  const projects = new ProjectService(deps);
  const windows = new WindowService(deps);
  const attention = new AttentionService(deps);
  const sessions = new SessionService({ ...deps, drivers: options.drivers ?? {}, projects, profiles, attention });
  registerCoreHandlers(server, { profiles, projects, windows, attention, sessions }, { version: HOST_VERSION, now });

  const context: HostContext = { deps, server, profiles, projects, windows, attention, sessions };
  try {
    await options.register?.(context);
    writeLock(paths.lockfile, { pid: process.pid, port: server.port, token, version: HOST_VERSION, protocol: PROTOCOL_VERSION, startedAt: now() });
  } catch (err) {
    await server.close();
    db.close();
    throw err;
  }

  const eagerCount = options.eagerResume ?? EAGER_RESUME_COUNT;
  const eagerResume: Promise<void> = eagerCount > 0
    ? sessions.resumeRecent(eagerCount).then(() => undefined, (err: unknown) => { log('eager resume failed', err); })
    : Promise.resolve();

  let closed = false;
  return {
    port: server.port,
    token,
    url: hostUrl(server.port, token),
    paths,
    context,
    eagerResume,
    async close() {
      if (closed) return;
      closed = true;
      await eagerResume;
      await sessions.stopAll();
      await server.close();
      releaseLock(paths.lockfile);
      db.close();
    },
  };
}
```

- [ ] **Step 4: Write `main.ts`, `index.ts` and `testing.ts`**

`apps/host/src/main.ts`:
```ts
import { ENV_DATA_DIR, ENV_FAKE_DRIVER } from '@idx/protocol/config';
import type { DriverRegistry } from './sessions/driver.js';
import { FakeDriver } from './sessions/fake-driver.js';
import { startHost } from './start-host.js';

const drivers: DriverRegistry = process.env[ENV_FAKE_DRIVER] === '1' ? { claude: () => new FakeDriver({ autoReply: true }) } : {};
const dataDir = process.env[ENV_DATA_DIR];

const host = await startHost({ drivers, ...(dataDir ? { dataDir } : {}) });
process.stdout.write(`${JSON.stringify({ type: 'ready', port: host.port })}\n`);

const shutdown = (): void => {
  void host.close().finally(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
```

`apps/host/src/index.ts`:
```ts
export { startHost } from './start-host.js';
export type { HostContext, RunningHost, StartHostOptions } from './start-host.js';
export { SessionService } from './sessions/session-service.js';
export type { CreateSessionInput, SessionServiceDeps } from './sessions/session-service.js';
export type {
  DriverEvent, DriverFactory, DriverMessage, DriverRegistry, DriverStartOptions, ResumeFrom, SessionDriver,
} from './sessions/driver.js';
export { ProjectService } from './projects/project-service.js';
export { WindowService } from './windows/window-service.js';
export { AttentionService, attentionKindFor } from './attention/attention-service.js';
export { ProfileService } from './profiles/profile-service.js';
export type { Broadcast, HostDeps, Log } from './context.js';
export { HostAlreadyRunningError, readLock } from './lockfile.js';
```

`apps/host/src/testing.ts`:
```ts
export { FakeDriver } from './sessions/fake-driver.js';
export { Emitter } from './util/emitter.js';
```

- [ ] **Step 5: Run the e2e test, then the whole suite**

Run: `pnpm --filter @idx/host exec vitest run test/host.e2e.test.ts && pnpm --filter @idx/host test`
Expected: PASS (5 e2e tests; full host suite green).

- [ ] **Step 6: Smoke-test the built daemon**

Run:
```bash
pnpm -r build
D="$(mktemp -d)"; IDX_DATA_DIR="$D" IDX_FAKE_DRIVER=1 node apps/host/dist/main.js & PID=$!; sleep 1; cat "$D/host.json"; kill $PID; wait $PID; ls "$D"
```
Expected: stdout shows `{"type":"ready","port":<n>}`; `host.json` holds the same port; after `kill`, `host.json` is gone and `idx.db`, `sandboxes` and `logs` remain.

- [ ] **Step 7: Gate and commit**

Run: `pnpm typecheck && pnpm test && pnpm build`
```bash
git add apps/host
git commit -m "feat(host): startHost daemon entry with lockfile and eager resume"
```

---

## Notes for downstream plans

- **Claude adapter:**
  - Implement `SessionDriver` in `packages/adapter-claude`.
  - Register it by editing `apps/host/src/main.ts` (`drivers.claude`).
  - Map `canUseTool` to `permission_request` and resolve it in `answerPermission`.
  - Map streaming deltas to `message` events with `partial: true`, and the final assistant message to the same id without the flag.
  - Map the end of a turn to `turn_end`, deciding `endedWithQuestion` yourself.
- **Desktop:**
  - Spawn `node apps/host/dist/main.js` with system Node 22. If it runs under `ELECTRON_RUN_AS_NODE`, better-sqlite3 must be rebuilt for Electron's ABI.
  - Wait for the `ready` line, then read `HostLock` from `idxPaths(os.homedir()).lockfile`.
  - Give `hostUrl(port, token)` to the renderers.
  - Relaunch the host if it crashes.
- **Renderer:** `createRpcClient(new WebSocket(url))`. On `onClose`, reconnect with a fresh client. Treat `session.event{type:'message'}` as an upsert by `message.id`.
- **Terminal/files plans:** Add handlers through `startHost({ register: (ctx) => ctx.server.handle('terminal.open', …) })`. Broadcast with `ctx.deps.broadcast('terminal.data', …)`.
- **Known risk:** Claude stores transcripts by cwd. After `project.promote` moves a sandbox, `resume` from the new path may not find the old transcript. The Claude adapter plan must check this and, if needed, resume using the old cwd or migrate the transcript folder.

## Self-review

1. **Spec coverage:**
   - §4 layers 1–2: Tasks 1–8 and 23.
   - §5 entities: Task 2. RPC and events: Task 3, with additions documented.
   - §6 attention rules: Tasks 14 and 18. Profile env goes to the driver: Task 17.
   - §8 host keeps drivers across window close (sessions belong to the host, not the socket); N=8 eager resume and the "Resume failed" state: Task 20.
   - §8 window persistence: Task 13.
   - §11 sandbox salvage: Tasks 10 and 12.
   - §12 gates: every task. §13 constants all in `config.ts`; no model IDs (`'opus'` and `'default'` in tests are opaque strings).
   - Out of scope and left to other plans: the terminal and files handlers (contract only), the Claude, Gemini and Shell drivers, Electron, the renderer.
2. **Placeholder scan:** none. The only "temporary" code is the explicit `resume` stub in Task 19, which Task 20 replaces with full code.
3. **Type consistency:**
   - `DriverRegistry`, `DriverStartOptions`, `ResumeFrom` and `DriverEvent` names match Tasks 15–23.
   - `SessionService` method names match the router (Task 22) and the tests.
   - `idxPathsFromRoot` and `hostUrl` match Tasks 1, 9 and 23.
   - `RpcServer.handle`/`broadcast` match Tasks 5, 22 and 23.
   - `HostLock` matches Tasks 2 and 21.
