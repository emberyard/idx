import { createRpcClient } from '@idx/protocol/rpc';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KEEP_AWAKE, type KeepAwakeWork } from '@idx/protocol/config';
import { KeepAwakeService } from '../src/power/keep-awake-service.js';
import { startHost, type RunningHost } from '../src/start-host.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';

function make(init: { chats?: number; jobs?: number; mode?: KeepAwakeWork['mode'] } = {}) {
  const s = { chats: init.chats ?? 0, jobs: init.jobs ?? 0, mode: init.mode };
  const sent: KeepAwakeWork[] = [];
  let tick: (() => void) | null = null;
  const svc = new KeepAwakeService({
    mode: () => s.mode, chatsWorking: () => s.chats, jobsRunning: () => s.jobs,
    broadcast: (_e, p) => { sent.push(p); }, log: vi.fn(),
    setInterval: (fn, ms) => { expect(ms).toBe(KEEP_AWAKE.pollMs); tick = fn; return 1; },
    clearInterval: () => { tick = null; },
  });
  return { s, sent, svc, tick: () => tick?.() };
}

describe('KeepAwakeService (IDX-699): the host decides', () => {
  it('reports the counts and the choice (default Adapter only)', () => {
    const t = make({ chats: 2, jobs: 1 });
    expect(t.svc.snapshot()).toEqual({ chats: 2, jobs: 1, mode: 'ac' });
  });

  it('tells main only when the answer changes', () => {
    const t = make();
    t.svc.refresh();
    t.svc.refresh();
    expect(t.sent).toHaveLength(1);
    t.s.chats = 1; t.svc.refresh();
    t.s.jobs = 1; t.svc.refresh();
    t.s.mode = 'never'; t.svc.refresh();
    expect(t.sent.map((x) => [x.chats, x.jobs, x.mode])).toEqual([[0, 0, 'ac'], [1, 0, 'ac'], [1, 1, 'ac'], [1, 1, 'never']]);
  });

  it('repeats "still working" every tick while work runs (main\'s lease), and stays quiet when idle', () => {
    const t = make({ chats: 1 });
    t.svc.start();
    expect(t.sent).toHaveLength(1);
    t.tick(); t.tick();
    expect(t.sent).toHaveLength(3);
    t.s.chats = 0;
    t.tick();
    expect(t.sent).toHaveLength(4); // the change to idle
    t.tick(); t.tick();
    expect(t.sent).toHaveLength(4);
  });

  it('a count that throws is logged and read as no work, never thrown', () => {
    const t = make();
    const svc = new KeepAwakeService({ mode: () => undefined, chatsWorking: () => { throw new Error('db'); }, jobsRunning: () => 0, broadcast: vi.fn(), log: vi.fn() });
    expect(svc.snapshot()).toEqual({ chats: 0, jobs: 0, mode: 'ac' });
    expect(t.svc).toBeDefined();
  });

  it('stop ends the tick', () => {
    const t = make({ chats: 1 });
    t.svc.start(); t.svc.stop();
    const n = t.sent.length;
    t.tick();
    expect(t.sent).toHaveLength(n);
  });
});

describe('power.keepAwake over RPC (IDX-699)', () => {
  let host: RunningHost | undefined;
  let dir = '';
  afterEach(async () => { await host?.close(); host = undefined; if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('answers the work and the choice, tells main when the choice or the work changes, and refuses a wrong choice', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-keepawake-'));
    host = await startHost({ dataDir: dir, port: 0, eagerResume: 0, insecureSecrets: true, drivers: { claude: (id) => new FakeDriver(id, { holdPrefix: '!hold' }) } });
    const c = createRpcClient(new WebSocket(host.url));
    await c.ready;
    const heard: KeepAwakeWork[] = [];
    c.on('power.keepAwake', (w) => heard.push(w as KeepAwakeWork));
    expect(await c.call('power.keepAwake', {})).toEqual({ chats: 0, jobs: 0, mode: 'ac' });
    expect((await c.call('settings.get', {})).keepAwake).toBeUndefined();
    await c.call('settings.set', { keepAwake: 'always' });
    await new Promise((r) => setTimeout(r, 50));
    expect(heard.at(-1)).toEqual({ chats: 0, jobs: 0, mode: 'always' });
    await expect(c.call('settings.set', { keepAwake: 'sometimes' } as never)).rejects.toThrow();
    const folder = join(dir, 'proj');
    mkdirSync(folder);
    const project = await c.call('project.create', { path: folder });
    const s = await c.call('session.create', { projectId: project.id, kind: 'claude' });
    await c.call('session.send', { id: s.id, input: { text: '!hold go' } });
    await vi.waitFor(() => { expect(heard.at(-1)).toMatchObject({ chats: 1, mode: 'always' }); }, { timeout: 3000 });
    await c.call('session.interrupt', { id: s.id });
    await vi.waitFor(() => { expect(heard.at(-1)).toMatchObject({ chats: 0 }); }, { timeout: 3000 });
  });
});

describe('KeepAwakeService (IDX-1265): keep the Mac awake for one chat', () => {
  it('a held chat counts even while idle, is broadcast, and lets go when turned off or the chat is gone', () => {
    const t = make({ mode: 'never' });
    t.svc.refresh();
    expect(t.svc.setChat('s1', true)).toEqual(['s1']);
    expect(t.svc.snapshot()).toEqual({ chats: 0, jobs: 0, mode: 'never', held: 1 });
    expect(t.sent.at(-1)).toMatchObject({ held: 1 });
    t.svc.setChat('s1', false);
    expect(t.svc.snapshot()).toEqual({ chats: 0, jobs: 0, mode: 'never' });
    expect(t.sent.at(-1)?.held).toBeUndefined();
  });
  it('a held chat that no longer exists stops holding', () => {
    let alive = true;
    const svc = new KeepAwakeService({ mode: () => 'ac', chatsWorking: () => 0, jobsRunning: () => 0, broadcast: vi.fn(), log: vi.fn(), chatExists: () => alive });
    svc.setChat('s1', true);
    expect(svc.heldIds()).toEqual(['s1']);
    alive = false;
    expect(svc.heldIds()).toEqual([]);
    expect(svc.snapshot().held).toBeUndefined();
  });
});

describe('KeepAwakeService (IDX-1185): Keep the Mac awake for the phone', () => {
  function withPhone() {
    let reach = false;
    const sent: KeepAwakeWork[] = [];
    let tick: (() => void) | null = null;
    const svc = new KeepAwakeService({
      mode: () => undefined, chatsWorking: () => 0, jobsRunning: () => 0, phoneReach: () => reach,
      broadcast: (_e, p) => { sent.push(p); }, log: vi.fn(),
      setInterval: (fn) => { tick = fn; return 1; }, clearInterval: () => { tick = null; },
    });
    return { svc, sent, set: (on: boolean) => { reach = on; }, tick: () => tick?.() };
  }

  it('off (the default) never sends the phone flag', () => {
    const t = withPhone();
    t.svc.start();
    t.tick();
    expect(t.sent).toEqual([{ chats: 0, jobs: 0, mode: 'ac' }]);
  });

  it('on: tells main at once, repeats it as a heartbeat, and tells main when it goes off', () => {
    const t = withPhone();
    t.svc.start();
    t.set(true); t.svc.refresh();
    expect(t.sent.at(-1)).toEqual({ chats: 0, jobs: 0, mode: 'ac', phone: true });
    t.tick();
    expect(t.sent).toHaveLength(3);
    t.set(false); t.tick();
    expect(t.sent.at(-1)).toEqual({ chats: 0, jobs: 0, mode: 'ac' });
    t.tick();
    expect(t.sent).toHaveLength(4);
  });

  it('a throwing check reads as off', () => {
    const svc = new KeepAwakeService({ mode: () => undefined, chatsWorking: () => 0, jobsRunning: () => 0, phoneReach: () => { throw new Error('x'); }, broadcast: vi.fn(), log: vi.fn() });
    expect(svc.snapshot().phone).toBeUndefined();
  });

  it('the Labs row ships Off and lives on the Phone page', async () => {
    const { LABS } = await import('@idx/protocol/config');
    const { labHome } = await import('@idx/protocol/config-default-on');
    expect(LABS.features.find((f) => f.id === KEEP_AWAKE.phoneLabId)?.ships).toBe('off');
    expect(labHome(KEEP_AWAKE.phoneLabId)).toBe('phone');
  });
});
