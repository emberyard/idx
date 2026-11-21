import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { APP_MEMORY } from '@idx/protocol/config-memory';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

const sentOf = (e: SessionEnv, kind: 'claude' | 'grok') => e.made.filter((d) => d.kind === kind).at(-1)!;
const sendCalls = (d: ReturnType<typeof sentOf>) => d.calls.filter((c) => c.method === 'send').map((c) => c.args[0] as { text: string; context?: string });

describe('app memory store', () => {
  it('saves, edits, switches off, deletes, and refuses a secret and a broken file', () => {
    env = makeSessionEnv({ appMemory: true });
    const mem = env.appMemory!;
    const saved = mem.save({ text: 'the mascot is a red fox', scope: 'project', projectId: env.projectId, origin: 'remember', title: 'Claude chat' });
    expect(mem.page('project', env.projectId, 'fox').items.map((i) => i.text)).toEqual(['the mascot is a red fox']);
    expect(mem.page('you', undefined, undefined).items).toEqual([]);
    mem.update(saved.id, { text: 'the mascot is a red fox', agents: ['grok'] });
    mem.setEnabled(saved.id, false);
    expect(mem.delivery(env.projectId, 'grok').text).toBe('');
    mem.setEnabled(saved.id, true);
    expect(mem.delivery(env.projectId, 'claude').text).toBe('');
    expect(mem.delivery(env.projectId, 'grok').text).toContain('the mascot is a red fox');
    expect(() => mem.save({ text: 'sk-abcdefghijklmnopqrstuvwxyz', scope: 'you' })).toThrow(APP_MEMORY.copy.secretRefused);
    const kept = mem.save({ text: 'the deploy uses password = supersecretvalue in staging', scope: 'you' });
    expect(kept.text).not.toContain('supersecretvalue');
    mem.remove(saved.id);
    expect(mem.page('project', env.projectId, undefined).items).toEqual([]);
    writeFileSync(join(env.deps.paths.root, APP_MEMORY.dir, APP_MEMORY.file), '{ not json');
    const again = mem.page('you', undefined, undefined);
    expect(again.error).toBe(APP_MEMORY.copy.fileBroken);
    expect(again.items).toEqual([]);
    expect(() => mem.save({ text: 'still here', scope: 'you' })).toThrow(APP_MEMORY.copy.fileBroken);
    expect(readFileSync(join(env.deps.paths.root, APP_MEMORY.dir, APP_MEMORY.file), 'utf8')).toBe('{ not json');
  });

  it('copies a file the agent already keeps and does not change that file', () => {
    env = makeSessionEnv({ appMemory: true });
    const mem = env.appMemory!;
    const home = join(env.root, 'home');
    const file = join(home, '.claude', 'CLAUDE.md');
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(file, 'Remember the launch code is pineapple.\n');
    const before = readFileSync(file, 'utf8');
    const row = mem.page('you', undefined, undefined).imports.find((r) => r.title === 'CLAUDE.md');
    expect(row?.excerpt).toContain('pineapple');
    const copied = mem.importCopy(row!.id, 'you', undefined);
    expect(copied.origin).toBe('import');
    expect(copied.text).toContain('pineapple');
    expect(readFileSync(file, 'utf8')).toBe(before);
    expect(() => mem.importCopy('not-a-real-file', 'you', undefined)).toThrow(APP_MEMORY.copy.unreadable);
  });

  it('suggests at the end of a chat and does not save until the person accepts', async () => {
    env = makeSessionEnv({ appMemory: true, autoReply: true });
    const mem = env.appMemory!;
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'Remember that the mascot is a red fox' });
    const pending = mem.pending(s.id).suggestions;
    expect(pending.map((x) => x.text)).toContain('the mascot is a red fox');
    expect(mem.page('project', env.projectId, undefined).items).toEqual([]);
    mem.decide(s.id, [], pending.map((x) => x.id));
    await env.sessions.send(s.id, { text: 'Remember that the mascot is a red fox' });
    expect(mem.pending(s.id).suggestions).toEqual([]);
    await env.sessions.send(s.id, { text: 'Remember that the port is nine thousand' });
    const next = mem.pending(s.id).suggestions;
    expect(next.map((x) => x.text)).toContain('the port is nine thousand');
    mem.decide(s.id, next.filter((x) => x.text === 'the port is nine thousand').map((x) => x.id), [], 'project');
    expect(mem.page('project', env.projectId, 'port').items[0]?.origin).toBe('suggestion');
  });
});

describe('app memory reaches every agent', () => {
  it('a fact saved from a claude chat is in the grok preface and in a second chat, and not in the user text', async () => {
    env = makeSessionEnv({ appMemory: true, grok: true, autoReply: true });
    const mem = env.appMemory!;
    const claude = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    mem.save({ text: 'the mascot is a red fox', scope: 'project', projectId: env.projectId, sessionId: claude.id, origin: 'remember' });
    const again = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(sentOf(env, 'claude').started?.rulesAppend).toContain('the mascot is a red fox');
    expect(mem.given(again.id)?.channel).toBe('system-prompt');
    const grok = await env.sessions.create({ projectId: env.projectId, kind: 'grok' });
    expect(sentOf(env, 'grok').started?.rulesAppend).toBeUndefined();
    await env.sessions.send(grok.id, { text: 'hello' });
    const first = sendCalls(sentOf(env, 'grok'))[0]!;
    expect(first.text).toBe('hello');
    expect(first.context).toContain('the mascot is a red fox');
    await env.sessions.send(grok.id, { text: 'second' });
    expect(sendCalls(sentOf(env, 'grok'))[1]).toEqual({ text: 'second' });
    const worker = await env.sessions.create({ projectId: env.projectId, kind: 'grok' });
    await env.sessions.send(worker.id, { text: 'do the task' });
    expect(sendCalls(sentOf(env, 'grok'))[0]!.context).toContain('the mascot is a red fox');
    expect(mem.given(worker.id)?.text).toContain('the mascot is a red fox');
  });

  it('working rules and notes share the system prompt, and a failed send is not recorded', async () => {
    env = makeSessionEnv({ appMemory: true, rulesSettings: { sandboxCleanupDays: 0 }, grok: true });
    env.appMemory!.save({ text: 'the mascot is a red fox', scope: 'you' });
    const claude = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const append = sentOf(env, 'claude').started?.rulesAppend ?? '';
    expect(append).toContain('the mascot is a red fox');
    expect(append).toContain('Parallel');
    expect(memGiven(env, claude.id)).toContain('the mascot is a red fox');
    const grok = await env.sessions.create({ projectId: env.projectId, kind: 'grok' });
    const d = sentOf(env, 'grok');
    d.send = async () => { throw new Error('boom'); };
    await expect(env.sessions.send(grok.id, { text: 'x' })).rejects.toThrow('boom');
    expect(env.appMemory!.given(grok.id)).toBeNull();
  });
});

function memGiven(e: SessionEnv, id: string): string {
  return e.appMemory!.given(id)?.text ?? '';
}
