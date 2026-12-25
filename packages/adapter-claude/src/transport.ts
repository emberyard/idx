import { getSessionInfo, getSubagentMessages, listSessions, listSubagents, query as sdkQuery } from '@anthropic-ai/claude-agent-sdk';
import type { getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import { boundedSessionMessages } from './transcript-read.js';
import { readHelperRows } from './helper-rows.js';
import type { Options, Query, SDKMessage, SDKUserMessage, SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';
import { spawnGroup } from '@idx/protocol/proc';
import { PassThrough, type Readable } from 'node:stream';

/**
 * IDX-551: what the CLI printed on stdout, seen beside the SDK (which drops lines it cannot read). `frames` = JSON lines;
 * `junk` = the others, oldest first. A start that ends with no frames and some junk printed something IDX could not read.
 */
export interface StdoutTap { frames: number; junk: string[] }
export const newStdoutTap = (): StdoutTap => ({ frames: 0, junk: [] });

/** A real init frame can be larger than 100KB. Past this, the rest of that line is dropped so its tail is not read as the next frame. */
export const STDOUT_LINE_MAX = 8_000_000;

/**
 * Count JSON lines on a CLI's stdout. A frame split across chunks stays one frame. A line past {@link STDOUT_LINE_MAX}
 * is skipped whole (including the chunk that finally brings its newline).
 */
export function attachStdoutTap(stdout: Readable, tap: StdoutTap): void {
  let buf = '';
  let skip = false;
  const line = (raw: string): void => {
    if (skip) { skip = false; return; }
    const t = raw.trim();
    if (t === '') return;
    if (t.startsWith('{')) { try { JSON.parse(t); tap.frames++; return; } catch { /* not JSON */ } }
    tap.junk.push(t.slice(0, 300));
    if (tap.junk.length > 12) tap.junk.shift();
  };
  stdout.setEncoding('utf8');
  stdout.on('data', (d: string) => {
    buf += d;
    let i = buf.indexOf('\n');
    while (i >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); i = buf.indexOf('\n'); }
    if (buf.length > STDOUT_LINE_MAX) { buf = ''; skip = true; }
  });
  stdout.on('end', () => { if (!skip) line(buf); buf = ''; skip = false; });
  stdout.on('error', () => undefined);
}

export type QueryHandle = AsyncIterable<SDKMessage> &
  Pick<Query, 'interrupt' | 'setPermissionMode' | 'setModel' | 'supportedModels' | 'supportedCommands' | 'mcpServerStatus' | 'reconnectMcpServer' | 'toggleMcpServer' | 'applyFlagSettings' | 'backgroundTasks' | 'rewindFiles' | 'initializationResult' | 'close' | 'stopTask' | 'getContextUsage' | 'supportedAgents'> & Partial<Pick<Query, 'accountInfo'>> &
  QueryRuntimeExtras;

/**
 * IDX-63: control requests the SDK's Query object carries at runtime (0.3.296 `sdk.mjs`) without declaring them in
 * `sdk.d.ts`. Optional, so a build without them degrades (no queued-cancel, no phone access) instead of crashing.
 * - `cancelAsyncMessage(uuid)`: control request `cancel_async_message` (declared in sdk.d.ts) → `cancelled`.
 * - `enableRemoteControl(enabled, name)`: control request `remote_control` → `{ session_url, bridge_session_id, … }`.
 */
export interface QueryRuntimeExtras {
  cancelAsyncMessage?: ((messageUuid: string) => Promise<boolean>) | undefined;
  /** IDX-239: control request `get_hooks_listing` (what /hooks shows). In 0.3.302 `sdk.mjs` and `core.mjs` but not in `sdk.d.ts`, so the answer is `unknown` and validated by the mapper. */
  getHooksListing?: (() => Promise<unknown>) | undefined;
  /**
   * IDX-747: the SDK's usage call. EXPERIMENTAL by its own name in 0.3.302 (`usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`, control request
   * `get_usage`): plan rate-limit windows without any turn. Optional and `unknown`-typed, so a build that renames or drops it degrades to "Could not check".
   */
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?: ((opts?: { skipBehaviors?: boolean }) => Promise<unknown>) | undefined;
  /**
   * ticket 1887: control request `side_question` (what `/btw` sends). In 0.3.348 `sdk.mjs`, not in `sdk.d.ts`; measured against CLI
   * 2.1.355 (config-side-question.ts). Answers without a turn and without writing to the transcript.
   */
  askSideQuestion?: ((question: string, opts?: { history?: { question: string; response: string }[]; signal?: AbortSignal }) => Promise<{ response: string; synthetic: boolean } | null>) | undefined;
  enableRemoteControl?: ((enabled: boolean, name?: string) => Promise<{ session_url?: unknown } | null | undefined>) | undefined;
}

export type QueryFn = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => QueryHandle;

/**
 * IDX-158: the CLI in its own process group (its MCP servers and tool shells with it), tracked by the host. The SDK's
 * own spawner reads stderr for its exit messages; with a custom one that tail is gone, so it goes to `options.stderr`
 * (the driver keeps it for its failure text) and the pipe is always drained.
 */
export function groupSpawner(onStderr: ((data: string) => void) | undefined, tap?: StdoutTap): (o: SpawnOptions) => SpawnedProcess {
  return (o) => {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(o.env)) if (typeof v === 'string') env[k] = v;
    const child = spawnGroup(o.command, o.args, { ...(o.cwd ? { cwd: o.cwd } : {}), env, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (d: string) => { try { onStderr?.(d); } catch { /* a listener never breaks the pipe */ } });
    // A broken pipe must not take down the host. The exit path reports the process.
    child.stdout?.on('error', () => undefined);
    child.stderr?.on('error', () => undefined);
    if (tap && child.stdout) {
      // The SDK reads a pass-through copy; this side only counts frames and keeps the lines that are not JSON.
      const original = child.stdout;
      const copy = new PassThrough();
      attachStdoutTap(original, tap);
      original.pipe(copy);
      Object.defineProperty(child, 'stdout', { value: copy, configurable: true });
    }
    // The SDK's graceful close (stdin EOF, ~2 s) runs first; this signal fires after it (group SIGTERM).
    const abort = (): void => { child.kill('SIGTERM'); };
    if (o.signal.aborted) abort(); else o.signal.addEventListener('abort', abort, { once: true });
    return child as unknown as SpawnedProcess;
  };
}

export const realQuery: QueryFn = (params) => sdkQuery({
  ...params,
  options: params.options.spawnClaudeCodeProcess ? params.options : { ...params.options, spawnClaudeCodeProcess: groupSpawner(params.options.stderr) },
}) as Query & QueryRuntimeExtras;

export interface SessionStoreFns {
  listSessions: typeof listSessions;
  getSessionInfo: typeof getSessionInfo;
  getSessionMessages: typeof getSessionMessages; // ticket 1983: may also take ReadHints
  /** IDX-270: a sub-agent's steps live in `<session>/subagents/agent-<id>.jsonl`, not in the main chain. Optional: a fake without them restores none. */
  listSubagents?: typeof listSubagents;
  getSubagentMessages?: typeof getSubagentMessages;
  /** Ticket 1998: every helper's new rows in one walk; used instead of the two above when there. */
  helperRows?: typeof readHelperRows;
}

export const realSessionFns: SessionStoreFns = { listSessions, getSessionInfo, getSessionMessages: boundedSessionMessages, listSubagents, getSubagentMessages, helperRows: readHelperRows };

/**
 * IDX-1667: the Agent SDK's session readers take no config folder: they read `CLAUDE_CONFIG_DIR` (else ~/.claude) of the host process
 * at the moment of the call (resolved before the call's first await). These fns run each call with that variable set to `configDir`
 * and put it back before any await, so nothing else in the host ever sees the changed value. Read-only.
 */
export function scopedSessionFns<T extends object>(base: T, configDir: string): T {
  const out: Record<string, unknown> = {};
  for (const [k, fn] of Object.entries(base)) {
    if (typeof fn !== 'function') continue;
    out[k] = (...args: unknown[]) => {
      const had = Object.prototype.hasOwnProperty.call(process.env, 'CLAUDE_CONFIG_DIR');
      const prev = process.env.CLAUDE_CONFIG_DIR;
      process.env.CLAUDE_CONFIG_DIR = configDir;
      try { return (fn as (...a: unknown[]) => unknown)(...args); } finally {
        if (had) process.env.CLAUDE_CONFIG_DIR = prev; else delete process.env.CLAUDE_CONFIG_DIR;
      }
    };
  }
  return out as T;
}
