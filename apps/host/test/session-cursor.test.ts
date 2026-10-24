import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CursorAcpDriver } from '@idx/adapter-cursor';
import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

const FAKE = fileURLToPath(new URL('../../../scripts/live/fake-cursor-acp.mjs', import.meta.url));
let env: SessionEnv | undefined;
let home: string | undefined;
afterEach(async () => { await env?.sessions.stopAll?.().catch(() => undefined); env?.cleanup(); env = undefined; if (home) rmSync(home, { recursive: true, force: true }); home = undefined; });
const until = async (what: string, f: () => boolean, ms = 8000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 20)); } };

/** IDX-459: a Cursor chat through the real SessionService, the real CursorAcpDriver and the fake cursor-agent. */
describe('Cursor chats in the host', () => {
  it('runs a Cursor chat on the built-in Cursor account: model list, streamed reply, permission card, persisted messages, status', async () => {
    home = mkdtempSync(join(tmpdir(), 'idx-cursor-host-'));
    env = makeSessionEnv({
      cursor: (sessionId) => new CursorAcpDriver(sessionId, { cursorPath: () => FAKE, baseEnv: { ...process.env, FAKE_CURSOR_HOME: home! }, quietHintMs: 60_000 }),
    });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', profileId: 'cursor', permissionMode: 'ask' });
    expect(s.kind).toBe('cursor'); // a Cursor account never runs Claude
    await until('idle', () => env!.sessions.get(s.id).status === 'idle');
    expect(env.sessions.get(s.id).model).toBe('composer-2.5'); // the chip shows what really runs (IDX moved it off Cursor's router before any prompt)
    const models = await env.sessions.models(s.id);
    expect(models.map((m) => m.value)).toEqual(expect.arrayContaining(['composer-2.5', 'gpt-5.2']));

    await env.sessions.send(s.id, { text: 'hello there' });
    await until('done', () => env!.sessions.get(s.id).status === 'done');
    const texts = env.sessions.messages(s.id).messages.flatMap((m) => m.parts).filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('\n');
    expect(texts).toContain('hello there');
    expect(texts).toContain('Hello from fake Cursor (composer-2.5');

    await env.sessions.send(s.id, { text: '!permission echo hi' });
    await until('needs_you', () => env!.sessions.get(s.id).status === 'needs_you');
    const pending = env.sessions.messages(s.id).pendingPermissions;
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ tool: 'Bash' });
    await env.sessions.answerPermission(s.id, pending[0]!.id, 'allow');
    await until('done again', () => env!.sessions.get(s.id).status === 'done');
    expect(env.sessions.get(s.id).providerSessionId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('IDX-515: on the 2026.10.22 shape the account remembers the chat\'s models (with plan / billed badges) and modes, so a terminal-first chat finds them', async () => {
    home = mkdtempSync(join(tmpdir(), 'idx-cursor-host-'));
    const seen: Array<{ profileId: string; list: Array<{ value: string; description?: string | undefined }>; modes: readonly string[] | undefined }> = [];
    env = makeSessionEnv({
      accountSignals: { usage: () => undefined, account: () => undefined, models: (profileId, list, _source, modes) => { seen.push({ profileId, list, modes }); } },
      cursor: (sessionId) => new CursorAcpDriver(sessionId, { cursorPath: () => FAKE, baseEnv: { ...process.env, FAKE_CURSOR_HOME: home!, FAKE_CURSOR_SHAPE: 'new' }, quietHintMs: 60_000 }),
    });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', profileId: 'cursor', permissionMode: 'ask' });
    await until('idle', () => env!.sessions.get(s.id).status === 'idle');
    await until('recorded', () => seen.length > 0);
    expect(env.sessions.get(s.id).model).toBe('composer-2.5[fast=true]');
    expect(seen[0]!.modes).toEqual(['agent', 'plan', 'ask']);
    expect(seen[0]!.list.find((m) => m.value === 'composer-2.5[fast=true]')!.description).toContain('Included in your plan');
    expect(seen[0]!.list.find((m) => m.value.startsWith('gpt-5.5['))!.description).toContain('Billed per token');
  });
});
