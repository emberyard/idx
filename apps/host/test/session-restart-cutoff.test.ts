import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HostSettings, Session } from '@idx/protocol/schemas';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

// IDX-1765: ONE list of the person's own chats that a restart cut off (working or waiting), what happened to each, dismissable, replaced by the next restart.
let env: SessionEnv;
let settings: Partial<HostSettings> = {};
const make = (o: Parameters<typeof makeSessionEnv>[0] = {}) => {
  settings = {};
  env = makeSessionEnv({ holdPrefix: '!hold', settings: { get: () => ({ sandboxCleanupDays: 0, ...settings }) as HostSettings }, ...o });
  env.sessions.snapshots.beginTurn = () => undefined;
  return env;
};
afterEach(async () => { vi.useRealTimers(); await env.sessions.stopAll(); env.cleanup(); });

const restartPorts = () => (env.sessions.restart as unknown as { p: { sleep(ms: number): Promise<void>; isMain?(s: Session): boolean; cutOffChanged?(at: number): void } }).p;
const launch = async () => {
  env.sessions.settleOrphans();
  restartPorts().sleep = async () => undefined;
  return env.sessions.restart.autoContinue(new Set([env.projectId]), {});
};
const working = async (title: string) => {
  const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', title });
  await env.sessions.send(s.id, { text: '!hold build it' });
  expect(env.sessions.get(s.id).status).toBe('working');
  return s;
};

describe('IDX-1765: the chats a restart cut off', () => {
  it('lists a working main chat; an idle chat and a worker are not listed', async () => {
    make({ autoReply: true });
    const main = await working('main');
    const helper = await working('helper');
    const idle = await env.sessions.create({ projectId: env.projectId, kind: 'claude', title: 'idle' });
    restartPorts().isMain = (s) => s.id !== helper.id;
    await env.sessions.stopAll();
    settings = { autoContinueInterrupted: false };
    await launch();
    const list = env.sessions.restartCutOff();
    expect(list.items.map((i) => i.sessionId)).toEqual([main.id]);
    expect(list.items.map((i) => i.sessionId)).not.toContain(idle.id);
    expect(list.at).toEqual(expect.any(Number));
  });

  it('a working chat that was not carried on says why; one that carried on by itself stays listed as carried on', async () => {
    make({ autoReply: true });
    const a = await working('a');
    await env.sessions.stopAll();
    settings = { autoContinueInterrupted: false };
    await launch();
    expect(env.sessions.restartCutOff().items).toEqual([{ sessionId: a.id, was: 'working', outcome: 'held', held: 'off' }]);
  });

  it('a chat that carried on by itself stays listed as carried on until dismissed', async () => {
    make({ autoReply: true });
    const a = await working('a');
    await env.sessions.stopAll();
    expect(await launch()).toEqual([a.id]);
    expect(env.sessions.restartCutOff().items).toEqual([{ sessionId: a.id, was: 'working', outcome: 'carried' }]);
    env.sessions.dismissRestartCutOff(a.id);
    expect(env.sessions.restartCutOff().items).toEqual([]);
  });

  it('a chat that waited on an approval is asking again', async () => {
    make({ autoReply: true, permissionPrefix: '!ask' });
    const w = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().requestPermission({ id: 'p1', tool: 'Bash' });
    env.sessions.snapshotRunState();
    await env.sessions.stopAll();
    await launch();
    expect(env.sessions.restartCutOff().items).toEqual([{ sessionId: w.id, was: 'waiting', outcome: 'asking' }]);
  });

  it('a row leaves when the person sends to the chat again or presses Continue', async () => {
    make({ autoReply: true });
    const a = await working('a');
    const b = await working('b');
    await env.sessions.stopAll();
    settings = { autoContinueInterrupted: false };
    await launch();
    expect(env.sessions.restartCutOff().items).toHaveLength(2);
    await env.sessions.continueAfterRestart(a.id);
    expect(env.sessions.restartCutOff().items.map((i) => i.sessionId)).toEqual([b.id]);
    await env.sessions.send(b.id, { text: 'hello' });
    expect(env.sessions.restartCutOff().items).toEqual([]);
  });

  it('dismiss (one row, then all) is stored and survives; a new restart replaces the list', async () => {
    make({ autoReply: true });
    const a = await working('a');
    const b = await working('b');
    const c = await working('c');
    await env.sessions.stopAll();
    settings = { autoContinueInterrupted: false };
    await launch();
    const changed: number[] = [];
    restartPorts().cutOffChanged = (at) => { changed.push(at); };
    env.sessions.dismissRestartCutOff(a.id);
    expect(env.sessions.restartCutOff().items.map((i) => i.sessionId).sort()).toEqual([b.id, c.id].sort());
    expect(changed).toHaveLength(1);
    // the same list is read again after the in-memory service state is gone (it is stored)
    const raw = env.sessions.restartCutOff();
    expect(raw.items).toHaveLength(2);
    // a later restart (a launch that finds nothing new running) replaces the list, even with rows left in it
    await launch();
    expect(env.sessions.restartCutOff().items).toEqual([]);
  });

  it('dismiss all empties the list and nothing is sent to any chat', async () => {
    make({ autoReply: true });
    await working('a');
    await working('b');
    await env.sessions.stopAll();
    settings = { autoContinueInterrupted: false };
    await launch();
    const sent = env.made.flatMap((d) => d.calls.filter((c) => c.method === 'send')).length;
    env.sessions.dismissRestartCutOff();
    expect(env.sessions.restartCutOff().items).toEqual([]);
    expect(env.made.flatMap((d) => d.calls.filter((c) => c.method === 'send')).length).toBe(sent);
  });

  it('names the helpers and background jobs of a cut-off chat; a job that survived is not listed (no Done anywhere)', async () => {
    make({ autoReply: true });
    const a = await working('a');
    const b = await working('b');
    env.sessions.restart.noteLive(a.id, [
      { name: 'Explore the tests', kind: 'helper', startedAt: 1 },
      { name: 'npm run build', kind: 'job', startedAt: 2 },
      { name: 'dev server', kind: 'job', startedAt: 3, state: 'running' },
    ]);
    await env.sessions.stopAll();
    settings = { autoContinueInterrupted: false };
    await launch();
    const items = env.sessions.restartCutOff().items;
    expect(items.find((x) => x.sessionId === a.id)?.tasks).toEqual([{ name: 'Explore the tests', kind: 'helper' }, { name: 'npm run build', kind: 'job' }]);
    expect(items.find((x) => x.sessionId === b.id)?.tasks).toBeUndefined();
    // a job found again at launch is added once
    env.sessions.restart.noteAdopted(a.id, { name: 'lint', startedAt: 5 }, 'cut');
    expect(env.sessions.restartCutOff().items.find((x) => x.sessionId === a.id)?.tasks?.map((t) => t.name)).toEqual(['Explore the tests', 'npm run build', 'lint']);
  });

  it('a chat that carried on by itself keeps naming what was cut off', async () => {
    make({ autoReply: true });
    const a = await working('a');
    env.sessions.restart.noteLive(a.id, [{ name: 'Review the diff', kind: 'helper', startedAt: 1 }]);
    await env.sessions.stopAll();
    await launch();
    const it = env.sessions.restartCutOff().items[0]!;
    expect(it.outcome).toBe('carried');
    expect(it.tasks).toEqual([{ name: 'Review the diff', kind: 'helper' }]);
  });
});
