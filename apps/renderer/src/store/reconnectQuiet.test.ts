import { expect, it } from 'vitest';
import { EMPTY_TILES } from '@idx/protocol/tiles';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { storeSources } from './hydrate';
import { runResync } from './resync';
import { createIdxStore } from './store';
import { acceptTileDelta, takeRepaintable } from './tileStream';

it('ticket 1965: a reconnect reads the front and working chats and drops the quiet ones', async () => {
  const sessions = ['front', 'busy', 'quiet'].map((id) => makeSession({ id, projectId: 'p1', status: id === 'busy' ? 'working' : 'idle' }));
  const rows = (id: string) => [makeMessage({ id: `${id}-1`, sessionId: id, role: 'assistant', parts: [textPart('hi')] })];
  const read: string[] = [];
  const host = createFakeHost({
    'session.messages': ({ sessionId }: { sessionId: string }) => { read.push(sessionId); return { messages: rows(sessionId), pendingPermissions: [] }; },
    'session.list': () => sessions,
    'project.list': () => [makeProject({ id: 'p1' })],
  });
  const store = createIdxStore('w1');
  const each = <T,>(v: (id: string) => T) => Object.fromEntries(sessions.map((s) => [s.id, v(s.id)]));
  store.setState({
    activeProjectId: 'p1', windowProjectIds: ['p1'], activeSessionByProject: { p1: 'front' }, sessions: each((id) => sessions.find((s) => s.id === id)!),
    messages: each(rows), messagesLoad: each(() => ({ status: 'ready' as const, error: null })), permissions: each(() => []),
  });
  const offs = storeSources(host, store);
  await runResync();
  offs.forEach((off) => off());
  expect(read.sort()).toEqual(['busy', 'front']);
  expect(Object.keys(store.getState().messages).sort()).toEqual(['busy', 'front']);
  expect(store.getState().messagesLoad.quiet).toBeUndefined();
});

it('ticket 1965: a chat whose tile dropped text is handed back once, when it paints again', () => {
  const layout = { ...EMPTY_TILES, projects: ['a', 'b'], focus: 'a', density: { a: 'full', b: 'full' } as never };
  expect(acceptTileDelta({ type: 'delta', sessionId: 's', messageId: 'm', kind: 'text', text: 'x' }, 'tiles', layout, 'b')).toBe(false);
  expect(takeRepaintable('tiles', layout, () => 'b')).toEqual([]);
  expect(takeRepaintable('chat', layout, () => 'b')).toEqual(['s']);
  expect(takeRepaintable('chat', layout, () => 'b')).toEqual([]);
});
