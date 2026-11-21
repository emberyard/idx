import { PANES_DRIVE } from '@idx/protocol/config-panes';
import type { BrowserDriveAsk, BrowserDriveEvent, BrowserDriveResult } from '@idx/protocol/browser-drive';
import { describe, expect, it } from 'vitest';
import { CliBridge } from '../src/cli-bridge/cli-bridge-service.js';
import { BrowserDriveHub } from '../src/browser-drive.js';
import { SettingsService } from '../src/settings/settings-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

const P1 = '11111111-1111-4111-8111-111111111111';

describe('browser drive hub', () => {
  it('asks once and ignores a second answer for the same id', async () => {
    let sent: BrowserDriveEvent | undefined;
    const hub = new BrowserDriveHub({
      newId: () => 'drive-1',
      broadcast: (event) => {
        sent = event;
        hub.answer({ id: event.id, ok: true, tabId: 't1', url: 'http://localhost:3000', text: 'Hello' });
      },
    });
    const out = await hub.ask({ projectId: P1, op: 'read' });
    expect(sent).toMatchObject({ id: 'drive-1', projectId: P1, op: 'read' });
    expect(out).toMatchObject({ ok: true, text: 'Hello', tabId: 't1' });
    hub.answer({ id: 'drive-1', ok: false, error: 'late' });
    expect(out.ok).toBe(true);
  });

  it('says the browser did not answer in time', async () => {
    const hub = new BrowserDriveHub({ broadcast: () => {}, timeoutMs: 15, newId: () => 'drive-2' });
    const out = await hub.ask({ projectId: P1, op: 'open', url: 'http://localhost:3000' });
    expect(out).toEqual({ id: 'drive-2', ok: false, error: PANES_DRIVE.copy.timedOut });
  });
});

describe('idx_browser through the agent bridge', () => {
  const envs: TestEnv[] = [];
  const asked: BrowserDriveAsk[] = [];

  function bridge(drive?: (p: BrowserDriveAsk) => Promise<BrowserDriveResult>): CliBridge {
    const env = makeTestEnv();
    envs.push(env);
    const settings = new SettingsService(env.deps);
    settings.set({ mcpReadTools: true, mcpControlChats: true });
    return new CliBridge({
      db: env.deps.db, now: env.deps.now, log: () => {}, allowed: () => true, labs: () => ({ features: [] }), settings,
      projects: { list: () => [{ id: P1, name: 'Demo' }] },
      sessions: { list: () => [] },
      attention: { list: () => [] },
      version: '9.9.9', command: () => 'idx',
      ...(drive ? { drive: async (p) => { asked.push(p); return drive(p); } } : {}),
    });
  }

  it('refuses when the app is not listening, and names what is missing', async () => {
    const offline = await bridge().call(PANES_DRIVE.tool, { op: 'read', projectId: P1 });
    expect(offline).toMatchObject({ ok: false, code: 'failed', error: PANES_DRIVE.copy.offline });
    const noUrl = await bridge(async () => ({ id: 'x', ok: true })).call(PANES_DRIVE.tool, { op: 'open', projectId: P1 });
    expect(noUrl).toMatchObject({ ok: false, code: 'bad_input', error: PANES_DRIVE.copy.needUrl });
    const noSel = await bridge(async () => ({ id: 'x', ok: true })).call(PANES_DRIVE.tool, { op: 'click', projectId: P1 });
    expect(noSel).toMatchObject({ ok: false, code: 'bad_input', error: PANES_DRIVE.copy.needSelector });
    for (const env of envs) env.cleanup();
  });

  it('returns the page text, refuses a miss, and writes no change-log row', async () => {
    asked.length = 0;
    const b = bridge(async () => ({ id: 'x', ok: true, tabId: 't1', url: 'http://127.0.0.1:9/', title: 'Demo', text: 'Local page' }));
    const ok = await b.call(PANES_DRIVE.tool, { op: 'read', projectId: P1 }, 'chat-1');
    expect(ok).toMatchObject({ ok: true, data: { tabId: 't1', url: 'http://127.0.0.1:9/', title: 'Demo', text: 'Local page' } });
    expect(asked).toEqual([{ projectId: P1, op: 'read' }]);
    const listed = await b.call('idx_changes_list', {});
    expect(listed).toMatchObject({ ok: true, data: { changes: [] } });
    const miss = bridge(async () => ({ id: 'x', ok: false, error: PANES_DRIVE.copy.noMatch }));
    const refused = await miss.call(PANES_DRIVE.tool, { op: 'click', projectId: P1, selector: '#gone' });
    expect(refused).toMatchObject({ ok: false, code: 'failed', error: PANES_DRIVE.copy.noMatch });
    for (const env of envs) env.cleanup();
  });
});
