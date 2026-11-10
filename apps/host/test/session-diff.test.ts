import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Message } from '@idx/protocol/schemas';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

describe('session.diff (per-turn snapshots)', () => {
  it('snapshots before the hooked write, marks the summary diff-able and serves the unified diff', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    const file = join(env.root, 'notes.md');
    writeFileSync(file, 'alpha\nbeta\n');
    d.events.emit('message', { id: 'u1', sessionId: s.id, role: 'user', parts: [{ type: 'text', text: 'edit it' }], ts: 1 });
    d.events.emit('fileWillChange', { path: file, toolUseId: 'tu1' });
    writeFileSync(file, 'alpha\nBETA\n');
    const summary = { id: 'turn:r1', sessionId: s.id, role: 'system' as const, ts: 2,
      parts: [{ type: 'worked' as const, durationMs: 5, toolCount: 1 }, { type: 'files_changed' as const, files: [{ path: file, add: 1, del: 1 }] }] };
    d.events.emit('message', summary);
    await expect.poll(() => env.sessions.messages(s.id).messages.find((m) => m.id === 'turn:r1')?.parts.at(-1)).toMatchObject({ diff: true });
    const emitted = env.eventsOf('session.event').map((e) => e.event).filter((e): e is { type: 'message'; message: Message } => e.type === 'message');
    expect(emitted.at(-1)?.message.parts.at(-1)).toEqual({ type: 'files_changed', files: [{ path: file, add: 1, del: 1 }], diff: true });
    const diffs = await env.sessions.diff(s.id, 'turn:r1');
    expect(diffs).toEqual([{ path: 'notes.md', add: 1, del: 1, patch: expect.stringContaining('-beta\n+BETA') }]);
    expect(readFileSync(file, 'utf8')).toBe('alpha\nBETA\n');
    // Revert (audit Later): the hunk, then refused once nothing of it is left; RPC errors carry the reason.
    expect(await env.sessions.revert(s.id, 'turn:r1', 'notes.md', 0)).toEqual({ path: 'notes.md', reverted: 'hunk', undoToken: expect.any(String) }); // IDX-1166: every revert can be undone
    expect(readFileSync(file, 'utf8')).toBe('alpha\nbeta\n');
    await expect(env.sessions.revert(s.id, 'turn:r1', 'notes.md')).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    await expect(env.sessions.revert(s.id, 'turn:r1', 'other.md')).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
  });

  it('a summary whose files were never snapshotted stays without the diff flag', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    d.events.emit('message', { id: 'u1', sessionId: s.id, role: 'user', parts: [{ type: 'text', text: 'x' }], ts: 1 });
    d.events.emit('message', { id: 'turn:r2', sessionId: s.id, role: 'system', ts: 2, parts: [{ type: 'files_changed', files: [{ path: join(env.root, 'gone.txt'), add: 1, del: 0 }] }] });
    await new Promise((r) => setTimeout(r, 300));
    expect(env.sessions.messages(s.id).messages.find((m) => m.id === 'turn:r2')?.parts[0]).not.toHaveProperty('diff');
    await expect(env.sessions.diff(s.id, 'turn:r2')).rejects.toThrow();
  });
});
