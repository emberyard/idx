import { afterEach, describe, expect, it } from 'vitest';
import { CLAUDE_CLI } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import type { ClaudeCheck } from '@idx/protocol/schemas';
import { claudeNotFoundError } from '../src/claude/cli-service.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

const missing: ClaudeCheck = { found: false, signedIn: null, tried: ['/Users/me/.local/bin/claude'] };
/** A switchable CLI: `path` null = not installed. */
function cli(initial: string | null) {
  const c = {
    path: initial,
    ensure: async () => { if (c.path === null) throw claudeNotFoundError(missing); return c.path; },
  };
  return c;
}

describe('Claude Code missing (IDX-46)', () => {
  it('quick start fails with ClaudeNotFound before any sandbox or session exists', async () => {
    const c = cli(null);
    env = makeSessionEnv({ claudeCli: c });
    const before = env.projects.list({}).length;
    await expect(env.sessions.quickStart({})).rejects.toMatchObject({ code: RpcErrorCode.ClaudeNotFound, message: CLAUDE_CLI.notFoundMessage });
    expect(env.projects.list({}).length).toBe(before);
    expect(env.sessions.list()).toEqual([]);
    expect(env.made).toHaveLength(0);
  });

  it('session.create fails the same way (nothing recorded)', async () => {
    env = makeSessionEnv({ claudeCli: cli(null) });
    await expect(env.sessions.create({ projectId: env.projectId, kind: 'claude' })).rejects.toMatchObject({ code: RpcErrorCode.ClaudeNotFound });
    expect(env.sessions.list()).toEqual([]);
  });

  it('send on a never-prompted session: typed error, "Claude Code not found", never "Resume failed"; works once installed', async () => {
    const c = cli('/a/claude');
    env = makeSessionEnv({ claudeCli: c, autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.stopAll();
    c.path = null;
    await expect(env.sessions.send(s.id, { text: 'hello' })).rejects.toMatchObject({ code: RpcErrorCode.ClaudeNotFound });
    const failed = env.sessions.get(s.id);
    expect(failed).toMatchObject({ status: 'error', lastError: CLAUDE_CLI.notFoundMessage });
    expect(failed.lastError).not.toMatch(/Resume failed/);
    c.path = '/a/claude';
    await env.sessions.send(s.id, { text: 'hello' });
    expect(env.sessions.get(s.id).status).not.toBe('error');
  });

  it('a first start that fails for another reason says "Start failed", not "Resume failed"', async () => {
    let fail = false;
    env = makeSessionEnv({ configure: (d) => { if (fail) d.failStart = new Error('boom'); } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.stopAll();
    fail = true;
    expect((await env.sessions.resume(s.id)).lastError).toBe('Start failed: boom');
  });

  it('host start with no Claude Code: eager resume leaves sessions as they were, not errored (verifier defect 6)', async () => {
    const c = cli('/a/claude');
    env = makeSessionEnv({ claudeCli: c, autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hi' });
    await env.sessions.stopAll();
    c.path = null;
    const [r] = await env.sessions.resumeRecent(5);
    expect(r?.status).not.toBe('error');
    expect(env.attention.list().filter((a) => a.kind === 'error')).toEqual([]);
    // An explicit send still says exactly what is wrong.
    await expect(env.sessions.send(s.id, { text: 'again' })).rejects.toMatchObject({ code: RpcErrorCode.ClaudeNotFound });
  });

  it("the SDK's own missing-binary error becomes ClaudeNotFound", async () => {
    let fail = false;
    env = makeSessionEnv({ claudeCli: cli('/a/claude'), configure: (d) => { if (fail) d.failStart = new Error('Claude Code native binary not found at /a/claude. Please ensure Claude Code is installed via native installer or specify a valid path with options.pathToClaudeCodeExecutable.'); } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.stopAll();
    fail = true;
    await expect(env.sessions.send(s.id, { text: 'x' })).rejects.toMatchObject({ code: RpcErrorCode.ClaudeNotFound });
    expect(env.sessions.get(s.id).lastError).toBe(CLAUDE_CLI.notFoundMessage);
  });

  it('a CLI that moved replaces the dead driver so the new path is spawned', async () => {
    const c = cli('/a/claude');
    env = makeSessionEnv({ claudeCli: c, autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().crash('gone');
    c.path = '/b/claude';
    await env.sessions.resume(s.id);
    expect(env.made).toHaveLength(2);
    expect(env.sessions.isLive(s.id)).toBe(true);
  });
});
