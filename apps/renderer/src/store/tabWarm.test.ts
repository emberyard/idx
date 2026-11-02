import { describe, expect, it } from 'vitest';
import { HISTORY } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { createIdxStore } from './store';
import { createTabWarmer, frontChatId, warmTargets } from './tabWarm';

const session = (id: string, projectId: string, lastEventAt: number) => makeSession({ id, projectId, lastEventAt });

describe('warm targets', () => {
  it('takes the tab under the pointer and one neighbour on each side', () => {
    expect(warmTargets(['a', 'b', 'c', 'd'], 1)).toEqual(['b', 'a', 'c']);
    expect(warmTargets(['a', 'b', 'c'], 0)).toEqual(['a', 'b']);
    expect(warmTargets(['a', 'b'], 5)).toEqual([]);
  });

  it('picks the chat already in front, else the newest', () => {
    const sessions = { old: session('old', 'p', 1), neu: session('neu', 'p', 9), gone: session('gone', 'p', 20) };
    sessions.gone = { ...sessions.gone, archived: true };
    expect(frontChatId({ sessions, activeSessionByProject: {} }, 'p')).toBe('neu');
    expect(frontChatId({ sessions, activeSessionByProject: { p: 'old' } }, 'p')).toBe('old');
  });
});

describe('tab warmer', () => {
  const projects = ['p0', 'p1', 'p2', 'p3'];

  function setup() {
    const calls: string[] = [];
    const host = createFakeHost({
      'session.list': ({ projectId }) => {
        calls.push(`list:${projectId}`);
        return [session(`s-${projectId}`, projectId ?? 'p', 1)];
      },
      'session.messages': ({ sessionId }) => {
        calls.push(`page:${sessionId}`);
        return { messages: [makeMessage({ id: `m-${sessionId}`, sessionId, role: 'user', parts: [textPart(`hello ${sessionId}`)] })], pendingPermissions: [] };
      },
    });
    const store = createIdxStore('w1', { activeProjectId: 'p0', windowProjectIds: projects });
    return { host, store, calls };
  }

  it('reads the list and the front page, and does not open the project or start a chat', async () => {
    const { host, store, calls } = setup();
    const warm = createTabWarmer(host, store, { delayMs: 0 });
    warm.hover(projects, 2);
    await new Promise((r) => setTimeout(r, 80));
    expect(calls.sort()).toEqual(['list:p1', 'list:p2', 'list:p3', 'page:s-p1', 'page:s-p2', 'page:s-p3'].sort());
    expect(store.getState().messagesLoad['s-p2']?.status).toBe('ready');
    expect(store.getState().messages['s-p2']?.[0]?.id).toBe('m-s-p2');
    expect(host.calls.every((c) => c.method === 'session.list' || c.method === 'session.messages')).toBe(true);
    warm.stop();
  });

  it('drops a read when the pointer leaves before it finishes', async () => {
    let release: (v: ReturnType<typeof session>[]) => void = () => {};
    const host = createFakeHost({
      'session.list': () => new Promise((r) => { release = r; }),
    });
    const store = createIdxStore('w1', { activeProjectId: null });
    const warm = createTabWarmer(host, store, { delayMs: 0 });
    warm.hover(['p1'], 0);
    await new Promise((r) => setTimeout(r, 20));
    warm.leave();
    release([session('s-p1', 'p1', 1)]);
    await new Promise((r) => setTimeout(r, 30));
    expect(store.getState().sessions['s-p1']).toBeUndefined();
    expect(store.getState().sessionsLoad.p1).toBeUndefined();
    warm.stop();
  });

  it('does not start when the pointer leaves before the wait', async () => {
    const { host, store, calls } = setup();
    const warm = createTabWarmer(host, store, { delayMs: 40 });
    warm.hover(projects, 1);
    warm.leave();
    await new Promise((r) => setTimeout(r, 80));
    expect(calls).toEqual([]);
    warm.stop();
  });

  it('keeps at most the cap of hover-loaded pages and never drops the project in front', async () => {
    const { host, store } = setup();
    const warm = createTabWarmer(host, store, { delayMs: 0, maxProjects: 2 });
    for (const i of [1, 2, 3]) {
      warm.hover(projects, i);
      await new Promise((r) => setTimeout(r, 40));
    }
    const loaded = Object.keys(store.getState().messages);
    expect(loaded).toContain('s-p3');
    expect(loaded).not.toContain('s-p1');
    expect(loaded.filter((id) => id !== 's-p0').length).toBeLessThanOrEqual(2);
    expect(HISTORY.pageSize).toBeGreaterThan(0);
    warm.stop();
  });
});
