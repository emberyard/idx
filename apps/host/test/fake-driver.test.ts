import { describe, expect, it } from 'vitest';
import type { DriverMessage, StatusEvent } from '@idx/protocol/driver';
import { FakeDriver } from '../src/sessions/fake-driver.js';

const opts = { cwd: '/tmp', mode: 'ask' as const, profileEnv: {} };

function record(d: FakeDriver) {
  const seen = {
    providerIds: [] as string[], messages: [] as DriverMessage[], statuses: [] as StatusEvent[],
    resolved: [] as Array<{ id: string; resolvedAs: string }>, failures: [] as string[],
  };
  d.events.on('providerSession', (e) => seen.providerIds.push(e.providerSessionId));
  d.events.on('message', (m) => seen.messages.push(m));
  d.events.on('status', (s) => seen.statuses.push(s));
  d.events.on('permissionResolved', (r) => seen.resolved.push(r));
  d.events.on('failure', (f) => seen.failures.push(f.message));
  return seen;
}

describe('FakeDriver', () => {
  it('reports a provider session on start and records calls', async () => {
    const d = new FakeDriver('s1');
    const seen = record(d);
    await d.start(opts);
    await d.setModel('default');
    expect(seen.providerIds).toEqual(['fake-s1']);
    expect(d.providerSessionId).toBe('fake-s1');
    expect(d.calls.map((c) => c.method)).toEqual(['start', 'setModel']);
    expect(d.started).toEqual(opts);
  });

  it('send emits the user message itself and returns its id', async () => {
    const d = new FakeDriver('s1', { now: () => 7 });
    const seen = record(d);
    const { messageId } = await d.send({ text: 'hi', imagePaths: ['/a.png'] });
    expect(seen.messages).toEqual([{ id: messageId, sessionId: 's1', role: 'user', ts: 7, parts: [{ type: 'text', text: 'hi' }, { type: 'image', path: '/a.png' }] }]);
    expect(seen.statuses).toEqual([]);
  });

  it('auto-replies: working, assistant echo, then done (IDX-101: a "?" is done too)', async () => {
    const d = new FakeDriver('s1', { autoReply: true });
    const seen = record(d);
    await d.send({ text: 'done?' });
    expect(seen.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(seen.statuses).toEqual([{ status: 'working' }, { status: 'done', attention: 'done' }]);
    await d.send({ text: 'ok' });
    expect(seen.statuses.at(-1)).toEqual({ status: 'done', attention: 'done' });
    expect(d.status).toBe('done');
  });

  it('requests and resolves permissions like the real driver', async () => {
    const d = new FakeDriver('s1');
    const seen = record(d);
    d.requestPermission({ id: 'p1', tool: 'Bash', input: { cmd: 'ls' } });
    expect(seen.statuses.at(-1)).toEqual({ status: 'needs_you', attention: 'permission' });
    d.answerPermission('p1', { decision: 'always' });
    expect(seen.resolved).toEqual([{ id: 'p1', resolvedAs: 'always' }]);
    expect(seen.statuses.at(-1)).toEqual({ status: 'working' });
  });

  it('can be told to fail start or resume, and reports fork ids', async () => {
    const d = new FakeDriver('s1');
    d.failResume = new Error('no transcript');
    await expect(d.resume({ ...opts, providerSessionId: 'x' })).rejects.toThrow('no transcript');
    const f = new FakeDriver('s2');
    const seen = record(f);
    await f.resume({ ...opts, providerSessionId: 'src', fork: true });
    expect(seen.providerIds).toEqual(['fake-fork-s2']);
    expect(f.resumedFrom).toEqual({ providerSessionId: 'src', fork: true });
    const g = new FakeDriver('s3');
    g.failStart = new Error('boom');
    await expect(g.start(opts)).rejects.toThrow('boom');
  });

  it('a !crash prompt ends the turn in an error and does not echo a reply', async () => {
    const d = new FakeDriver('s1', { autoReply: true });
    const seen = record(d);
    await d.send({ text: '!crash disk full' });
    expect(seen.failures).toEqual(['disk full']);
    expect(d.status).toBe('error');
    expect(seen.messages.some((m) => m.role === 'assistant')).toBe(false);
  });

  it('crash() emits failure then an error status', () => {
    const d = new FakeDriver('s1');
    const seen = record(d);
    d.crash('process exited with code 1');
    expect(seen.failures).toEqual(['process exited with code 1']);
    expect(seen.statuses).toEqual([{ status: 'error', attention: 'error', detail: 'process exited with code 1' }]);
  });
});

describe('FakeDriver hold steps (capture)', () => {
  it('emits the asked mix of steps, stays working, and queues a message sent mid-turn', async () => {
    const d = new FakeDriver('s1', { autoReply: true, holdPrefix: '!hold', holdSteps: 12, now: () => 5 });
    const seen = record(d);
    const usage: unknown[] = [];
    d.events.on('turnUsage', (u) => usage.push(u));
    await d.send({ text: '!hold rewrite the column' });
    expect(d.status).toBe('working');
    const assistant = seen.messages.find((m) => m.role === 'assistant');
    const steps = assistant?.parts.filter((p) => p.type === 'tool_use' || p.type === 'thinking') ?? [];
    expect(steps).toHaveLength(12);
    expect(steps.map((p) => (p.type === 'thinking' ? 'Thinking' : p.type === 'tool_use' ? p.name : 'other'))).toEqual([
      'Bash', 'Read', 'Edit', 'Thinking', 'Bash', 'Read', 'Edit', 'Thinking', 'Bash', 'Read', 'Edit', 'Bash',
    ]);
    const open = steps.filter((p): p is Extract<typeof p, { type: 'tool_use' }> => p.type === 'tool_use').at(-1);
    expect(open).toMatchObject({ name: 'Bash', input: { description: 'Run the layout checks' } });
    expect(seen.messages.filter((m) => m.role === 'tool').some((m) => m.parts.some((p) => p.type === 'tool_result' && p.id === open?.id))).toBe(false);
    expect(usage).toEqual([{ inputTokens: 600_900, outputTokens: 4_100 }]);
    await d.send({ text: 'Still waiting on the quieter column' });
    expect(d.status).toBe('working');
    expect(seen.messages.at(-1)).toMatchObject({ role: 'user', queued: true, queuedAs: 'next', parts: [{ type: 'text', text: 'Still waiting on the quieter column' }] });
  });

  it('holds on a plain sentence that contains the match text, with no prefix and no edit of the message', async () => {
    const d = new FakeDriver('s1', { holdMatch: 'pin the title.', holdSteps: 3 });
    const seen = record(d);
    await d.send({ text: 'Earlier note' });
    expect(d.status).not.toBe('working');
    await d.send({ text: 'Rewrite it and leave the tests that pin the title.' });
    expect(d.status).toBe('working');
    expect(seen.messages.find((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text' && p.text.startsWith('Rewrite')))).toBeDefined();
  });

  it('leaves a hold with no step count as the single sleep', async () => {
    const d = new FakeDriver('s1', { holdPrefix: '!hold', holdSteps: 1 });
    const seen = record(d);
    await d.send({ text: '!hold' });
    const tools = seen.messages.flatMap((m) => m.parts).filter((p) => p.type === 'tool_use');
    expect(tools).toEqual([expect.objectContaining({ name: 'Bash', input: { command: 'sleep 600' } })]);
    expect(d.status).toBe('working');
  });
});

describe('FakeDriver permission prompt (IDX-7 live checks)', () => {
  it('a prompt with the permission prefix asks a Bash permission; answering resolves it', async () => {
    const d = new FakeDriver('s1', { autoReply: true, permissionPrefix: '!permission' });
    const perms: unknown[] = [];
    d.events.on('permission', (p) => perms.push(p));
    await d.send({ text: '!permission ls -la' });
    expect(perms).toEqual([expect.objectContaining({ tool: 'Bash', input: { command: 'ls -la' } })]);
    expect(d.status).toBe('needs_you');
    d.answerPermission((perms[0] as { id: string }).id, { decision: 'allow' });
    expect(d.status).toBe('done');
  });
});

describe('FakeDriver edit <file> stays inside the session folder (IDX-55 verify)', () => {
  it('refuses .. paths, file symlinks and folder symlinks that point outside; missing folders are a no-op', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, existsSync, realpathSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'idx-fake-edit-')));
    const cwd = join(base, 'proj'); const outside = join(base, 'outside');
    mkdirSync(cwd); mkdirSync(outside);
    writeFileSync(join(outside, 'victim.txt'), 'ORIGINAL\n');
    symlinkSync(join(outside, 'victim.txt'), join(cwd, 'link.txt'));
    symlinkSync(outside, join(cwd, 'linkdir'));
    writeFileSync(join(cwd, 'ok.txt'), '');
    const d = new FakeDriver('s', { autoReply: true });
    await d.start({ cwd, mode: 'ask', profileEnv: {} });
    for (const t of ['edit ../outside/new.txt', 'edit link.txt', 'edit linkdir/new.txt', 'edit nope/x.txt']) await d.send({ text: t });
    expect(readFileSync(join(outside, 'victim.txt'), 'utf8')).toBe('ORIGINAL\n');
    expect(existsSync(join(outside, 'new.txt'))).toBe(false);
    await d.send({ text: 'edit ok.txt' });
    expect(readFileSync(join(cwd, 'ok.txt'), 'utf8')).toMatch(/^fake edit/);
  });
});

describe('!pace after a lead brief (IDX-1502)', () => {
  it('the marker counts at the start of the message or of the task after `Task:`; anywhere else it does not', async () => {
    const { pacedTask } = await import('../src/sessions/fake-driver.js');
    expect(pacedTask('!pace one')).toBe('!pace one');
    expect(pacedTask('Lead brief: be brief.\n\nTask:\n!pace two')).toBe('!pace two');
    expect(pacedTask('Lead brief\n\nTask:\ndo it, then !pace')).toBeNull();
    expect(pacedTask('say !pace please')).toBeNull();
  });
});
